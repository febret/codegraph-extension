import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DiffSource, DiffStatus } from '@codegraph/shared';

const execFileAsync = promisify(execFile);

export interface GitFileChange {
  fileId: string;
  status: DiffStatus;
  linesAdded: number;
  linesRemoved: number;
}

export class GitDiffProvider {
  private workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
  }

  private async runGit(args: string[]): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: this.workspaceRoot,
        maxBuffer: 16 * 1024 * 1024,
      });
      return stdout;
    } catch {
      return null;
    }
  }

  async isGitRepo(): Promise<boolean> {
    const out = await this.runGit(['rev-parse', '--is-inside-work-tree']);
    return out?.trim() === 'true';
  }

  async listRefs(): Promise<string[]> {
    const out = await this.runGit(['branch', '-a', '--format=%(refname:short)']);
    const refs = new Set<string>(['HEAD', 'HEAD~1']);
    if (out) {
      for (const line of out.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.includes('HEAD ->')) {
          refs.add(trimmed);
        }
      }
    }
    return [...refs].slice(0, 30);
  }

  async getChangedFiles(source: Exclude<DiffSource, { kind: 'agent-snapshot' }>): Promise<GitFileChange[]> {
    const baseArgs =
      source.kind === 'git-staged'
        ? ['diff', '--cached']
        : source.kind === 'git-ref'
          ? ['diff', source.baseRef]
          : ['diff', 'HEAD'];

    const statusOut = await this.runGit([...baseArgs, '--name-status']);
    const numstatOut = await this.runGit([...baseArgs, '--numstat']);

    const changes = new Map<string, GitFileChange>();

    if (statusOut) {
      for (const line of statusOut.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        const code = parts[0]?.[0];
        const fileId = (parts[2] ?? parts[1] ?? '').trim();
        if (!fileId) continue;

        let status: DiffStatus = 'modified';
        if (code === 'A') status = 'added';
        else if (code === 'D') status = 'deleted';
        changes.set(fileId, { fileId, status, linesAdded: 0, linesRemoved: 0 });
      }
    }

    if (numstatOut) {
      for (const line of numstatOut.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [addedStr, removedStr, ...rest] = line.split('\t');
        const fileId = rest[rest.length - 1]?.trim();
        if (!fileId) continue;
        const added = Number.parseInt(addedStr, 10) || 0;
        const removed = Number.parseInt(removedStr, 10) || 0;
        const existing = changes.get(fileId);
        if (existing) {
          existing.linesAdded = added;
          existing.linesRemoved = removed;
        } else {
          changes.set(fileId, { fileId, status: 'modified', linesAdded: added, linesRemoved: removed });
        }
      }
    }

    // Include untracked files for working tree diffs
    if (source.kind === 'git-working-tree') {
      const untracked = await this.runGit(['ls-files', '--others', '--exclude-standard']);
      if (untracked) {
        for (const line of untracked.split(/\r?\n/)) {
          const fileId = line.trim();
          if (fileId && !changes.has(fileId)) {
            changes.set(fileId, { fileId, status: 'added', linesAdded: 0, linesRemoved: 0 });
          }
        }
      }
    }

    return [...changes.values()];
  }

  async getFileUnifiedDiff(
    fileId: string,
    source: Exclude<DiffSource, { kind: 'agent-snapshot' }>
  ): Promise<string> {
    const args =
      source.kind === 'git-staged'
        ? ['diff', '--cached', '--unified=3', '--', fileId]
        : source.kind === 'git-ref'
          ? ['diff', source.baseRef, '--unified=3', '--', fileId]
          : ['diff', 'HEAD', '--unified=3', '--', fileId];
    const out = await this.runGit(args);
    return out ?? '';
  }

  async getFileAtRef(fileId: string, ref: string): Promise<string | null> {
    return this.runGit(['show', `${ref}:${fileId}`]);
  }

  async getFileAtIndex(fileId: string): Promise<string | null> {
    return this.runGit(['show', `:${fileId}`]);
  }
}

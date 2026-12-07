import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import type { AgentSnapshotMeta, WorkspaceGraphIR } from '@codegraph/shared';

export interface StoredAgentSnapshot {
  meta: AgentSnapshotMeta;
  graph: WorkspaceGraphIR;
  fileContents: Record<string, string>; // relPath -> text at baseline time
}

export class SnapshotManager {
  private snapshotsDir: string;
  private workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
    this.snapshotsDir = path.join(workspaceRoot, '.codegraph', '.cache', 'snapshots');
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.snapshotsDir, { recursive: true });
    // Ensure .codegraph/.gitignore ignores .cache/
    const gitignorePath = path.join(this.workspaceRoot, '.codegraph', '.gitignore');
    try {
      const existing = await fs.readFile(gitignorePath, 'utf8');
      if (!existing.includes('.cache/')) {
        await fs.writeFile(gitignorePath, existing.trimEnd() + '\n.cache/\n', 'utf8');
      }
    } catch {
      await fs.writeFile(gitignorePath, '.cache/\n', 'utf8');
    }
  }

  async createSnapshot(graph: WorkspaceGraphIR, label?: string): Promise<AgentSnapshotMeta> {
    await this.ensureDir();
    const id = `snap-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const createdAt = Date.now();
    const timeStr = new Date(createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const meta: AgentSnapshotMeta = {
      id,
      label: label?.trim() || `Baseline ${timeStr}`,
      createdAt,
      fileCount: Object.keys(graph.files).length,
    };

    const fileContents: Record<string, string> = {};
    for (const fileId of Object.keys(graph.files)) {
      try {
        const text = await fs.readFile(path.join(this.workspaceRoot, fileId), 'utf8');
        // Cap individual snapshot file capture at 512KB
        if (text.length <= 512 * 1024) {
          fileContents[fileId] = text;
        }
      } catch {
        // Ignore unreadable files
      }
    }

    const payload: StoredAgentSnapshot = { meta, graph, fileContents };
    await fs.writeFile(
      path.join(this.snapshotsDir, `${id}.json`),
      JSON.stringify(payload),
      'utf8'
    );
    return meta;
  }

  async listSnapshots(): Promise<AgentSnapshotMeta[]> {
    try {
      const entries = await fs.readdir(this.snapshotsDir);
      const metas: AgentSnapshotMeta[] = [];
      for (const file of entries) {
        if (!file.endsWith('.json')) continue;
        try {
          const raw = await fs.readFile(path.join(this.snapshotsDir, file), 'utf8');
          const parsed = JSON.parse(raw) as StoredAgentSnapshot;
          if (parsed.meta) metas.push(parsed.meta);
        } catch {
          // Ignore corrupt snapshot
        }
      }
      return metas.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  }

  async loadSnapshot(id: string): Promise<StoredAgentSnapshot | null> {
    try {
      const raw = await fs.readFile(path.join(this.snapshotsDir, `${id}.json`), 'utf8');
      return JSON.parse(raw) as StoredAgentSnapshot;
    } catch {
      return null;
    }
  }

  async deleteSnapshot(id: string): Promise<void> {
    try {
      await fs.unlink(path.join(this.snapshotsDir, `${id}.json`));
    } catch {
      // Already deleted
    }
  }

  async getSnapshotUnifiedDiff(snapshotId: string, fileId: string): Promise<string> {
    const snap = await this.loadSnapshot(snapshotId);
    if (!snap) return '';
    const oldText = snap.fileContents[fileId] ?? '';
    let newText = '';
    try {
      newText = await fs.readFile(path.join(this.workspaceRoot, fileId), 'utf8');
    } catch {
      newText = '';
    }
    if (oldText === newText) return '';
    return createTwoFilesPatch(`baseline/${fileId}`, `current/${fileId}`, oldText, newText, '', '', {
      context: 3,
    });
  }
}

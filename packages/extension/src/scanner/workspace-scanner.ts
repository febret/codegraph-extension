import fs from 'node:fs/promises';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';
import type { LanguageId } from '@codegraph/shared';

export interface ScannedFile {
  absPath: string;
  relPath: string; // POSIX forward-slash path relative to workspace root
  language: LanguageId;
}

const EXTENSION_TO_LANG: Record<string, LanguageId> = {
  '.py': 'python',
  '.pyi': 'python',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'typescript',
  '.c': 'c',
  '.h': 'cpp',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.hh': 'cpp',
  '.hpp': 'cpp',
  '.hxx': 'cpp',
};

const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '__pycache__',
  '.venv',
  'venv',
  '.mypy_cache',
  '.pytest_cache',
  '.codegraph',
  '.next',
  '.nuxt',
  'coverage',
  'target',
  'vendor',
  '.cache',
]);

export function detectLanguage(filePath: string): LanguageId | null {
  const ext = path.extname(filePath).toLowerCase();
  return EXTENSION_TO_LANG[ext] ?? null;
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

async function loadIgnoreRules(workspaceRoot: string, extraExcludes: string[]): Promise<Ignore> {
  const ig = ignore();
  for (const name of ['.gitignore', '.codegraphignore']) {
    try {
      const content = await fs.readFile(path.join(workspaceRoot, name), 'utf8');
      ig.add(content);
    } catch {
      // Optional ignore file
    }
  }
  for (const glob of extraExcludes) {
    ig.add(glob.replace(/^\*\*\//, ''));
  }
  return ig;
}

export async function scanWorkspaceFiles(
  workspaceRoot: string,
  options: { maxFiles?: number; excludeGlobs?: string[] } = {}
): Promise<ScannedFile[]> {
  const maxFiles = options.maxFiles ?? 3000;
  const ig = await loadIgnoreRules(workspaceRoot, options.excludeGlobs ?? []);
  const results: ScannedFile[] = [];

  async function walk(currentAbs: string, currentRel: string): Promise<void> {
    if (results.length >= maxFiles) return;
    let entries;
    try {
      entries = await fs.readdir(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      const name = entry.name;
      if (entry.isDirectory() && DEFAULT_IGNORED_DIRS.has(name)) {
        continue;
      }

      const relPath = currentRel ? `${currentRel}/${name}` : name;
      const testPath = entry.isDirectory() ? `${relPath}/` : relPath;
      if (ig.ignores(testPath)) {
        continue;
      }

      const absPath = path.join(currentAbs, name);
      if (entry.isDirectory()) {
        await walk(absPath, relPath);
      } else if (entry.isFile()) {
        const language = detectLanguage(name);
        if (language) {
          results.push({ absPath, relPath, language });
        }
      }
    }
  }

  await walk(workspaceRoot, '');
  return results;
}

import fs from 'node:fs/promises';
import path from 'node:path';
import type { InternalSymbolLink, LanguageId, SymbolDef } from '@codegraph/shared';
import type { RawImport } from './tree-sitter/extractors.js';

export interface CachedFileEntry {
  contentHash: string;
  language: LanguageId;
  loc: number;
  symbols: SymbolDef[];
  internalSymbolLinks?: InternalSymbolLink[];
  imports: RawImport[];
  referencedIdentifiers: Array<[string, number]>;
}

interface CacheFilePayload {
  version: 2;
  entries: Record<string, CachedFileEntry>;
}

export class AnalysisCacheStore {
  private cacheFilePath: string;
  private entries = new Map<string, CachedFileEntry>();
  private dirty = false;

  constructor(cacheDir: string, workspaceHash: string) {
    this.cacheFilePath = path.join(cacheDir, `ir-cache-${workspaceHash}.json`);
  }

  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.cacheFilePath, 'utf8');
      const parsed = JSON.parse(raw) as CacheFilePayload;
      if (parsed.version === 2 && parsed.entries) {
        for (const [k, v] of Object.entries(parsed.entries)) {
          this.entries.set(k, v);
        }
      }
    } catch {
      // Fresh cache
    }
  }

  get(relPath: string, contentHash: string): CachedFileEntry | null {
    const hit = this.entries.get(relPath);
    if (hit && hit.contentHash === contentHash) return hit;
    return null;
  }

  set(relPath: string, entry: CachedFileEntry): void {
    this.entries.set(relPath, entry);
    this.dirty = true;
  }

  delete(relPath: string): void {
    if (this.entries.delete(relPath)) {
      this.dirty = true;
    }
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    try {
      await fs.mkdir(path.dirname(this.cacheFilePath), { recursive: true });
      const payload: CacheFilePayload = {
        version: 2,
        entries: Object.fromEntries(this.entries.entries()),
      };
      await fs.writeFile(this.cacheFilePath, JSON.stringify(payload), 'utf8');
      this.dirty = false;
    } catch {
      // Non-fatal cache write failure
    }
  }
}

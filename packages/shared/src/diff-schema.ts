import type { FileNodeIR, SymbolDef } from './graph-ir.js';

export type DiffStatus = 'added' | 'modified' | 'deleted' | 'unchanged';

export type DiffSource =
  | { kind: 'git-working-tree' }
  | { kind: 'git-staged' }
  | { kind: 'git-ref'; baseRef: string }
  | { kind: 'agent-snapshot'; snapshotId: string };

export interface FileDiffSummary {
  fileId: string;
  status: DiffStatus;
  linesAdded: number;
  linesRemoved: number;
  addedSymbols: string[];
  modifiedSymbols: string[];
  removedSymbols: string[];
  removedSymbolNodes?: SymbolDef[];
  blastRadiusHop?: number; // 1, 2, 3 if unchanged but impacted
}

export interface EdgeDiffSummary {
  edgeId: string;
  source: string;
  target: string;
  status: DiffStatus;
  addedSymbols: string[];
  removedSymbols: string[];
}

export interface GraphDiffResult {
  source: DiffSource;
  computedAt: number;
  files: Record<string, FileDiffSummary>;
  edges: Record<string, EdgeDiffSummary>;
  tombstoneFiles: Record<string, FileNodeIR>;
}

export interface AgentSnapshotMeta {
  id: string;
  label: string;
  createdAt: number;
  fileCount: number;
}

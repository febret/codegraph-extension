export type LanguageId = 'python' | 'javascript' | 'typescript' | 'c' | 'cpp';

export type EdgeProvenance = 'static' | 'lsp';

export type SymbolKind =
  | 'class'
  | 'function'
  | 'method'
  | 'struct'
  | 'interface'
  | 'type'
  | 'variable'
  | 'namespace';

export interface SymbolDef {
  id: string; // "<relPath>::<qualifiedName>"
  name: string;
  kind: SymbolKind;
  exported: boolean;
  startLine: number;
  endLine: number;
}

export interface FileMetrics {
  loc: number;
  symbolCount: number;
  inDegree: number;
  outDegree: number;
}

export interface InternalSymbolLink {
  from: string; // SymbolDef.id
  to: string; // SymbolDef.id
}

export interface FileNodeIR {
  id: string; // Repo-relative POSIX path, e.g. "src/auth/service.ts"
  dirId: string; // Parent directory POSIX path, e.g. "src/auth" ("" for workspace root)
  name: string;
  language: LanguageId;
  contentHash: string;
  metrics: FileMetrics;
  symbols: SymbolDef[];
  internalSymbolLinks?: InternalSymbolLink[];
}

export interface DirectoryNodeIR {
  id: string; // Repo-relative POSIX path, "" for workspace root
  parentId: string | null;
  name: string;
  fileCount: number;
  childDirIds: string[];
  childFileIds: string[];
  aggregatedMetrics: FileMetrics;
}

export interface SymbolRef {
  symbolName: string;
  sourceLine: number;
  targetSymbolId?: string;
  targetLine?: number;
}

export interface DependencyEdgeIR {
  id: string; // "<sourceFileId>-><targetFileId>"
  source: string;
  target: string;
  kind: 'import' | 'include' | 'call' | 'type-only';
  provenance: EdgeProvenance;
  symbols: SymbolRef[];
}

export interface WorkspaceGraphIR {
  version: 1;
  workspaceName: string;
  generatedAt: number;
  directories: Record<string, DirectoryNodeIR>;
  files: Record<string, FileNodeIR>;
  edges: Record<string, DependencyEdgeIR>;
}

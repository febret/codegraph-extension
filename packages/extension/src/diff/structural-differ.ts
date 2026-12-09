import type {
  DiffSource,
  EdgeDiffSummary,
  FileDiffSummary,
  FileNodeIR,
  GraphDiffResult,
  LanguageId,
  SymbolDef,
  WorkspaceGraphIR,
} from '@codegraph/shared';
import type { GitFileChange } from './git-diff-provider.js';

export interface GitFileSymbolDetail {
  baseSymbols?: SymbolDef[];
  baseLoc?: number;
  baseLanguage?: LanguageId;
  baseContent?: string | null;
  currentSymbols?: SymbolDef[];
  currentContent?: string | null;
}

function sliceSymbolBody(lines: string[], sym: SymbolDef): string {
  const start = Math.max(0, sym.startLine - 1);
  const end = Math.min(lines.length, sym.endLine);
  return lines.slice(start, end).join('\n');
}

function computeSymbolDiff(
  oldSymbols: SymbolDef[],
  newSymbols: SymbolDef[],
  oldContent?: string | null,
  newContent?: string | null
): {
  addedSymbols: string[];
  modifiedSymbols: string[];
  removedSymbols: string[];
  removedSymbolNodes: SymbolDef[];
} {
  const oldByName = new Map<string, SymbolDef>();
  for (const s of oldSymbols) {
    if (!oldByName.has(s.name)) oldByName.set(s.name, s);
  }
  const newByName = new Map<string, SymbolDef>();
  for (const s of newSymbols) {
    if (!newByName.has(s.name)) newByName.set(s.name, s);
  }

  const addedSymbols: string[] = [];
  const modifiedSymbols: string[] = [];
  const removedSymbols: string[] = [];
  const removedSymbolNodes: SymbolDef[] = [];

  const oldLines = oldContent != null ? oldContent.split(/\r?\n/) : null;
  const newLines = newContent != null ? newContent.split(/\r?\n/) : null;

  for (const [name, newSym] of newByName.entries()) {
    const oldSym = oldByName.get(name);
    if (!oldSym) {
      addedSymbols.push(name);
    } else if (oldLines && newLines) {
      if (sliceSymbolBody(oldLines, oldSym) !== sliceSymbolBody(newLines, newSym)) {
        modifiedSymbols.push(name);
      }
    } else if (oldSym.endLine - oldSym.startLine !== newSym.endLine - newSym.startLine) {
      modifiedSymbols.push(name);
    }
  }

  for (const [name, oldSym] of oldByName.entries()) {
    if (!newByName.has(name)) {
      removedSymbols.push(name);
      removedSymbolNodes.push(oldSym);
    }
  }

  return { addedSymbols, modifiedSymbols, removedSymbols, removedSymbolNodes };
}

function computeBlastRadius(
  graph: WorkspaceGraphIR,
  changedFileIds: Set<string>,
  maxDepth: number
): Map<string, number> {
  const hops = new Map<string, number>();
  if (maxDepth <= 0) return hops;

  // Build undirected adjacency (both callers and callees)
  const adj = new Map<string, Set<string>>();
  for (const edge of Object.values(graph.edges)) {
    if (!adj.has(edge.source)) adj.set(edge.source, new Set());
    if (!adj.has(edge.target)) adj.set(edge.target, new Set());
    adj.get(edge.source)!.add(edge.target);
    adj.get(edge.target)!.add(edge.source);
  }

  const queue: Array<{ id: string; depth: number }> = [];
  for (const id of changedFileIds) {
    queue.push({ id, depth: 0 });
  }

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;
    const neighbors = adj.get(id);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (changedFileIds.has(next)) continue;
      const existing = hops.get(next);
      if (existing === undefined || existing > depth + 1) {
        hops.set(next, depth + 1);
        queue.push({ id: next, depth: depth + 1 });
      }
    }
  }

  return hops;
}

export function diffGraphs(
  baseline: WorkspaceGraphIR,
  current: WorkspaceGraphIR,
  source: DiffSource,
  blastRadiusDepth: number
): GraphDiffResult {
  const files: Record<string, FileDiffSummary> = {};
  const edges: Record<string, EdgeDiffSummary> = {};
  const tombstoneFiles: Record<string, FileNodeIR> = {};
  const changedFileIds = new Set<string>();

  const allFileIds = new Set([...Object.keys(baseline.files), ...Object.keys(current.files)]);

  for (const fileId of allFileIds) {
    const oldFile = baseline.files[fileId];
    const newFile = current.files[fileId];

    if (!oldFile && newFile) {
      changedFileIds.add(fileId);
      files[fileId] = {
        fileId,
        status: 'added',
        linesAdded: newFile.metrics.loc,
        linesRemoved: 0,
        addedSymbols: newFile.symbols.map((s) => s.name),
        modifiedSymbols: [],
        removedSymbols: [],
      };
    } else if (oldFile && !newFile) {
      changedFileIds.add(fileId);
      tombstoneFiles[fileId] = oldFile;
      files[fileId] = {
        fileId,
        status: 'deleted',
        linesAdded: 0,
        linesRemoved: oldFile.metrics.loc,
        addedSymbols: [],
        modifiedSymbols: [],
        removedSymbols: oldFile.symbols.map((s) => s.name),
        removedSymbolNodes: oldFile.symbols,
      };
    } else if (oldFile && newFile && oldFile.contentHash !== newFile.contentHash) {
      changedFileIds.add(fileId);
      const { addedSymbols, modifiedSymbols, removedSymbols, removedSymbolNodes } =
        computeSymbolDiff(oldFile.symbols, newFile.symbols);
      const deltaLoc = newFile.metrics.loc - oldFile.metrics.loc;

      files[fileId] = {
        fileId,
        status: 'modified',
        linesAdded: Math.max(0, deltaLoc),
        linesRemoved: Math.max(0, -deltaLoc),
        addedSymbols,
        modifiedSymbols,
        removedSymbols,
        removedSymbolNodes,
      };
    }
  }

  // Diff edges
  const allEdgeIds = new Set([...Object.keys(baseline.edges), ...Object.keys(current.edges)]);
  for (const edgeId of allEdgeIds) {
    const oldEdge = baseline.edges[edgeId];
    const newEdge = current.edges[edgeId];

    if (!oldEdge && newEdge) {
      edges[edgeId] = {
        edgeId,
        source: newEdge.source,
        target: newEdge.target,
        status: 'added',
        addedSymbols: newEdge.symbols.map((s) => s.symbolName),
        removedSymbols: [],
      };
    } else if (oldEdge && !newEdge) {
      edges[edgeId] = {
        edgeId,
        source: oldEdge.source,
        target: oldEdge.target,
        status: 'deleted',
        addedSymbols: [],
        removedSymbols: oldEdge.symbols.map((s) => s.symbolName),
      };
    } else if (oldEdge && newEdge) {
      const oldSymSet = new Set(oldEdge.symbols.map((s) => s.symbolName));
      const newSymSet = new Set(newEdge.symbols.map((s) => s.symbolName));
      const addedSymbols = [...newSymSet].filter((s) => !oldSymSet.has(s));
      const removedSymbols = [...oldSymSet].filter((s) => !newSymSet.has(s));
      if (addedSymbols.length > 0 || removedSymbols.length > 0) {
        edges[edgeId] = {
          edgeId,
          source: newEdge.source,
          target: newEdge.target,
          status: 'modified',
          addedSymbols,
          removedSymbols,
        };
      }
    }
  }

  const hops = computeBlastRadius(current, changedFileIds, blastRadiusDepth);
  for (const [fileId, hop] of hops.entries()) {
    if (!files[fileId]) {
      files[fileId] = {
        fileId,
        status: 'unchanged',
        linesAdded: 0,
        linesRemoved: 0,
        addedSymbols: [],
        modifiedSymbols: [],
        removedSymbols: [],
        blastRadiusHop: hop,
      };
    }
  }

  return {
    source,
    computedAt: Date.now(),
    files,
    edges,
    tombstoneFiles,
  };
}

export function diffFromGitChanges(
  current: WorkspaceGraphIR,
  gitChanges: GitFileChange[],
  source: DiffSource,
  blastRadiusDepth: number,
  fileDetails?: Map<string, GitFileSymbolDetail>
): GraphDiffResult {
  const files: Record<string, FileDiffSummary> = {};
  const edges: Record<string, EdgeDiffSummary> = {};
  const tombstoneFiles: Record<string, FileNodeIR> = {};
  const changedFileIds = new Set<string>();

  for (const ch of gitChanges) {
    changedFileIds.add(ch.fileId);
    const detail = fileDetails?.get(ch.fileId);
    const currentFile = current.files[ch.fileId];
    const currentSymbols = detail?.currentSymbols ?? currentFile?.symbols ?? [];
    const baseSymbols = detail?.baseSymbols ?? [];

    let addedSymbols: string[] = [];
    let modifiedSymbols: string[] = [];
    let removedSymbols: string[] = [];
    let removedSymbolNodes: SymbolDef[] | undefined;

    if (ch.status === 'added') {
      addedSymbols = currentSymbols.map((s) => s.name);
    } else if (ch.status === 'deleted') {
      removedSymbols = baseSymbols.map((s) => s.name);
      removedSymbolNodes = baseSymbols;
    } else if (ch.status === 'modified') {
      const symDiff = computeSymbolDiff(
        baseSymbols,
        currentSymbols,
        detail?.baseContent,
        detail?.currentContent
      );
      addedSymbols = symDiff.addedSymbols;
      modifiedSymbols = symDiff.modifiedSymbols;
      removedSymbols = symDiff.removedSymbols;
      removedSymbolNodes = symDiff.removedSymbolNodes;
    }

    files[ch.fileId] = {
      fileId: ch.fileId,
      status: ch.status,
      linesAdded: ch.linesAdded,
      linesRemoved: ch.linesRemoved,
      addedSymbols,
      modifiedSymbols,
      removedSymbols,
      removedSymbolNodes,
    };

    if (ch.status === 'deleted' && !current.files[ch.fileId]) {
      const parts = ch.fileId.split('/');
      const name = parts[parts.length - 1] ?? ch.fileId;
      const dirId = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      const loc = detail?.baseLoc ?? Math.max(1, ch.linesRemoved);
      tombstoneFiles[ch.fileId] = {
        id: ch.fileId,
        dirId,
        name,
        language: detail?.baseLanguage ?? 'typescript',
        contentHash: 'deleted',
        metrics: {
          loc,
          symbolCount: baseSymbols.length,
          inDegree: 0,
          outDegree: 0,
        },
        symbols: baseSymbols,
      };
    }
  }

  // Highlight edges touching added or modified files
  for (const edge of Object.values(current.edges)) {
    const srcStatus = files[edge.source]?.status;
    const tgtStatus = files[edge.target]?.status;
    if (srcStatus === 'added' || tgtStatus === 'added') {
      edges[edge.id] = {
        edgeId: edge.id,
        source: edge.source,
        target: edge.target,
        status: 'added',
        addedSymbols: edge.symbols.map((s) => s.symbolName),
        removedSymbols: [],
      };
    } else if (srcStatus === 'modified' || tgtStatus === 'modified') {
      edges[edge.id] = {
        edgeId: edge.id,
        source: edge.source,
        target: edge.target,
        status: 'modified',
        addedSymbols: [],
        removedSymbols: [],
      };
    }
  }

  const hops = computeBlastRadius(current, changedFileIds, blastRadiusDepth);
  for (const [fileId, hop] of hops.entries()) {
    if (!files[fileId]) {
      files[fileId] = {
        fileId,
        status: 'unchanged',
        linesAdded: 0,
        linesRemoved: 0,
        addedSymbols: [],
        modifiedSymbols: [],
        removedSymbols: [],
        blastRadiusHop: hop,
      };
    }
  }

  return {
    source,
    computedAt: Date.now(),
    files,
    edges,
    tombstoneFiles,
  };
}

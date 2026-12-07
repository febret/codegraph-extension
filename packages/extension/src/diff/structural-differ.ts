import type {
  DiffSource,
  EdgeDiffSummary,
  FileDiffSummary,
  FileNodeIR,
  GraphDiffResult,
  WorkspaceGraphIR,
} from '@codegraph/shared';
import type { GitFileChange } from './git-diff-provider.js';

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
      };
    } else if (oldFile && newFile && oldFile.contentHash !== newFile.contentHash) {
      changedFileIds.add(fileId);
      const oldSyms = new Set(oldFile.symbols.map((s) => s.name));
      const newSyms = new Set(newFile.symbols.map((s) => s.name));
      const addedSymbols = [...newSyms].filter((s) => !oldSyms.has(s));
      const removedSymbols = [...oldSyms].filter((s) => !newSyms.has(s));
      const deltaLoc = newFile.metrics.loc - oldFile.metrics.loc;

      files[fileId] = {
        fileId,
        status: 'modified',
        linesAdded: Math.max(0, deltaLoc),
        linesRemoved: Math.max(0, -deltaLoc),
        addedSymbols,
        modifiedSymbols: [],
        removedSymbols,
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
  blastRadiusDepth: number
): GraphDiffResult {
  const files: Record<string, FileDiffSummary> = {};
  const edges: Record<string, EdgeDiffSummary> = {};
  const tombstoneFiles: Record<string, FileNodeIR> = {};
  const changedFileIds = new Set<string>();

  for (const ch of gitChanges) {
    changedFileIds.add(ch.fileId);
    files[ch.fileId] = {
      fileId: ch.fileId,
      status: ch.status,
      linesAdded: ch.linesAdded,
      linesRemoved: ch.linesRemoved,
      addedSymbols: [],
      modifiedSymbols: [],
      removedSymbols: [],
    };

    if (ch.status === 'deleted' && !current.files[ch.fileId]) {
      const parts = ch.fileId.split('/');
      const name = parts[parts.length - 1] ?? ch.fileId;
      const dirId = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      tombstoneFiles[ch.fileId] = {
        id: ch.fileId,
        dirId,
        name,
        language: 'typescript',
        contentHash: 'deleted',
        metrics: { loc: ch.linesRemoved, symbolCount: 0, inDegree: 0, outDegree: 0 },
        symbols: [],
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

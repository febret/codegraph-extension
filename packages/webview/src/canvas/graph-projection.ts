import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type {
  CodeGraphViewFile,
  FileNodeIR,
  GraphDiffResult,
  WireTie,
  WorkspaceGraphIR,
} from '@codegraph/shared';
import {
  isDirHidden,
  isFileHidden,
  type ComponentGroup,
  type ComponentGroupingResult,
  type NodeComponentPin,
} from './component-grouping';
import {
  computeProportionalDirSize,
  computeProportionalFileSize,
  getDirMetricValue,
  getFileMetricValue,
} from './sizing';
import {
  computeClosestSideAnchors,
  slashCrossesBezier,
  type Point2D,
} from './wire-geometry';
import { scopeToKey, type GraphScope } from '../store/canvas-store';

export interface ExternalArrowItem {
  fileId: string;
  fileName: string;
  symbols: string[];
}

export interface ProjectedGraph {
  nodes: Node[];
  edges: Edge[];
  edgeEndpoints: Map<string, { source: Point2D; target: Point2D }>;
  internalCount: number;
  externalInCount: number;
  externalOutCount: number;
}

function matchesSearch(query: string, file: FileNodeIR): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (q.startsWith('name:')) return file.name.toLowerCase().includes(q.slice(5).trim());
  if (q.startsWith('path:')) return file.id.toLowerCase().includes(q.slice(5).trim());
  if (q.startsWith('sym:')) {
    const symQ = q.slice(4).trim();
    return file.symbols.some((s) => s.name.toLowerCase().includes(symQ));
  }
  return (
    file.id.toLowerCase().includes(q) ||
    file.symbols.some((s) => s.name.toLowerCase().includes(q))
  );
}

function positionKey(scopeKey: string, nodeId: string): string {
  return scopeKey === 'root' ? nodeId : `${scopeKey}::${nodeId}`;
}

/**
 * Pure projection from WorkspaceGraphIR + active GraphScope (Root, Directory Expanded View,
 * or Component Group Expanded View) into React Flow nodes & edges.
 * - Globally excludes hidden nodes (files, directories, component groups) and all their edges.
 * - In expanded views, attaches external inbound/outbound connections as simple arrow stubs on each internal node.
 */
export function projectGraphForScope(params: {
  graph: WorkspaceGraphIR;
  view: CodeGraphViewFile;
  scope: GraphScope;
  componentGrouping: ComponentGroupingResult;
  diffResult: GraphDiffResult | null;
  diffOnlyFilter: boolean;
  searchQuery: string;
  lod: 1 | 2 | 3;
  hoveredGroupId: string | null;
  slashFlow: { start: Point2D; end: Point2D } | null;
}): ProjectedGraph {
  const {
    graph,
    view,
    scope,
    componentGrouping,
    diffResult,
    diffOnlyFilter,
    searchQuery,
    lod,
    hoveredGroupId,
    slashFlow,
  } = params;

  const scopeKey = scopeToKey(scope);
  const mutedSet = new Set(view.mutedEdges);
  const hiddenSet = new Set(view.hiddenNodes ?? []);
  const visibleNodes: Node[] = [];
  const visibleIds = new Set<string>();
  const nodeGeometry = new Map<string, { x: number; y: number; width: number; height: number }>();

  const isGloballyHiddenFile = (f: FileNodeIR): boolean =>
    isFileHidden(f.id, f.dirId, hiddenSet) ||
    componentGrouping.hiddenComponentMemberFiles.has(f.id);

  // Build visible file map (excluding hidden files, files in hidden dirs, and hidden component members)
  const allFiles: Record<string, FileNodeIR> = {};
  for (const [id, f] of Object.entries(graph.files)) {
    if (!isGloballyHiddenFile(f)) allFiles[id] = f;
  }
  if (diffResult) {
    for (const [id, f] of Object.entries(diffResult.tombstoneFiles)) {
      if (!isGloballyHiddenFile(f)) allFiles[id] = f;
    }
  }

  const isFileIncludedInDiff = (fileId: string): boolean => {
    if (!diffOnlyFilter || !diffResult) return true;
    return Boolean(diffResult.files[fileId]);
  };

  // Files that belong to the active scope (used to decide which component groups are relevant)
  const scopeFileIds = new Set<string>();
  if (scope.kind === 'root') {
    for (const id of Object.keys(allFiles)) scopeFileIds.add(id);
  } else if (scope.kind === 'directory') {
    for (const f of Object.values(allFiles)) {
      if (f.dirId === scope.dirId || f.dirId.startsWith(`${scope.dirId}/`)) scopeFileIds.add(f.id);
    }
  } else {
    const group = componentGrouping.groups.find((g) => g.id === scope.groupId);
    for (const id of group?.memberFileIds ?? []) {
      if (allFiles[id]) scopeFileIds.add(id);
    }
  }

  /**
   * Component groups rendered as their own nodes in this view.
   * Root shows every group; expanded directory views only show groups that actually touch
   * the directory (a member inside it, or a consumer inside it).
   */
  const visibleGroupIds = new Set<string>();
  for (const group of componentGrouping.groups) {
    if (hiddenSet.has(group.id)) continue;
    if (scope.kind === 'root') {
      visibleGroupIds.add(group.id);
    } else if (scope.kind === 'directory') {
      const touchesScope =
        group.memberFileIds.some((id) => scopeFileIds.has(id)) ||
        group.consumerFileIds.some((id) => scopeFileIds.has(id));
      if (touchesScope) visibleGroupIds.add(group.id);
    }
  }

  const excludedByGroup = (fileId: string): boolean => {
    const groupId = componentGrouping.fileToGroupId.get(fileId);
    return groupId ? visibleGroupIds.has(groupId) : false;
  };

  const getSavedPos = (nodeId: string, fallback: Point2D): { pos: Point2D; pinned?: boolean } => {
    const saved =
      view.nodes[positionKey(scopeKey, nodeId)] ??
      (scopeKey === 'root' ? view.nodes[nodeId] : undefined);
    return {
      pos: saved ? { x: saved.x, y: saved.y } : fallback,
      pinned: saved?.pinned,
    };
  };

  const collectDirFiles = (dirId: string, excludeFile: (fileId: string) => boolean): FileNodeIR[] => {
    const res: FileNodeIR[] = [];
    for (const f of Object.values(allFiles)) {
      if (excludeFile(f.id)) continue;
      if (dirId === '' || f.dirId === dirId || f.dirId.startsWith(`${dirId}/`)) {
        res.push(f);
      }
    }
    return res;
  };

  const collectDirPins = (filesInDir: FileNodeIR[]): NodeComponentPin[] => {
    const merged = new Map<string, NodeComponentPin>();
    for (const f of filesInDir) {
      const pins = componentGrouping.pinsByConsumer.get(f.id);
      if (!pins) continue;
      for (const p of pins) {
        const existing = merged.get(p.groupId);
        if (existing) {
          for (const s of p.symbols) {
            if (existing.symbols.length < 10 && !existing.symbols.includes(s)) {
              existing.symbols.push(s);
            }
          }
        } else {
          merged.set(p.groupId, {
            ...p,
            symbols: [...p.symbols],
            targetFileIds: [...p.targetFileIds],
          });
        }
      }
    }
    return [...merged.values()];
  };

  const internalFileOwner = new Map<string, string>();
  let internalCount = 0;

  /** Adds a component group node; returns the horizontal advance for the fallback band. */
  const pushComponentGroupNode = (group: ComponentGroup, fallbackX: number, fallbackY: number): number => {
    const memberFiles = group.memberFileIds
      .map((fid) => allFiles[fid])
      .filter((f): f is FileNodeIR => Boolean(f));
    if (memberFiles.length === 0) return 0;

    const { width, height } = computeProportionalDirSize(Math.max(60, group.totalLoc));
    const clampedW = Math.min(340, Math.max(210, width));
    const clampedH = Math.min(180, Math.max(108, Math.round(height * 0.72)));
    const { pos } = getSavedPos(group.id, { x: fallbackX, y: fallbackY });

    visibleIds.add(group.id);
    nodeGeometry.set(group.id, { x: pos.x, y: pos.y, width: clampedW, height: clampedH });
    visibleNodes.push({
      id: group.id,
      type: 'componentGroup',
      position: pos,
      data: { group, memberFiles, width: clampedW, height: clampedH },
    });
    for (const mf of memberFiles) internalFileOwner.set(mf.id, group.id);
    internalCount++;
    return clampedW + 32;
  };

  if (scope.kind === 'root') {
    // 1. Shared Component Groups band at top
    let compX = 0;
    for (const group of componentGrouping.groups) {
      if (!visibleGroupIds.has(group.id)) continue;
      compX += pushComponentGroupNode(group, compX, -240);
    }

    // 2. Top-level directories + root-level files
    const rootDir = graph.directories[''];
    if (rootDir) {
      for (const childDirId of rootDir.childDirIds) {
        if (isDirHidden(childDirId, hiddenSet)) continue;
        const dir = graph.directories[childDirId];
        if (!dir) continue;
        const descFiles = collectDirFiles(childDirId, excludedByGroup);
        if (descFiles.length === 0) continue;
        if (diffOnlyFilter && diffResult && !descFiles.some((f) => Boolean(diffResult.files[f.id]))) {
          continue;
        }
        const totalLoc = descFiles.reduce((acc, f) => acc + f.metrics.loc, 0);
        const { width, height, ratio, capped } = computeProportionalDirSize(totalLoc);
        const nodeId = `dir:${childDirId}`;
        const { pos, pinned } = getSavedPos(nodeId, { x: 0, y: 0 });

        let diffStatus: 'added' | 'modified' | 'deleted' | undefined;
        if (diffResult) {
          for (const f of descFiles) {
            const fd = diffResult.files[f.id];
            if (!fd) continue;
            if (fd.status === 'modified') diffStatus = 'modified';
            else if (fd.status === 'added' && !diffStatus) diffStatus = 'added';
            else if (fd.status === 'deleted' && !diffStatus) diffStatus = 'deleted';
          }
        }

        visibleIds.add(nodeId);
        nodeGeometry.set(nodeId, { x: pos.x, y: pos.y, width, height });
        visibleNodes.push({
          id: nodeId,
          type: 'directory',
          position: pos,
          data: {
            dir,
            descendantFiles: descFiles,
            sizeMetric: view.sizeMetric,
            metricValue: getDirMetricValue(dir, view.sizeMetric),
            sizeRatio: ratio,
            width,
            height,
            capped,
            pinned,
            diffStatus,
            componentPins: collectDirPins(descFiles),
          },
        });
        for (const f of descFiles) internalFileOwner.set(f.id, nodeId);
        internalCount++;
      }

      for (const childFileId of rootDir.childFileIds) {
        if (componentGrouping.fileToGroupId.has(childFileId)) continue;
        const file = allFiles[childFileId];
        if (!file || !isFileIncludedInDiff(file.id)) continue;
        const fdiff = diffResult?.files[file.id];
        const metricVal = getFileMetricValue(file, view.sizeMetric, fdiff);
        const { width, height, ratio, capped } = computeProportionalFileSize(
          file.metrics.loc,
          view.sizeMetric,
          metricVal
        );
        const { pos, pinned } = getSavedPos(file.id, { x: 0, y: 0 });
        const dimmed = searchQuery.trim().length > 0 && !matchesSearch(searchQuery, file);

        visibleIds.add(file.id);
        nodeGeometry.set(file.id, { x: pos.x, y: pos.y, width, height });
        visibleNodes.push({
          id: file.id,
          type: 'file',
          position: pos,
          data: {
            file,
            lod,
            sizeMetric: view.sizeMetric,
            sizeRatio: ratio,
            width,
            height,
            capped,
            pinned,
            dimmed,
            diff: fdiff,
            componentPins: componentGrouping.pinsByConsumer.get(file.id) ?? [],
          },
        });
        internalFileOwner.set(file.id, file.id);
        internalCount++;
      }
    }
  } else if (scope.kind === 'directory') {
    const dir = graph.directories[scope.dirId];
    if (dir && !isDirHidden(scope.dirId, hiddenSet)) {
      // Components that touch this directory are rendered as their own nodes (like the root view)
      let compX = 0;
      for (const group of componentGrouping.groups) {
        if (!visibleGroupIds.has(group.id)) continue;
        compX += pushComponentGroupNode(group, compX, -240);
      }

      for (const childDirId of dir.childDirIds) {
        if (isDirHidden(childDirId, hiddenSet)) continue;
        const childDir = graph.directories[childDirId];
        if (!childDir) continue;
        const descFiles = collectDirFiles(childDirId, excludedByGroup);
        if (descFiles.length === 0) continue;
        const totalLoc = descFiles.reduce((acc, f) => acc + f.metrics.loc, 0);
        const { width, height, ratio, capped } = computeProportionalDirSize(totalLoc);
        const nodeId = `dir:${childDirId}`;
        const { pos, pinned } = getSavedPos(nodeId, { x: 0, y: 0 });

        visibleIds.add(nodeId);
        nodeGeometry.set(nodeId, { x: pos.x, y: pos.y, width, height });
        visibleNodes.push({
          id: nodeId,
          type: 'directory',
          position: pos,
          data: {
            dir: childDir,
            descendantFiles: descFiles,
            sizeMetric: view.sizeMetric,
            metricValue: getDirMetricValue(childDir, view.sizeMetric),
            sizeRatio: ratio,
            width,
            height,
            capped,
            pinned,
          },
        });
        for (const f of descFiles) internalFileOwner.set(f.id, nodeId);
        internalCount++;
      }

      for (const childFileId of dir.childFileIds) {
        if (excludedByGroup(childFileId)) continue;
        const file = allFiles[childFileId];
        if (!file || !isFileIncludedInDiff(file.id)) continue;
        const fdiff = diffResult?.files[file.id];
        const metricVal = getFileMetricValue(file, view.sizeMetric, fdiff);
        const { width, height, ratio, capped } = computeProportionalFileSize(
          file.metrics.loc,
          view.sizeMetric,
          metricVal
        );
        const { pos, pinned } = getSavedPos(file.id, { x: 0, y: 0 });
        const dimmed = searchQuery.trim().length > 0 && !matchesSearch(searchQuery, file);

        visibleIds.add(file.id);
        nodeGeometry.set(file.id, { x: pos.x, y: pos.y, width, height });
        visibleNodes.push({
          id: file.id,
          type: 'file',
          position: pos,
          data: {
            file,
            lod,
            sizeMetric: view.sizeMetric,
            sizeRatio: ratio,
            width,
            height,
            capped,
            pinned,
            dimmed,
            diff: fdiff,
          },
        });
        internalFileOwner.set(file.id, file.id);
        internalCount++;
      }
    }
  } else if (scope.kind === 'component') {
    const group = componentGrouping.groups.find((g) => g.id === scope.groupId);
    if (group && !hiddenSet.has(group.id)) {
      for (const memberId of group.memberFileIds) {
        const file = allFiles[memberId];
        if (!file) continue;
        const fdiff = diffResult?.files[file.id];
        const metricVal = getFileMetricValue(file, view.sizeMetric, fdiff);
        const { width, height, ratio, capped } = computeProportionalFileSize(
          file.metrics.loc,
          view.sizeMetric,
          metricVal
        );
        const { pos, pinned } = getSavedPos(file.id, { x: 0, y: 0 });
        const dimmed = searchQuery.trim().length > 0 && !matchesSearch(searchQuery, file);

        visibleIds.add(file.id);
        nodeGeometry.set(file.id, { x: pos.x, y: pos.y, width, height });
        visibleNodes.push({
          id: file.id,
          type: 'file',
          position: pos,
          data: {
            file,
            lod,
            sizeMetric: view.sizeMetric,
            sizeRatio: ratio,
            width,
            height,
            capped,
            pinned,
            dimmed,
            diff: fdiff,
          },
        });
        internalFileOwner.set(file.id, file.id);
        internalCount++;
      }
    }
  }

  // External incoming / outgoing arrow summaries per internal node (used in expanded views)
  const extInByNode = new Map<string, ExternalArrowItem[]>();
  const extOutByNode = new Map<string, ExternalArrowItem[]>();
  const uniqueExtIn = new Set<string>();
  const uniqueExtOut = new Set<string>();

  const aggEdges = new Map<
    string,
    {
      id: string;
      source: string;
      target: string;
      weight: number;
      symbols: string[];
      provenance: 'static' | 'lsp';
      diffStatus?: 'added' | 'modified' | 'deleted';
      isHoverTrace?: boolean;
      traceColor?: string;
    }
  >();

  const groupColorById = new Map(componentGrouping.groups.map((g) => [g.id, g.color]));

  const addAggEdge = (
    key: string,
    source: string,
    target: string,
    symbols: string[],
    provenance: 'static' | 'lsp',
    diffStatus?: 'added' | 'modified' | 'deleted',
    extra?: { isHoverTrace?: boolean; traceColor?: string }
  ) => {
    const existing = aggEdges.get(key);
    if (existing) {
      existing.weight += Math.max(1, symbols.length);
      for (const s of symbols) {
        if (existing.symbols.length < 12 && !existing.symbols.includes(s)) {
          existing.symbols.push(s);
        }
      }
      if (provenance === 'lsp') existing.provenance = 'lsp';
      if (diffStatus === 'added') existing.diffStatus = 'added';
      else if (diffStatus === 'modified' && !existing.diffStatus) existing.diffStatus = 'modified';
    } else {
      aggEdges.set(key, {
        id: key,
        source,
        target,
        weight: Math.max(1, symbols.length),
        symbols: symbols.slice(0, 12),
        provenance,
        diffStatus,
        ...extra,
      });
    }
  };

  for (const edge of Object.values(graph.edges)) {
    if (mutedSet.has(edge.id)) continue;
    // Both endpoints must be non-hidden!
    const srcFile = allFiles[edge.source];
    const tgtFile = allFiles[edge.target];
    if (!srcFile || !tgtFile) continue;

    const srcOwner = internalFileOwner.get(edge.source);
    const tgtOwner = internalFileOwner.get(edge.target);
    const symNames = edge.symbols.map((s) => s.symbolName);
    const ediff = diffResult?.edges[edge.id];
    const diffStatus = ediff?.status === 'unchanged' ? undefined : ediff?.status;

    if (scope.kind === 'root') {
      if (!srcOwner || !tgtOwner || srcOwner === tgtOwner) continue;
      const isPinnedEdge = componentGrouping.pinnedEdgeIds.has(edge.id);
      const targetGroupId = componentGrouping.fileToGroupId.get(edge.target);
      if (isPinnedEdge && hoveredGroupId !== targetGroupId) continue;

      const isDirect = srcOwner === edge.source && tgtOwner === edge.target;
      const key = isDirect ? edge.id : `${srcOwner}=>${tgtOwner}`;
      addAggEdge(key, srcOwner, tgtOwner, symNames, edge.provenance, diffStatus, {
        isHoverTrace: isPinnedEdge && hoveredGroupId === targetGroupId,
        traceColor: targetGroupId ? groupColorById.get(targetGroupId) : undefined,
      });
    } else {
      if (srcOwner && tgtOwner) {
        if (srcOwner === tgtOwner) continue;
        const key =
          srcOwner === edge.source && tgtOwner === edge.target
            ? edge.id
            : `${srcOwner}=>${tgtOwner}`;
        addAggEdge(key, srcOwner, tgtOwner, symNames, edge.provenance, diffStatus);
      } else if (!srcOwner && tgtOwner) {
        // Attach simple incoming external arrow to target node
        uniqueExtIn.add(edge.source);
        const list = extInByNode.get(tgtOwner) ?? [];
        const existing = list.find((item) => item.fileId === edge.source);
        if (existing) {
          for (const s of symNames) {
            if (!existing.symbols.includes(s)) existing.symbols.push(s);
          }
        } else {
          list.push({ fileId: edge.source, fileName: srcFile.name, symbols: [...symNames] });
        }
        extInByNode.set(tgtOwner, list);
      } else if (srcOwner && !tgtOwner) {
        // Attach simple outgoing external arrow to source node
        uniqueExtOut.add(edge.target);
        const list = extOutByNode.get(srcOwner) ?? [];
        const existing = list.find((item) => item.fileId === edge.target);
        if (existing) {
          for (const s of symNames) {
            if (!existing.symbols.includes(s)) existing.symbols.push(s);
          }
        } else {
          list.push({ fileId: edge.target, fileName: tgtFile.name, symbols: [...symNames] });
        }
        extOutByNode.set(srcOwner, list);
      }
    }
  }

  // Attach computed externalIn / externalOut arrows onto each internal node's data
  if (scope.kind !== 'root') {
    for (const node of visibleNodes) {
      if (node.type === 'file' || node.type === 'directory' || node.type === 'componentGroup') {
        const extIn = extInByNode.get(node.id);
        const extOut = extOutByNode.get(node.id);
        if (extIn || extOut) {
          node.data = {
            ...node.data,
            externalIn: extIn ?? [],
            externalOut: extOut ?? [],
          };
        }
      }
    }
  }

  // Overlay items (Custom Groups, Notes, Wire Ties)
  if (scope.kind === 'root') {
    for (const group of view.customGroups) {
      visibleNodes.unshift({
        id: group.id,
        type: 'customGroup',
        position: { x: group.x, y: group.y },
        style: { width: group.width, height: group.height, zIndex: -1 },
        data: { group },
      });
    }
    for (const note of view.notes) {
      visibleNodes.push({
        id: note.id,
        type: 'note',
        position: { x: note.x, y: note.y },
        data: { note },
      });
    }
  }

  const tiesByEdge = new Map<string, WireTie[]>();
  const activeEdgeIds = new Set(aggEdges.keys());
  for (const ve of view.virtualEdges) {
    if (visibleIds.has(ve.source) && visibleIds.has(ve.target)) activeEdgeIds.add(ve.id);
  }

  for (const tie of view.wireTies ?? []) {
    const matching = tie.edgeIds.filter((eid) => activeEdgeIds.has(eid));
    if (matching.length === 0) continue;
    for (const eid of matching) {
      const list = tiesByEdge.get(eid) ?? [];
      list.push(tie);
      tiesByEdge.set(eid, list);
    }
    visibleNodes.push({
      id: tie.id,
      type: 'wireTie',
      position: { x: tie.x - 16, y: tie.y - 16 },
      data: { tie },
      draggable: true,
      selectable: true,
    });
  }

  // Build final React Flow edges
  const visibleEdges: Edge[] = [];
  const edgeEndpoints = new Map<string, { source: Point2D; target: Point2D }>();

  for (const ae of aggEdges.values()) {
    const srcBox = nodeGeometry.get(ae.source);
    const tgtBox = nodeGeometry.get(ae.target);
    const edgeWaypoints = view.edgeWaypoints?.[ae.id] ?? [];
    const edgeTies = tiesByEdge.get(ae.id) ?? [];

    const anchors =
      srcBox && tgtBox
        ? computeClosestSideAnchors(
            srcBox,
            tgtBox,
            edgeWaypoints[0] ?? (edgeTies[0] ? { x: edgeTies[0].x, y: edgeTies[0].y } : undefined),
            edgeWaypoints[edgeWaypoints.length - 1] ??
              (edgeTies[edgeTies.length - 1]
                ? { x: edgeTies[edgeTies.length - 1].x, y: edgeTies[edgeTies.length - 1].y }
                : undefined)
          )
        : {
            source: { x: 0, y: 0, tx: 1, ty: 0, side: 'right' as const },
            target: { x: 0, y: 0, tx: -1, ty: 0, side: 'left' as const },
          };

    edgeEndpoints.set(ae.id, { source: anchors.source, target: anchors.target });

    const strokeWidth = ae.isHoverTrace
      ? 2.4
      : Math.min(4.5, 1.3 + Math.log2(1 + ae.weight) * 0.75);

    let stroke = ae.isHoverTrace
      ? (ae.traceColor ?? 'var(--cg-accent)')
      : ae.provenance === 'lsp'
        ? 'var(--cg-accent)'
        : 'var(--cg-text-muted)';

    let strokeDasharray: string | undefined = ae.isHoverTrace ? '5 4' : undefined;

    if (ae.diffStatus === 'added') stroke = 'var(--cg-added)';
    else if (ae.diffStatus === 'modified') stroke = 'var(--cg-modified)';
    else if (ae.diffStatus === 'deleted') {
      stroke = 'var(--cg-deleted)';
      strokeDasharray = '6 4';
    }

    const labelText =
      ae.symbols.length > 0 && lod >= 2
        ? ae.symbols.slice(0, 2).join(', ') + (ae.symbols.length > 2 ? ` +${ae.symbols.length - 2}` : '')
        : ae.weight > 1
          ? `${ae.weight}`
          : undefined;

    const isSlashHit =
      slashFlow !== null &&
      slashCrossesBezier(
        slashFlow.start,
        slashFlow.end,
        anchors.source,
        anchors.target,
        edgeTies,
        ae.id,
        edgeWaypoints
      );

    visibleEdges.push({
      id: ae.id,
      type: 'bundled',
      source: ae.source,
      target: ae.target,
      animated: ae.diffStatus === 'added' || ae.isHoverTrace,
      style: {
        stroke,
        strokeWidth,
        strokeDasharray,
        opacity: ae.isHoverTrace ? 0.95 : 0.78,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 13, height: 13 },
      data: {
        ties: edgeTies,
        labelText,
        isSlashHit,
      },
    });
  }

  for (const ve of view.virtualEdges) {
    if (!visibleIds.has(ve.source) || !visibleIds.has(ve.target)) continue;
    const srcBox = nodeGeometry.get(ve.source);
    const tgtBox = nodeGeometry.get(ve.target);
    if (srcBox && tgtBox) {
      edgeEndpoints.set(ve.id, {
        source: { x: srcBox.x + srcBox.width, y: srcBox.y + srcBox.height / 2 },
        target: { x: tgtBox.x, y: tgtBox.y + tgtBox.height / 2 },
      });
    }
    visibleEdges.push({
      id: ve.id,
      type: 'bundled',
      source: ve.source,
      target: ve.target,
      style: {
        stroke: ve.color ?? '#c084fc',
        strokeWidth: 2,
        strokeDasharray: ve.style === 'solid' ? undefined : ve.style === 'dotted' ? '2 4' : '7 4',
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: ve.color ?? '#c084fc' },
      data: {
        ties: tiesByEdge.get(ve.id) ?? [],
        labelText: ve.label,
      },
    });
  }

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    edgeEndpoints,
    internalCount,
    externalInCount: uniqueExtIn.size,
    externalOutCount: uniqueExtOut.size,
  };
}

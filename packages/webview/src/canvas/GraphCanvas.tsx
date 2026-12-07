import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Connection,
  type Node,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import ELK from 'elkjs/lib/elk.bundled.js';
import { useShallow } from 'zustand/react/shallow';
import type { WireTie } from '@codegraph/shared';
import { scopeToKey, useCanvasStore, type GraphScope } from '../store/canvas-store';
import { DirectoryNode } from './nodes/DirectoryNode';
import { FileNode } from './nodes/FileNode';
import { ComponentGroupNode } from './nodes/ComponentGroupNode';
import { WireTieNode } from './nodes/WireTieNode';
import { CustomGroupNode, NoteNode } from './nodes/OverlayNodes';
import { BundledWireEdge } from './edges/BundledWireEdge';
import { computeComponentGroups } from './component-grouping';
import { projectGraphForScope } from './graph-projection';
import { slashCrossesBezier, type Point2D } from './wire-geometry';
import type { LayoutRequest, LayoutResponse } from '../workers/layout.worker';
import { Toolbar } from '../ui/Toolbar';
import { BreadcrumbBar } from '../ui/BreadcrumbBar';
import { InspectorPanel } from '../ui/InspectorPanel';
import { SettingsModal } from '../ui/SettingsModal';
import { postToHost } from '../bridge/vscode-api';

const nodeTypes = {
  directory: DirectoryNode,
  file: FileNode,
  componentGroup: ComponentGroupNode,
  wireTie: WireTieNode,
  customGroup: CustomGroupNode,
  note: NoteNode,
};

const edgeTypes = {
  bundled: BundledWireEdge,
};

/**
 * Isolated leaf component subscribed to React Flow's viewport so pan/zoom
 * updates the zoom percentage WITHOUT re-rendering GraphCanvas or Toolbar.
 */
const LodStatusPill: React.FC = React.memo(() => {
  const { zoom } = useViewport();
  const lod = useCanvasStore((s) => s.lod);
  return (
    <div className="cg-lod-pill">
      Zoom {Math.round(zoom * 100)}% ·{' '}
      {lod === 1 ? 'Macro Treemap' : lod === 2 ? 'Symbol Boxes' : 'Detailed Symbol Map'} · Hold{' '}
      <strong>Z</strong> + drag across wires to zip-tie
    </div>
  );
});
LodStatusPill.displayName = 'LodStatusPill';

/**
 * Syncs React Flow's live zoom level to a CSS custom property (--cg-zoom) on the canvas
 * wrapper so node title and symbol fonts clamp at a maximum rendered screen size without
 * triggering React re-renders of nodes or edges.
 */
const ZoomCssSync: React.FC<{ containerRef: React.RefObject<HTMLDivElement | null> }> = React.memo(
  ({ containerRef }) => {
    const { zoom } = useViewport();
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const z = Math.max(0.1, zoom);
      el.style.setProperty('--cg-zoom', String(z));
      el.style.setProperty('--cg-cap', String(Math.min(1, 1 / z)));
    }, [zoom, containerRef]);
    return null;
  }
);
ZoomCssSync.displayName = 'ZoomCssSync';

const GraphCanvasInner: React.FC = () => {
  const { fitView, setViewport, screenToFlowPosition } = useReactFlow();

  // Granular Zustand subscriptions (no raw zoom, no toast, no selection churn)
  const {
    graph,
    view,
    scopeStack,
    pendingFocusFileId,
    diffResult,
    diffOnlyFilter,
    searchQuery,
    lod,
    hoveredGroupId,
    tieMode,
  } = useCanvasStore(
    useShallow((s) => ({
      graph: s.graph,
      view: s.view,
      scopeStack: s.scopeStack,
      pendingFocusFileId: s.pendingFocusFileId,
      diffResult: s.diffResult,
      diffOnlyFilter: s.diffOnlyFilter,
      searchQuery: s.searchQuery,
      lod: s.lod,
      hoveredGroupId: s.hoveredGroupId,
      tieMode: s.tieMode,
    }))
  );

  const setLodFromZoom = useCanvasStore((s) => s.setLodFromZoom);
  const setSelection = useCanvasStore((s) => s.setSelection);
  const setScopeStack = useCanvasStore((s) => s.setScopeStack);
  const requestFocusFile = useCanvasStore((s) => s.requestFocusFile);
  const setNodePositions = useCanvasStore((s) => s.setNodePositions);
  const visual = view.visual;
  const addVirtualEdge = useCanvasStore((s) => s.addVirtualEdge);
  const addWireTie = useCanvasStore((s) => s.addWireTie);
  const addWireTiesBatch = useCanvasStore((s) => s.addWireTiesBatch);
  const moveWireTie = useCanvasStore((s) => s.moveWireTie);
  const setTieMode = useCanvasStore((s) => s.setTieMode);
  const showToast = useCanvasStore((s) => s.showToast);

  const activeScope = scopeStack[scopeStack.length - 1];
  const activeScopeKey = scopeToKey(activeScope);

  const workerRef = useRef<Worker | null>(null);
  const elkFallbackRef = useRef<InstanceType<typeof ELK> | null>(null);
  const reqIdRef = useRef(0);
  const lastLayoutKeyRef = useRef('');
  const pendingFitRef = useRef(false);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const rafTieRef = useRef<number | null>(null);

  const [zKeyHeld, setZKeyHeld] = useState(false);
  const [slashScreen, setSlashScreen] = useState<{ start: Point2D; end: Point2D } | null>(null);
  const [slashFlow, setSlashFlow] = useState<{ start: Point2D; end: Point2D } | null>(null);
  const slashActive = tieMode || zKeyHeld;

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') setZKeyHeld(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'z') setZKeyHeld(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  useEffect(() => {
    try {
      const worker = new Worker(new URL('../workers/layout.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (ev: MessageEvent<LayoutResponse>) => {
        if (ev.data.requestId !== reqIdRef.current) return;
        const scopeKeyNow = scopeToKey(
          useCanvasStore.getState().scopeStack[useCanvasStore.getState().scopeStack.length - 1]
        );
        const keyed: Record<string, { x: number; y: number }> = {};
        for (const [id, pos] of Object.entries(ev.data.positions)) {
          keyed[scopeKeyNow === 'root' ? id : `${scopeKeyNow}::${id}`] = pos;
        }
        setNodePositions(keyed, false);
        // Re-frame the graph once a freshly-entered scope has real layout coordinates
        if (pendingFitRef.current) {
          pendingFitRef.current = false;
          setTimeout(() => frameGraphRef.current(0.12, 260), 90);
        }
      };
      worker.onerror = () => {
        worker.terminate();
        workerRef.current = null;
      };
      workerRef.current = worker;
      return () => worker.terminate();
    } catch {
      workerRef.current = null;
      return undefined;
    }
  }, [setNodePositions]);

  // Memoized Component Groups
  const componentGrouping = useMemo(() => {
    if (!graph) {
      return {
        groups: [],
        fileToGroupId: new Map<string, string>(),
        pinsByConsumer: new Map(),
        pinnedEdgeIds: new Set<string>(),
        hiddenComponentMemberFiles: new Set<string>(),
      };
    }
    return computeComponentGroups(
      graph,
      view.componentGroupingEnabled ?? false,
      view.pinnedGroupOverrides ?? {},
      new Set(view.mutedEdges),
      new Set(view.hiddenNodes ?? [])
    );
  }, [graph, view.componentGroupingEnabled, view.pinnedGroupOverrides, view.mutedEdges, view.hiddenNodes]);

  // Pure scoped graph projection
  const projected = useMemo(() => {
    if (!graph) {
      return {
        nodes: [] as Node[],
        edges: [],
        edgeEndpoints: new Map<string, { source: Point2D; target: Point2D }>(),
        internalCount: 0,
        externalInCount: 0,
        externalOutCount: 0,
      };
    }
    return projectGraphForScope({
      graph,
      view,
      scope: activeScope,
      componentGrouping,
      diffResult,
      diffOnlyFilter,
      searchQuery,
      lod,
      hoveredGroupId,
      slashFlow,
    });
  }, [
    graph,
    view,
    activeScope,
    componentGrouping,
    diffResult,
    diffOnlyFilter,
    searchQuery,
    lod,
    hoveredGroupId,
    slashFlow,
  ]);

  // Component groups shown in the current view (expanded views only show groups touching the scope)
  const visibleComponentGroups = useMemo(() => {
    if (activeScope.kind === 'root') return componentGrouping.groups;
    const ids = new Set(
      projected.nodes.filter((n) => n.type === 'componentGroup').map((n) => n.id)
    );
    return componentGrouping.groups.filter((g) => ids.has(g.id));
  }, [componentGrouping.groups, projected.nodes, activeScope.kind]);

  // Local controlled React Flow nodes state prevents drag flickering while syncing projection cleanly
  const [rfNodes, setRfNodes] = useState<Node[]>(projected.nodes);

  /**
   * Deterministic framing computed from the projection's own box geometry.
   * fitView() depends on mounted/measured nodes (which onlyRenderVisibleElements can skip
   * mid-transition), producing off-centre framing and oddly low zoom after auto-layout.
   */
  const frameGraph = useCallback(
    (padding = 0.12, duration = 220) => {
      const wrap = canvasWrapRef.current;
      if (!wrap || projected.nodes.length === 0) return;
      const vw = wrap.clientWidth;
      const vh = wrap.clientHeight;
      if (vw < 20 || vh < 20) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of projected.nodes) {
        if (n.type !== 'file' && n.type !== 'directory' && n.type !== 'componentGroup') continue;
        const data = n.data as { width?: number; height?: number };
        const w = data.width ?? 220;
        const h = data.height ?? 140;
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
      }
      if (!Number.isFinite(minX)) return;

      const bw = Math.max(1, maxX - minX);
      const bh = Math.max(1, maxY - minY);
      const zoom = Math.max(
        0.1,
        Math.min(1.35, Math.min(vw / (bw * (1 + padding * 2)), vh / (bh * (1 + padding * 2))))
      );
      setViewport(
        {
          x: vw / 2 - (minX + bw / 2) * zoom,
          y: vh / 2 - (minY + bh / 2) * zoom,
          zoom,
        },
        { duration }
      );
    },
    [projected.nodes, setViewport]
  );

  const frameGraphRef = useRef(frameGraph);
  useEffect(() => {
    frameGraphRef.current = frameGraph;
  }, [frameGraph]);

  useEffect(() => {
    setRfNodes((prev) => {
      const draggingMap = new Map<string, Node>();
      for (const n of prev) {
        if (n.dragging) draggingMap.set(n.id, n);
      }
      if (draggingMap.size === 0) return projected.nodes;
      return projected.nodes.map((n) => {
        const active = draggingMap.get(n.id);
        return active ? { ...n, position: active.position, dragging: true } : n;
      });
    });
  }, [projected.nodes]);

  // Fit view smoothly when switching between Root / Directory / Component scopes
  useEffect(() => {
    if (useCanvasStore.getState().pendingFocusFileId) return;
    const t = setTimeout(() => {
      frameGraphRef.current(0.12, 240);
    }, 60);
    return () => clearTimeout(t);
  }, [activeScopeKey]);

  // Focus file requested from VS Code Explorer click (auto-switches into containing component or directory view)
  useEffect(() => {
    if (!pendingFocusFileId || !graph) return;
    const file = graph.files[pendingFocusFileId];
    if (!file) {
      requestFocusFile(null);
      return;
    }

    const rootScope: GraphScope = { kind: 'root', label: graph.workspaceName || 'Workspace' };
    const compGroupId = componentGrouping.fileToGroupId.get(pendingFocusFileId);
    const compGroup = compGroupId
      ? componentGrouping.groups.find((g) => g.id === compGroupId)
      : undefined;

    let targetStack: GraphScope[];
    if (compGroup) {
      targetStack = [
        rootScope,
        {
          kind: 'component',
          groupId: compGroup.id,
          label: `Component: ${compGroup.name}`,
          color: compGroup.color,
        },
      ];
    } else if (!file.dirId) {
      targetStack = [rootScope];
    } else {
      const chain: string[] = [];
      let cursor: string | null = file.dirId;
      while (cursor && cursor !== '') {
        chain.unshift(cursor);
        cursor = graph.directories[cursor]?.parentId ?? null;
      }
      targetStack = [
        rootScope,
        ...chain.map(
          (dirId): GraphScope => ({
            kind: 'directory',
            dirId,
            label: dirId,
          })
        ),
      ];
    }

    const targetKey = scopeToKey(targetStack[targetStack.length - 1]);
    if (activeScopeKey !== targetKey) {
      setScopeStack(targetStack, pendingFocusFileId);
      return;
    }

    const nodeExists = rfNodes.some((n) => n.id === pendingFocusFileId);
    if (!nodeExists) {
      // File may be hidden or filtered out
      setSelection(pendingFocusFileId, null);
      requestFocusFile(null);
      return;
    }

    setSelection(pendingFocusFileId, null);
    const focusId = pendingFocusFileId;
    const timer = setTimeout(() => {
      fitView({ nodes: [{ id: focusId }], padding: 0.45, maxZoom: 1.35, duration: 300 });
      requestFocusFile(null);
    }, 140);
    return () => clearTimeout(timer);
  }, [
    pendingFocusFileId,
    graph,
    componentGrouping,
    activeScopeKey,
    rfNodes,
    setScopeStack,
    setSelection,
    requestFocusFile,
    fitView,
  ]);

  const runLayout = useCallback(() => {
    const layoutNodes = projected.nodes
      .filter((n) => n.type === 'directory' || n.type === 'file')
      .map((n) => ({
        id: n.id,
        width: (n.data as { width?: number }).width ?? 220,
        height: (n.data as { height?: number }).height ?? 140,
        pinned: Boolean((n.data as { pinned?: boolean }).pinned),
        x: n.position.x,
        y: n.position.y,
      }));
    const layoutEdges = projected.edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));

    reqIdRef.current++;
    const currentReqId = reqIdRef.current;

    if (workerRef.current) {
      workerRef.current.postMessage({
        requestId: currentReqId,
        algorithm: view.layoutAlgorithm,
        nodes: layoutNodes,
        edges: layoutEdges,
      } satisfies LayoutRequest);
      return;
    }

    if (!elkFallbackRef.current) elkFallbackRef.current = new ELK();
    const nodeIds = new Set(layoutNodes.map((n) => n.id));
    const validEdges = layoutEdges.filter(
      (e) => nodeIds.has(e.source) && nodeIds.has(e.target) && e.source !== e.target
    );
    const algo = view.layoutAlgorithm === 'elk-stress' ? 'stress' : 'layered';
    void elkFallbackRef.current
      .layout({
        id: 'root',
        layoutOptions: {
          'elk.algorithm': algo,
          'elk.direction': 'RIGHT',
          'elk.spacing.nodeNode': '56',
          'elk.layered.spacing.nodeNodeBetweenLayers': '110',
        },
        children: layoutNodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
        edges: validEdges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
      })
      .then((res) => {
        if (currentReqId !== reqIdRef.current) return;
        const positions: Record<string, { x: number; y: number }> = {};
        const nodeMap = new Map(layoutNodes.map((n) => [n.id, n]));
        for (const child of res.children ?? []) {
          const inp = nodeMap.get(child.id);
          const pos =
            inp?.pinned && inp.x !== undefined && inp.y !== undefined
              ? { x: inp.x, y: inp.y }
              : { x: Math.round(child.x ?? 0), y: Math.round(child.y ?? 0) };
          positions[activeScopeKey === 'root' ? child.id : `${activeScopeKey}::${child.id}`] = pos;
        }
        setNodePositions(positions, false);
        if (pendingFitRef.current) {
          pendingFitRef.current = false;
          setTimeout(() => frameGraphRef.current(0.12, 260), 90);
        }
      });
  }, [projected.nodes, projected.edges, view.layoutAlgorithm, activeScopeKey, setNodePositions, fitView]);

  // Auto-run layout when entering a scope with unpositioned internal nodes
  useEffect(() => {
    if (!graph || projected.nodes.length === 0) return;
    const structuralIds =
      activeScopeKey +
      '#' +
      projected.nodes
        .filter((n) => n.type === 'directory' || n.type === 'file')
        .map((n) => n.id)
        .sort()
        .join('|');
    if (structuralIds === lastLayoutKeyRef.current) return;
    lastLayoutKeyRef.current = structuralIds;

    const hasUnpositioned = projected.nodes.some((n) => {
      if (n.type !== 'directory' && n.type !== 'file') return false;
      const key = activeScopeKey === 'root' ? n.id : `${activeScopeKey}::${n.id}`;
      return !view.nodes[key];
    });
    if (hasUnpositioned) {
      pendingFitRef.current = true;
      runLayout();
    }
  }, [graph, projected.nodes, view.nodes, activeScopeKey, runLayout]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Smooth local drag without store round-trip flicker
      setRfNodes((nds) => applyNodeChanges(changes, nds));

      const committed: Record<string, { x: number; y: number }> = {};
      for (const ch of changes) {
        if (ch.type === 'position' && ch.position) {
          if (ch.id.startsWith('tie-')) {
            const x = ch.position.x + 16;
            const y = ch.position.y + 16;
            if (rafTieRef.current !== null) cancelAnimationFrame(rafTieRef.current);
            rafTieRef.current = requestAnimationFrame(() => {
              moveWireTie(ch.id, x, y);
            });
          } else if (!ch.dragging) {
            const key = activeScopeKey === 'root' ? ch.id : `${activeScopeKey}::${ch.id}`;
            committed[key] = ch.position;
          }
        }
      }
      if (Object.keys(committed).length > 0) {
        setNodePositions(committed, true);
      }
    },
    [activeScopeKey, moveWireTie, setNodePositions]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const label = window.prompt('Label for custom connection:', 'calls / event') ?? 'custom link';
      addVirtualEdge({
        id: `ve-${Date.now()}`,
        source: conn.source,
        target: conn.target,
        label,
        style: 'dashed',
      });
      showToast(`Added virtual connection: ${label}`);
    },
    [addVirtualEdge, showToast]
  );

  const handleAutoBundle = useCallback(() => {
    const buckets = new Map<
      string,
      { edgeIds: string[]; sumX: number; sumY: number; sumDx: number; sumDy: number }
    >();
    for (const [eid, ep] of projected.edgeEndpoints.entries()) {
      const mx = (ep.source.x + ep.target.x) / 2;
      const my = (ep.source.y + ep.target.y) / 2;
      const key = `${Math.round(mx / 260)}:${Math.round(my / 220)}`;
      const b = buckets.get(key) ?? { edgeIds: [], sumX: 0, sumY: 0, sumDx: 0, sumDy: 0 };
      b.edgeIds.push(eid);
      b.sumX += mx;
      b.sumY += my;
      b.sumDx += ep.target.x - ep.source.x;
      b.sumDy += ep.target.y - ep.source.y;
      buckets.set(key, b);
    }

    const newTies: WireTie[] = [];
    let idx = 0;
    for (const b of buckets.values()) {
      if (b.edgeIds.length < 2) continue;
      const n = b.edgeIds.length;
      const angle = Math.round((Math.atan2(b.sumDy / n, b.sumDx / n) * 180) / Math.PI / 15) * 15;
      newTies.push({
        id: `tie-${Date.now()}-${idx++}`,
        x: Math.round(b.sumX / n),
        y: Math.round(b.sumY / n),
        angle,
        edgeIds: b.edgeIds,
        strandSpacing: 7,
      });
    }

    if (newTies.length === 0) {
      showToast('No parallel edge corridors found (or hold Z and drag across wires).');
      return;
    }
    addWireTiesBatch(newTies);
    showToast(`Auto-bundled ${newTies.length} wire harness${newTies.length > 1 ? 'es' : ''}.`);
  }, [projected.edgeEndpoints, addWireTiesBatch, showToast]);

  const handleSlashPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!slashActive) return;
      e.stopPropagation();
      const rect = canvasWrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const screenPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const flowPt = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      setSlashScreen({ start: screenPt, end: screenPt });
      setSlashFlow({ start: flowPt, end: flowPt });
    },
    [slashActive, screenToFlowPosition]
  );

  const handleSlashPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!slashScreen || !slashFlow) return;
      const rect = canvasWrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const screenPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const flowPt = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      setSlashScreen({ start: slashScreen.start, end: screenPt });
      setSlashFlow({ start: slashFlow.start, end: flowPt });
    },
    [slashScreen, slashFlow, screenToFlowPosition]
  );

  const handleSlashPointerUp = useCallback(() => {
    if (!slashFlow) return;
    const tiesByEdge = new Map<string, WireTie[]>();
    for (const t of view.wireTies ?? []) {
      for (const eid of t.edgeIds) {
        const list = tiesByEdge.get(eid) ?? [];
        list.push(t);
        tiesByEdge.set(eid, list);
      }
    }
    const crossedIds: string[] = [];
    for (const [eid, ep] of projected.edgeEndpoints.entries()) {
      if (
        slashCrossesBezier(
          slashFlow.start,
          slashFlow.end,
          ep.source,
          ep.target,
          tiesByEdge.get(eid) ?? [],
          eid
        )
      ) {
        crossedIds.push(eid);
      }
    }
    if (crossedIds.length >= 1) {
      const midX = (slashFlow.start.x + slashFlow.end.x) / 2;
      const midY = (slashFlow.start.y + slashFlow.end.y) / 2;
      const slashAngle =
        (Math.atan2(slashFlow.end.y - slashFlow.start.y, slashFlow.end.x - slashFlow.start.x) *
          180) /
        Math.PI;
      const flowAngle = Math.round((slashAngle - 90) / 15) * 15;
      addWireTie({
        id: `tie-${Date.now()}`,
        x: Math.round(midX),
        y: Math.round(midY),
        angle: flowAngle,
        edgeIds: crossedIds,
        strandSpacing: 7,
      });
      showToast(`Clamped ${crossedIds.length} wire${crossedIds.length > 1 ? 's' : ''} into a Zip Tie.`);
      if (tieMode) setTieMode(false);
    } else {
      showToast('Drag across 1+ wires to create a Zip Tie.');
    }
    setSlashScreen(null);
    setSlashFlow(null);
  }, [slashFlow, view.wireTies, projected.edgeEndpoints, addWireTie, showToast, tieMode, setTieMode]);

  const handleExportMermaid = useCallback(() => {
    const lines = ['graph LR'];
    const sanitize = (id: string) => id.replace(/[^a-zA-Z0-9_]/g, '_');
    for (const e of projected.edges) {
      const lbl = (e.data as { labelText?: string } | undefined)?.labelText;
      const lblPart = lbl ? `|${lbl.replace(/\|/g, '/')}|` : '';
      lines.push(
        `  ${sanitize(e.source)}["${e.source}"] -->${lblPart} ${sanitize(e.target)}["${e.target}"]`
      );
    }
    postToHost({
      type: 'EXPORT_TEXT',
      filename: 'codegraph.mmd',
      content: lines.join('\n') + '\n',
    });
  }, [projected.edges]);

  const handleFitView = useCallback(() => {
    frameGraph(0.06, 260);
  }, [frameGraph]);

  const handleMove = useCallback(
    (_: unknown, viewport: { zoom: number }) => {
      setLodFromZoom(viewport.zoom);
    },
    [setLodFromZoom]
  );

  return (
    <div className="cg-app">
      <Toolbar
        onRelayout={runLayout}
        onFitView={handleFitView}
        onExportMermaid={handleExportMermaid}
        onAutoBundle={handleAutoBundle}
        componentGroupCount={componentGrouping.groups.length}
      />
      <BreadcrumbBar
        internalCount={projected.internalCount}
        externalInCount={projected.externalInCount}
        externalOutCount={projected.externalOutCount}
      />
      <div className="cg-main">
        <div
          ref={canvasWrapRef}
          className="cg-canvas-wrap"
          style={{ cursor: slashActive ? 'crosshair' : undefined }}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={projected.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onlyRenderVisibleElements
            minZoom={0.1}
            maxZoom={2.6}
            onNodesChange={onNodesChange}
            onConnect={onConnect}
            onMove={handleMove}
            onNodeClick={(_, node) => setSelection(node.id, null)}
            onEdgeClick={(_, edge) => setSelection(null, edge.id)}
            onPaneClick={() => setSelection(null, null)}
            fitView
          >
            {visual.showGrid && <Background gap={24} size={1} color="var(--cg-border)" />}
            <ZoomCssSync containerRef={canvasWrapRef} />
            <Controls position="top-left" showInteractive={false} />
            {visual.showMinimap && (
              <MiniMap
                pannable
                zoomable
                nodeColor={(n) =>
                  n.type === 'directory'
                    ? 'var(--cg-dir-border)'
                    : n.type === 'componentGroup'
                      ? 'var(--cg-accent)'
                      : '#4f8ff7'
                }
                nodeStrokeColor="transparent"
                maskColor="rgba(6, 10, 18, 0.55)"
                style={{
                  background: 'var(--cg-surface)',
                  border: '1px solid var(--cg-border)',
                  borderRadius: 6,
                  width: 176,
                  height: 116,
                }}
              />
            )}
          </ReactFlow>

          {slashActive && (
            <div
              className="cg-slash-overlay"
              onPointerDown={handleSlashPointerDown}
              onPointerMove={handleSlashPointerMove}
              onPointerUp={handleSlashPointerUp}
            >
              <svg style={{ width: '100%', height: '100%', pointerEvents: 'none' }}>
                {slashScreen && (
                  <line
                    x1={slashScreen.start.x}
                    y1={slashScreen.start.y}
                    x2={slashScreen.end.x}
                    y2={slashScreen.end.y}
                    stroke="#38bdf8"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                  />
                )}
              </svg>
              <div className="cg-slash-banner">
                Zip-Tie Mode — drag a line across wires to clamp them into a movable bundle
              </div>
            </div>
          )}

          {visual.showZoomPill && <LodStatusPill />}
        </div>
        {visual.showInspector && <InspectorPanel componentGroups={visibleComponentGroups} />}
      </div>
      <SettingsModal />
    </div>
  );
};

export const GraphCanvas: React.FC = () => (
  <ReactFlowProvider>
    <GraphCanvasInner />
  </ReactFlowProvider>
);

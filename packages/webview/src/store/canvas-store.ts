import { create } from 'zustand';
import {
  createDefaultView,
  DEFAULT_VISUAL_SETTINGS,
  normalizeVisualSettings,
  type AgentSnapshotMeta,
  type CanvasNote,
  type CodeGraphViewFile,
  type CustomGroup,
  type DiffSource,
  type EdgeWaypoint,
  type GraphDiffResult,
  type LayoutAlgorithm,
  type SizeMetric,
  type ThemeKind,
  type VirtualEdge,
  type VisualSettings,
  type WireTie,
  type WorkspaceGraphIR,
} from '@codegraph/shared';

export type GraphScope =
  | { kind: 'root'; label: string }
  | { kind: 'directory'; dirId: string; label: string }
  | { kind: 'component'; groupId: string; label: string; color: string };

export function scopeToKey(scope: GraphScope): string {
  if (scope.kind === 'root') return 'root';
  if (scope.kind === 'directory') return `dir:${scope.dirId}`;
  return scope.groupId;
}

interface CanvasState {
  graph: WorkspaceGraphIR | null;
  view: CodeGraphViewFile;
  viewNames: string[];
  pastViews: CodeGraphViewFile[];
  futureViews: CodeGraphViewFile[];
  dirtyView: boolean;

  theme: ThemeKind;
  hasGit: boolean;
  gitRefs: string[];
  snapshots: AgentSnapshotMeta[];

  diffSource: DiffSource | null;
  diffResult: GraphDiffResult | null;
  blastRadiusDepth: number;
  diffOnlyFilter: boolean;

  // Separate scoped view navigation stack
  scopeStack: GraphScope[];
  pendingFocusFileId: string | null;

  searchQuery: string;
  lod: 1 | 2 | 3;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  hoveredGroupId: string | null;
  hoveredTieId: string | null;
  connectMode: boolean;
  tieMode: boolean;
  settingsOpen: boolean;

  toast: string | null;

  // Actions
  setInit: (payload: {
    graph: WorkspaceGraphIR;
    view: CodeGraphViewFile;
    viewNames: string[];
    theme: ThemeKind;
    gitRefs: string[];
    snapshots: AgentSnapshotMeta[];
    hasGit: boolean;
  }) => void;
  setGraph: (graph: WorkspaceGraphIR) => void;
  setViewLoaded: (view: CodeGraphViewFile, viewNames: string[]) => void;
  setTheme: (theme: ThemeKind) => void;
  setDiffResult: (diff: GraphDiffResult | null) => void;
  setDiffSource: (source: DiffSource | null) => void;
  setBlastRadiusDepth: (depth: number) => void;
  setDiffOnlyFilter: (enabled: boolean) => void;
  setSnapshots: (snapshots: AgentSnapshotMeta[]) => void;
  setSearchQuery: (q: string) => void;
  setLodFromZoom: (z: number) => void;
  setSelection: (nodeId: string | null, edgeId: string | null) => void;
  setHoveredGroupId: (groupId: string | null) => void;
  setHoveredTieId: (tieId: string | null) => void;
  setConnectMode: (enabled: boolean) => void;
  setTieMode: (enabled: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  updateVisualSettings: (patch: Partial<VisualSettings>) => void;
  resetVisualSettings: () => void;
  showToast: (msg: string | null) => void;

  // Scope navigation
  enterScope: (scope: GraphScope) => void;
  popScope: () => void;
  jumpToScopeIndex: (idx: number) => void;
  setScopeStack: (stack: GraphScope[], selectedNodeId?: string | null) => void;
  requestFocusFile: (fileId: string | null) => void;

  // Overlay mutations (undoable)
  setSizeMetric: (metric: SizeMetric) => void;
  setLayoutAlgorithm: (algo: LayoutAlgorithm) => void;
  toggleComponentGrouping: () => void;
  toggleGroupPinMode: (groupId: string) => void;
  setNodePositions: (positions: Record<string, { x: number; y: number }>, pinMoved?: boolean) => void;
  togglePinNode: (nodeId: string) => void;
  addCustomGroup: (group: CustomGroup) => void;
  addVirtualEdge: (edge: VirtualEdge) => void;
  removeVirtualEdge: (edgeId: string) => void;
  toggleMuteEdge: (edgeId: string) => void;
  hideNode: (nodeId: string) => void;
  unhideNode: (nodeId: string) => void;
  restoreAllHiddenNodes: () => void;
  addWireTie: (tie: WireTie) => void;
  addWireTiesBatch: (ties: WireTie[]) => void;
  moveWireTie: (tieId: string, x: number, y: number) => void;
  rotateWireTie: (tieId: string, deltaDeg: number) => void;
  removeWireTie: (tieId: string) => void;
  clearAllWireTies: () => void;
  addEdgeWaypoint: (edgeId: string, point: EdgeWaypoint) => void;
  moveEdgeWaypoint: (edgeId: string, wpId: string, x: number, y: number) => void;
  removeEdgeWaypoint: (edgeId: string, wpId: string) => void;
  clearEdgeWaypoints: (edgeId: string) => void;
  addNote: (note: CanvasNote) => void;
  updateNote: (noteId: string, markdown: string) => void;
  removeNote: (noteId: string) => void;
  undo: () => void;
  redo: () => void;
  markViewSaved: () => void;
}

export const useCanvasStore = create<CanvasState>((set) => ({
  graph: null,
  view: createDefaultView('default'),
  viewNames: ['default'],
  pastViews: [],
  futureViews: [],
  dirtyView: false,

  theme: 'dark',
  hasGit: false,
  gitRefs: [],
  snapshots: [],

  diffSource: null,
  diffResult: null,
  blastRadiusDepth: 0,
  diffOnlyFilter: false,

  scopeStack: [{ kind: 'root', label: 'Workspace' }],
  pendingFocusFileId: null,

  searchQuery: '',
  lod: 2,
  selectedNodeId: null,
  selectedEdgeId: null,
  hoveredGroupId: null,
  hoveredTieId: null,
  connectMode: false,
  tieMode: false,
  settingsOpen: false,

  toast: null,

  setInit: (payload) =>
    set({
      graph: payload.graph,
      view: {
        ...createDefaultView(payload.view.name),
        ...payload.view,
        componentGroupingEnabled: payload.view.componentGroupingEnabled ?? false,
        pinnedGroupOverrides: payload.view.pinnedGroupOverrides ?? {},
        wireTies: payload.view.wireTies ?? [],
        edgeWaypoints: payload.view.edgeWaypoints ?? {},
        hiddenNodes: payload.view.hiddenNodes ?? [],
        visual: normalizeVisualSettings(payload.view.visual),
      },
      viewNames: payload.viewNames,
      theme: payload.theme,
      gitRefs: payload.gitRefs,
      snapshots: payload.snapshots,
      hasGit: payload.hasGit,
      scopeStack: [{ kind: 'root', label: payload.graph.workspaceName || 'Workspace' }],
      pastViews: [],
      futureViews: [],
      dirtyView: false,
    }),

  setGraph: (graph) => set({ graph }),

  setViewLoaded: (view, viewNames) =>
    set({
      view: {
        ...createDefaultView(view.name),
        ...view,
        componentGroupingEnabled: view.componentGroupingEnabled ?? false,
        pinnedGroupOverrides: view.pinnedGroupOverrides ?? {},
        wireTies: view.wireTies ?? [],
        edgeWaypoints: view.edgeWaypoints ?? {},
        hiddenNodes: view.hiddenNodes ?? [],
        visual: normalizeVisualSettings(view.visual),
      },
      viewNames,
      pastViews: [],
      futureViews: [],
      dirtyView: false,
    }),

  setTheme: (theme) => set({ theme }),
  setDiffResult: (diffResult) =>
    set((state) => ({
      diffResult,
      ...(diffResult && !state.diffSource
        ? { diffSource: diffResult.source, diffOnlyFilter: true }
        : {}),
    })),
  setDiffSource: (diffSource) =>
    set({
      diffSource,
      diffOnlyFilter: Boolean(diffSource),
    }),
  setBlastRadiusDepth: (blastRadiusDepth) => set({ blastRadiusDepth }),
  setDiffOnlyFilter: (diffOnlyFilter) => set({ diffOnlyFilter }),
  setSnapshots: (snapshots) => set({ snapshots }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  // Only triggers a Zustand state update when discrete LOD tier (1 | 2 | 3) changes
  setLodFromZoom: (zoom) =>
    set((state) => {
      const lod: 1 | 2 | 3 = zoom < 0.45 ? 1 : zoom >= 1.0 ? 3 : 2;
      return state.lod === lod ? state : { lod };
    }),

  setSelection: (selectedNodeId, selectedEdgeId) =>
    set((state) =>
      state.selectedNodeId === selectedNodeId && state.selectedEdgeId === selectedEdgeId
        ? state
        : { selectedNodeId, selectedEdgeId }
    ),

  setHoveredGroupId: (hoveredGroupId) =>
    set((state) => (state.hoveredGroupId === hoveredGroupId ? state : { hoveredGroupId })),

  setHoveredTieId: (hoveredTieId) =>
    set((state) => (state.hoveredTieId === hoveredTieId ? state : { hoveredTieId })),

  setConnectMode: (connectMode) =>
    set((state) => ({ connectMode, tieMode: connectMode ? false : state.tieMode })),

  setTieMode: (tieMode) =>
    set((state) => ({ tieMode, connectMode: tieMode ? false : state.connectMode })),

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  updateVisualSettings: (patch) =>
    set((state) => {
      const current = normalizeVisualSettings(state.view.visual);
      const next = normalizeVisualSettings({ ...current, ...patch });
      const unchanged = (Object.keys(next) as Array<keyof VisualSettings>).every(
        (k) => next[k] === current[k]
      );
      if (unchanged) return state;
      return {
        view: { ...state.view, visual: next },
        dirtyView: true,
      };
    }),

  resetVisualSettings: () =>
    set((state) => ({
      view: {
        ...state.view,
        visual: { ...DEFAULT_VISUAL_SETTINGS, showInspector: state.view.visual.showInspector },
      },
      dirtyView: true,
    })),

  showToast: (toast) => set({ toast }),

  enterScope: (scope) =>
    set((state) => {
      const current = state.scopeStack[state.scopeStack.length - 1];
      if (scopeToKey(current) === scopeToKey(scope)) return state;
      return {
        scopeStack: [...state.scopeStack, scope],
        selectedNodeId: null,
        selectedEdgeId: null,
        hoveredGroupId: null,
      };
    }),

  popScope: () =>
    set((state) => {
      if (state.scopeStack.length <= 1) return state;
      return {
        scopeStack: state.scopeStack.slice(0, -1),
        selectedNodeId: null,
        selectedEdgeId: null,
        hoveredGroupId: null,
      };
    }),

  jumpToScopeIndex: (idx) =>
    set((state) => {
      if (idx < 0 || idx >= state.scopeStack.length) return state;
      return {
        scopeStack: state.scopeStack.slice(0, idx + 1),
        selectedNodeId: null,
        selectedEdgeId: null,
        hoveredGroupId: null,
      };
    }),

  setScopeStack: (scopeStack, selectedNodeId = null) =>
    set({
      scopeStack,
      selectedNodeId,
      selectedEdgeId: null,
      hoveredGroupId: null,
    }),

  requestFocusFile: (pendingFocusFileId) => set({ pendingFocusFileId }),

  setSizeMetric: (sizeMetric) =>
    set((state) => ({
      view: { ...state.view, sizeMetric },
      dirtyView: true,
    })),

  setLayoutAlgorithm: (layoutAlgorithm) =>
    set((state) => ({
      view: { ...state.view, layoutAlgorithm },
      dirtyView: true,
    })),

  toggleComponentGrouping: () =>
    set((state) => ({
      view: {
        ...state.view,
        componentGroupingEnabled: !state.view.componentGroupingEnabled,
      },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  toggleGroupPinMode: (groupId) =>
    set((state) => {
      const current = state.view.pinnedGroupOverrides[groupId] ?? true;
      return {
        view: {
          ...state.view,
          pinnedGroupOverrides: {
            ...state.view.pinnedGroupOverrides,
            [groupId]: !current,
          },
        },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  setNodePositions: (positions, pinMoved = false) =>
    set((state) => {
      const nodes = { ...state.view.nodes };
      let changed = false;
      for (const [id, pos] of Object.entries(positions)) {
        const rx = Math.round(pos.x);
        const ry = Math.round(pos.y);
        const prev = nodes[id];
        if (!prev || prev.x !== rx || prev.y !== ry || (pinMoved && !prev.pinned)) {
          nodes[id] = {
            ...prev,
            x: rx,
            y: ry,
            pinned: pinMoved ? true : prev?.pinned,
          };
          changed = true;
        }
      }
      return changed ? { view: { ...state.view, nodes }, dirtyView: true } : state;
    }),

  togglePinNode: (nodeId) =>
    set((state) => {
      const prev = state.view.nodes[nodeId] ?? { x: 0, y: 0 };
      return {
        view: {
          ...state.view,
          nodes: {
            ...state.view.nodes,
            [nodeId]: { ...prev, pinned: !prev.pinned },
          },
        },
        dirtyView: true,
      };
    }),

  addCustomGroup: (group) =>
    set((state) => ({
      view: { ...state.view, customGroups: [...state.view.customGroups, group] },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  addVirtualEdge: (edge) =>
    set((state) => ({
      view: { ...state.view, virtualEdges: [...state.view.virtualEdges, edge] },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  removeVirtualEdge: (edgeId) =>
    set((state) => ({
      view: {
        ...state.view,
        virtualEdges: state.view.virtualEdges.filter((e) => e.id !== edgeId),
      },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  toggleMuteEdge: (edgeId) =>
    set((state) => {
      const muted = state.view.mutedEdges.includes(edgeId);
      const mutedEdges = muted
        ? state.view.mutedEdges.filter((id) => id !== edgeId)
        : [...state.view.mutedEdges, edgeId];
      return {
        view: { ...state.view, mutedEdges },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  hideNode: (nodeId) =>
    set((state) => {
      const current = state.view.hiddenNodes ?? [];
      if (current.includes(nodeId)) return state;
      return {
        view: { ...state.view, hiddenNodes: [...current, nodeId] },
        selectedNodeId: state.selectedNodeId === nodeId ? null : state.selectedNodeId,
        hoveredGroupId: state.hoveredGroupId === nodeId ? null : state.hoveredGroupId,
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  unhideNode: (nodeId) =>
    set((state) => {
      const current = state.view.hiddenNodes ?? [];
      if (!current.includes(nodeId)) return state;
      return {
        view: { ...state.view, hiddenNodes: current.filter((id) => id !== nodeId) },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  restoreAllHiddenNodes: () =>
    set((state) => {
      if ((state.view.hiddenNodes ?? []).length === 0) return state;
      return {
        view: { ...state.view, hiddenNodes: [] },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  addWireTie: (tie) =>
    set((state) => ({
      view: { ...state.view, wireTies: [...state.view.wireTies, tie] },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  addWireTiesBatch: (ties) =>
    set((state) => ({
      view: { ...state.view, wireTies: [...state.view.wireTies, ...ties] },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  moveWireTie: (tieId, x, y) =>
    set((state) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      const existing = state.view.wireTies.find((t) => t.id === tieId);
      if (!existing || (existing.x === rx && existing.y === ry)) return state;
      return {
        view: {
          ...state.view,
          wireTies: state.view.wireTies.map((t) =>
            t.id === tieId ? { ...t, x: rx, y: ry } : t
          ),
        },
        dirtyView: true,
      };
    }),

  rotateWireTie: (tieId, deltaDeg) =>
    set((state) => ({
      view: {
        ...state.view,
        wireTies: state.view.wireTies.map((t) =>
          t.id === tieId ? { ...t, angle: ((t.angle + deltaDeg) % 360 + 360) % 360 } : t
        ),
      },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  removeWireTie: (tieId) =>
    set((state) => ({
      view: {
        ...state.view,
        wireTies: state.view.wireTies.filter((t) => t.id !== tieId),
      },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  clearAllWireTies: () =>
    set((state) => {
      if ((state.view.wireTies ?? []).length === 0) return state;
      return {
        view: { ...state.view, wireTies: [] },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  addEdgeWaypoint: (edgeId, point) =>
    set((state) => {
      const current = state.view.edgeWaypoints?.[edgeId] ?? [];
      return {
        view: {
          ...state.view,
          edgeWaypoints: {
            ...(state.view.edgeWaypoints ?? {}),
            [edgeId]: [...current, { id: point.id, x: Math.round(point.x), y: Math.round(point.y) }],
          },
        },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  moveEdgeWaypoint: (edgeId, wpId, x, y) =>
    set((state) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      const current = state.view.edgeWaypoints?.[edgeId];
      if (!current) return state;
      const hit = current.find((w) => w.id === wpId);
      if (!hit || (hit.x === rx && hit.y === ry)) return state;
      return {
        view: {
          ...state.view,
          edgeWaypoints: {
            ...state.view.edgeWaypoints,
            [edgeId]: current.map((w) => (w.id === wpId ? { ...w, x: rx, y: ry } : w)),
          },
        },
        dirtyView: true,
      };
    }),

  removeEdgeWaypoint: (edgeId, wpId) =>
    set((state) => {
      const current = state.view.edgeWaypoints?.[edgeId];
      if (!current) return state;
      const nextList = current.filter((w) => w.id !== wpId);
      const nextMap = { ...(state.view.edgeWaypoints ?? {}) };
      if (nextList.length === 0) delete nextMap[edgeId];
      else nextMap[edgeId] = nextList;
      return {
        view: { ...state.view, edgeWaypoints: nextMap },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  clearEdgeWaypoints: (edgeId) =>
    set((state) => {
      if (!state.view.edgeWaypoints?.[edgeId]) return state;
      const nextMap = { ...state.view.edgeWaypoints };
      delete nextMap[edgeId];
      return {
        view: { ...state.view, edgeWaypoints: nextMap },
        pastViews: [...state.pastViews.slice(-29), state.view],
        futureViews: [],
        dirtyView: true,
      };
    }),

  addNote: (note) =>
    set((state) => ({
      view: { ...state.view, notes: [...state.view.notes, note] },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  updateNote: (noteId, markdown) =>
    set((state) => ({
      view: {
        ...state.view,
        notes: state.view.notes.map((n) => (n.id === noteId ? { ...n, markdown } : n)),
      },
      dirtyView: true,
    })),

  removeNote: (noteId) =>
    set((state) => ({
      view: { ...state.view, notes: state.view.notes.filter((n) => n.id !== noteId) },
      pastViews: [...state.pastViews.slice(-29), state.view],
      futureViews: [],
      dirtyView: true,
    })),

  undo: () =>
    set((state) => {
      if (state.pastViews.length === 0) return state;
      const previous = state.pastViews[state.pastViews.length - 1];
      return {
        view: previous,
        pastViews: state.pastViews.slice(0, -1),
        futureViews: [state.view, ...state.futureViews],
        dirtyView: true,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.futureViews.length === 0) return state;
      const next = state.futureViews[0];
      return {
        view: next,
        pastViews: [...state.pastViews, state.view],
        futureViews: state.futureViews.slice(1),
        dirtyView: true,
      };
    }),

  markViewSaved: () => set({ dirtyView: false }),
}));

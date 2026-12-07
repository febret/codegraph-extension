import {
  DEFAULT_VISUAL_SETTINGS,
  normalizeVisualSettings,
  type VisualSettings,
} from './visual-settings.js';

export type SizeMetric = 'loc' | 'symbolCount' | 'degree' | 'churn';
export type LayoutAlgorithm = 'elk-layered' | 'elk-stress' | 'radial' | 'grid';

export interface NodeOverride {
  x: number;
  y: number;
  width?: number;
  height?: number;
  pinned?: boolean;
  hidden?: boolean;
}

export interface CustomGroup {
  id: string;
  label: string;
  color?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  memberIds: string[];
}

export interface VirtualEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  style: 'dashed' | 'dotted' | 'solid';
  color?: string;
}

export interface WireTie {
  id: string;
  x: number;
  y: number;
  angle: number; // degrees: 0 = horizontal flow through vertical strap, 90 = vertical flow
  label?: string;
  color?: string;
  edgeIds: string[];
  strandSpacing?: number;
}

export interface EdgeWaypoint {
  id: string;
  x: number;
  y: number;
}

export interface CanvasNote {
  id: string;
  targetId?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  markdown: string;
}

export interface CodeGraphViewFile {
  schemaVersion: 1;
  name: string;
  sizeMetric: SizeMetric;
  layoutAlgorithm: LayoutAlgorithm;
  componentGroupingEnabled: boolean;
  pinnedGroupOverrides: Record<string, boolean>; // groupId -> true (use pins) | false (show full lines)
  expandedDirs: string[];
  nodes: Record<string, NodeOverride>;
  customGroups: CustomGroup[];
  virtualEdges: VirtualEdge[];
  wireTies: WireTie[];
  edgeWaypoints: Record<string, EdgeWaypoint[]>;
  mutedEdges: string[];
  hiddenNodes: string[];
  notes: CanvasNote[];
  visual: VisualSettings;
}

export function createDefaultView(name = 'default'): CodeGraphViewFile {
  return {
    schemaVersion: 1,
    name,
    sizeMetric: 'loc',
    layoutAlgorithm: 'elk-layered',
    componentGroupingEnabled: false,
    pinnedGroupOverrides: {},
    expandedDirs: [''],
    nodes: {},
    customGroups: [],
    virtualEdges: [],
    wireTies: [],
    edgeWaypoints: {},
    mutedEdges: [],
    hiddenNodes: [],
    notes: [],
    visual: { ...DEFAULT_VISUAL_SETTINGS },
  };
}

/**
 * Deterministic JSON serialization with sorted keys so .codegraph/*.json diffs stay clean in Git.
 */
export function serializeViewDeterministic(view: CodeGraphViewFile): string {
  const normalized: CodeGraphViewFile = {
    schemaVersion: 1,
    name: view.name,
    sizeMetric: view.sizeMetric,
    layoutAlgorithm: view.layoutAlgorithm,
    componentGroupingEnabled: view.componentGroupingEnabled ?? false,
    pinnedGroupOverrides: Object.fromEntries(
      Object.keys(view.pinnedGroupOverrides ?? {})
        .sort()
        .map((k) => [k, view.pinnedGroupOverrides[k]])
    ),
    expandedDirs: [...new Set(view.expandedDirs)].sort(),
    nodes: Object.fromEntries(
      Object.keys(view.nodes)
        .sort()
        .map((k) => [k, view.nodes[k]])
    ),
    customGroups: [...view.customGroups].sort((a, b) => a.id.localeCompare(b.id)),
    virtualEdges: [...view.virtualEdges].sort((a, b) => a.id.localeCompare(b.id)),
    wireTies: [...(view.wireTies ?? [])].sort((a, b) => a.id.localeCompare(b.id)),
    edgeWaypoints: Object.fromEntries(
      Object.keys(view.edgeWaypoints ?? {})
        .sort()
        .filter((k) => (view.edgeWaypoints[k]?.length ?? 0) > 0)
        .map((k) => [k, view.edgeWaypoints[k]])
    ),
    mutedEdges: [...new Set(view.mutedEdges)].sort(),
    hiddenNodes: [...new Set(view.hiddenNodes ?? [])].sort(),
    notes: [...view.notes].sort((a, b) => a.id.localeCompare(b.id)),
    visual: normalizeVisualSettings(view.visual),
  };
  return JSON.stringify(normalized, null, 2) + '\n';
}

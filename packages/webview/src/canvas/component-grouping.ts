import type { WorkspaceGraphIR } from '@codegraph/shared';

export const COMPONENT_PALETTE = [
  '#10b981', // emerald
  '#06b6d4', // cyan
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#f43f5e', // rose
  '#38bdf8', // sky
  '#84cc16', // lime
  '#e879f9', // fuchsia
  '#fb923c', // orange
  '#14b8a6', // teal
  '#6366f1', // indigo
  '#ec4899', // pink
];

export interface ComponentGroup {
  id: string;
  name: string;
  color: string;
  memberFileIds: string[];
  consumerFileIds: string[];
  totalLoc: number;
  usePins: boolean;
}

export interface NodeComponentPin {
  groupId: string;
  groupName: string;
  color: string;
  symbols: string[];
  targetFileIds: string[];
}

export interface ComponentGroupingResult {
  groups: ComponentGroup[];
  fileToGroupId: Map<string, string>;
  pinsByConsumer: Map<string, NodeComponentPin[]>;
  pinnedEdgeIds: Set<string>;
  /** Member files belonging to component groups explicitly hidden by the user */
  hiddenComponentMemberFiles: Set<string>;
}

/**
 * Checks whether a file or directory is hidden by the user's hiddenNodes set
 * (either directly hidden or inside a hidden ancestor directory).
 */
export function isDirHidden(dirId: string, hiddenSet: Set<string>): boolean {
  if (hiddenSet.size === 0) return false;
  if (hiddenSet.has(`dir:${dirId}`)) return true;
  if (!dirId) return false;
  const parts = dirId.split('/');
  let prefix = '';
  for (let i = 0; i < parts.length; i++) {
    prefix = i === 0 ? parts[0] : `${prefix}/${parts[i]}`;
    if (hiddenSet.has(`dir:${prefix}`)) return true;
  }
  return false;
}

export function isFileHidden(fileId: string, dirId: string, hiddenSet: Set<string>): boolean {
  if (hiddenSet.size === 0) return false;
  if (hiddenSet.has(fileId)) return true;
  return isDirHidden(dirId, hiddenSet);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function computeComponentGroups(
  graph: WorkspaceGraphIR,
  enabled: boolean,
  pinnedGroupOverrides: Record<string, boolean>,
  mutedEdgeIds: Set<string>,
  hiddenNodes: Set<string> = new Set()
): ComponentGroupingResult {
  const empty: ComponentGroupingResult = {
    groups: [],
    fileToGroupId: new Map(),
    pinsByConsumer: new Map(),
    pinnedEdgeIds: new Set(),
    hiddenComponentMemberFiles: new Set(),
  };

  if (!enabled) return empty;

  const visibleFileIds = Object.keys(graph.files).filter((id) => {
    const f = graph.files[id];
    return !isFileHidden(id, f.dirId, hiddenNodes);
  });

  if (visibleFileIds.length < 3) return empty;
  const visibleFileSet = new Set(visibleFileIds);

  // 1. Build inbound importer sets across non-hidden files
  const importersByFile = new Map<string, Set<string>>();
  for (const edge of Object.values(graph.edges)) {
    if (mutedEdgeIds.has(edge.id)) continue;
    if (!visibleFileSet.has(edge.source) || !visibleFileSet.has(edge.target)) continue;
    let set = importersByFile.get(edge.target);
    if (!set) {
      set = new Set();
      importersByFile.set(edge.target, set);
    }
    set.add(edge.source);
  }

  const candidates = visibleFileIds
    .filter((id) => (importersByFile.get(id)?.size ?? 0) >= 2)
    .sort((a, b) => (importersByFile.get(b)?.size ?? 0) - (importersByFile.get(a)?.size ?? 0));

  if (candidates.length === 0) return empty;

  const visited = new Set<string>();
  const rawClusters: string[][] = [];

  for (const seed of candidates) {
    if (visited.has(seed)) continue;
    visited.add(seed);
    const cluster = [seed];
    const seedImporters = importersByFile.get(seed)!;
    const seedDir = graph.files[seed].dirId;

    for (const other of candidates) {
      if (visited.has(other)) continue;
      const otherImporters = importersByFile.get(other)!;
      const sameDir = seedDir !== '' && graph.files[other].dirId === seedDir;
      const coImported = jaccard(seedImporters, otherImporters) >= 0.4;
      if (sameDir || coImported) {
        visited.add(other);
        cluster.push(other);
      }
    }
    rawClusters.push(cluster);
  }

  rawClusters.sort((a, b) => {
    const fanA = a.reduce((acc, f) => acc + (importersByFile.get(f)?.size ?? 0), 0);
    const fanB = b.reduce((acc, f) => acc + (importersByFile.get(f)?.size ?? 0), 0);
    return fanB - fanA;
  });
  const topClusters = rawClusters.slice(0, 10);

  const groups: ComponentGroup[] = [];
  const fileToGroupId = new Map<string, string>();
  const hiddenComponentMemberFiles = new Set<string>();

  topClusters.forEach((members, idx) => {
    members.sort();
    const id = `comp:${members[0]}`;

    // If the user explicitly hid this component group, hide all its member files & pins everywhere
    if (hiddenNodes.has(id)) {
      for (const m of members) hiddenComponentMemberFiles.add(m);
      return;
    }

    const dirs = new Set(members.map((m) => graph.files[m]?.dirId ?? ''));
    let label: string;
    if (members.length === 1) {
      label = graph.files[members[0]].name;
    } else if (dirs.size === 1 && !dirs.has('')) {
      const onlyDir = [...dirs][0];
      const base = onlyDir.split('/').pop() ?? onlyDir;
      label = `${base} (${members.length})`;
    } else {
      const topFile = graph.files[members[0]]?.name.replace(/\.[^.]+$/, '') ?? `group-${idx + 1}`;
      label = `${topFile} +${members.length - 1}`;
    }

    const color = COMPONENT_PALETTE[idx % COMPONENT_PALETTE.length];
    const memberSet = new Set(members);
    const consumers = new Set<string>();
    let totalLoc = 0;

    for (const m of members) {
      fileToGroupId.set(m, id);
      totalLoc += graph.files[m]?.metrics.loc ?? 0;
      for (const imp of importersByFile.get(m) ?? []) {
        if (!memberSet.has(imp)) consumers.add(imp);
      }
    }

    const usePins = pinnedGroupOverrides[id] ?? true;

    groups.push({
      id,
      name: label,
      color,
      memberFileIds: members,
      consumerFileIds: [...consumers].sort(),
      totalLoc,
      usePins,
    });
  });

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const pinsByConsumer = new Map<string, NodeComponentPin[]>();
  const pinnedEdgeIds = new Set<string>();

  for (const edge of Object.values(graph.edges)) {
    if (mutedEdgeIds.has(edge.id)) continue;
    if (!visibleFileSet.has(edge.source) || !visibleFileSet.has(edge.target)) continue;
    if (hiddenComponentMemberFiles.has(edge.source) || hiddenComponentMemberFiles.has(edge.target)) {
      continue;
    }

    const targetGroupId = fileToGroupId.get(edge.target);
    if (!targetGroupId) continue;
    if (fileToGroupId.get(edge.source) === targetGroupId) continue;

    const group = groupById.get(targetGroupId)!;
    if (!group.usePins) continue;

    pinnedEdgeIds.add(edge.id);

    let list = pinsByConsumer.get(edge.source);
    if (!list) {
      list = [];
      pinsByConsumer.set(edge.source, list);
    }

    let pin = list.find((p) => p.groupId === targetGroupId);
    if (!pin) {
      pin = {
        groupId: targetGroupId,
        groupName: group.name,
        color: group.color,
        symbols: [],
        targetFileIds: [],
      };
      list.push(pin);
    }
    if (!pin.targetFileIds.includes(edge.target)) {
      pin.targetFileIds.push(edge.target);
    }
    for (const s of edge.symbols) {
      if (pin.symbols.length < 10 && !pin.symbols.includes(s.symbolName)) {
        pin.symbols.push(s.symbolName);
      }
    }
  }

  return { groups, fileToGroupId, pinsByConsumer, pinnedEdgeIds, hiddenComponentMemberFiles };
}

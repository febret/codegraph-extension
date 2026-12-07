import ELK from 'elkjs/lib/elk.bundled.js';
import type { LayoutAlgorithm } from '@codegraph/shared';

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  pinned?: boolean;
  x?: number;
  y?: number;
}

export interface LayoutEdgeInput {
  id: string;
  source: string;
  target: string;
}

export interface LayoutRequest {
  requestId: number;
  algorithm: LayoutAlgorithm;
  nodes: LayoutNodeInput[];
  edges: LayoutEdgeInput[];
}

export interface LayoutResponse {
  requestId: number;
  positions: Record<string, { x: number; y: number }>;
}

const elk = new ELK();

function computeRadial(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Record<string, { x: number; y: number }> {
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const sorted = [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
  const positions: Record<string, { x: number; y: number }> = {};
  let ring = 0;
  let placed = 0;

  while (placed < sorted.length) {
    const cap = ring === 0 ? 1 : ring * 7;
    const radius = ring * 310;
    const count = Math.min(cap, sorted.length - placed);
    for (let i = 0; i < count; i++) {
      const node = sorted[placed++];
      if (node.pinned && node.x !== undefined && node.y !== undefined) {
        positions[node.id] = { x: node.x, y: node.y };
      } else {
        const angle = (2 * Math.PI * i) / count;
        positions[node.id] = {
          x: Math.round(Math.cos(angle) * radius),
          y: Math.round(Math.sin(angle) * radius),
        };
      }
    }
    ring++;
  }
  return positions;
}

function computeGrid(nodes: LayoutNodeInput[]): Record<string, { x: number; y: number }> {
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
  const positions: Record<string, { x: number; y: number }> = {};
  nodes.forEach((n, idx) => {
    if (n.pinned && n.x !== undefined && n.y !== undefined) {
      positions[n.id] = { x: n.x, y: n.y };
    } else {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions[n.id] = { x: col * 320, y: row * 200 };
    }
  });
  return positions;
}

self.onmessage = async (event: MessageEvent<LayoutRequest>) => {
  const { requestId, algorithm, nodes, edges } = event.data;

  if (nodes.length === 0) {
    self.postMessage({ requestId, positions: {} } satisfies LayoutResponse);
    return;
  }

  if (algorithm === 'radial') {
    self.postMessage({ requestId, positions: computeRadial(nodes, edges) } satisfies LayoutResponse);
    return;
  }

  if (algorithm === 'grid') {
    self.postMessage({ requestId, positions: computeGrid(nodes) } satisfies LayoutResponse);
    return;
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target) && e.source !== e.target);

  try {
    const elkAlgo = algorithm === 'elk-stress' ? 'stress' : 'layered';
    const layouted = await elk.layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': elkAlgo,
        'elk.direction': 'RIGHT',
        'elk.spacing.nodeNode': '48',
        'elk.layered.spacing.nodeNodeBetweenLayers': '95',
        'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      },
      children: nodes.map((n) => ({
        id: n.id,
        width: n.width,
        height: n.height,
      })),
      edges: validEdges.map((e) => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target],
      })),
    });

    const positions: Record<string, { x: number; y: number }> = {};
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    for (const child of layouted.children ?? []) {
      const input = nodeMap.get(child.id);
      if (input?.pinned && input.x !== undefined && input.y !== undefined) {
        positions[child.id] = { x: input.x, y: input.y };
      } else {
        positions[child.id] = {
          x: Math.round(child.x ?? 0),
          y: Math.round(child.y ?? 0),
        };
      }
    }

    self.postMessage({ requestId, positions } satisfies LayoutResponse);
  } catch {
    self.postMessage({ requestId, positions: computeGrid(nodes) } satisfies LayoutResponse);
  }
};

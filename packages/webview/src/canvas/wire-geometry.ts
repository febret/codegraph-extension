import type { EdgeWaypoint, WireTie } from '@codegraph/shared';

export interface Point2D {
  x: number;
  y: number;
}

export interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BoxSide = 'top' | 'right' | 'bottom' | 'left';

export interface SideAnchor {
  x: number;
  y: number;
  tx: number; // outward unit tangent X
  ty: number; // outward unit tangent Y
  side: BoxSide;
}

function pickSideToward(rect: NodeRect, toward: Point2D): SideAnchor {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;

  // Normalize by half-dimensions so wide boxes cleanly prefer top/bottom when target is above/below
  const nx = dx / Math.max(1, rect.width / 2);
  const ny = dy / Math.max(1, rect.height / 2);

  if (Math.abs(nx) >= Math.abs(ny)) {
    if (dx >= 0) {
      return { x: rect.x + rect.width, y: cy, tx: 1, ty: 0, side: 'right' };
    }
    return { x: rect.x, y: cy, tx: -1, ty: 0, side: 'left' };
  }
  if (dy >= 0) {
    return { x: cx, y: rect.y + rect.height, tx: 0, ty: 1, side: 'bottom' };
  }
  return { x: cx, y: rect.y, tx: 0, ty: -1, side: 'top' };
}

/**
 * Computes the closest facing sides between source and target node rectangles.
 * When intermediate waypoints or wire ties exist, aims the source side toward the
 * first intermediate point and the target side toward the last intermediate point.
 */
export function computeClosestSideAnchors(
  srcRect: NodeRect,
  tgtRect: NodeRect,
  firstIntermediate?: Point2D,
  lastIntermediate?: Point2D
): { source: SideAnchor; target: SideAnchor } {
  const srcCenter: Point2D = {
    x: srcRect.x + srcRect.width / 2,
    y: srcRect.y + srcRect.height / 2,
  };
  const tgtCenter: Point2D = {
    x: tgtRect.x + tgtRect.width / 2,
    y: tgtRect.y + tgtRect.height / 2,
  };

  const source = pickSideToward(srcRect, firstIntermediate ?? tgtCenter);
  const target = pickSideToward(tgtRect, lastIntermediate ?? srcCenter);
  return { source, target };
}

/**
 * Computes the exact perpendicular lane offset for strand `edgeId` passing through a WireTie.
 */
export function getTieStrandPoint(
  tie: WireTie,
  edgeId: string
): { x: number; y: number; tangentX: number; tangentY: number } {
  const count = Math.max(1, tie.edgeIds.length);
  const idx = Math.max(0, tie.edgeIds.indexOf(edgeId));
  const spacing = tie.strandSpacing ?? 7;
  const offset = (idx - (count - 1) / 2) * spacing;

  const rad = (tie.angle * Math.PI) / 180;
  const tangentX = Math.cos(rad);
  const tangentY = Math.sin(rad);
  const perpX = -Math.sin(rad);
  const perpY = Math.cos(rad);

  return {
    x: tie.x + perpX * offset,
    y: tie.y + perpY * offset,
    tangentX,
    tangentY,
  };
}

interface RoutedWaypoint {
  x: number;
  y: number;
  fixedTangent?: { tx: number; ty: number };
}

/**
 * Builds a smooth cubic Bézier SVG path from sourceAnchor -> through ordered WireTies &
 * user-placed EdgeWaypoints -> targetAnchor (entering perpendicular to targetAnchor.side).
 */
export function buildBundledWirePath(
  source: Point2D | SideAnchor,
  target: Point2D | SideAnchor,
  ties: WireTie[],
  edgeId: string,
  waypoints: EdgeWaypoint[] = []
): { path: string; labelX: number; labelY: number } {
  const srcTx = 'tx' in source ? source.tx : 1;
  const srcTy = 'ty' in source ? source.ty : 0;
  // Target anchor's (tx, ty) points OUTWARD from target box, so incoming flow direction is (-tx, -ty)
  const tgtOutTx = 'tx' in target ? target.tx : -1;
  const tgtOutTy = 'ty' in target ? target.ty : 0;

  const vx = target.x - source.x;
  const vy = target.y - source.y;
  const lenSq = vx * vx + vy * vy || 1;

  // Combine ties and user waypoints
  const intermediates: RoutedWaypoint[] = [];
  for (const t of ties) {
    const p = getTieStrandPoint(t, edgeId);
    const dot = p.tangentX * vx + p.tangentY * vy;
    const sign = dot < 0 ? -1 : 1;
    intermediates.push({
      x: p.x,
      y: p.y,
      fixedTangent: { tx: p.tangentX * sign, ty: p.tangentY * sign },
    });
  }
  for (const wp of waypoints) {
    intermediates.push({ x: wp.x, y: wp.y });
  }

  if (intermediates.length === 0) {
    const dist = Math.hypot(vx, vy);
    const handle = Math.max(36, Math.min(160, dist * 0.42));
    const c1x = source.x + srcTx * handle;
    const c1y = source.y + srcTy * handle;
    const c2x = target.x + tgtOutTx * handle;
    const c2y = target.y + tgtOutTy * handle;
    const path = `M ${source.x} ${source.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${target.x} ${target.y}`;
    // Cubic Bezier midpoint at t=0.5
    const labelX = 0.125 * source.x + 0.375 * c1x + 0.375 * c2x + 0.125 * target.x;
    const labelY = 0.125 * source.y + 0.375 * c1y + 0.375 * c2y + 0.125 * target.y;
    return { path, labelX, labelY };
  }

  // Sort intermediates along the source -> target projection when ties are mixed in,
  // preserving explicit user waypoint order when only waypoints are present
  const ordered =
    ties.length > 0
      ? [...intermediates].sort((a, b) => {
          const projA = ((a.x - source.x) * vx + (a.y - source.y) * vy) / lenSq;
          const projB = ((b.x - source.x) * vx + (b.y - source.y) * vy) / lenSq;
          return projA - projB;
        })
      : intermediates;

  const fullPoints: RoutedWaypoint[] = [
    { x: source.x, y: source.y, fixedTangent: { tx: srcTx, ty: srcTy } },
    ...ordered,
    // Incoming tangent at target is opposite of target outward normal
    { x: target.x, y: target.y, fixedTangent: { tx: -tgtOutTx, ty: -tgtOutTy } },
  ];

  // Compute smooth Catmull-Rom chord tangents for free user waypoints
  const tangents = fullPoints.map((pt, i) => {
    if (pt.fixedTangent) return pt.fixedTangent;
    const prev = fullPoints[Math.max(0, i - 1)];
    const next = fullPoints[Math.min(fullPoints.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    return { tx: dx / len, ty: dy / len };
  });

  const segments: string[] = [`M ${fullPoints[0].x} ${fullPoints[0].y}`];
  for (let i = 0; i < fullPoints.length - 1; i++) {
    const a = fullPoints[i];
    const b = fullPoints[i + 1];
    const ta = tangents[i];
    const tb = tangents[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const handle = Math.max(20, Math.min(130, dist * 0.38));

    const c1x = a.x + ta.tx * handle;
    const c1y = a.y + ta.ty * handle;
    const c2x = b.x - tb.tx * handle;
    const c2y = b.y - tb.ty * handle;
    segments.push(`C ${c1x} ${c1y}, ${c2x} ${c2y}, ${b.x} ${b.y}`);
  }

  const midPt = ordered[Math.floor(ordered.length / 2)];
  return {
    path: segments.join(' '),
    labelX: midPt.x,
    labelY: midPt.y - 16,
  };
}

/** Standard 2D line segment intersection test */
export function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

/**
 * Samples a cubic Bézier curve (or multi-segment routed wire passing through existing ties/waypoints)
 * and tests if a user's Z-drag slash segment crosses any span of the wire.
 */
export function slashCrossesBezier(
  slashStart: Point2D,
  slashEnd: Point2D,
  source: Point2D | SideAnchor,
  target: Point2D | SideAnchor,
  existingTies: WireTie[] = [],
  edgeId = '',
  waypoints: EdgeWaypoint[] = []
): boolean {
  const sampleSpan = (p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D): boolean => {
    const steps = 14;
    let prev = p0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const cur: Point2D = {
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
      };
      if (segmentsIntersect(slashStart, slashEnd, prev, cur)) {
        return true;
      }
      prev = cur;
    }
    return false;
  };

  const srcTx = 'tx' in source ? source.tx : 1;
  const srcTy = 'ty' in source ? source.ty : 0;
  const tgtOutTx = 'tx' in target ? target.tx : -1;
  const tgtOutTy = 'ty' in target ? target.ty : 0;

  if (existingTies.length === 0 && waypoints.length === 0) {
    const dist = Math.hypot(target.x - source.x, target.y - source.y);
    const handle = Math.max(36, Math.min(160, dist * 0.42));
    return sampleSpan(
      source,
      { x: source.x + srcTx * handle, y: source.y + srcTy * handle },
      { x: target.x + tgtOutTx * handle, y: target.y + tgtOutTy * handle },
      target
    );
  }

  const vx = target.x - source.x;
  const vy = target.y - source.y;
  const lenSq = vx * vx + vy * vy || 1;
  const mids: Point2D[] = [
    ...existingTies.map((t) => {
      const p = getTieStrandPoint(t, edgeId);
      return { x: p.x, y: p.y };
    }),
    ...waypoints.map((w) => ({ x: w.x, y: w.y })),
  ].sort((a, b) => {
    const projA = ((a.x - source.x) * vx + (a.y - source.y) * vy) / lenSq;
    const projB = ((b.x - source.x) * vx + (b.y - source.y) * vy) / lenSq;
    return projA - projB;
  });

  const pts = [source, ...mids, target];
  for (let i = 0; i < pts.length - 1; i++) {
    if (segmentsIntersect(slashStart, slashEnd, pts[i], pts[i + 1])) return true;
  }
  return false;
}

import React, { useCallback, useMemo, useRef } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  useReactFlow,
  type EdgeProps,
} from '@xyflow/react';
import type { EdgeWaypoint, WireTie } from '@codegraph/shared';
import {
  buildBundledWirePath,
  computeClosestSideAnchors,
  type NodeRect,
  type Point2D,
} from '../wire-geometry';
import { useCanvasStore } from '../../store/canvas-store';

export interface BundledWireEdgeData {
  ties?: WireTie[];
  labelText?: string;
  isSlashHit?: boolean;
  [key: string]: unknown;
}

const EMPTY_WAYPOINTS: EdgeWaypoint[] = [];

function getNodeRect(internalNode: ReturnType<typeof useInternalNode>): NodeRect | null {
  if (!internalNode) return null;
  const pos = internalNode.internals.positionAbsolute;
  const data = internalNode.data as { width?: number; height?: number } | undefined;
  const width = internalNode.measured?.width ?? data?.width ?? 200;
  const height = internalNode.measured?.height ?? data?.height ?? 100;
  return { x: pos.x, y: pos.y, width, height };
}

export const BundledWireEdge: React.FC<EdgeProps> = React.memo(
  ({ id, source, target, sourceX, sourceY, targetX, targetY, style, markerEnd, data, selected }) => {
    const d = (data ?? {}) as BundledWireEdgeData;
    const ties = d.ties ?? [];
    const { screenToFlowPosition } = useReactFlow();

    const srcNode = useInternalNode(source);
    const tgtNode = useInternalNode(target);

    // Subscribe ONLY to this edge's waypoints, tie hover, and whether it connects to the selected node
    const waypoints = useCanvasStore((s) => s.view.edgeWaypoints?.[id] ?? EMPTY_WAYPOINTS);
    const isHighlightedByTie = useCanvasStore(
      (s) => s.hoveredTieId !== null && ties.some((t) => t.id === s.hoveredTieId)
    );
    const nodeSelectionRelation = useCanvasStore((s) => {
      if (!s.selectedNodeId) return 0;
      if (s.selectedNodeId.startsWith('tie-')) {
        return ties.some((t) => t.id === s.selectedNodeId) ? 1 : -1;
      }
      if (s.selectedNodeId === source) return 1; // outgoing from selected node
      if (s.selectedNodeId === target) return 2; // incoming to selected node
      return -1; // unrelated edge
    });
    const addEdgeWaypoint = useCanvasStore((s) => s.addEdgeWaypoint);
    const moveEdgeWaypoint = useCanvasStore((s) => s.moveEdgeWaypoint);
    const removeEdgeWaypoint = useCanvasStore((s) => s.removeEdgeWaypoint);
    const edgeOpacity = useCanvasStore((s) => s.view.visual?.edgeOpacity ?? 0.8);

    const rafRef = useRef<number | null>(null);

    // Dynamically compute closest facing sides (top/right/bottom/left) in real time
    const { path, labelX, labelY } = useMemo(() => {
      const srcRect = getNodeRect(srcNode);
      const tgtRect = getNodeRect(tgtNode);

      if (srcRect && tgtRect) {
        const firstMid: Point2D | undefined =
          waypoints[0] ?? (ties[0] ? { x: ties[0].x, y: ties[0].y } : undefined);
        const lastMid: Point2D | undefined =
          waypoints[waypoints.length - 1] ??
          (ties[ties.length - 1] ? { x: ties[ties.length - 1].x, y: ties[ties.length - 1].y } : undefined);

        const anchors = computeClosestSideAnchors(srcRect, tgtRect, firstMid, lastMid);
        return buildBundledWirePath(anchors.source, anchors.target, ties, id, waypoints);
      }

      return buildBundledWirePath(
        { x: sourceX, y: sourceY },
        { x: targetX, y: targetY },
        ties,
        id,
        waypoints
      );
    }, [srcNode, tgtNode, sourceX, sourceY, targetX, targetY, ties, id, waypoints]);

    const computedStyle = useMemo<React.CSSProperties>(() => {
      const baseSw = Number(style?.strokeWidth ?? 2);
      const isConnectedToSelected = nodeSelectionRelation === 1 || nodeSelectionRelation === 2;
      const isDimmedBySelection = nodeSelectionRelation === -1 && !selected && !d.isSlashHit && !isHighlightedByTie;
      const isEmphasized = Boolean(d.isSlashHit || isHighlightedByTie || selected || isConnectedToSelected);
      const effectiveSw = isEmphasized ? baseSw + 1.5 : baseSw;
      const maxScreenSw = isEmphasized ? 4 : 3;
      const { strokeWidth: _omit, ...restStyle } = style ?? {};

      let stroke = style?.stroke;
      if (d.isSlashHit || isHighlightedByTie || nodeSelectionRelation === 1) {
        stroke = '#38bdf8';
      } else if (nodeSelectionRelation === 2) {
        stroke = '#f59e0b';
      }

      return {
        ...restStyle,
        stroke,
        opacity: isEmphasized ? 1 : isDimmedBySelection ? 0.14 : edgeOpacity,
        ['--cg-edge-sw' as string]: `${effectiveSw}px`,
        ['--cg-edge-max-sw' as string]: `${maxScreenSw}px`,
      };
    }, [style, d.isSlashHit, isHighlightedByTie, selected, nodeSelectionRelation, edgeOpacity]);

    const handleAddWaypointAtEvent = useCallback(
      (e: React.MouseEvent) => {
        e.stopPropagation();
        const pt = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        addEdgeWaypoint(id, { id: `wp-${Date.now()}`, x: pt.x, y: pt.y });
      },
      [id, screenToFlowPosition, addEdgeWaypoint]
    );

    const handleStartDragWaypoint = useCallback(
      (wpId: string, e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        e.preventDefault();
        const targetEl = e.currentTarget;
        targetEl.setPointerCapture(e.pointerId);

        const onMove = (ev: PointerEvent) => {
          const pt = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
          if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
          rafRef.current = requestAnimationFrame(() => {
            moveEdgeWaypoint(id, wpId, pt.x, pt.y);
          });
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      },
      [id, screenToFlowPosition, moveEdgeWaypoint]
    );

    return (
      <>
        <BaseEdge
          id={id}
          path={path}
          markerEnd={markerEnd}
          interactionWidth={18}
          style={computedStyle}
        />
        {/* Invisible fat double-click path to add an intermediate control point anywhere along the edge */}
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={16}
          style={{ cursor: 'pointer' }}
          onDoubleClick={handleAddWaypointAtEvent}
        />

        <EdgeLabelRenderer>
          {/* Edge symbol label + quick "+" add control point button when selected */}
          {(d.labelText || selected) && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                pointerEvents: selected ? 'all' : 'none',
              }}
            >
              {d.labelText && (
                <div
                  style={{
                    background: 'var(--cg-surface)',
                    color: 'var(--cg-text)',
                    border: '1px solid var(--cg-border)',
                    borderRadius: 4,
                    padding: '1px 5px',
                    fontSize: 9.5,
                    opacity: 0.92,
                  }}
                >
                  {d.labelText}
                </div>
              )}
              {selected && (
                <button
                  className="cg-wp-add-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    addEdgeWaypoint(id, { id: `wp-${Date.now()}`, x: labelX, y: labelY + 18 });
                  }}
                  title="Add intermediate control point (or double-click anywhere on edge)"
                >
                  + Bend
                </button>
              )}
            </div>
          )}

          {/* Draggable & deletable intermediate control point handles */}
          {waypoints.map((wp) => (
            <div
              key={wp.id}
              className={`cg-edge-waypoint nodrag nopan ${selected ? 'selected' : ''}`}
              style={{
                transform: `translate(-50%, -50%) translate(${wp.x}px, ${wp.y}px)`,
              }}
              onPointerDown={(e) => handleStartDragWaypoint(wp.id, e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                removeEdgeWaypoint(id, wp.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                removeEdgeWaypoint(id, wp.id);
              }}
              title="Drag to reroute edge · Double-click or right-click to delete control point"
            >
              <button
                className="cg-wp-delete-dot"
                onClick={(e) => {
                  e.stopPropagation();
                  removeEdgeWaypoint(id, wp.id);
                }}
                title="Delete control point"
              >
                ×
              </button>
            </div>
          ))}
        </EdgeLabelRenderer>
      </>
    );
  }
);

BundledWireEdge.displayName = 'BundledWireEdge';

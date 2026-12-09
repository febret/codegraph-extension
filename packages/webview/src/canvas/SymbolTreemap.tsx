import React, { useMemo, useState } from 'react';
import type { FileDiffSummary, FileNodeIR } from '@codegraph/shared';
import { postToHost } from '../bridge/vscode-api';
import { symbolKindColor } from './sizing';
import { buildFileSymbolTreemapItems, computeSquarifiedTreemap, type TreemapRect } from './treemap';

export interface HoveredSymbolInfo {
  id: string;
  label: string;
  kind: string;
  loc: number;
  calls: string[];
  calledBy: string[];
}

interface SymbolTreemapProps {
  file: FileNodeIR;
  width: number;
  height: number;
  lod: 1 | 2 | 3;
  diff?: FileDiffSummary;
  margin?: number;
  onHoverSymbol?: (info: HoveredSymbolInfo | null) => void;
}

function buildOrthogonalEdgePath(
  src: TreemapRect,
  tgt: TreemapRect
): { path: string; endX: number; endY: number } {
  const sLeft = src.x + 1;
  const sRight = src.x + Math.max(2, src.width - 1);
  const sTop = src.y + 1;
  const sBottom = src.y + Math.max(2, src.height - 1);
  const scx = (sLeft + sRight) / 2;
  const scy = (sTop + sBottom) / 2;

  const tLeft = tgt.x + 1;
  const tRight = tgt.x + Math.max(2, tgt.width - 1);
  const tTop = tgt.y + 1;
  const tBottom = tgt.y + Math.max(2, tgt.height - 1);
  const tcx = (tLeft + tRight) / 2;
  const tcy = (tTop + tBottom) / 2;

  const dx = tcx - scx;
  const dy = tcy - scy;
  const nx = Math.abs(dx) / Math.max(1, (src.width + tgt.width) / 4);
  const ny = Math.abs(dy) / Math.max(1, (src.height + tgt.height) / 4);

  if (nx >= ny) {
    // Connect left/right edges with horizontal -> vertical -> horizontal right-angle route
    const x1 = dx >= 0 ? sRight : sLeft;
    const x2 = dx >= 0 ? tLeft : tRight;
    const overlapTop = Math.max(sTop, tTop);
    const overlapBottom = Math.min(sBottom, tBottom);
    const sharedY =
      overlapBottom > overlapTop + 4 ? (overlapTop + overlapBottom) / 2 : null;
    const y1 = sharedY ?? scy;
    const y2 = sharedY ?? tcy;
    const midX = (x1 + x2) / 2;
    const path =
      Math.abs(y1 - y2) < 1
        ? `M ${x1} ${y1} L ${x2} ${y2}`
        : `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
    return { path, endX: x2, endY: y2 };
  }

  // Connect top/bottom edges with vertical -> horizontal -> vertical right-angle route
  const y1 = dy >= 0 ? sBottom : sTop;
  const y2 = dy >= 0 ? tTop : tBottom;
  const overlapLeft = Math.max(sLeft, tLeft);
  const overlapRight = Math.min(sRight, tRight);
  const sharedX =
    overlapRight > overlapLeft + 4 ? (overlapLeft + overlapRight) / 2 : null;
  const x1 = sharedX ?? scx;
  const x2 = sharedX ?? tcx;
  const midY = (y1 + y2) / 2;
  const path =
    Math.abs(x1 - x2) < 1
      ? `M ${x1} ${y1} L ${x2} ${y2}`
      : `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
  return { path, endX: x2, endY: y2 };
}

export const SymbolTreemap: React.FC<SymbolTreemapProps> = React.memo(
  ({ file, width, height, lod, diff, margin = 0, onHoverSymbol }) => {
    const [hoveredId, setHoveredId] = useState<string | null>(null);

    const rects = useMemo(() => {
      const items = buildFileSymbolTreemapItems(file, diff);
      return computeSquarifiedTreemap(items, width, height);
    }, [file, diff, width, height]);

    const { outgoing, incoming, rectById } = useMemo(() => {
      const outMap = new Map<string, Set<string>>();
      const inMap = new Map<string, Set<string>>();
      const rMap = new Map<string, TreemapRect>();

      for (const r of rects) {
        rMap.set(r.item.id, r);
      }

      for (const link of file.internalSymbolLinks ?? []) {
        if (!rMap.has(link.from) || !rMap.has(link.to) || link.from === link.to) continue;
        let outSet = outMap.get(link.from);
        if (!outSet) {
          outSet = new Set();
          outMap.set(link.from, outSet);
        }
        outSet.add(link.to);

        let inSet = inMap.get(link.to);
        if (!inSet) {
          inSet = new Set();
          inMap.set(link.to, inSet);
        }
        inSet.add(link.from);
      }

      return { outgoing: outMap, incoming: inMap, rectById: rMap };
    }, [rects, file.internalSymbolLinks]);

    const hoveredOut = hoveredId ? outgoing.get(hoveredId) : undefined;
    const hoveredIn = hoveredId ? incoming.get(hoveredId) : undefined;
    const hasHover = hoveredId !== null;

    // Build orthogonal right-angle edge-to-edge connectors between hovered tile and its intra-file connected tiles
    const connectionLines = useMemo(() => {
      if (!hoveredId) return [];
      const srcRect = rectById.get(hoveredId);
      if (!srcRect) return [];

      const lines: Array<{
        key: string;
        path: string;
        endX: number;
        endY: number;
        direction: 'out' | 'in';
      }> = [];

      const addLine = (targetId: string, direction: 'out' | 'in') => {
        const tgtRect = rectById.get(targetId);
        if (!tgtRect) return;
        const { path, endX, endY } = buildOrthogonalEdgePath(srcRect, tgtRect);
        lines.push({
          key: `${direction}:${hoveredId}->${targetId}`,
          path,
          endX,
          endY,
          direction,
        });
      };

      for (const id of hoveredOut ?? []) addLine(id, 'out');
      for (const id of hoveredIn ?? []) {
        if (!hoveredOut?.has(id)) addLine(id, 'in');
      }
      return lines;
    }, [hoveredId, hoveredOut, hoveredIn, rectById]);

    const handleEnter = (r: TreemapRect) => {
      if (r.item.kind === 'top-level') {
        setHoveredId(null);
        onHoverSymbol?.(null);
        return;
      }
      setHoveredId(r.item.id);
      if (onHoverSymbol) {
        const calls = [...(outgoing.get(r.item.id) ?? [])]
          .map((id) => rectById.get(id)?.item.label)
          .filter((v): v is string => Boolean(v));
        const calledBy = [...(incoming.get(r.item.id) ?? [])]
          .map((id) => rectById.get(id)?.item.label)
          .filter((v): v is string => Boolean(v));
        onHoverSymbol({
          id: r.item.id,
          label: r.item.label,
          kind: r.item.kind,
          loc: r.item.value,
          calls,
          calledBy,
        });
      }
    };

    const handleLeave = () => {
      setHoveredId(null);
      onHoverSymbol?.(null);
    };

    return (
      <div
        className="cg-treemap-body"
        style={{
          position: 'relative',
          width,
          height,
          margin,
        }}
        onMouseLeave={handleLeave}
      >
        {rects.map((r) => {
          const isTopLevel = r.item.kind === 'top-level';
          const bg = symbolKindColor(r.item.kind);
          const showLabel =
            lod === 3
              ? r.width >= 24 && r.height >= 12
              : lod >= 2 && r.width >= 40 && r.height >= 18;
          const showMeta = lod === 3 && r.width >= 48 && r.height >= 24;
          const diffStatus = r.item.diffStatus;
          const diffBorder =
            diffStatus === 'added'
              ? 'var(--cg-added)'
              : diffStatus === 'deleted'
                ? 'var(--cg-deleted)'
                : diffStatus === 'modified'
                  ? 'var(--cg-modified)'
                  : undefined;
          const tileBackground =
            diffStatus === 'added'
              ? 'var(--cg-diff-added-bg)'
              : diffStatus === 'deleted'
                ? 'var(--cg-diff-deleted-bg)'
                : diffStatus === 'modified'
                  ? 'var(--cg-diff-modified-bg)'
                  : isTopLevel
                    ? 'var(--cg-surface-2)'
                    : `${bg}28`;
          const diffPrefix =
            diffStatus === 'added' ? '+ ' : diffStatus === 'deleted' ? '- ' : '';
          const diffTag =
            diffStatus === 'added'
              ? ' [ADDED]'
              : diffStatus === 'deleted'
                ? ' [REMOVED]'
                : diffStatus === 'modified'
                  ? ' [MODIFIED]'
                  : '';

          const isSelf = hoveredId === r.item.id;
          const isOut = Boolean(hoveredOut?.has(r.item.id));
          const isIn = Boolean(hoveredIn?.has(r.item.id));
          const isConnected = isOut || isIn;
          const isDimmed = hasHover && !isSelf && !isConnected;

          const relCount =
            (outgoing.get(r.item.id)?.size ?? 0) + (incoming.get(r.item.id)?.size ?? 0);

          return (
            <div
              key={r.item.id}
              className={`cg-treemap-tile ${isTopLevel ? 'top-level' : ''} ${
                diffStatus ? `cg-tile-diff-${diffStatus}` : ''
              } ${isSelf ? 'cg-tile-hovered' : ''} ${isConnected ? 'cg-tile-connected' : ''} ${
                isDimmed ? 'cg-tile-dimmed' : ''
              }`}
              style={{
                left: r.x + 1,
                top: r.y + 1,
                width: Math.max(0, r.width - 2),
                height: Math.max(0, r.height - 2),
                background: tileBackground,
                borderColor: diffBorder ?? (isTopLevel ? 'var(--cg-border)' : `${bg}99`),
              }}
              onMouseEnter={() => handleEnter(r)}
              onClick={(e) => {
                e.stopPropagation();
                if (r.item.line) {
                  postToHost({
                    type: 'OPEN_IN_EDITOR',
                    fileId: file.id,
                    line: r.item.line,
                  });
                }
              }}
              title={`${r.item.kind}: ${r.item.label}${diffTag} (${r.item.value} LOC${
                r.item.line ? `, L${r.item.line}` : ''
              }${relCount > 0 ? ` · ${relCount} intra-file link${relCount > 1 ? 's' : ''}` : ''})${
                r.item.line ? ' — click to open' : ''
              }`}
            >
              {showLabel && (
                <div
                  className="cg-tile-label"
                  style={{
                    color:
                      diffStatus === 'added' || diffStatus === 'deleted' || diffStatus === 'modified'
                        ? 'var(--cg-text)'
                        : isTopLevel
                          ? 'var(--cg-text-muted)'
                          : 'var(--cg-text)',
                    textDecoration: diffStatus === 'deleted' ? 'line-through' : undefined,
                  }}
                >
                  {diffPrefix}
                  {r.item.label}
                </div>
              )}
              {showMeta && (
                <div className="cg-tile-meta">
                  <span>{r.item.kind}</span>
                  <span>{r.item.value}L</span>
                </div>
              )}
            </div>
          );
        })}

        {connectionLines.length > 0 && (
          <svg
            width={width}
            height={height}
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              zIndex: 6,
            }}
          >
            {connectionLines.map((line) => {
              const stroke = line.direction === 'out' ? '#94a3b8' : '#a8a29e';
              return (
                <g key={line.key} opacity={0.55}>
                  <path
                    className="cg-sym-link-path"
                    d={line.path}
                    fill="none"
                    stroke={stroke}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={line.direction === 'in' ? '5 4' : undefined}
                  />
                  <circle className="cg-sym-link-dot" cx={line.endX} cy={line.endY} r={3.2} fill={stroke} />
                </g>
              );
            })}
          </svg>
        )}
      </div>
    );
  }
);

SymbolTreemap.displayName = 'SymbolTreemap';

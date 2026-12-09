import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { EyeOff, Folder, Maximize2, Pin } from 'lucide-react';
import type { DirectoryNodeIR, FileDiffSummary, FileNodeIR, SizeMetric } from '@codegraph/shared';
import { useCanvasStore } from '../../store/canvas-store';
import { postToHost } from '../../bridge/vscode-api';
import { computeSquarifiedTreemap, type TreemapItem } from '../treemap';
import { languageColor } from '../sizing';
import type { NodeComponentPin } from '../component-grouping';
import type { ExternalArrowItem } from '../graph-projection';

export interface DirectoryNodeData {
  dir: DirectoryNodeIR;
  descendantFiles: FileNodeIR[];
  sizeMetric: SizeMetric;
  metricValue: number;
  sizeRatio: number;
  width: number;
  height: number;
  capped?: boolean;
  pinned?: boolean;
  dimmed?: boolean;
  diffStatus?: 'added' | 'modified' | 'deleted' | 'blast';
  diffByFile?: Record<string, FileDiffSummary>;
  componentPins?: NodeComponentPin[];
  externalIn?: ExternalArrowItem[];
  externalOut?: ExternalArrowItem[];
  [key: string]: unknown;
}

const DIR_HEADER_H = 36;
const DIR_PAD = 6;

export const DirectoryNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const d = data as DirectoryNodeData;
  const enterScope = useCanvasStore((s) => s.enterScope);
  const togglePinNode = useCanvasStore((s) => s.togglePinNode);
  const hideNode = useCanvasStore((s) => s.hideNode);
  const setHoveredGroupId = useCanvasStore((s) => s.setHoveredGroupId);
  const setSelection = useCanvasStore((s) => s.setSelection);
  const isStoreSelected = useCanvasStore((s) => s.selectedNodeId === `dir:${d.dir.id}`);
  const showToolbar = useCanvasStore((s) => s.view.visual?.showNodeToolbar ?? true);

  // Derived selectors prevent re-rendering unrelated directories when hovering a pin
  const pinGroupIds = useMemo(
    () => new Set((d.componentPins ?? []).map((p) => p.groupId)),
    [d.componentPins]
  );
  const hoverState = useCanvasStore((s) => {
    if (s.hoveredGroupId === null) return 0;
    return pinGroupIds.has(s.hoveredGroupId) ? 1 : -1;
  });

  const innerW = Math.max(40, d.width - DIR_PAD * 2);
  const innerH = Math.max(30, d.height - DIR_HEADER_H - DIR_PAD * 2);

  const fileRects = useMemo(() => {
    const ordered = d.diffByFile
      ? [...d.descendantFiles].sort((a, b) => {
          const da = d.diffByFile?.[a.id] ? 1 : 0;
          const db = d.diffByFile?.[b.id] ? 1 : 0;
          return db - da;
        })
      : d.descendantFiles;
    const items: TreemapItem[] = ordered.slice(0, 48).map((f) => {
      const fd = d.diffByFile?.[f.id];
      const status =
        fd && fd.status !== 'unchanged' ? fd.status : undefined;
      return {
        id: f.id,
        label: f.name,
        value: Math.max(1, f.metrics.loc),
        kind: 'file',
        diffStatus: status,
      };
    });
    return computeSquarifiedTreemap(items, innerW, innerH);
  }, [d.descendantFiles, d.diffByFile, innerW, innerH]);

  const fileLangMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of d.descendantFiles) m.set(f.id, languageColor(f.language));
    return m;
  }, [d.descendantFiles]);

  const handleOpenView = (e: React.MouseEvent) => {
    e.stopPropagation();
    enterScope({
      kind: 'directory',
      dirId: d.dir.id,
      label: d.dir.id || d.dir.name,
    });
    if (d.dir.childFileIds.length > 0) {
      postToHost({ type: 'REQUEST_LSP_ENRICH', fileIds: d.dir.childFileIds });
    }
  };

  const diffClass = d.diffStatus ? `diff-${d.diffStatus}` : '';

  return (
    <div
      className={`cg-dir-node ${diffClass} ${d.dimmed || hoverState === -1 ? 'cg-node-dimmed' : ''} ${hoverState === 1 ? 'cg-pin-highlight' : ''} ${selected || isStoreSelected ? 'cg-node-selected' : ''}`}
      style={{ width: d.width, height: d.height }}
      onDoubleClick={handleOpenView}
    >
      {/* Distinct folder-tab silhouette on top-left */}
      <div className="cg-dir-tab">
        <Folder size={10} color="#f59e0b" />
        <span>DIR</span>
      </div>

      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />

      <div className="cg-dir-header" style={{ height: DIR_HEADER_H }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <span className="cg-file-title" title={d.dir.id || d.dir.name}>
            {d.dir.name}
          </span>
          <span className="cg-metric-chip">
            {d.dir.fileCount}f · {d.dir.aggregatedMetrics.loc.toLocaleString()}L
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
          {showToolbar && (
            <>
              <button
                className="cg-btn"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={handleOpenView}
                title="Expand directory into its own scoped dependency view"
              >
                <Maximize2 size={11} /> Open
              </button>
              <button
                className="cg-btn"
                style={{ width: 22, height: 22, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  hideNode(`dir:${d.dir.id}`);
                }}
                title="Hide directory and all its contents/connections from CodeGraph"
              >
                <EyeOff size={11} />
              </button>
              <button
                className={`cg-btn ${d.pinned ? 'active' : ''}`}
                style={{ width: 22, height: 22, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePinNode(`dir:${d.dir.id}`);
                }}
                title={d.pinned ? 'Unpin position' : 'Pin position'}
              >
                <Pin size={11} />
              </button>
            </>
          )}
        </div>
      </div>

      <div
        className="cg-treemap-body"
        style={{ position: 'relative', width: innerW, height: innerH, margin: DIR_PAD }}
      >
        {fileRects.map((r) => {
          const color = fileLangMap.get(r.item.id) ?? '#3b82f6';
          const showLabel = r.width >= 48 && r.height >= 18;
          const ds = r.item.diffStatus;
          const tileBg =
            ds === 'added'
              ? 'var(--cg-diff-added-bg)'
              : ds === 'deleted'
                ? 'var(--cg-diff-deleted-bg)'
                : ds === 'modified'
                  ? 'var(--cg-diff-modified-bg)'
                  : `${color}26`;
          const tileBorder =
            ds === 'added'
              ? 'var(--cg-added)'
              : ds === 'deleted'
                ? 'var(--cg-deleted)'
                : ds === 'modified'
                  ? 'var(--cg-modified)'
                  : `${color}88`;
          return (
            <div
              key={r.item.id}
              className={`cg-treemap-tile ${ds ? `cg-tile-diff-${ds}` : ''}`}
              style={{
                left: r.x + 1,
                top: r.y + 1,
                width: Math.max(0, r.width - 2),
                height: Math.max(0, r.height - 2),
                background: tileBg,
                borderColor: tileBorder,
              }}
              title={`${r.item.id}${ds ? ` [${ds.toUpperCase()}]` : ''} (${r.item.value} LOC) — double-click folder to open view`}
            >
              {showLabel && (
                <div
                  className="cg-tile-label"
                  style={{ textDecoration: ds === 'deleted' ? 'line-through' : undefined }}
                >
                  {ds === 'added' ? '+ ' : ds === 'deleted' ? '- ' : ''}
                  {r.item.label}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {d.externalIn && d.externalIn.length > 0 && (
        <div
          className="cg-ext-arrow cg-ext-arrow-in"
          onClick={(e) => {
            e.stopPropagation();
            setSelection(`dir:${d.dir.id}`, null);
          }}
          title={`Incoming external (${d.externalIn.length}):\n${d.externalIn
            .slice(0, 8)
            .map((x) => `← ${x.fileId}`)
            .join('\n')}`}
        >
          <span>{d.externalIn.length}</span>
          <span className="cg-ext-glyph">→</span>
        </div>
      )}

      {d.externalOut && d.externalOut.length > 0 && (
        <div
          className="cg-ext-arrow cg-ext-arrow-out"
          onClick={(e) => {
            e.stopPropagation();
            setSelection(`dir:${d.dir.id}`, null);
          }}
          title={`Outgoing external (${d.externalOut.length}):\n${d.externalOut
            .slice(0, 8)
            .map((x) => `→ ${x.fileId}`)
            .join('\n')}`}
        >
          <span className="cg-ext-glyph">→</span>
          <span>{d.externalOut.length}</span>
        </div>
      )}

      {d.componentPins && d.componentPins.length > 0 && (
        <div className="cg-border-pins">
          {d.componentPins.map((pin) => (
            <button
              key={pin.groupId}
              className="cg-border-pin"
              style={{ background: pin.color }}
              onMouseEnter={() => setHoveredGroupId(pin.groupId)}
              onMouseLeave={() => setHoveredGroupId(null)}
              onClick={(e) => {
                e.stopPropagation();
                setSelection(pin.groupId, null);
              }}
              title={`${pin.groupName}${pin.symbols.length > 0 ? ` · ${pin.symbols.slice(0, 4).join(', ')}` : ''}`}
            />
          ))}
        </div>
      )}
    </div>
  );
});

DirectoryNode.displayName = 'DirectoryNode';

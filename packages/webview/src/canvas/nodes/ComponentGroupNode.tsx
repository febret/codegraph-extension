import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Cable, CircleDot, EyeOff, Maximize2 } from 'lucide-react';
import type { FileNodeIR } from '@codegraph/shared';
import type { ComponentGroup } from '../component-grouping';
import type { ExternalArrowItem } from '../graph-projection';
import { computeSquarifiedTreemap, type TreemapItem } from '../treemap';
import { useCanvasStore } from '../../store/canvas-store';
import { postToHost } from '../../bridge/vscode-api';

export interface ComponentGroupNodeData {
  group: ComponentGroup;
  memberFiles: FileNodeIR[];
  width: number;
  height: number;
  externalIn?: ExternalArrowItem[];
  externalOut?: ExternalArrowItem[];
  [key: string]: unknown;
}

const HEADER_H = 38;
const PAD = 7;

export const ComponentGroupNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const d = data as ComponentGroupNodeData;
  const isHighlighted = useCanvasStore((s) => s.hoveredGroupId === d.group.id);
  const isStoreSelected = useCanvasStore((s) => s.selectedNodeId === d.group.id);
  const showToolbar = useCanvasStore((s) => s.view.visual?.showNodeToolbar ?? true);
  const setHoveredGroupId = useCanvasStore((s) => s.setHoveredGroupId);
  const toggleGroupPinMode = useCanvasStore((s) => s.toggleGroupPinMode);
  const enterScope = useCanvasStore((s) => s.enterScope);
  const hideNode = useCanvasStore((s) => s.hideNode);
  const setSelection = useCanvasStore((s) => s.setSelection);

  const innerW = Math.max(40, d.width - PAD * 2);
  const innerH = Math.max(34, d.height - HEADER_H - PAD * 2);

  const rects = useMemo(() => {
    const items: TreemapItem[] = d.memberFiles.map((f) => ({
      id: f.id,
      label: f.name,
      value: Math.max(1, f.metrics.loc),
      kind: 'file',
    }));
    return computeSquarifiedTreemap(items, innerW, innerH);
  }, [d.memberFiles, innerW, innerH]);

  const handleOpenView = (e: React.MouseEvent) => {
    e.stopPropagation();
    enterScope({
      kind: 'component',
      groupId: d.group.id,
      label: `Component: ${d.group.name}`,
      color: d.group.color,
    });
    if (d.group.memberFileIds.length > 0) {
      postToHost({ type: 'REQUEST_LSP_ENRICH', fileIds: d.group.memberFileIds });
    }
  };

  return (
    <div
      className={`cg-component-node ${selected || isStoreSelected ? 'cg-node-selected' : ''}`}
      style={{
        width: d.width,
        height: d.height,
        borderColor: d.group.color,
        background: `linear-gradient(160deg, ${d.group.color}18 0%, var(--cg-surface) 45%)`,
        boxShadow: isHighlighted
          ? `0 0 0 3px ${d.group.color}77, 0 10px 28px ${d.group.color}28`
          : `0 0 0 1px ${d.group.color}44, var(--cg-shadow)`,
      }}
      onMouseEnter={() => setHoveredGroupId(d.group.id)}
      onMouseLeave={() => setHoveredGroupId(null)}
      onDoubleClick={handleOpenView}
    >
      {/* Distinct top pill badge identifying Component Group */}
      <div
        className="cg-component-pill"
        style={{ background: d.group.color }}
      >
        COMPONENT
      </div>

      <Handle type="target" position={Position.Left} style={{ background: d.group.color }} />
      <Handle type="source" position={Position.Right} style={{ background: d.group.color }} />

      <div
        className="cg-component-header"
        style={{
          height: HEADER_H,
          borderBottomColor: `${d.group.color}55`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: d.group.color,
              boxShadow: `0 0 7px ${d.group.color}`,
              flexShrink: 0,
            }}
          />
          <span className="cg-file-title" title={`Shared Component Group: ${d.group.name}`}>
            {d.group.name}
          </span>
          <span className="cg-metric-chip">
            {d.group.consumerFileIds.length} refs
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
          {showToolbar && (
            <>
              <button
                className="cg-btn"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={handleOpenView}
                title="Expand component group into its own scoped dependency view"
              >
                <Maximize2 size={11} /> Open
              </button>
              <button
                className="cg-btn"
                style={{ width: 22, height: 22, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  hideNode(d.group.id);
                }}
                title="Hide component group and all its connections from CodeGraph"
              >
                <EyeOff size={11} />
              </button>
              <button
                className={`cg-btn ${d.group.usePins ? 'active' : ''}`}
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleGroupPinMode(d.group.id);
                }}
                title={
                  d.group.usePins
                    ? 'Linked via colored border pins (click for full lines)'
                    : 'Showing full lines (click for colored border pins)'
                }
              >
                {d.group.usePins ? <CircleDot size={11} color={d.group.color} /> : <Cable size={11} />}
              </button>
            </>
          )}
        </div>
      </div>

      <div
        className="cg-treemap-body"
        style={{ position: 'relative', width: innerW, height: innerH, margin: PAD }}
      >
        {rects.map((r) => (
          <div
            key={r.item.id}
            className="cg-treemap-tile"
            style={{
              left: r.x + 1,
              top: r.y + 1,
              width: Math.max(0, r.width - 2),
              height: Math.max(0, r.height - 2),
              background: `${d.group.color}22`,
              borderColor: `${d.group.color}88`,
            }}
            onClick={(e) => {
              e.stopPropagation();
              postToHost({ type: 'OPEN_IN_EDITOR', fileId: r.item.id });
            }}
            title={`${r.item.id} (${r.item.value} LOC) — click to open file`}
          >
            {r.width >= 42 && r.height >= 16 && (
              <div className="cg-tile-label">{r.item.label}</div>
            )}
          </div>
        ))}
      </div>

      {d.externalIn && d.externalIn.length > 0 && (
        <div
          className="cg-ext-arrow cg-ext-arrow-in"
          onClick={(e) => {
            e.stopPropagation();
            setSelection(d.group.id, null);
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
            setSelection(d.group.id, null);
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
    </div>
  );
});

ComponentGroupNode.displayName = 'ComponentGroupNode';

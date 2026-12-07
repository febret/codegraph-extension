import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ExternalLink, EyeOff, Pin } from 'lucide-react';
import type { FileDiffSummary, FileNodeIR, SizeMetric } from '@codegraph/shared';
import { useCanvasStore } from '../../store/canvas-store';
import { postToHost } from '../../bridge/vscode-api';
import { languageColor } from '../sizing';
import { SymbolTreemap } from '../SymbolTreemap';
import type { NodeComponentPin } from '../component-grouping';
import type { ExternalArrowItem } from '../graph-projection';

export interface FileNodeData {
  file: FileNodeIR;
  lod: 1 | 2 | 3;
  sizeMetric: SizeMetric;
  sizeRatio: number;
  width: number;
  height: number;
  capped?: boolean;
  pinned?: boolean;
  dimmed?: boolean;
  diff?: FileDiffSummary;
  componentPins?: NodeComponentPin[];
  externalIn?: ExternalArrowItem[];
  externalOut?: ExternalArrowItem[];
  [key: string]: unknown;
}

const HEADER_HEIGHT = 33;
const TREEMAP_PAD = 5;

export const FileNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const d = data as FileNodeData;
  const togglePinNode = useCanvasStore((s) => s.togglePinNode);
  const hideNode = useCanvasStore((s) => s.hideNode);
  const setHoveredGroupId = useCanvasStore((s) => s.setHoveredGroupId);
  const setSelection = useCanvasStore((s) => s.setSelection);
  const diffSource = useCanvasStore((s) => s.diffSource);
  const isStoreSelected = useCanvasStore((s) => s.selectedNodeId === d.file.id);
  const showToolbar = useCanvasStore((s) => s.view.visual?.showNodeToolbar ?? true);

  // Granular selector: only re-renders when THIS node's highlight/dim state flips
  const pinGroupIds = useMemo(
    () => new Set((d.componentPins ?? []).map((p) => p.groupId)),
    [d.componentPins]
  );
  const hoverState = useCanvasStore((s) => {
    if (s.hoveredGroupId === null) return 0;
    return pinGroupIds.has(s.hoveredGroupId) ? 1 : -1;
  });

  const innerW = Math.max(40, d.width - TREEMAP_PAD * 2 - 3); // account for 3px left language stripe
  const innerH = Math.max(32, d.height - HEADER_HEIGHT - TREEMAP_PAD * 2);

  let diffClass = '';
  if (d.diff) {
    if (d.diff.status === 'added') diffClass = 'diff-added';
    else if (d.diff.status === 'modified') diffClass = 'diff-modified';
    else if (d.diff.status === 'deleted') diffClass = 'diff-deleted';
    else if (d.diff.blastRadiusHop) diffClass = 'diff-blast';
  }

  const langColor = languageColor(d.file.language);

  return (
    <div
      className={`cg-file-node ${diffClass} ${d.dimmed || hoverState === -1 ? 'cg-node-dimmed' : ''} ${hoverState === 1 ? 'cg-pin-highlight' : ''} ${selected || isStoreSelected ? 'cg-node-selected' : ''}`}
      style={{
        width: d.width,
        height: d.height,
        borderLeftColor: langColor,
      }}
    >
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />

      <div
        className="cg-file-header"
        style={{ height: HEADER_HEIGHT }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          postToHost({
            type: 'OPEN_IN_EDITOR',
            fileId: d.file.id,
            openDiff: Boolean(d.diff && d.diff.status !== 'unchanged'),
            diffSource,
          });
        }}
        title={`${d.file.id} · ${d.file.metrics.loc} LOC · ${d.file.metrics.symbolCount} symbols (double-click to open)`}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <span className="cg-file-title cg-mono">{d.file.name}</span>
          <span className="cg-metric-chip">
            {d.file.metrics.loc}L{d.capped ? '+' : ''}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
          {d.diff && d.diff.status !== 'unchanged' && (
            <span className={`cg-badge ${d.diff.status}`}>
              {d.diff.status === 'added' && `+${d.diff.linesAdded}`}
              {d.diff.status === 'modified' && `+${d.diff.linesAdded}/-${d.diff.linesRemoved}`}
              {d.diff.status === 'deleted' && 'DEL'}
            </span>
          )}
          {d.diff?.blastRadiusHop && (
            <span className="cg-badge blast">hop {d.diff.blastRadiusHop}</span>
          )}
          {showToolbar && (
            <>
              <button
                className={`cg-btn ${d.pinned ? 'active' : ''}`}
                style={{ width: 21, height: 21, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePinNode(d.file.id);
                }}
                title={d.pinned ? 'Unpin position' : 'Pin position'}
              >
                <Pin size={11} />
              </button>
              <button
                className="cg-btn"
                style={{ width: 21, height: 21, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  hideNode(d.file.id);
                }}
                title="Hide file and all its connections from CodeGraph"
              >
                <EyeOff size={11} />
              </button>
              <button
                className="cg-btn"
                style={{ width: 21, height: 21, padding: 0, justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  postToHost({ type: 'OPEN_IN_EDITOR', fileId: d.file.id });
                }}
                title="Open in VS Code"
              >
                <ExternalLink size={11} />
              </button>
            </>
          )}
        </div>
      </div>

      <SymbolTreemap
        file={d.file}
        width={innerW}
        height={innerH}
        lod={d.lod}
        diff={d.diff}
        margin={TREEMAP_PAD}
      />

      {/* Simple incoming external arrow stub (shown in expanded views) */}
      {d.externalIn && d.externalIn.length > 0 && (
        <div
          className="cg-ext-arrow cg-ext-arrow-in"
          onClick={(e) => {
            e.stopPropagation();
            setSelection(d.file.id, null);
          }}
          title={`Incoming external (${d.externalIn.length}):\n${d.externalIn
            .slice(0, 8)
            .map((x) => `← ${x.fileId}${x.symbols.length ? ` (${x.symbols.slice(0, 3).join(', ')})` : ''}`)
            .join('\n')}`}
        >
          <span>{d.externalIn.length}</span>
          <span className="cg-ext-glyph">→</span>
        </div>
      )}

      {/* Simple outgoing external arrow stub (shown in expanded views) */}
      {d.externalOut && d.externalOut.length > 0 && (
        <div
          className="cg-ext-arrow cg-ext-arrow-out"
          onClick={(e) => {
            e.stopPropagation();
            setSelection(d.file.id, null);
          }}
          title={`Outgoing external (${d.externalOut.length}):\n${d.externalOut
            .slice(0, 8)
            .map((x) => `→ ${x.fileId}${x.symbols.length ? ` (${x.symbols.slice(0, 3).join(', ')})` : ''}`)
            .join('\n')}`}
        >
          <span className="cg-ext-glyph">→</span>
          <span>{d.externalOut.length}</span>
        </div>
      )}

      {d.componentPins && d.componentPins.length > 0 && (
        <div className="cg-border-pins" title="Shared component dependencies (hover to trace, click to inspect)">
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
              title={`${pin.groupName}${pin.symbols.length > 0 ? ` · ${pin.symbols.slice(0, 5).join(', ')}` : ''}`}
            />
          ))}
        </div>
      )}
    </div>
  );
});

FileNode.displayName = 'FileNode';

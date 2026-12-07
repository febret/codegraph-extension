import React, { useMemo, useState } from 'react';
import {
  Cable,
  CircleDot,
  Eye,
  EyeOff,
  ExternalLink,
  Maximize2,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { ComponentGroup } from '../canvas/component-grouping';
import { SymbolTreemap, type HoveredSymbolInfo } from '../canvas/SymbolTreemap';
import { computeSquarifiedTreemap, type TreemapItem } from '../canvas/treemap';
import { languageColor } from '../canvas/sizing';
import { useCanvasStore } from '../store/canvas-store';
import { postToHost } from '../bridge/vscode-api';

const PREVIEW_W = 262;
const PREVIEW_H = 186;

interface InspectorPanelProps {
  componentGroups: ComponentGroup[];
}

export const InspectorPanel: React.FC<InspectorPanelProps> = React.memo(({ componentGroups }) => {
  const {
    graph,
    viewName,
    componentGroupingEnabled,
    mutedEdges,
    hiddenNodes,
    virtualEdges,
    wireTies,
    edgeWaypoints,
    viewNames,
    diffResult,
    snapshots,
    selectedNodeId,
    selectedEdgeId,
    blastRadiusDepth,
  } = useCanvasStore(
    useShallow((s) => ({
      graph: s.graph,
      viewName: s.view.name,
      componentGroupingEnabled: s.view.componentGroupingEnabled,
      mutedEdges: s.view.mutedEdges,
      hiddenNodes: s.view.hiddenNodes ?? [],
      virtualEdges: s.view.virtualEdges,
      wireTies: s.view.wireTies ?? [],
      edgeWaypoints: s.view.edgeWaypoints ?? {},
      viewNames: s.viewNames,
      diffResult: s.diffResult,
      snapshots: s.snapshots,
      selectedNodeId: s.selectedNodeId,
      selectedEdgeId: s.selectedEdgeId,
      blastRadiusDepth: s.blastRadiusDepth,
    }))
  );

  const toggleMuteEdge = useCanvasStore((s) => s.toggleMuteEdge);
  const hideNode = useCanvasStore((s) => s.hideNode);
  const unhideNode = useCanvasStore((s) => s.unhideNode);
  const restoreAllHiddenNodes = useCanvasStore((s) => s.restoreAllHiddenNodes);
  const toggleGroupPinMode = useCanvasStore((s) => s.toggleGroupPinMode);
  const setHoveredGroupId = useCanvasStore((s) => s.setHoveredGroupId);
  const enterScope = useCanvasStore((s) => s.enterScope);
  const removeVirtualEdge = useCanvasStore((s) => s.removeVirtualEdge);
  const rotateWireTie = useCanvasStore((s) => s.rotateWireTie);
  const removeWireTie = useCanvasStore((s) => s.removeWireTie);
  const clearAllWireTies = useCanvasStore((s) => s.clearAllWireTies);
  const clearEdgeWaypoints = useCanvasStore((s) => s.clearEdgeWaypoints);
  const setDiffSource = useCanvasStore((s) => s.setDiffSource);
  const requestFocusFile = useCanvasStore((s) => s.requestFocusFile);

  const [hoveredSym, setHoveredSym] = useState<HoveredSymbolInfo | null>(null);

  const selectedFile = graph && selectedNodeId
    ? graph.files[selectedNodeId] ?? diffResult?.tombstoneFiles[selectedNodeId] ?? null
    : null;
  const selectedDir = graph && selectedNodeId?.startsWith('dir:')
    ? graph.directories[selectedNodeId.slice(4)] ?? null
    : null;
  const selectedCompGroup = selectedNodeId?.startsWith('comp:')
    ? componentGroups.find((g) => g.id === selectedNodeId) ?? null
    : null;

  // Space-filling treemap rects for Directory preview
  const dirPreviewRects = useMemo(() => {
    if (!graph || !selectedDir) return [];
    const prefix = selectedDir.id ? `${selectedDir.id}/` : '';
    const files = Object.values(graph.files).filter((f) =>
      selectedDir.id ? f.id.startsWith(prefix) : true
    );
    const items: TreemapItem[] = files.slice(0, 48).map((f) => ({
      id: f.id,
      label: f.name,
      value: Math.max(1, f.metrics.loc),
      kind: 'file',
    }));
    return computeSquarifiedTreemap(items, PREVIEW_W, 150);
  }, [graph, selectedDir]);

  // Space-filling treemap rects for Component Group preview
  const compPreviewRects = useMemo(() => {
    if (!graph || !selectedCompGroup) return [];
    const items: TreemapItem[] = selectedCompGroup.memberFileIds
      .map((fid) => graph.files[fid])
      .filter(Boolean)
      .map((f) => ({
        id: f.id,
        label: f.name,
        value: Math.max(1, f.metrics.loc),
        kind: 'file',
      }));
    return computeSquarifiedTreemap(items, PREVIEW_W, 150);
  }, [graph, selectedCompGroup]);

  if (!graph) return null;

  const selectedTie = selectedNodeId?.startsWith('tie-')
    ? wireTies.find((t) => t.id === selectedNodeId) ?? null
    : null;
  const selectedEdge = selectedEdgeId ? graph.edges[selectedEdgeId] : null;
  const selectedVirtualEdge = selectedEdgeId
    ? virtualEdges.find((e) => e.id === selectedEdgeId)
    : null;

  const inboundEdges = selectedFile
    ? Object.values(graph.edges).filter((e) => e.target === selectedFile.id)
    : [];
  const outboundEdges = selectedFile
    ? Object.values(graph.edges).filter((e) => e.source === selectedFile.id)
    : [];

  return (
    <aside className="cg-inspector">
      <div>
        <div className="cg-section-title">Saved Views (.codegraph/)</div>
        <select
          className="cg-select"
          style={{ width: '100%' }}
          value={viewName}
          onChange={(e) => postToHost({ type: 'LOAD_VIEW', name: e.target.value })}
        >
          {viewNames.map((nm) => (
            <option key={nm} value={nm}>
              {nm}
            </option>
          ))}
        </select>
      </div>

      {componentGroupingEnabled && componentGroups.length > 0 && (
        <div>
          <div className="cg-section-title">Shared Component Pins ({componentGroups.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {componentGroups.map((g) => (
              <div
                key={g.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '3px 6px',
                  borderRadius: 6,
                  background: 'var(--cg-surface-2)',
                  border: `1px solid ${g.color}55`,
                }}
                onMouseEnter={() => setHoveredGroupId(g.id)}
                onMouseLeave={() => setHoveredGroupId(null)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: g.color,
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={`${g.name} (${g.memberFileIds.join(', ')})`}
                  >
                    {g.name}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 3 }}>
                  <button
                    className="cg-btn"
                    style={{ height: 20, padding: '0 5px', fontSize: 10 }}
                    onClick={() =>
                      enterScope({
                        kind: 'component',
                        groupId: g.id,
                        label: `Component: ${g.name}`,
                        color: g.color,
                      })
                    }
                    title="Expand component into its own scoped view"
                  >
                    <Maximize2 size={9} />
                  </button>
                  <button
                    className={`cg-btn ${g.usePins ? 'active' : ''}`}
                    style={{ height: 20, padding: '0 5px', fontSize: 10 }}
                    onClick={() => toggleGroupPinMode(g.id)}
                    title={g.usePins ? 'Switch to full lines' : 'Switch to colored border pins'}
                  >
                    {g.usePins ? <CircleDot size={10} /> : <Cable size={10} />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedCompGroup && (
        <div>
          <div className="cg-section-title">Selected Component Group</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: selectedCompGroup.color,
              }}
            />
            <strong>{selectedCompGroup.name}</strong>
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
            <span className="cg-badge">{selectedCompGroup.memberFileIds.length} files</span>
            <span className="cg-badge">{selectedCompGroup.totalLoc} LOC</span>
            <span className="cg-badge">{selectedCompGroup.consumerFileIds.length} consumers</span>
          </div>
          {compPreviewRects.length > 0 && (
            <div
              className="cg-inspector-preview"
              style={{ borderColor: selectedCompGroup.color, marginBottom: 8 }}
            >
              <div
                className="cg-treemap-body"
                style={{ position: 'relative', width: PREVIEW_W, height: 150 }}
              >
                {compPreviewRects.map((r) => (
                  <div
                    key={r.item.id}
                    className="cg-treemap-tile"
                    style={{
                      left: r.x + 1,
                      top: r.y + 1,
                      width: Math.max(0, r.width - 2),
                      height: Math.max(0, r.height - 2),
                      background: `${selectedCompGroup.color}24`,
                      borderColor: `${selectedCompGroup.color}88`,
                    }}
                    onClick={() => requestFocusFile(r.item.id)}
                    title={`${r.item.id} (${r.item.value} LOC) — click to focus in canvas`}
                  >
                    {r.width >= 38 && r.height >= 16 && (
                      <div className="cg-tile-label">{r.item.label}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <button
            className="cg-btn primary"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }}
            onClick={() =>
              enterScope({
                kind: 'component',
                groupId: selectedCompGroup.id,
                label: `Component: ${selectedCompGroup.name}`,
                color: selectedCompGroup.color,
              })
            }
          >
            <Maximize2 size={11} /> Open Component View
          </button>
          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }}
            onClick={() => hideNode(selectedCompGroup.id)}
          >
            <EyeOff size={11} /> Hide from CodeGraph
          </button>
          <div className="cg-section-title">Member Files</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {selectedCompGroup.memberFileIds.map((fid) => (
              <div
                key={fid}
                className="cg-symbol-row"
                onClick={() => postToHost({ type: 'OPEN_IN_EDITOR', fileId: fid })}
              >
                <span>{fid}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedDir && (
        <div>
          <div className="cg-section-title">Selected Directory</div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{selectedDir.id || selectedDir.name}</div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
            <span className="cg-badge">{selectedDir.fileCount} files</span>
            <span className="cg-badge">{selectedDir.aggregatedMetrics.loc} LOC</span>
            <span className="cg-badge">{selectedDir.aggregatedMetrics.symbolCount} syms</span>
          </div>
          {dirPreviewRects.length > 0 && (
            <div
              className="cg-inspector-preview"
              style={{ borderStyle: 'dashed', borderColor: 'var(--cg-dir-border)', marginBottom: 8 }}
            >
              <div
                className="cg-treemap-body"
                style={{ position: 'relative', width: PREVIEW_W, height: 150 }}
              >
                {dirPreviewRects.map((r) => {
                  const f = graph.files[r.item.id];
                  const color = f ? languageColor(f.language) : '#3b82f6';
                  return (
                    <div
                      key={r.item.id}
                      className="cg-treemap-tile"
                      style={{
                        left: r.x + 1,
                        top: r.y + 1,
                        width: Math.max(0, r.width - 2),
                        height: Math.max(0, r.height - 2),
                        background: `${color}26`,
                        borderColor: `${color}88`,
                      }}
                      onClick={() => requestFocusFile(r.item.id)}
                      title={`${r.item.id} (${r.item.value} LOC) — click to focus in canvas`}
                    >
                      {r.width >= 38 && r.height >= 16 && (
                        <div className="cg-tile-label">{r.item.label}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <button
            className="cg-btn primary"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
            onClick={() =>
              enterScope({
                kind: 'directory',
                dirId: selectedDir.id,
                label: selectedDir.id || selectedDir.name,
              })
            }
          >
            <Maximize2 size={11} /> Open Directory View
          </button>
          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => hideNode(`dir:${selectedDir.id}`)}
          >
            <EyeOff size={11} /> Hide from CodeGraph
          </button>
        </div>
      )}

      {selectedTie && (
        <div>
          <div className="cg-section-title">Selected Wire Tie</div>
          <div style={{ display: 'flex', gap: 5, marginBottom: 8 }}>
            <span className="cg-badge">{selectedTie.edgeIds.length} clamped wires</span>
            <span className="cg-badge">{selectedTie.angle}°</span>
          </div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <button
              className="cg-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => rotateWireTie(selectedTie.id, 15)}
            >
              <RotateCw size={11} /> Rotate 15°
            </button>
            <button
              className="cg-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => removeWireTie(selectedTie.id)}
            >
              <Trash2 size={11} /> Release
            </button>
          </div>
        </div>
      )}

      {selectedFile && (
        <div>
          <div className="cg-section-title">Selected File</div>
          <div style={{ fontWeight: 700, wordBreak: 'break-all', marginBottom: 4 }}>
            {selectedFile.id}
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
            <span className="cg-badge">{selectedFile.language}</span>
            <span className="cg-badge">{selectedFile.metrics.loc} LOC</span>
            <span className="cg-badge">{selectedFile.metrics.symbolCount} symbols</span>
          </div>

          <div
            className="cg-inspector-preview"
            style={{
              borderLeftWidth: 4,
              borderLeftColor: languageColor(selectedFile.language),
              marginBottom: 8,
            }}
          >
            <SymbolTreemap
              file={selectedFile}
              width={PREVIEW_W - 2}
              height={PREVIEW_H}
              lod={3}
              diff={diffResult?.files[selectedFile.id]}
              onHoverSymbol={setHoveredSym}
            />
            <div className="cg-inspector-preview-caption">
              {hoveredSym ? (
                <>
                  <div style={{ fontWeight: 700, color: 'var(--cg-text)' }}>
                    {hoveredSym.label}{' '}
                    <span style={{ fontWeight: 500, color: 'var(--cg-text-muted)' }}>
                      ({hoveredSym.kind}, {hoveredSym.loc}L)
                    </span>
                  </div>
                  {hoveredSym.calls.length > 0 && (
                    <div style={{ color: '#38bdf8' }}>
                      Calls/refs: {hoveredSym.calls.slice(0, 5).join(', ')}
                    </div>
                  )}
                  {hoveredSym.calledBy.length > 0 && (
                    <div style={{ color: '#f59e0b' }}>
                      Used by: {hoveredSym.calledBy.slice(0, 5).join(', ')}
                    </div>
                  )}
                  {hoveredSym.calls.length === 0 && hoveredSym.calledBy.length === 0 && (
                    <div style={{ color: 'var(--cg-text-muted)' }}>No intra-file symbol links</div>
                  )}
                </>
              ) : (
                <span style={{ color: 'var(--cg-text-muted)' }}>
                  Hover a symbol to trace intra-file links · Click to jump
                </span>
              )}
            </div>
          </div>

          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
            onClick={() => postToHost({ type: 'OPEN_IN_EDITOR', fileId: selectedFile.id })}
          >
            <ExternalLink size={12} /> Open in VS Code Editor
          </button>
          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}
            onClick={() => hideNode(selectedFile.id)}
          >
            <EyeOff size={12} /> Hide from CodeGraph
          </button>

          <div className="cg-section-title">Imported By ({inboundEdges.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 8 }}>
            {inboundEdges.slice(0, 10).map((e) => (
              <div key={e.id} style={{ fontSize: 11, color: 'var(--cg-text-muted)' }}>
                ← {e.source} ({e.symbols.length})
              </div>
            ))}
          </div>

          <div className="cg-section-title">Depends On ({outboundEdges.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {outboundEdges.slice(0, 10).map((e) => (
              <div key={e.id} style={{ fontSize: 11, color: 'var(--cg-text-muted)' }}>
                → {e.target} ({e.symbols.length})
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedEdge && (
        <div>
          <div className="cg-section-title">Dependency Connection</div>
          <div style={{ fontSize: 11, marginBottom: 6, wordBreak: 'break-all' }}>
            <strong>{selectedEdge.source}</strong> → <strong>{selectedEdge.target}</strong>
          </div>
          <div style={{ display: 'flex', gap: 5, marginBottom: 8 }}>
            <span className="cg-badge">{selectedEdge.kind}</span>
            <span className="cg-badge">
              {selectedEdge.provenance === 'lsp' ? 'Verified (LSP)' : 'Static AST'}
            </span>
          </div>
          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
            onClick={() => toggleMuteEdge(selectedEdge.id)}
          >
            <EyeOff size={12} /> Mute This Connection
          </button>
          {(edgeWaypoints[selectedEdge.id]?.length ?? 0) > 0 && (
            <button
              className="cg-btn"
              style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }}
              onClick={() => clearEdgeWaypoints(selectedEdge.id)}
            >
              <Trash2 size={12} /> Delete {edgeWaypoints[selectedEdge.id].length} Control Point
              {edgeWaypoints[selectedEdge.id].length > 1 ? 's' : ''}
            </button>
          )}
          <div className="cg-section-title">Crossing Symbols ({selectedEdge.symbols.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {selectedEdge.symbols.map((s, idx) => (
              <div
                key={idx}
                className="cg-symbol-row"
                onClick={() =>
                  postToHost({ type: 'OPEN_IN_EDITOR', fileId: selectedEdge.source, line: s.sourceLine })
                }
              >
                <span>{s.symbolName}</span>
                <span style={{ color: 'var(--cg-text-muted)' }}>L{s.sourceLine}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedVirtualEdge && (
        <div>
          <div className="cg-section-title">Custom Virtual Connection</div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{selectedVirtualEdge.label}</div>
          <button
            className="cg-btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => removeVirtualEdge(selectedVirtualEdge.id)}
          >
            <Trash2 size={12} /> Remove Virtual Link
          </button>
        </div>
      )}

      {wireTies.length > 0 && (
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 6,
            }}
          >
            <div className="cg-section-title" style={{ marginBottom: 0 }}>
              Zip Ties ({wireTies.length})
            </div>
            <button
              className="cg-btn"
              style={{ height: 19, padding: '0 6px', fontSize: 10 }}
              onClick={clearAllWireTies}
              title="Delete all zip ties"
            >
              Clear All
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {wireTies.map((tie, idx) => (
              <div
                key={tie.id}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}
              >
                <span style={{ fontSize: 10.5, color: 'var(--cg-text-muted)' }}>
                  Tie #{idx + 1} · {tie.edgeIds.length} wires ({tie.angle}°)
                </span>
                <button
                  className="cg-btn"
                  style={{ height: 20, padding: '0 6px' }}
                  onClick={() => removeWireTie(tie.id)}
                  title="Delete zip tie"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {hiddenNodes.length > 0 && (
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 6,
            }}
          >
            <div className="cg-section-title" style={{ marginBottom: 0 }}>
              Hidden Nodes ({hiddenNodes.length})
            </div>
            <button
              className="cg-btn"
              style={{ height: 19, padding: '0 6px', fontSize: 10 }}
              onClick={restoreAllHiddenNodes}
              title="Restore all hidden nodes"
            >
              Restore All
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {hiddenNodes.map((nid) => (
              <div
                key={nid}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    color: 'var(--cg-text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={nid}
                >
                  {nid}
                </span>
                <button
                  className="cg-btn"
                  style={{ height: 20, padding: '0 6px' }}
                  onClick={() => unhideNode(nid)}
                  title="Restore node"
                >
                  <Eye size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {mutedEdges.length > 0 && (
        <div>
          <div className="cg-section-title">Muted Connections ({mutedEdges.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {mutedEdges.map((edgeId) => (
              <div
                key={edgeId}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    color: 'var(--cg-text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {edgeId}
                </span>
                <button
                  className="cg-btn"
                  style={{ height: 20, padding: '0 6px' }}
                  onClick={() => toggleMuteEdge(edgeId)}
                  title="Restore edge"
                >
                  <Eye size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {snapshots.length > 0 && (
        <div>
          <div className="cg-section-title">Agent Baselines ({snapshots.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}
              >
                <button
                  className="cg-btn"
                  style={{ flex: 1, justifyContent: 'flex-start', overflow: 'hidden' }}
                  onClick={() => {
                    const src = { kind: 'agent-snapshot' as const, snapshotId: snap.id };
                    setDiffSource(src);
                    postToHost({ type: 'SET_DIFF_SOURCE', source: src, blastRadiusDepth });
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{snap.label}</span>
                </button>
                <button
                  className="cg-btn"
                  style={{ width: 24, padding: 0, justifyContent: 'center' }}
                  onClick={() => postToHost({ type: 'DELETE_AGENT_SNAPSHOT', snapshotId: snap.id })}
                  title="Delete snapshot"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--cg-border)' }}>
        <div className="cg-section-title">Workspace Stats</div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <span className="cg-badge">{Object.keys(graph.files).length} files</span>
          <span className="cg-badge">{Object.keys(graph.edges).length} edges</span>
          <span className="cg-badge">{wireTies.length} ties</span>
        </div>
      </div>
    </aside>
  );
});

InspectorPanel.displayName = 'InspectorPanel';

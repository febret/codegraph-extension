import React from 'react';
import {
  Cable,
  Camera,
  CircleDot,
  Download,
  GitCompare,
  Layers,
  Link2,
  Maximize2,
  PanelRight,
  PanelRightClose,
  Redo2,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sparkles,
  SquareDashed,
  StickyNote,
  Undo2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { DiffSource, LayoutAlgorithm, SizeMetric } from '@codegraph/shared';
import { useCanvasStore } from '../store/canvas-store';
import { postToHost } from '../bridge/vscode-api';

interface ToolbarProps {
  onRelayout: () => void;
  onFitView: () => void;
  onExportMermaid: () => void;
  onAutoBundle: () => void;
  componentGroupCount: number;
}

export const Toolbar: React.FC<ToolbarProps> = React.memo(
  ({ onRelayout, onFitView, onExportMermaid, onAutoBundle, componentGroupCount }) => {
    const {
      componentGroupingEnabled,
      layoutAlgorithm,
      sizeMetric,
      dirtyView,
      canUndo,
      canRedo,
      hasGit,
      gitRefs,
      snapshots,
      diffSource,
      blastRadiusDepth,
      diffOnlyFilter,
      searchQuery,
      connectMode,
      tieMode,
      inspectorVisible,
    } = useCanvasStore(
      useShallow((s) => ({
        componentGroupingEnabled: s.view.componentGroupingEnabled,
        layoutAlgorithm: s.view.layoutAlgorithm,
        sizeMetric: s.view.sizeMetric,
        dirtyView: s.dirtyView,
        canUndo: s.pastViews.length > 0,
        canRedo: s.futureViews.length > 0,
        hasGit: s.hasGit,
        gitRefs: s.gitRefs,
        snapshots: s.snapshots,
        diffSource: s.diffSource,
        blastRadiusDepth: s.blastRadiusDepth,
        diffOnlyFilter: s.diffOnlyFilter,
        searchQuery: s.searchQuery,
        connectMode: s.connectMode,
        tieMode: s.tieMode,
        inspectorVisible: s.view.visual?.showInspector ?? true,
      }))
    );

    const setSizeMetric = useCanvasStore((s) => s.setSizeMetric);
    const setLayoutAlgorithm = useCanvasStore((s) => s.setLayoutAlgorithm);
    const toggleComponentGrouping = useCanvasStore((s) => s.toggleComponentGrouping);
    const setDiffSource = useCanvasStore((s) => s.setDiffSource);
    const setBlastRadiusDepth = useCanvasStore((s) => s.setBlastRadiusDepth);
    const setDiffOnlyFilter = useCanvasStore((s) => s.setDiffOnlyFilter);
    const setSearchQuery = useCanvasStore((s) => s.setSearchQuery);
    const setConnectMode = useCanvasStore((s) => s.setConnectMode);
    const setTieMode = useCanvasStore((s) => s.setTieMode);
    const addCustomGroup = useCanvasStore((s) => s.addCustomGroup);
    const addNote = useCanvasStore((s) => s.addNote);
    const undo = useCanvasStore((s) => s.undo);
    const redo = useCanvasStore((s) => s.redo);
    const markViewSaved = useCanvasStore((s) => s.markViewSaved);
    const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
    const updateVisualSettings = useCanvasStore((s) => s.updateVisualSettings);

    const handleDiffSelect = (val: string) => {
      let next: DiffSource | null = null;
      if (val === 'git-working-tree') next = { kind: 'git-working-tree' };
      else if (val === 'git-staged') next = { kind: 'git-staged' };
      else if (val.startsWith('ref:')) next = { kind: 'git-ref', baseRef: val.slice(4) };
      else if (val.startsWith('snap:')) next = { kind: 'agent-snapshot', snapshotId: val.slice(5) };

      setDiffSource(next);
      if (!next) setDiffOnlyFilter(false);
      postToHost({ type: 'SET_DIFF_SOURCE', source: next, blastRadiusDepth });
    };

    const currentDiffVal = !diffSource
      ? ''
      : diffSource.kind === 'git-working-tree'
        ? 'git-working-tree'
        : diffSource.kind === 'git-staged'
          ? 'git-staged'
          : diffSource.kind === 'git-ref'
            ? `ref:${diffSource.baseRef}`
            : `snap:${diffSource.snapshotId}`;

    return (
      <div className="cg-toolbar">
        <div className="cg-toolbar-group">
          <Search size={15} color="var(--cg-text-muted)" />
          <input
            className="cg-input"
            style={{ width: 185 }}
            placeholder="Filter (name:, sym:)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="cg-toolbar-group">
          <button
            className={`cg-btn ${componentGroupingEnabled ? 'active' : ''}`}
            onClick={toggleComponentGrouping}
            title="Group co-imported shared components separately and link dependents via colored border pins"
          >
            <CircleDot size={15} /> Component Pins ({componentGroupCount})
          </button>
          <button
            className={`cg-btn ${tieMode ? 'active' : ''}`}
            onClick={() => setTieMode(!tieMode)}
            title="Zip-Tie tool (or hold Z): drag a line across wires to clamp them into a movable ribbon bundle"
          >
            <Cable size={15} /> {tieMode ? 'Drag Across Wires…' : 'Zip Tie (Z)'}
          </button>
          <button
            className="cg-btn"
            onClick={onAutoBundle}
            title="Automatically bundle parallel wire corridors with draggable Zip Ties"
          >
            <Sparkles size={15} /> Auto-Bundle
          </button>
        </div>

        <div className="cg-toolbar-group">
          <Layers size={15} color="var(--cg-text-muted)" />
          <select
            className="cg-select"
            value={layoutAlgorithm}
            onChange={(e) => {
              setLayoutAlgorithm(e.target.value as LayoutAlgorithm);
              setTimeout(onRelayout, 0);
            }}
            title="Auto-layout algorithm"
          >
            <option value="elk-layered">ELK Layered</option>
            <option value="elk-stress">ELK Force</option>
            <option value="radial">Radial</option>
            <option value="grid">Grid</option>
          </select>

          <button className="cg-btn" onClick={onRelayout} title="Re-run layout">
            <RefreshCw size={15} /> Layout
          </button>

          <select
            className="cg-select"
            value={sizeMetric}
            onChange={(e) => setSizeMetric(e.target.value as SizeMetric)}
            title="Node area proportionality metric"
          >
            <option value="loc">Area ∝ LOC</option>
            <option value="symbolCount">Area ∝ Symbols</option>
            <option value="degree">Area ∝ Degree</option>
            <option value="churn">Area ∝ Churn</option>
          </select>
        </div>

        <div className="cg-toolbar-group">
          <GitCompare size={15} color={diffSource ? 'var(--cg-modified)' : 'var(--cg-text-muted)'} />
          <select
            className="cg-select"
            value={currentDiffVal}
            onChange={(e) => handleDiffSelect(e.target.value)}
            title="Diff overlay source"
          >
            <option value="">Diff: Off</option>
            {hasGit && <option value="git-working-tree">Git: Working Tree</option>}
            {hasGit && <option value="git-staged">Git: Staged</option>}
            {hasGit &&
              gitRefs.map((ref) => (
                <option key={ref} value={`ref:${ref}`}>
                  Git vs {ref}
                </option>
              ))}
            {snapshots.map((s) => (
              <option key={s.id} value={`snap:${s.id}`}>
                Agent Baseline: {s.label}
              </option>
            ))}
          </select>

          <button
            className="cg-btn"
            onClick={() => postToHost({ type: 'PIN_AGENT_BASELINE' })}
            title="Pin current codebase state before running a coding agent"
          >
            <Camera size={15} /> Pin Baseline
          </button>

          {diffSource && (
            <>
              <select
                className="cg-select"
                value={blastRadiusDepth}
                onChange={(e) => {
                  const depth = Number(e.target.value);
                  setBlastRadiusDepth(depth);
                  postToHost({ type: 'SET_DIFF_SOURCE', source: diffSource, blastRadiusDepth: depth });
                }}
                title="Blast radius hops"
              >
                <option value={0}>Blast: 0</option>
                <option value={1}>Blast: 1 hop</option>
                <option value={2}>Blast: 2 hops</option>
                <option value={3}>Blast: 3 hops</option>
              </select>
              <button
                className={`cg-btn ${diffOnlyFilter ? 'active' : ''}`}
                onClick={() => setDiffOnlyFilter(!diffOnlyFilter)}
                title="Show only changed files and their blast radius"
              >
                Diff Only
              </button>
            </>
          )}
        </div>

        <div className="cg-toolbar-group">
          <button
            className={`cg-btn ${connectMode ? 'active' : ''}`}
            onClick={() => setConnectMode(!connectMode)}
            title="Draw custom virtual links between nodes"
          >
            <Link2 size={15} /> Link
          </button>
          <button
            className="cg-btn"
            onClick={() =>
              addCustomGroup({
                id: `group-${Date.now()}`,
                label: 'Custom Module Group',
                x: 80,
                y: 80,
                width: 340,
                height: 240,
                memberIds: [],
              })
            }
            title="Add custom logical group frame"
          >
            <SquareDashed size={15} /> Group
          </button>
          <button
            className="cg-btn"
            onClick={() =>
              addNote({
                id: `note-${Date.now()}`,
                x: 120,
                y: 120,
                markdown: 'Architecture note…',
              })
            }
            title="Add sticky note"
          >
            <StickyNote size={15} /> Note
          </button>
        </div>

        <div className="cg-toolbar-group">
          <button className="cg-btn" onClick={undo} disabled={!canUndo} title="Undo">
            <Undo2 size={15} />
          </button>
          <button className="cg-btn" onClick={redo} disabled={!canRedo} title="Redo">
            <Redo2 size={15} />
          </button>
          <button
            className={`cg-btn ${dirtyView ? 'primary' : ''}`}
            onClick={() => {
              postToHost({ type: 'SAVE_VIEW', view: useCanvasStore.getState().view });
              markViewSaved();
            }}
            title="Layout, pins, groups, zip ties & waypoints autosave to .codegraph/ — click to force-save now"
          >
            <Save size={15} /> Save
          </button>
          <button className="cg-btn" onClick={onFitView} title="Fit graph to screen">
            <Maximize2 size={15} />
          </button>
          <button className="cg-btn" onClick={onExportMermaid} title="Export visible graph as Mermaid">
            <Download size={15} />
          </button>
        </div>

        <div className="cg-toolbar-group">
          <button
            className={`cg-btn ${inspectorVisible ? '' : 'active'}`}
            onClick={() => updateVisualSettings({ showInspector: !inspectorVisible })}
            title={inspectorVisible ? 'Hide the right sidebar' : 'Show the right sidebar'}
          >
            {inspectorVisible ? <PanelRightClose size={15} /> : <PanelRight size={15} />}
            {inspectorVisible ? 'Hide Panel' : 'Show Panel'}
          </button>
          <button
            className="cg-btn"
            onClick={() => setSettingsOpen(true)}
            title="Canvas appearance settings (fonts, colors, lines, borders, chrome)"
          >
            <Settings2 size={15} /> Settings
          </button>
        </div>
      </div>
    );
  }
);

Toolbar.displayName = 'Toolbar';

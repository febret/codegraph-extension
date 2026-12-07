import React, { useEffect } from 'react';
import { hexToRgba } from '@codegraph/shared';
import { postToHost, subscribeHostMessages } from './bridge/vscode-api';
import { useCanvasStore } from './store/canvas-store';
import { GraphCanvas } from './canvas/GraphCanvas';

const ToastBanner: React.FC = React.memo(() => {
  const toast = useCanvasStore((s) => s.toast);
  const showToast = useCanvasStore((s) => s.showToast);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => showToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast, showToast]);

  if (!toast) return null;
  return <div className="cg-toast">{toast}</div>;
});
ToastBanner.displayName = 'ToastBanner';

export const App: React.FC = () => {
  const theme = useCanvasStore((s) => s.theme);
  const visual = useCanvasStore((s) => s.view.visual);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }, [theme]);

  // Apply user visual settings as CSS custom properties (empty color = inherit theme)
  useEffect(() => {
    if (!visual) return;
    const root = document.documentElement;
    const applyColor = (name: string, value: string) => {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    };

    applyColor('--cg-accent', visual.accentColor);
    applyColor(
      '--cg-accent-soft',
      visual.accentColor ? hexToRgba(visual.accentColor, 0.16) : ''
    );
    applyColor('--cg-bg', visual.backgroundColor);
    applyColor('--cg-surface', visual.surfaceColor);
    applyColor('--cg-surface-2', visual.surfaceAltColor);
    applyColor('--cg-border', visual.borderColor);
    applyColor('--cg-text', visual.textColor);
    applyColor('--cg-text-muted', visual.mutedTextColor);
    applyColor('--cg-dir-border', visual.directoryBorderColor);

    root.style.setProperty('--cg-title-size', `${visual.titleFontSize}px`);
    root.style.setProperty('--cg-title-cap', `${Math.round(visual.titleFontSize * 1.3)}px`);
    root.style.setProperty('--cg-sym-size', `${visual.symbolFontSize}px`);
    root.style.setProperty('--cg-sym-cap', `${Math.round(visual.symbolFontSize * 1.25)}px`);
    root.style.setProperty('--cg-edge-scale', String(visual.edgeWidth / 2));
    root.style.setProperty('--cg-border-scale', String(visual.borderScale));
    root.style.setProperty('--cg-tile-radius', `${visual.tileRadius}px`);
    root.style.setProperty('--cg-tile-pad', `${visual.tilePadding}px`);
  }, [visual]);

  useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      const store = useCanvasStore.getState();
      switch (msg.type) {
        case 'GRAPH_INIT':
          store.setInit(msg);
          break;
        case 'GRAPH_DELTA':
          store.setGraph(msg.graph);
          break;
        case 'LSP_ENRICHMENT_PATCH': {
          const current = store.graph;
          if (!current) break;
          const nextEdges = { ...current.edges };
          for (const e of msg.updatedEdges) nextEdges[e.id] = e;
          store.setGraph({ ...current, edges: nextEdges });
          break;
        }
        case 'DIFF_RESULT':
          store.setDiffResult(msg.diff);
          break;
        case 'SNAPSHOTS_LIST':
          store.setSnapshots(msg.snapshots);
          break;
        case 'VIEW_LOADED':
          store.setViewLoaded(msg.view, msg.viewNames);
          break;
        case 'THEME_CHANGED':
          store.setTheme(msg.theme);
          break;
        case 'FOCUS_FILE':
          store.requestFocusFile(msg.fileId);
          break;
        case 'STATUS_NOTIFICATION':
          store.showToast(msg.message);
          break;
      }
    });

    postToHost({ type: 'READY' });
    return unsub;
  }, []);

  // Debounced autosave: persist layout/pin/group/tie/waypoint/hide edits into .codegraph/
  // so reloading the VS Code window never loses canvas adjustments.
  useEffect(() => {
    let timer: number | null = null;

    const flush = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      const state = useCanvasStore.getState();
      if (!state.graph || !state.dirtyView) return;
      postToHost({ type: 'SAVE_VIEW', view: state.view, autosave: true });
      state.markViewSaved();
    };

    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, 500);
    };

    const unsub = useCanvasStore.subscribe((state, prevState) => {
      if (!state.graph) return;
      if (state.view === prevState.view) return;
      if (!state.dirtyView) return;
      schedule();
    });

    // Flush immediately when the webview is being hidden/reloaded so the last drag survives.
    const onPageHide = () => flush();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsub();
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const store = useCanvasStore.getState();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (e.key === 'Escape') {
        if (store.settingsOpen) store.setSettingsOpen(false);
        else if (store.tieMode) store.setTieMode(false);
        else if (store.scopeStack.length > 1) store.popScope();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (store.selectedNodeId?.startsWith('tie-')) {
          store.removeWireTie(store.selectedNodeId);
          store.setSelection(null, null);
        } else if (store.selectedEdgeId?.startsWith('ve-')) {
          store.removeVirtualEdge(store.selectedEdgeId);
          store.setSelection(null, null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <GraphCanvas />
      <ToastBanner />
    </>
  );
};

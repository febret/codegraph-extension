import path from 'node:path';
import * as vscode from 'vscode';
import { AnalyzerService } from './analysis/analyzer-service.js';
import { CodeGraphPanelManager } from './webview/panel-manager.js';
import { detectLanguage, toPosixPath } from './scanner/workspace-scanner.js';

let panelManager: CodeGraphPanelManager | null = null;

function getWorkspaceRoot(): string | null {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder ? folder.uri.fsPath : null;
}

export function activate(context: vscode.ExtensionContext): void {
  const getOrCreateManager = (): CodeGraphPanelManager | null => {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('CodeGraph Canvas requires an open workspace folder.');
      return null;
    }
    if (!panelManager) {
      const grammarsDir = path.join(context.extensionPath, 'dist', 'grammars');
      const cacheDir = context.globalStorageUri.fsPath;
      const analyzer = new AnalyzerService({
        workspaceRoot: root,
        grammarsDir,
        cacheDir,
      });
      panelManager = new CodeGraphPanelManager(context, root, analyzer);
    }
    return panelManager;
  };

  // Status bar quick-launch button
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
  statusBar.text = '$(type-hierarchy-sub) CodeGraph';
  statusBar.tooltip = 'Open CodeGraph Dependency Canvas';
  statusBar.command = 'codegraph.openCanvas';
  statusBar.show();
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand('codegraph.openCanvas', async () => {
      await getOrCreateManager()?.open();
    }),
    vscode.commands.registerCommand('codegraph.openDiffMode', async () => {
      await getOrCreateManager()?.open({ initialDiffMode: true });
    }),
    vscode.commands.registerCommand('codegraph.pinBaseline', async () => {
      const label = await vscode.window.showInputBox({
        prompt: 'Optional label for this agent baseline snapshot',
        placeHolder: 'e.g., Before auth refactor',
      });
      if (label === undefined) return;
      await getOrCreateManager()?.pinBaseline(label);
    }),
    vscode.commands.registerCommand('codegraph.refreshGraph', async () => {
      await getOrCreateManager()?.refreshFullGraph();
    }),
    vscode.commands.registerCommand('codegraph.focusFile', async (uri?: vscode.Uri) => {
      const targetUri = uri ?? vscode.window.activeTextEditor?.document.uri;
      const root = getWorkspaceRoot();
      if (!targetUri || !root) return;
      const rel = toPosixPath(path.relative(root, targetUri.fsPath));
      if (!rel || rel.startsWith('..') || !detectLanguage(rel)) return;
      await getOrCreateManager()?.focusFile(rel, true);
    })
  );

  // Sync VS Code Explorer / active editor clicks with CodeGraph canvas
  const activeEditorSub = vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (!panelManager?.isOpen() || !editor || editor.document.uri.scheme !== 'file') return;
    const root = getWorkspaceRoot();
    if (!root) return;
    const rel = toPosixPath(path.relative(root, editor.document.uri.fsPath));
    if (!rel || rel.startsWith('..') || rel.startsWith('.codegraph/')) return;
    if (!detectLanguage(rel)) return;
    void panelManager.focusFile(rel, false);
  });
  context.subscriptions.push(activeEditorSub);

  // Debounced incremental file watcher
  const pendingTimers = new Map<string, NodeJS.Timeout>();
  const scheduleUpdate = (uri: vscode.Uri) => {
    if (!panelManager?.isOpen()) return;
    const root = getWorkspaceRoot();
    if (!root) return;
    const rel = toPosixPath(path.relative(root, uri.fsPath));
    if (!rel || rel.startsWith('..') || rel.startsWith('.codegraph/')) return;
    if (!detectLanguage(rel)) return;

    const prev = pendingTimers.get(rel);
    if (prev) clearTimeout(prev);
    pendingTimers.set(
      rel,
      setTimeout(() => {
        pendingTimers.delete(rel);
        void panelManager?.notifyFileChanged(rel);
      }, 350)
    );
  };

  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{py,pyi,js,jsx,mjs,cjs,ts,tsx,mts,cts,c,h,cc,cpp,cxx,hh,hpp,hxx}');
  watcher.onDidChange(scheduleUpdate);
  watcher.onDidCreate(scheduleUpdate);
  watcher.onDidDelete(scheduleUpdate);
  context.subscriptions.push(watcher);
}

export function deactivate(): void {
  panelManager?.dispose();
  panelManager = null;
}

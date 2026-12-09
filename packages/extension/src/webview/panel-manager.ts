import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type {
  DiffSource,
  HostToWebviewMessage,
  ThemeKind,
  WebviewToHostMessage,
} from '@codegraph/shared';
import { AnalyzerService } from '../analysis/analyzer-service.js';
import { enrichFilesWithLsp } from '../analysis/lsp/lsp-enricher.js';
import { GitDiffProvider } from '../diff/git-diff-provider.js';
import { SnapshotManager } from '../diff/snapshot-manager.js';
import {
  diffFromGitChanges,
  diffGraphs,
  type GitFileSymbolDetail,
} from '../diff/structural-differ.js';
import { ViewStore } from '../persistence/view-store.js';

function getThemeKind(): ThemeKind {
  const kind = vscode.window.activeColorTheme.kind;
  if (kind === vscode.ColorThemeKind.Light) return 'light';
  if (kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight) {
    return 'high-contrast';
  }
  return 'dark';
}

export class CodeGraphPanelManager {
  private panel: vscode.WebviewPanel | null = null;
  private context: vscode.ExtensionContext;
  private workspaceRoot: string;
  private analyzer: AnalyzerService;
  private gitDiff: GitDiffProvider;
  private snapshots: SnapshotManager;
  private viewStore: ViewStore;
  private activeDiffSource: DiffSource | null = null;
  private activeBlastDepth = 0;
  private activeViewName = 'default';
  private pendingFocusFileId: string | null = null;
  private suppressNextEditorFocusUntil = 0;
  private activeViewRestored = false;
  private disposables: vscode.Disposable[] = [];

  constructor(
    context: vscode.ExtensionContext,
    workspaceRoot: string,
    analyzer: AnalyzerService
  ) {
    this.context = context;
    this.workspaceRoot = workspaceRoot;
    this.analyzer = analyzer;
    this.gitDiff = new GitDiffProvider(workspaceRoot);
    this.snapshots = new SnapshotManager(workspaceRoot);
    this.viewStore = new ViewStore(workspaceRoot);
  }

  public isOpen(): boolean {
    return this.panel !== null;
  }

  public postMessage(msg: HostToWebviewMessage): void {
    this.panel?.webview.postMessage(msg);
  }

  public async open(options: { initialDiffMode?: boolean } = {}): Promise<void> {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      if (options.initialDiffMode) {
        await this.applyDiffSource({ kind: 'git-working-tree' }, this.activeBlastDepth);
      }
      return;
    }

    const webviewDist = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(
      'codegraphCanvas',
      `CodeGraph: ${path.basename(this.workspaceRoot)}`,
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [webviewDist],
      }
    );

    this.panel = panel;
    panel.webview.html = this.buildHtml(panel.webview, webviewDist);

    if (options.initialDiffMode) {
      this.activeDiffSource = { kind: 'git-working-tree' };
    }

    const msgSub = panel.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => {
      void this.handleMessage(msg);
    });

    const themeSub = vscode.window.onDidChangeActiveColorTheme(() => {
      this.postMessage({ type: 'THEME_CHANGED', theme: getThemeKind() });
    });

    const disposeSub = panel.onDidDispose(() => {
      this.panel = null;
      this.disposeListeners();
    });

    this.disposables.push(msgSub, themeSub, disposeSub);
  }

  public async focusFile(relPath: string, revealPanel = false): Promise<void> {
    if (!revealPanel && Date.now() < this.suppressNextEditorFocusUntil) {
      return;
    }
    if (!this.panel) {
      if (!revealPanel) return;
      this.pendingFocusFileId = relPath;
      await this.open();
      return;
    }
    if (revealPanel) {
      this.panel.reveal(vscode.ViewColumn.One, false);
    }
    const graph = this.analyzer.getGraph();
    if (graph && graph.files[relPath]) {
      this.postMessage({ type: 'FOCUS_FILE', fileId: relPath });
    } else if (!graph) {
      this.pendingFocusFileId = relPath;
    }
  }

  public async pinBaseline(label?: string): Promise<void> {
    let graph = this.analyzer.getGraph();
    if (!graph) {
      const cfg = vscode.workspace.getConfiguration('codegraph');
      graph = await this.analyzer.analyzeWorkspace({
        maxFiles: cfg.get<number>('maxFiles', 3000),
        excludeGlobs: cfg.get<string[]>('excludeGlobs', []),
      });
    }
    const meta = await this.snapshots.createSnapshot(graph, label);
    const list = await this.snapshots.listSnapshots();
    this.postMessage({ type: 'SNAPSHOTS_LIST', snapshots: list });
    this.postMessage({
      type: 'STATUS_NOTIFICATION',
      level: 'info',
      message: `Pinned agent baseline "${meta.label}" (${meta.fileCount} files).`,
    });
    vscode.window.showInformationMessage(`CodeGraph: Pinned baseline "${meta.label}"`);
  }

  public async notifyFileChanged(relPath: string): Promise<void> {
    if (!this.panel) return;
    const { graph, updated, deleted } = await this.analyzer.updateFile(relPath);
    this.postMessage({
      type: 'GRAPH_DELTA',
      updatedFiles: updated ? [updated] : [],
      deletedFileIds: deleted ? [relPath] : [],
      graph,
    });
    if (this.activeDiffSource) {
      await this.applyDiffSource(this.activeDiffSource, this.activeBlastDepth);
    }
  }

  public async refreshFullGraph(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('codegraph');
    const graph = await this.analyzer.analyzeWorkspace({
      maxFiles: cfg.get<number>('maxFiles', 3000),
      excludeGlobs: cfg.get<string[]>('excludeGlobs', []),
    });
    // Restore the view the user last had open (survives VS Code window reloads)
    if (!this.activeViewRestored) {
      this.activeViewName = await this.viewStore.getActiveViewName();
      this.activeViewRestored = true;
    }
    const [view, viewNames, hasGit, snapshots] = await Promise.all([
      this.viewStore.loadView(this.activeViewName, graph),
      this.viewStore.listViews(),
      this.gitDiff.isGitRepo(),
      this.snapshots.listSnapshots(),
    ]);
    const gitRefs = hasGit ? await this.gitDiff.listRefs() : [];

    this.postMessage({
      type: 'GRAPH_INIT',
      graph,
      view,
      viewNames,
      theme: getThemeKind(),
      gitRefs,
      snapshots,
      hasGit,
    });

    if (this.activeDiffSource) {
      await this.applyDiffSource(this.activeDiffSource, this.activeBlastDepth);
    }

    if (this.pendingFocusFileId && graph.files[this.pendingFocusFileId]) {
      const target = this.pendingFocusFileId;
      this.pendingFocusFileId = null;
      this.postMessage({ type: 'FOCUS_FILE', fileId: target });
    }
  }

  private async handleMessage(msg: WebviewToHostMessage): Promise<void> {
    switch (msg.type) {
      case 'READY':
      case 'REFRESH_GRAPH': {
        await this.refreshFullGraph();
        break;
      }

      case 'REQUEST_FILE_CONTENT': {
        const absPath = path.join(this.workspaceRoot, msg.fileId);
        let content = '';
        try {
          content = await fs.readFile(absPath, 'utf8');
        } catch {
          content = '// File deleted or unreadable';
        }
        let diffText: string | undefined;
        if (msg.diffSource) {
          if (msg.diffSource.kind === 'agent-snapshot') {
            diffText = await this.snapshots.getSnapshotUnifiedDiff(
              msg.diffSource.snapshotId,
              msg.fileId
            );
          } else {
            diffText = await this.gitDiff.getFileUnifiedDiff(msg.fileId, msg.diffSource);
          }
        }
        const graph = this.analyzer.getGraph();
        const language = graph?.files[msg.fileId]?.language ?? 'typescript';
        this.postMessage({
          type: 'FILE_CONTENT_RESPONSE',
          fileId: msg.fileId,
          content,
          diffText,
          language,
        });
        break;
      }

      case 'REQUEST_LSP_ENRICH': {
        const cfg = vscode.workspace.getConfiguration('codegraph');
        if (!cfg.get<boolean>('enableLspEnrichment', true)) return;
        const graph = this.analyzer.getGraph();
        if (!graph || msg.fileIds.length === 0) return;
        const updatedEdges = await enrichFilesWithLsp(this.workspaceRoot, graph, msg.fileIds);
        if (updatedEdges.length > 0) {
          this.postMessage({ type: 'LSP_ENRICHMENT_PATCH', updatedEdges });
        }
        break;
      }

      case 'SAVE_VIEW': {
        this.activeViewName = msg.view.name;
        this.activeViewRestored = true;
        await this.viewStore.saveView(msg.view);
        await this.viewStore.setActiveViewName(msg.view.name);
        if (msg.autosave) break;
        const viewNames = await this.viewStore.listViews();
        this.postMessage({ type: 'VIEW_LOADED', view: msg.view, viewNames });
        this.postMessage({
          type: 'STATUS_NOTIFICATION',
          level: 'info',
          message: `Saved view "${msg.view.name}" to .codegraph/`,
        });
        break;
      }

      case 'LOAD_VIEW': {
        this.activeViewName = msg.name;
        this.activeViewRestored = true;
        await this.viewStore.setActiveViewName(msg.name);
        const graph = this.analyzer.getGraph() ?? undefined;
        const view = await this.viewStore.loadView(msg.name, graph);
        const viewNames = await this.viewStore.listViews();
        this.postMessage({ type: 'VIEW_LOADED', view, viewNames });
        break;
      }

      case 'SET_DIFF_SOURCE': {
        this.activeDiffSource = msg.source;
        this.activeBlastDepth = msg.blastRadiusDepth;
        await this.applyDiffSource(msg.source, msg.blastRadiusDepth);
        break;
      }

      case 'PIN_AGENT_BASELINE': {
        await this.pinBaseline(msg.label);
        break;
      }

      case 'DELETE_AGENT_SNAPSHOT': {
        await this.snapshots.deleteSnapshot(msg.snapshotId);
        const list = await this.snapshots.listSnapshots();
        this.postMessage({ type: 'SNAPSHOTS_LIST', snapshots: list });
        break;
      }

      case 'OPEN_IN_EDITOR': {
        const absPath = path.join(this.workspaceRoot, msg.fileId);
        const uri = vscode.Uri.file(absPath);
        try {
          if (msg.openDiff && msg.diffSource && msg.diffSource.kind !== 'agent-snapshot') {
            await vscode.commands.executeCommand('git.openChange', uri);
            return;
          }
          const doc = await vscode.workspace.openTextDocument(uri);
          this.suppressNextEditorFocusUntil = Date.now() + 600;
          const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
          if (msg.line && msg.line > 0) {
            const pos = new vscode.Position(msg.line - 1, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
          }
        } catch {
          vscode.window.showWarningMessage(`Could not open ${msg.fileId}`);
        }
        break;
      }

      case 'EXPORT_TEXT': {
        const saveUri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(path.join(this.workspaceRoot, msg.filename)),
        });
        if (saveUri) {
          await fs.writeFile(saveUri.fsPath, msg.content, 'utf8');
          vscode.window.showInformationMessage(`Exported ${path.basename(saveUri.fsPath)}`);
        }
        break;
      }
    }
  }

  private async applyDiffSource(source: DiffSource | null, blastDepth: number): Promise<void> {
    if (!source) {
      this.postMessage({ type: 'DIFF_RESULT', diff: null });
      return;
    }

    const graph = this.analyzer.getGraph();
    if (!graph) return;

    if (source.kind === 'agent-snapshot') {
      const snap = await this.snapshots.loadSnapshot(source.snapshotId);
      if (!snap) {
        this.postMessage({
          type: 'STATUS_NOTIFICATION',
          level: 'warning',
          message: 'Baseline snapshot not found.',
        });
        this.postMessage({ type: 'DIFF_RESULT', diff: null });
        return;
      }
      const diff = diffGraphs(snap.graph, graph, source, blastDepth);
      this.postMessage({ type: 'DIFF_RESULT', diff });
      return;
    }

    const changes = await this.gitDiff.getChangedFiles(source);
    const baseRef = source.kind === 'git-ref' ? source.baseRef : 'HEAD';
    const fileDetails = new Map<string, GitFileSymbolDetail>();

    await Promise.all(
      changes.map(async (ch) => {
        const detail: GitFileSymbolDetail = {};

        if (ch.status === 'modified' || ch.status === 'deleted') {
          const baseContent = await this.gitDiff.getFileAtRef(ch.fileId, baseRef);
          if (baseContent !== null) {
            detail.baseContent = baseContent;
            const parsedBase = await this.analyzer.extractSymbolsFromSource(ch.fileId, baseContent);
            if (parsedBase) {
              detail.baseSymbols = parsedBase.symbols;
              detail.baseLoc = parsedBase.loc;
              detail.baseLanguage = parsedBase.language;
            }
          }
        }

        if (ch.status === 'modified' || ch.status === 'added') {
          if (source.kind === 'git-staged') {
            const stagedContent = await this.gitDiff.getFileAtIndex(ch.fileId);
            if (stagedContent !== null) {
              detail.currentContent = stagedContent;
              const parsedStaged = await this.analyzer.extractSymbolsFromSource(
                ch.fileId,
                stagedContent
              );
              if (parsedStaged) {
                detail.currentSymbols = parsedStaged.symbols;
              }
            }
          } else {
            detail.currentSymbols = graph.files[ch.fileId]?.symbols;
            try {
              detail.currentContent = await fs.readFile(
                path.join(this.workspaceRoot, ch.fileId),
                'utf8'
              );
            } catch {
              detail.currentContent = null;
            }
          }
        }

        fileDetails.set(ch.fileId, detail);
      })
    );

    const diff = diffFromGitChanges(graph, changes, source, blastDepth, fileDetails);
    this.postMessage({ type: 'DIFF_RESULT', diff });
  }

  private buildHtml(webview: vscode.Webview, webviewDist: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDist, 'assets', 'index.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDist, 'assets', 'index.css'));

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; worker-src ${webview.cspSource} blob:; img-src ${webview.cspSource} data: blob:; font-src ${webview.cspSource};" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>CodeGraph Canvas</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  private disposeListeners(): void {
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  public dispose(): void {
    this.disposeListeners();
    this.panel?.dispose();
    this.panel = null;
  }
}

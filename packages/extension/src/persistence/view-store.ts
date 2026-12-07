import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createDefaultView,
  normalizeVisualSettings,
  serializeViewDeterministic,
  type CodeGraphViewFile,
  type WorkspaceGraphIR,
} from '@codegraph/shared';

export class ViewStore {
  private baseDir: string;
  private viewsDir: string;
  private statePath: string;

  constructor(workspaceRoot: string) {
    this.baseDir = path.join(workspaceRoot, '.codegraph');
    this.viewsDir = path.join(this.baseDir, 'views');
    this.statePath = path.join(this.baseDir, '.cache', 'ui-state.json');
  }

  async getActiveViewName(): Promise<string> {
    try {
      const raw = await fs.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as { activeView?: unknown };
      if (typeof parsed.activeView === 'string' && parsed.activeView.length > 0) {
        return parsed.activeView;
      }
    } catch {
      // No persisted UI state yet
    }
    return 'default';
  }

  async setActiveViewName(name: string): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.statePath), { recursive: true });
      await fs.writeFile(this.statePath, JSON.stringify({ activeView: name }, null, 2) + '\n', 'utf8');
    } catch {
      // Non-fatal UI state write failure
    }
  }

  private getViewPath(name: string): string {
    const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (safe === 'default') {
      return path.join(this.baseDir, 'default.json');
    }
    return path.join(this.viewsDir, `${safe}.json`);
  }

  private async ensureRepoStructure(): Promise<void> {
    await fs.mkdir(this.viewsDir, { recursive: true });
    const gitignorePath = path.join(this.baseDir, '.gitignore');
    try {
      const content = await fs.readFile(gitignorePath, 'utf8');
      if (!content.includes('.cache/')) {
        await fs.writeFile(gitignorePath, content.trimEnd() + '\n.cache/\n', 'utf8');
      }
    } catch {
      await fs.writeFile(gitignorePath, '.cache/\n', 'utf8');
    }
  }

  async listViews(): Promise<string[]> {
    const names = new Set<string>(['default']);
    try {
      const entries = await fs.readdir(this.viewsDir);
      for (const entry of entries) {
        if (entry.endsWith('.json')) {
          names.add(entry.slice(0, -5));
        }
      }
    } catch {
      // No views dir yet
    }
    return [...names].sort();
  }

  async loadView(name: string, graph?: WorkspaceGraphIR): Promise<CodeGraphViewFile> {
    try {
      const raw = await fs.readFile(this.getViewPath(name), 'utf8');
      const parsed = JSON.parse(raw) as CodeGraphViewFile;
      if (parsed.schemaVersion === 1) {
        return graph ? this.reconcileView(parsed, graph) : parsed;
      }
    } catch {
      // Return fresh default view
    }
    return createDefaultView(name);
  }

  async saveView(view: CodeGraphViewFile): Promise<void> {
    await this.ensureRepoStructure();
    const serialized = serializeViewDeterministic(view);
    await fs.writeFile(this.getViewPath(view.name), serialized, 'utf8');
  }

  /**
   * Prunes stale node/edge references that no longer exist in the workspace graph
   * while preserving custom groups, virtual edges, wire ties, waypoints, and notes.
   *
   * Node override keys may be scoped-view qualified (`<scopeKey>::<nodeId>`), e.g.
   * `dir:src/app::src/helper.ts` or `comp:src/core.ts::src/db.ts`. The final segment is
   * validated against the graph; anything else (component groups, custom groups) is kept.
   */
  private reconcileView(view: CodeGraphViewFile, graph: WorkspaceGraphIR): CodeGraphViewFile {
    const customGroupIds = new Set(view.customGroups.map((g) => g.id));

    const keepNodeKey = (key: string): boolean => {
      const baseId = key.includes('::') ? key.slice(key.lastIndexOf('::') + 2) : key;
      if (baseId === '') return true;
      // Component groups are derived in the webview, so their ids are not in the graph IR.
      if (baseId.startsWith('comp:')) return true;
      if (customGroupIds.has(baseId)) return true;
      if (baseId.startsWith('dir:')) return baseId.slice(4) in graph.directories;
      return baseId in graph.files || baseId in graph.directories;
    };

    const nodes: CodeGraphViewFile['nodes'] = {};
    for (const [id, override] of Object.entries(view.nodes)) {
      if (keepNodeKey(id)) {
        nodes[id] = override;
      }
    }

    const expandedDirs = view.expandedDirs.filter((d) => d === '' || d in graph.directories);
    const mutedEdges = view.mutedEdges.filter((e) => e in graph.edges);

    return {
      ...createDefaultView(view.name),
      ...view,
      componentGroupingEnabled: view.componentGroupingEnabled ?? false,
      pinnedGroupOverrides: view.pinnedGroupOverrides ?? {},
      wireTies: view.wireTies ?? [],
      edgeWaypoints: view.edgeWaypoints ?? {},
      hiddenNodes: view.hiddenNodes ?? [],
      visual: normalizeVisualSettings(view.visual),
      nodes,
      expandedDirs: expandedDirs.length > 0 ? expandedDirs : [''],
      mutedEdges,
    };
  }
}

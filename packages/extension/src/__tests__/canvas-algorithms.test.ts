import { describe, expect, it } from 'vitest';
import type { FileDiffSummary, GraphDiffResult, WorkspaceGraphIR, WireTie } from '@codegraph/shared';
import {
  buildFileSymbolTreemapItems,
  computeSquarifiedTreemap,
} from '../../../webview/src/canvas/treemap.js';
import { computeComponentGroups } from '../../../webview/src/canvas/component-grouping.js';
import { projectGraphForScope } from '../../../webview/src/canvas/graph-projection.js';
import { createDefaultView } from '@codegraph/shared';
import {
  buildBundledWirePath,
  computeClosestSideAnchors,
  getTieStrandPoint,
  slashCrossesBezier,
} from '../../../webview/src/canvas/wire-geometry.js';
import { computeProportionalFileSize } from '../../../webview/src/canvas/sizing.js';

describe('Squarified Treemap & Proportional Area Sizing', () => {
  it('scales node area linearly with LOC within min/max bounds', () => {
    const small = computeProportionalFileSize(50);
    const medium = computeProportionalFileSize(200);
    const ratio = (medium.width * medium.height) / (small.width * small.height);
    // 200 LOC should have ~4x the area of 50 LOC (within rounding tolerance)
    expect(ratio).toBeGreaterThan(3.5);
    expect(ratio).toBeLessThan(4.5);

    const huge = computeProportionalFileSize(5000);
    expect(huge.capped).toBe(true);
    expect(huge.width).toBeLessThanOrEqual(680);
  });

  it('fills container area proportionally to symbol LOC and includes top-level tile when >10% uncovered', () => {
    const items = buildFileSymbolTreemapItems({
      id: 'src/engine.ts',
      dirId: 'src',
      name: 'engine.ts',
      language: 'typescript',
      contentHash: 'abc',
      metrics: { loc: 100, symbolCount: 2, inDegree: 1, outDegree: 1 },
      symbols: [
        { id: 'src/engine.ts::Engine', name: 'Engine', kind: 'class', exported: true, startLine: 10, endLine: 59 },
        { id: 'src/engine.ts::run', name: 'run', kind: 'function', exported: true, startLine: 65, endLine: 84 },
      ],
    });

    // 50L Engine + 20L run + 30L top-level = 100L
    expect(items).toHaveLength(3);
    expect(items.find((i) => i.kind === 'top-level')?.value).toBe(30);

    const rects = computeSquarifiedTreemap(items, 300, 200);
    expect(rects).toHaveLength(3);
    const totalArea = rects.reduce((acc, r) => acc + r.width * r.height, 0);
    expect(totalArea).toBeCloseTo(300 * 200, 0);

    const engineRect = rects.find((r) => r.item.label === 'Engine')!;
    expect(engineRect.width * engineRect.height).toBeCloseTo(300 * 200 * 0.5, 0);
  });

  it('marks added/modified/removed symbols and appends tombstone tiles for removed symbols', () => {
    const file = {
      id: 'src/math.ts',
      dirId: 'src',
      name: 'math.ts',
      language: 'typescript' as const,
      contentHash: 'v2',
      metrics: { loc: 40, symbolCount: 2, inDegree: 0, outDegree: 0 },
      symbols: [
        { id: 'src/math.ts::add', name: 'add', kind: 'function' as const, exported: true, startLine: 1, endLine: 10 },
        { id: 'src/math.ts::mul', name: 'mul', kind: 'function' as const, exported: true, startLine: 12, endLine: 25 },
      ],
    };
    const diff: FileDiffSummary = {
      fileId: 'src/math.ts',
      status: 'modified',
      linesAdded: 14,
      linesRemoved: 8,
      addedSymbols: ['mul'],
      modifiedSymbols: ['add'],
      removedSymbols: ['sub'],
      removedSymbolNodes: [
        { id: 'src/math.ts::sub', name: 'sub', kind: 'function', exported: true, startLine: 12, endLine: 19 },
      ],
    };

    const items = buildFileSymbolTreemapItems(file, diff);
    expect(items.find((i) => i.label === 'mul')?.diffStatus).toBe('added');
    expect(items.find((i) => i.label === 'add')?.diffStatus).toBe('modified');
    expect(items.find((i) => i.label === 'sub')?.diffStatus).toBe('deleted');
  });
});

describe('Component Grouping & Colored Border Pins', () => {
  it('groups co-imported shared hubs and replaces incoming edges with colored pins', () => {
    const graph: WorkspaceGraphIR = {
      version: 1,
      workspaceName: 'demo',
      generatedAt: 0,
      directories: {},
      files: {
        'src/utils/log.ts': { id: 'src/utils/log.ts', dirId: 'src/utils', name: 'log.ts', language: 'typescript', contentHash: '1', metrics: { loc: 40, symbolCount: 2, inDegree: 3, outDegree: 0 }, symbols: [] },
        'src/utils/fmt.ts': { id: 'src/utils/fmt.ts', dirId: 'src/utils', name: 'fmt.ts', language: 'typescript', contentHash: '2', metrics: { loc: 30, symbolCount: 1, inDegree: 3, outDegree: 0 }, symbols: [] },
        'src/a.ts': { id: 'src/a.ts', dirId: 'src', name: 'a.ts', language: 'typescript', contentHash: '3', metrics: { loc: 80, symbolCount: 2, inDegree: 0, outDegree: 2 }, symbols: [] },
        'src/b.ts': { id: 'src/b.ts', dirId: 'src', name: 'b.ts', language: 'typescript', contentHash: '4', metrics: { loc: 90, symbolCount: 2, inDegree: 0, outDegree: 2 }, symbols: [] },
        'src/c.ts': { id: 'src/c.ts', dirId: 'src', name: 'c.ts', language: 'typescript', contentHash: '5', metrics: { loc: 70, symbolCount: 2, inDegree: 0, outDegree: 2 }, symbols: [] },
      },
      edges: {
        'src/a.ts->src/utils/log.ts': { id: 'src/a.ts->src/utils/log.ts', source: 'src/a.ts', target: 'src/utils/log.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'log', sourceLine: 1 }] },
        'src/b.ts->src/utils/log.ts': { id: 'src/b.ts->src/utils/log.ts', source: 'src/b.ts', target: 'src/utils/log.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'log', sourceLine: 1 }] },
        'src/c.ts->src/utils/log.ts': { id: 'src/c.ts->src/utils/log.ts', source: 'src/c.ts', target: 'src/utils/log.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'log', sourceLine: 1 }] },
        'src/a.ts->src/utils/fmt.ts': { id: 'src/a.ts->src/utils/fmt.ts', source: 'src/a.ts', target: 'src/utils/fmt.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'fmt', sourceLine: 2 }] },
        'src/b.ts->src/utils/fmt.ts': { id: 'src/b.ts->src/utils/fmt.ts', source: 'src/b.ts', target: 'src/utils/fmt.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'fmt', sourceLine: 2 }] },
        'src/c.ts->src/utils/fmt.ts': { id: 'src/c.ts->src/utils/fmt.ts', source: 'src/c.ts', target: 'src/utils/fmt.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'fmt', sourceLine: 2 }] },
      },
    };

    const result = computeComponentGroups(graph, true, {}, new Set());
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].memberFileIds).toEqual(['src/utils/fmt.ts', 'src/utils/log.ts']);
    expect(result.groups[0].usePins).toBe(true);
    expect(result.pinnedEdgeIds.size).toBe(6);
    expect(result.pinsByConsumer.get('src/a.ts')?.[0]?.color).toBe(result.groups[0].color);
    expect(result.pinsByConsumer.get('src/a.ts')?.[0]?.symbols).toContain('log');
  });
});

describe('Physical Wire Ties (Zip-Tie Ribbon Geometry)', () => {
  it('assigns parallel lane offsets and detects Z-drag slash intersections', () => {
    const tie: WireTie = {
      id: 'tie-1',
      x: 200,
      y: 100,
      angle: 0,
      edgeIds: ['e1', 'e2', 'e3'],
      strandSpacing: 8,
    };

    const p1 = getTieStrandPoint(tie, 'e1');
    const p2 = getTieStrandPoint(tie, 'e2');
    const p3 = getTieStrandPoint(tie, 'e3');
    expect(p1.y).toBe(92);
    expect(p2.y).toBe(100);
    expect(p3.y).toBe(108);

    const routed = buildBundledWirePath({ x: 0, y: 100 }, { x: 400, y: 100 }, [tie], 'e1');
    expect(routed.path).toContain('M 0 100');
    expect(routed.path).toContain('200 92');

    // Vertical slash across horizontal wire from (0,100) to (400,100)
    expect(slashCrossesBezier({ x: 200, y: 50 }, { x: 200, y: 150 }, { x: 0, y: 100 }, { x: 400, y: 100 })).toBe(true);
    // Slash far away should not hit
    expect(slashCrossesBezier({ x: 200, y: 250 }, { x: 200, y: 350 }, { x: 0, y: 100 }, { x: 400, y: 100 })).toBe(false);
  });

  it('picks closest facing node sides (top/right/bottom/left) and routes through control points', () => {
    const topBox = { x: 0, y: 0, width: 200, height: 100 };
    const bottomBox = { x: 0, y: 300, width: 200, height: 100 };
    const vertical = computeClosestSideAnchors(topBox, bottomBox);
    expect(vertical.source.side).toBe('bottom');
    expect(vertical.target.side).toBe('top');

    const leftBox = { x: 0, y: 0, width: 200, height: 100 };
    const rightBox = { x: 400, y: 0, width: 200, height: 100 };
    const reversed = computeClosestSideAnchors(rightBox, leftBox);
    expect(reversed.source.side).toBe('left');
    expect(reversed.target.side).toBe('right');

    const routedWithWp = buildBundledWirePath(vertical.source, vertical.target, [], 'e-wp', [
      { id: 'wp-1', x: 260, y: 200 },
    ]);
    expect(routedWithWp.path).toContain('260 200');
  });
});

describe('Scoped Directory & Component Expanded Views', () => {
  it('shows internal dependency graph plus inbound and outbound external portals', () => {
    const graph: WorkspaceGraphIR = {
      version: 1,
      workspaceName: 'demo',
      generatedAt: 0,
      directories: {
        '': { id: '', parentId: null, name: 'demo', fileCount: 4, childDirIds: ['src', 'app'], childFileIds: [], aggregatedMetrics: { loc: 200, symbolCount: 4, inDegree: 3, outDegree: 3 } },
        src: { id: 'src', parentId: '', name: 'src', fileCount: 2, childDirIds: [], childFileIds: ['src/core.ts', 'src/helper.ts'], aggregatedMetrics: { loc: 120, symbolCount: 2, inDegree: 2, outDegree: 2 } },
        app: { id: 'app', parentId: '', name: 'app', fileCount: 2, childDirIds: [], childFileIds: ['app/main.ts', 'app/db.ts'], aggregatedMetrics: { loc: 80, symbolCount: 2, inDegree: 1, outDegree: 1 } },
      },
      files: {
        'src/core.ts': { id: 'src/core.ts', dirId: 'src', name: 'core.ts', language: 'typescript', contentHash: '1', metrics: { loc: 80, symbolCount: 1, inDegree: 1, outDegree: 2 }, symbols: [] },
        'src/helper.ts': { id: 'src/helper.ts', dirId: 'src', name: 'helper.ts', language: 'typescript', contentHash: '2', metrics: { loc: 40, symbolCount: 1, inDegree: 1, outDegree: 0 }, symbols: [] },
        'app/main.ts': { id: 'app/main.ts', dirId: 'app', name: 'main.ts', language: 'typescript', contentHash: '3', metrics: { loc: 50, symbolCount: 1, inDegree: 0, outDegree: 1 }, symbols: [] },
        'app/db.ts': { id: 'app/db.ts', dirId: 'app', name: 'db.ts', language: 'typescript', contentHash: '4', metrics: { loc: 30, symbolCount: 1, inDegree: 1, outDegree: 0 }, symbols: [] },
      },
      edges: {
        'app/main.ts->src/core.ts': { id: 'app/main.ts->src/core.ts', source: 'app/main.ts', target: 'src/core.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'Core', sourceLine: 1 }] },
        'src/core.ts->src/helper.ts': { id: 'src/core.ts->src/helper.ts', source: 'src/core.ts', target: 'src/helper.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'help', sourceLine: 2 }] },
        'src/core.ts->app/db.ts': { id: 'src/core.ts->app/db.ts', source: 'src/core.ts', target: 'app/db.ts', kind: 'import', provenance: 'static', symbols: [{ symbolName: 'query', sourceLine: 3 }] },
      },
    };

    const view = createDefaultView('default');
    const grouping = computeComponentGroups(graph, true, {}, new Set());
    const projected = projectGraphForScope({
      graph,
      view,
      scope: { kind: 'directory', dirId: 'src', label: 'src' },
      componentGrouping: grouping,
      diffResult: null,
      diffOnlyFilter: false,
      searchQuery: '',
      lod: 2,
      hoveredGroupId: null,
      slashFlow: null,
    });

    expect(projected.internalCount).toBe(2);
    expect(projected.externalInCount).toBe(1);
    expect(projected.externalOutCount).toBe(1);
    // External connections are attached as simple incoming/outgoing arrows on the internal node
    const coreNode = projected.nodes.find((n) => n.id === 'src/core.ts')!;
    const extIn = (coreNode.data as { externalIn?: Array<{ fileId: string }> }).externalIn ?? [];
    const extOut = (coreNode.data as { externalOut?: Array<{ fileId: string }> }).externalOut ?? [];
    expect(extIn.map((x) => x.fileId)).toEqual(['app/main.ts']);
    expect(extOut.map((x) => x.fileId)).toEqual(['app/db.ts']);
    expect(projected.edges.some((e) => e.source === 'src/core.ts' && e.target === 'src/helper.ts')).toBe(true);

    // Hiding a node removes it AND all its edges from every view
    const hiddenView = { ...view, hiddenNodes: ['src/helper.ts', 'app/main.ts'] };
    const projectedHidden = projectGraphForScope({
      graph,
      view: hiddenView,
      scope: { kind: 'directory', dirId: 'src', label: 'src' },
      componentGrouping: grouping,
      diffResult: null,
      diffOnlyFilter: false,
      searchQuery: '',
      lod: 2,
      hoveredGroupId: null,
      slashFlow: null,
    });
    expect(projectedHidden.nodes.some((n) => n.id === 'src/helper.ts')).toBe(false);
    expect(projectedHidden.edges).toHaveLength(0);
    expect(projectedHidden.externalInCount).toBe(0);
  });

  it('renders only components touching the directory as nodes in expanded views', () => {
    const dir = (id: string, parentId: string | null, children: string[], files: string[]) => ({
      id,
      parentId,
      name: id === '' ? 'demo' : id,
      fileCount: files.length,
      childDirIds: children,
      childFileIds: files,
      aggregatedMetrics: { loc: 100, symbolCount: 1, inDegree: 0, outDegree: 0 },
    });
    const file = (id: string, dirId: string, loc: number) => ({
      id,
      dirId,
      name: id.split('/').pop()!,
      language: 'typescript' as const,
      contentHash: id,
      metrics: { loc, symbolCount: 1, inDegree: 0, outDegree: 0 },
      symbols: [],
    });
    const edge = (source: string, target: string) => ({
      id: `${source}->${target}`,
      source,
      target,
      kind: 'import' as const,
      provenance: 'static' as const,
      symbols: [{ symbolName: 'x', sourceLine: 1 }],
    });

    const graph: WorkspaceGraphIR = {
      version: 1,
      workspaceName: 'demo',
      generatedAt: 0,
      directories: {
        '': dir('', null, ['src', 'lib', 'far'], []),
        src: dir('src', '', [], ['src/a.ts', 'src/b.ts']),
        lib: dir('lib', '', [], ['lib/shared.ts']),
        far: dir('far', '', [], ['far/x.ts', 'far/y.ts', 'far/z.ts']),
      },
      files: {
        'src/a.ts': file('src/a.ts', 'src', 50),
        'src/b.ts': file('src/b.ts', 'src', 50),
        'lib/shared.ts': file('lib/shared.ts', 'lib', 100),
        'far/x.ts': file('far/x.ts', 'far', 60),
        'far/y.ts': file('far/y.ts', 'far', 40),
        'far/z.ts': file('far/z.ts', 'far', 40),
      },
      edges: {
        'src/a.ts->src/b.ts': edge('src/a.ts', 'src/b.ts'),
        'src/a.ts->lib/shared.ts': edge('src/a.ts', 'lib/shared.ts'),
        'src/b.ts->lib/shared.ts': edge('src/b.ts', 'lib/shared.ts'),
        'far/y.ts->far/x.ts': edge('far/y.ts', 'far/x.ts'),
        'far/z.ts->far/x.ts': edge('far/z.ts', 'far/x.ts'),
      },
    };

    const view = createDefaultView('default');
    const grouping = computeComponentGroups(graph, true, {}, new Set());
    expect(grouping.groups.length).toBe(2);

    const project = (scope: Parameters<typeof projectGraphForScope>[0]['scope']) =>
      projectGraphForScope({
        graph,
        view,
        scope,
        componentGrouping: grouping,
        diffResult: null,
        diffOnlyFilter: false,
        searchQuery: '',
        lod: 2,
        hoveredGroupId: null,
        slashFlow: null,
      });

    // Root keeps every group
    const root = project({ kind: 'root', label: 'demo' });
    expect(root.nodes.filter((n) => n.type === 'componentGroup')).toHaveLength(2);

    // Expanded src view: only the component consumed by src is rendered as a node
    const src = project({ kind: 'directory', dirId: 'src', label: 'src' });
    const compIds = src.nodes.filter((n) => n.type === 'componentGroup').map((n) => n.id);
    expect(compIds).toEqual(['comp:lib/shared.ts']);
    // Its member file is represented by the component node, not as a loose file
    expect(src.nodes.some((n) => n.id === 'lib/shared.ts')).toBe(false);
    expect(src.nodes.some((n) => n.id === 'src/a.ts')).toBe(true);
    // Dependencies now connect scope files to the component node
    const edgeTargets = src.edges
      .filter((e) => e.source === 'src/a.ts')
      .map((e) => e.target);
    expect(edgeTargets).toContain('comp:lib/shared.ts');
    expect(src.internalCount).toBe(3);

    // Expanded far view sees the other component only
    const far = project({ kind: 'directory', dirId: 'far', label: 'far' });
    expect(far.nodes.filter((n) => n.type === 'componentGroup').map((n) => n.id)).toEqual([
      'comp:far/x.ts',
    ]);
  });

  it('filters to only diffed components, directories, and files across root, directory, and component views', () => {
    const dir = (id: string, parentId: string | null, children: string[], files: string[]) => ({
      id,
      parentId,
      name: id === '' ? 'demo' : id.split('/').pop()!,
      fileCount: files.length,
      childDirIds: children,
      childFileIds: files,
      aggregatedMetrics: { loc: 100, symbolCount: 1, inDegree: 0, outDegree: 0 },
    });
    const file = (id: string, dirId: string, loc: number) => ({
      id,
      dirId,
      name: id.split('/').pop()!,
      language: 'typescript' as const,
      contentHash: id,
      metrics: { loc, symbolCount: 1, inDegree: 0, outDegree: 0 },
      symbols: [],
    });
    const edge = (source: string, target: string) => ({
      id: `${source}->${target}`,
      source,
      target,
      kind: 'import' as const,
      provenance: 'static' as const,
      symbols: [{ symbolName: 'x', sourceLine: 1 }],
    });

    const graph: WorkspaceGraphIR = {
      version: 1,
      workspaceName: 'demo',
      generatedAt: 0,
      directories: {
        '': dir('', null, ['src', 'lib', 'far'], []),
        src: dir('src', '', ['src/changedSub', 'src/cleanSub'], ['src/a.ts', 'src/b.ts']),
        'src/changedSub': dir('src/changedSub', 'src', [], ['src/changedSub/mod.ts']),
        'src/cleanSub': dir('src/cleanSub', 'src', [], ['src/cleanSub/stay.ts']),
        lib: dir('lib', '', [], ['lib/shared.ts', 'lib/other.ts']),
        far: dir('far', '', [], ['far/x.ts', 'far/y.ts', 'far/z.ts']),
      },
      files: {
        'src/a.ts': file('src/a.ts', 'src', 50),
        'src/b.ts': file('src/b.ts', 'src', 50),
        'src/changedSub/mod.ts': file('src/changedSub/mod.ts', 'src/changedSub', 30),
        'src/cleanSub/stay.ts': file('src/cleanSub/stay.ts', 'src/cleanSub', 30),
        'lib/shared.ts': file('lib/shared.ts', 'lib', 100),
        'lib/other.ts': file('lib/other.ts', 'lib', 40),
        'far/x.ts': file('far/x.ts', 'far', 60),
        'far/y.ts': file('far/y.ts', 'far', 40),
        'far/z.ts': file('far/z.ts', 'far', 40),
      },
      edges: {
        'src/a.ts->lib/shared.ts': edge('src/a.ts', 'lib/shared.ts'),
        'src/b.ts->lib/shared.ts': edge('src/b.ts', 'lib/shared.ts'),
        'src/a.ts->lib/other.ts': edge('src/a.ts', 'lib/other.ts'),
        'src/b.ts->lib/other.ts': edge('src/b.ts', 'lib/other.ts'),
        'far/y.ts->far/x.ts': edge('far/y.ts', 'far/x.ts'),
        'far/z.ts->far/x.ts': edge('far/z.ts', 'far/x.ts'),
      },
    };

    const view = createDefaultView('default');
    const grouping = computeComponentGroups(graph, true, {}, new Set());
    expect(grouping.groups.length).toBe(2);

    const diffResult: GraphDiffResult = {
      source: { kind: 'git-working-tree' },
      computedAt: 0,
      files: {
        'lib/shared.ts': {
          fileId: 'lib/shared.ts',
          status: 'modified',
          linesAdded: 5,
          linesRemoved: 2,
          addedSymbols: ['newFn'],
          modifiedSymbols: [],
          removedSymbols: ['oldFn'],
        },
        'src/changedSub/mod.ts': {
          fileId: 'src/changedSub/mod.ts',
          status: 'added',
          linesAdded: 30,
          linesRemoved: 0,
          addedSymbols: ['mod'],
          modifiedSymbols: [],
          removedSymbols: [],
        },
        'src/deleted.ts': {
          fileId: 'src/deleted.ts',
          status: 'deleted',
          linesAdded: 0,
          linesRemoved: 20,
          addedSymbols: [],
          modifiedSymbols: [],
          removedSymbols: ['gone'],
        },
      },
      edges: {},
      tombstoneFiles: {
        'src/deleted.ts': file('src/deleted.ts', 'src', 20),
      },
    };

    const project = (scope: Parameters<typeof projectGraphForScope>[0]['scope']) =>
      projectGraphForScope({
        graph,
        view,
        scope,
        componentGrouping: grouping,
        diffResult,
        diffOnlyFilter: true,
        searchQuery: '',
        lod: 2,
        hoveredGroupId: null,
        slashFlow: null,
      });

    // 1. Root view: only diffed component group (comp:lib/other.ts contains lib/shared.ts) and dir:src
    const root = project({ kind: 'root', label: 'demo' });
    const rootCompIds = root.nodes.filter((n) => n.type === 'componentGroup').map((n) => n.id);
    expect(rootCompIds).toEqual(['comp:lib/other.ts']);
    expect(root.nodes.some((n) => n.id === 'comp:far/x.ts')).toBe(false);
    expect(root.nodes.filter((n) => n.type === 'directory').map((n) => n.id)).toEqual(['dir:src']);
    const compNode = root.nodes.find((n) => n.id === 'comp:lib/other.ts')!;
    expect((compNode.data as { diffStatus?: string }).diffStatus).toBe('modified');

    // 2. Expanded directory view (src): only diffed subdir, diffed component, and deleted tombstone file
    const dirView = project({ kind: 'directory', dirId: 'src', label: 'src' });
    expect(dirView.nodes.filter((n) => n.type === 'directory').map((n) => n.id)).toEqual([
      'dir:src/changedSub',
    ]);
    expect(dirView.nodes.some((n) => n.id === 'dir:src/cleanSub')).toBe(false);
    const changedSubNode = dirView.nodes.find((n) => n.id === 'dir:src/changedSub')!;
    expect((changedSubNode.data as { diffStatus?: string }).diffStatus).toBe('added');
    expect(dirView.nodes.filter((n) => n.type === 'file').map((n) => n.id)).toEqual([
      'src/deleted.ts',
    ]);
    expect(dirView.nodes.filter((n) => n.type === 'componentGroup').map((n) => n.id)).toEqual([
      'comp:lib/other.ts',
    ]);

    // 3. Expanded component view: only the diffed member file (lib/shared.ts), not unchanged lib/other.ts
    const compView = project({
      kind: 'component',
      groupId: 'comp:lib/other.ts',
      label: 'Component: lib',
      color: '#10b981',
    });
    expect(compView.nodes.filter((n) => n.type === 'file').map((n) => n.id)).toEqual([
      'lib/shared.ts',
    ]);
  });
});

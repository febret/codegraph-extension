import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AnalyzerService } from '../analysis/analyzer-service.js';
import { diffFromGitChanges, diffGraphs, type GitFileSymbolDetail } from '../diff/structural-differ.js';
import { ViewStore } from '../persistence/view-store.js';
import { createDefaultView } from '@codegraph/shared';

const GRAMMARS_DIR = path.resolve(import.meta.dirname, '../../dist/grammars');

describe('CodeGraph Multi-Language Analyzer, Diff & Persistence', () => {
  it('parses Python, TS, JS, and C++ dependencies and symbol usages', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codegraph-test-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'src/ts'), { recursive: true });
      await fs.mkdir(path.join(tmpDir, 'src/py'), { recursive: true });
      await fs.mkdir(path.join(tmpDir, 'src/cpp'), { recursive: true });

      // TypeScript files
      await fs.writeFile(
        path.join(tmpDir, 'src/ts/math.ts'),
        'export function add(a: number, b: number) { return a + b; }\nexport class Calculator {\n  compute(x: number) { return add(x, 1); }\n}\n'
      );
      await fs.writeFile(
        path.join(tmpDir, 'src/ts/app.ts'),
        'import { add, Calculator } from "./math";\nexport const sum = add(1, 2);\n'
      );

      // Python files
      await fs.writeFile(
        path.join(tmpDir, 'src/py/utils.py'),
        'def helper(x):\n    return x * 2\n\nclass Engine:\n    def run(self, v):\n        return helper(v)\n'
      );
      await fs.writeFile(
        path.join(tmpDir, 'src/py/main.py'),
        'from .utils import helper, Engine\n\ndef run():\n    return helper(21)\n'
      );

      // C++ files
      await fs.writeFile(
        path.join(tmpDir, 'src/cpp/vec.hpp'),
        'struct Vec3 { float x, y, z; };\nfloat dot(Vec3 a, Vec3 b);\n'
      );
      await fs.writeFile(
        path.join(tmpDir, 'src/cpp/vec.cpp'),
        '#include "vec.hpp"\nfloat dot(Vec3 a, Vec3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; }\n'
      );

      const analyzer = new AnalyzerService({
        workspaceRoot: tmpDir,
        grammarsDir: GRAMMARS_DIR,
      });

      const baseline = await analyzer.analyzeWorkspace();

      expect(Object.keys(baseline.files).length).toBe(6);
      expect(baseline.edges['src/ts/app.ts->src/ts/math.ts']).toBeDefined();
      expect(
        baseline.edges['src/ts/app.ts->src/ts/math.ts'].symbols.map((s) => s.symbolName)
      ).toContain('add');

      expect(baseline.edges['src/py/main.py->src/py/utils.py']).toBeDefined();
      expect(
        baseline.edges['src/py/main.py->src/py/utils.py'].symbols.map((s) => s.symbolName)
      ).toContain('helper');

      expect(baseline.edges['src/cpp/vec.cpp->src/cpp/vec.hpp']).toBeDefined();
      expect(
        baseline.edges['src/cpp/vec.cpp->src/cpp/vec.hpp'].symbols.map((s) => s.symbolName)
      ).toContain('Vec3');

      // Intra-file symbol call/reference extraction (TS & Python)
      expect(baseline.files['src/ts/math.ts'].internalSymbolLinks).toEqual([
        { from: 'src/ts/math.ts::Calculator', to: 'src/ts/math.ts::add' },
      ]);
      expect(baseline.files['src/py/utils.py'].internalSymbolLinks).toEqual([
        { from: 'src/py/utils.py::Engine', to: 'src/py/utils.py::helper' },
      ]);

      // Simulate coding-agent edit: modify math.ts, delete vec.cpp, add new file
      await fs.writeFile(
        path.join(tmpDir, 'src/ts/math.ts'),
        'export function add(a: number, b: number) { return a + b; }\nexport function mul(a: number, b: number) { return a * b; }\n'
      );
      await fs.unlink(path.join(tmpDir, 'src/cpp/vec.cpp'));

      const current = await analyzer.analyzeWorkspace();
      const diff = diffGraphs(baseline, current, { kind: 'agent-snapshot', snapshotId: 'snap-1' }, 1);

      expect(diff.files['src/ts/math.ts']?.status).toBe('modified');
      expect(diff.files['src/ts/math.ts']?.addedSymbols).toContain('mul');
      expect(diff.files['src/ts/app.ts']?.blastRadiusHop).toBe(1);
      expect(diff.files['src/cpp/vec.cpp']?.status).toBe('deleted');
      expect(diff.tombstoneFiles['src/cpp/vec.cpp']).toBeDefined();

      // Git diff symbol extraction (added, modified, removed symbols + deleted tombstone symbols)
      const oldMathSrc =
        'export function add(a: number, b: number) { return a + b; }\nexport class Calculator {\n  compute(x: number) { return add(x, 1); }\n}\n';
      const newMathSrc =
        'export function add(a: number, b: number) { return a + b + 0; }\nexport function mul(a: number, b: number) { return a * b; }\n';
      const oldVecSrc =
        '#include "vec.hpp"\nfloat dot(Vec3 a, Vec3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; }\n';

      const parsedOldMath = await analyzer.extractSymbolsFromSource('src/ts/math.ts', oldMathSrc);
      const parsedNewMath = await analyzer.extractSymbolsFromSource('src/ts/math.ts', newMathSrc);
      const parsedOldVec = await analyzer.extractSymbolsFromSource('src/cpp/vec.cpp', oldVecSrc);

      const details = new Map<string, GitFileSymbolDetail>([
        [
          'src/ts/math.ts',
          {
            baseSymbols: parsedOldMath?.symbols,
            baseContent: oldMathSrc,
            currentSymbols: parsedNewMath?.symbols,
            currentContent: newMathSrc,
          },
        ],
        [
          'src/cpp/vec.cpp',
          {
            baseSymbols: parsedOldVec?.symbols,
            baseLoc: parsedOldVec?.loc,
            baseLanguage: parsedOldVec?.language,
            baseContent: oldVecSrc,
          },
        ],
      ]);

      const gitDiff = diffFromGitChanges(
        current,
        [
          { fileId: 'src/ts/math.ts', status: 'modified', linesAdded: 2, linesRemoved: 4 },
          { fileId: 'src/cpp/vec.cpp', status: 'deleted', linesAdded: 0, linesRemoved: 2 },
        ],
        { kind: 'git-working-tree' },
        0,
        details
      );

      expect(gitDiff.files['src/ts/math.ts']?.addedSymbols).toContain('mul');
      expect(gitDiff.files['src/ts/math.ts']?.modifiedSymbols).toContain('add');
      expect(gitDiff.files['src/ts/math.ts']?.removedSymbols).toContain('Calculator');
      expect(gitDiff.files['src/ts/math.ts']?.removedSymbolNodes?.map((s) => s.name)).toContain(
        'Calculator'
      );
      expect(gitDiff.files['src/cpp/vec.cpp']?.removedSymbols).toContain('dot');
      expect(gitDiff.tombstoneFiles['src/cpp/vec.cpp']?.symbols.map((s) => s.name)).toContain('dot');
      expect(gitDiff.tombstoneFiles['src/cpp/vec.cpp']?.language).toBe('cpp');

      // Persistence check (.codegraph/default.json)
      const store = new ViewStore(tmpDir);
      const view = createDefaultView('default');
      view.nodes['src/ts/math.ts'] = { x: 120, y: 240, pinned: true };
      // Directory + scoped-view keys must survive reconciliation (regression: layout loss)
      view.nodes['dir:src'] = { x: 10, y: 20, pinned: true };
      view.nodes['dir:src::src/ts/app.ts'] = { x: 30, y: 40, pinned: true };
      view.nodes['comp:src/ts/app.ts::src/ts/math.ts'] = { x: 50, y: 60 };
      // Stale keys must still be pruned
      view.nodes['src/ts/ghost.ts'] = { x: 70, y: 80 };
      view.nodes['dir:src::dir:src/ghost'] = { x: 90, y: 100 };
      view.virtualEdges.push({
        id: 've-1',
        source: 'src/ts/app.ts',
        target: 'src/py/main.py',
        label: 'HTTP POST /run',
        style: 'dashed',
      });
      await store.saveView(view);
      await store.setActiveViewName('default');

      const reloaded = await store.loadView('default', current);
      expect(reloaded.nodes['src/ts/math.ts']?.pinned).toBe(true);
      expect(reloaded.nodes['dir:src']).toEqual({ x: 10, y: 20, pinned: true });
      expect(reloaded.nodes['dir:src::src/ts/app.ts']).toEqual({ x: 30, y: 40, pinned: true });
      expect(reloaded.nodes['comp:src/ts/app.ts::src/ts/math.ts']).toEqual({ x: 50, y: 60 });
      expect(reloaded.nodes['src/ts/ghost.ts']).toBeUndefined();
      expect(reloaded.nodes['dir:src::dir:src/ghost']).toBeUndefined();
      expect(await store.getActiveViewName()).toBe('default');
      expect(reloaded.virtualEdges).toHaveLength(1);
      expect(reloaded.virtualEdges[0].label).toBe('HTTP POST /run');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

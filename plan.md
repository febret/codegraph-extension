# CodeGraph Canvas — VS Code Extension Implementation Plan

## 1. Overview & Goals

**CodeGraph Canvas** is a local-first, open-source Visual Studio Code extension that visualizes a codebase (minimum supported languages: **Python, JavaScript, TypeScript, and C/C++**) as a modern, flexible interactive dependency graph.

### Core Requirements (Validated)
1. **Multi-Language Hybrid Analysis:** Zero-config static parsing (`web-tree-sitter` WASM) for Python, JS/TS, and C/C++ with lazy, on-demand VS Code LSP enrichment (`tsserver`, `Pylance`, `clangd`) for verified cross-file symbol resolution.
2. **3-Tier Semantic Zoom (Level of Detail):**
   - **Tier 1 (Macro):** Collapsed directory modules with aggregated, weighted dependency edges.
   - **Tier 2 (Meso):** Expanded file cards showing symbol outlines (classes, functions, types, structs) and cross-file symbol-usage edges.
   - **Tier 3 (Micro):** Read-only, syntax-highlighted inline source preview (or inline diff in Diff Mode) inside the node, with 1-click navigation to VS Code's native editor.
3. **Visual Size Encoding:** Switchable metric (`LOC`, `Symbol Count`, `Dependency Degree`, `Diff Churn`) using a log-damped scaling curve so large files/modules are immediately visually distinct without distorting the canvas.
4. **Flexible Node-Diagram Editing (Non-Destructive Overlay):** Drag/pin nodes, resize frames, create custom logical groups, draw labeled custom/virtual connections, mute noisy edges, and attach Markdown notes—never mutating source code.
5. **Repo-Tracked Persistence:** Layout, custom groups, virtual edges, and annotations persist directly in the repository under `.codegraph/` using deterministic, Git-friendly JSON.
6. **Diff & Coding-Agent Review Mode:** Supports Git diffs (Working Tree, Staged, Branch/Commit vs Base) **and** 1-click **"Pin Baseline" Agent Snapshots** to diff uncommitted agent turns structurally (added/modified/deleted nodes & edges + deleted tombstones + blast radius) and inline at Tier 3.
7. **Target Scale:** Smooth 60fps interaction on medium-to-large repositories (**1,000–3,000 files**) via collapsed-folder defaults, content-hash incremental caching, strict viewport virtualization, and Web Worker layout computation.

---

## 2. Repository & Workspace Structure

```text
codegraph-extension/
├── package.json                      # Root npm/pnpm workspace scripts & tooling
├── tsconfig.base.json                # Shared strict TypeScript configuration
├── plan.md                           # This implementation plan
├── .vscode/
│   ├── launch.json                   # Extension Development Host debug config
│   └── tasks.json                    # Watch build tasks (extension + webview)
├── packages/
│   ├── shared/                       # Zero-dependency types & schemas shared across host/webview
│   │   ├── package.json
│   │   └── src/
│   │       ├── graph-ir.ts           # Nodes, symbols, edges, metrics, provenance
│   │       ├── overlay-schema.ts     # .codegraph/ JSON schema & versioning
│   │       ├── diff-schema.ts        # Structural diff, blast radius, snapshot types
│   │       └── ipc-protocol.ts       # Typed Host <-> Webview discriminated unions
│   ├── extension/                    # VS Code Extension Host (Node.js + esbuild)
│   │   ├── package.json              # VS Code manifest (commands, views, settings, activation)
│   │   ├── grammars/                 # Bundled tree-sitter WASM binaries (py, js, ts, tsx, c, cpp)
│   │   └── src/
│   │       ├── extension.ts          # Activation, command registration, lifecycle
│   │       ├── scanner/
│   │       │   ├── workspace-scanner.ts  # .gitignore / .codegraphignore file discovery
│   │       │   └── file-watcher.ts       # Debounced FS watcher for incremental updates
│   │       ├── analysis/
│   │       │   ├── analyzer-service.ts   # Orchestrates Tier 1 static + Tier 2 LSP + cache
│   │       │   ├── cache-store.ts        # Content-hash SQLite/disk cache in globalStorageUri
│   │       │   ├── tree-sitter/
│   │       │   │   ├── parser-pool.ts    # web-tree-sitter loader & grammar registry
│   │       │   │   ├── python-extractor.ts
│   │       │   │   ├── jsts-extractor.ts
│   │       │   │   └── cpp-extractor.ts
│   │       │   ├── resolvers/
│   │       │   │   ├── jsts-resolver.ts  # tsconfig/jsconfig paths, package.json, index.*
│   │       │   │   ├── python-resolver.ts# relative/package imports, pyproject.toml src/
│   │       │   │   └── cpp-resolver.ts   # compile_commands.json -I paths, .h/.cpp pairing
│   │       │   └── lsp/
│   │       │       └── lsp-enricher.ts   # Lazy documentSymbol, references, callHierarchy
│   │       ├── diff/
│   │       │   ├── git-diff-provider.ts  # Git CLI / vscode.git wrapper (HEAD, staged, branch)
│   │       │   ├── snapshot-manager.ts   # 1-click "Pin Baseline" snapshots (.codegraph/.cache/)
│   │       │   └── structural-differ.ts  # Graph IR diff + tombstones + N-hop blast radius
│   │       ├── persistence/
│   │       │   ├── view-store.ts         # Deterministic read/write for .codegraph/*.json
│   │       │   └── reconciler.ts         # Rename/delete reconciliation against Git/paths
│   │       └── webview/
│   │           ├── panel-manager.ts      # WebviewPanel lifecycle, CSP, theme sync
│   │           └── message-router.ts     # Handles typed IPC requests from webview
│   └── webview/                      # Interactive Canvas UI (React 19 + Vite + TypeScript)
│       ├── package.json
│       ├── vite.config.ts
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── bridge/
│           │   └── vscode-api.ts         # Typed acquireVsCodeApi() transport
│           ├── store/
│           │   ├── graph-store.ts        # Zustand: Graph IR, diff state, search, filters
│           │   └── overlay-store.ts      # Zustand + undo/redo: positions, groups, virtual edges
│           ├── workers/
│           │   └── layout.worker.ts      # Off-main-thread elkjs + d3-force layout engine
│           ├── canvas/
│           │   ├── GraphCanvas.tsx       # @xyflow/react viewport, culling, LOD controller
│           │   ├── sizing.ts             # Log-damped size scaling (LOC, symbols, degree, churn)
│           │   ├── nodes/
│           │   │   ├── DirectoryNode.tsx # Tier 1 collapsible module container + rollup badge
│           │   │   ├── FileNode.tsx      # Tier 2 outline <-> Tier 3 Shiki code/diff card
│           │   │   ├── CustomGroupNode.tsx
│           │   │   └── NoteNode.tsx
│           │   └── edges/
│           │       ├── DependencyEdge.tsx# Weighted edges, symbol tooltips, diff styling
│           │       └── VirtualEdge.tsx   # User-created labeled overlay connections
│           └── ui/
│               ├── Toolbar.tsx           # Layout, size metric, diff source, Pin Baseline
│               ├── SearchBar.tsx         # name:, path:, sym: instant search & dimming
│               ├── InspectorPanel.tsx    # Selected node/edge details, muted edges, snapshots
│               └── CodePreview.tsx       # Lazy Shiki renderer + unified/split diff viewer
└── fixtures/                         # Synthetic multi-language repos (Py + TS + C++) for tests
```

---

## 3. Core Data Models & Schemas

### 3.1 Graph Intermediate Representation (`packages/shared/src/graph-ir.ts`)

```ts
export type LanguageId = 'python' | 'javascript' | 'typescript' | 'c' | 'cpp';
export type EdgeProvenance = 'static' | 'lsp';

export interface SymbolDef {
  id: string;                // "<relPath>::<qualifiedName>"
  name: string;
  kind: 'class' | 'function' | 'method' | 'struct' | 'interface' | 'type' | 'variable' | 'namespace';
  exported: boolean;
  startLine: number;
  endLine: number;
}

export interface FileMetrics {
  loc: number;               // Non-empty, non-comment lines (or total lines)
  symbolCount: number;
  inDegree: number;
  outDegree: number;
}

export interface FileNodeIR {
  id: string;                // Repo-relative POSIX path, e.g. "src/auth/service.ts"
  dirId: string;             // Parent directory POSIX path, e.g. "src/auth"
  name: string;
  language: LanguageId;
  contentHash: string;       // xxhash / sha256 for incremental cache
  metrics: FileMetrics;
  symbols: SymbolDef[];
}

export interface DirectoryNodeIR {
  id: string;                // Repo-relative POSIX path, e.g. "src/auth"
  parentId: string | null;
  name: string;
  fileCount: number;
  aggregatedMetrics: FileMetrics;
}

export interface SymbolRef {
  symbolName: string;
  sourceLine: number;
  targetSymbolId?: string;
  targetLine?: number;
}

export interface DependencyEdgeIR {
  id: string;                // "<sourceFileId>-><targetFileId>"
  source: string;            // FileNodeIR.id
  target: string;            // FileNodeIR.id
  kind: 'import' | 'include' | 'call' | 'type-only';
  provenance: EdgeProvenance;
  symbols: SymbolRef[];      // Specific symbols crossing this boundary
}

export interface WorkspaceGraphIR {
  version: 1;
  generatedAt: number;
  directories: Record<string, DirectoryNodeIR>;
  files: Record<string, FileNodeIR>;
  edges: Record<string, DependencyEdgeIR>;
}
```

### 3.2 Repo-Persisted Overlay Schema (`.codegraph/default.json` & `.codegraph/views/<name>.json`)

All keys are sorted deterministically on write to keep Git diffs minimal. Ephemeral caches and snapshots live under `.codegraph/.cache/` (automatically added to `.codegraph/.gitignore`).

```ts
export interface CodeGraphViewFile {
  schemaVersion: 1;
  name: string;
  sizeMetric: 'loc' | 'symbolCount' | 'degree' | 'churn';
  layoutAlgorithm: 'elk-layered' | 'dagre' | 'radial' | 'force';
  expandedDirs: string[];
  nodes: Record<string, {
    x: number;
    y: number;
    width?: number;
    height?: number;
    pinned?: boolean;
    hidden?: boolean;
  }>;
  customGroups: Array<{
    id: string;
    label: string;
    color?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    memberIds: string[];     // File or Directory IDs
  }>;
  virtualEdges: Array<{
    id: string;
    source: string;
    target: string;
    label: string;
    style: 'dashed' | 'dotted' | 'solid';
    color?: string;
  }>;
  mutedEdges: string[];      // DependencyEdgeIR.id values hidden by user
  notes: Array<{
    id: string;
    targetId?: string;       // Optional anchor to node, group, or edge
    x: number;
    y: number;
    markdown: string;
  }>;
}
```

### 3.3 Structural Diff & Agent Snapshot Schema (`packages/shared/src/diff-schema.ts`)

```ts
export type DiffStatus = 'added' | 'modified' | 'deleted' | 'unchanged';

export type DiffSource =
  | { kind: 'git-working-tree' }
  | { kind: 'git-staged' }
  | { kind: 'git-ref'; baseRef: string }
  | { kind: 'agent-snapshot'; snapshotId: string };

export interface FileDiffSummary {
  fileId: string;
  status: DiffStatus;
  linesAdded: number;
  linesRemoved: number;
  addedSymbols: string[];
  modifiedSymbols: string[];
  removedSymbols: string[];
  blastRadiusHop?: number;   // 1, 2, 3 if unchanged but impacted by a changed node
}

export interface EdgeDiffSummary {
  edgeId: string;
  status: DiffStatus;
  addedSymbols: string[];
  removedSymbols: string[];
}

export interface GraphDiffResult {
  source: DiffSource;
  computedAt: number;
  files: Record<string, FileDiffSummary>;
  edges: Record<string, EdgeDiffSummary>;
  tombstoneFiles: Record<string, FileNodeIR>; // Deleted files kept for visual context
}
```

### 3.4 Typed IPC Protocol (`packages/shared/src/ipc-protocol.ts`)
- **Host → Webview:**
  - `GRAPH_INIT` (initial `WorkspaceGraphIR` + active `CodeGraphViewFile` + theme info)
  - `GRAPH_DELTA` (incremental updated/deleted files & edges on save)
  - `LSP_ENRICHMENT_PATCH` (upgraded `provenance: 'lsp'` edges for expanded folders)
  - `FILE_CONTENT_RESPONSE` (raw file text or unified diff hunks for a Tier 3 visible card)
  - `DIFF_RESULT` (`GraphDiffResult`)
  - `SNAPSHOTS_LIST` (available pinned agent baselines)
- **Webview → Host:**
  - `READY`
  - `REQUEST_FILE_CONTENT` (`fileId`, optional `diffSource`)
  - `REQUEST_LSP_ENRICH` (`dirIds` or `fileIds` currently expanded/focused)
  - `SAVE_VIEW` (`viewName`, `CodeGraphViewFile`)
  - `SET_DIFF_SOURCE` (`DiffSource | null`, `blastRadiusDepth`)
  - `PIN_AGENT_BASELINE` (`label?`)
  - `OPEN_IN_EDITOR` (`fileId`, `line?`, `openDiff?`)

---

## 4. Subsystem Design Details

### 4.1 Hybrid Analysis Engine
- **Tier 1 (`web-tree-sitter` WASM):**
  - Runs in the extension host (or a Node `worker_threads` worker to keep the VS Code host responsive).
  - Extracts symbol definitions, imports/`#include`s, and local call/identifier references.
  - **JS/TS Resolver:** Reads nearest `tsconfig.json` / `jsconfig.json` (`baseUrl`, `paths`), handles relative imports, extensionless resolution (`.ts`, `.tsx`, `.js`, `.jsx`, `/index.*`), and distinguishes `import type` (`kind: 'type-only'`).
  - **Python Resolver:** Resolves relative imports (`.`, `..`), package roots (`pyproject.toml` / `src/`), and `__init__.py` re-exports.
  - **C/C++ Resolver:** Parses `compile_commands.json` (root or `build/`) for `-I` / `-isystem` include directories; falls back to workspace header indexing; pairs `foo.h`/`foo.hpp` with `foo.c`/`foo.cpp` and links `#include` directives + symbol definitions across headers and translation units.
- **Tier 2 (Lazy VS Code LSP Enrichment):**
  - Never crawls the full workspace upfront.
  - Triggered when the user expands a folder, selects a node, or enables Diff Mode.
  - Uses `vscode.executeDocumentSymbolProvider`, `vscode.executeReferenceProvider`, and `vscode.prepareCallHierarchy` with a concurrency cap (e.g., 4 concurrent requests) and a short timeout so slow or absent language servers degrade gracefully back to Tier 1 static results.

### 4.2 Visual Size Encoding (`packages/webview/src/canvas/sizing.ts`)
- For any file or directory metric value $v \ge 0$:
  $$\text{scale}(v) = \text{clamp}\Big(\text{minDim} + k \cdot \log_2(1 + v),\ \text{minDim},\ \text{maxDim}\Big)$$
- Example defaults for File Nodes at Tier 2:
  - Width range: `180px` – `360px`; Height range: `72px` – `240px`.
  - Visual reinforcement: a subtle proportional meter bar along the top/left edge and a compact metric badge (e.g., `640 LOC · 18 sym`).
- Switching the active metric smoothly animates node dimensions and optionally triggers a lightweight overlap-removal pass without discarding user-pinned positions.

### 4.3 3-Tier Semantic Zoom & Performance
- **Zoom Thresholds (configurable in settings):**
  - `zoom < 0.45`: **Tier 1 (Macro)** — Minimalist blocks, bold directory titles, aggregated thick edges, zero inner DOM clutter.
  - `0.45 <= zoom < 1.15`: **Tier 2 (Meso)** — File cards with symbol outlines (top N exported/largest symbols + "+X more"), clickable symbol-usage edges.
  - `zoom >= 1.15`: **Tier 3 (Micro)** — Lazy-mounted `CodePreview` (Shiki syntax highlighting matching current VS Code theme, or unified/split diff in Diff Mode).
- **Virtualization Rules:**
  - `@xyflow/react` configured with `onlyRenderVisibleElements={true}`.
  - Tier 3 `REQUEST_FILE_CONTENT` is only dispatched for file nodes currently intersecting the viewport at `zoom >= 1.15`, capped (e.g., max 12 active code previews at once, LRU-evicted).
  - `elkjs` runs inside `layout.worker.ts` so layout recalculations never block 60fps pan/zoom.

### 4.4 Diff Mode & Agent Snapshot Workflow
- **Pin Baseline (`snapshot-manager.ts`):**
  1. User clicks **Pin Baseline** before kicking off a coding agent turn.
  2. Extension writes a compressed snapshot to `.codegraph/.cache/snapshots/<id>.json` containing the current `WorkspaceGraphIR` plus a map of file content hashes (and copies of dirty/uncommitted file buffers so even uncommitted baselines are preserved).
  3. After the agent edits files, the FS watcher updates the live `WorkspaceGraphIR`, and `structural-differ.ts` computes:
     - Added/modified/deleted files (deleted files preserved as red tombstone nodes with their old edges).
     - Added/removed/modified symbol-level edges.
     - N-hop inbound/outbound blast radius (BFS over the dependency graph, default depth = 1, configurable 1–3).
  4. User toggles **"Diff + Blast Radius Only"** to hide all unrelated modules and inspect every change + inline diff on one canvas.

---

## 5. Phased Implementation Plan

### Phase 1: Extension Scaffold, Graph IR & Core IPC (Week 1)
**Deliverables:**
- Monorepo setup (`packages/shared`, `packages/extension`, `packages/webview`) with esbuild + Vite build pipelines and F5 Extension Development Host debugging.
- `workspace-scanner.ts` (respecting `.gitignore` + `.codegraphignore`) and debounced `file-watcher.ts`.
- `panel-manager.ts` & `message-router.ts` with strict CSP, theme sync, and `OPEN_IN_EDITOR`.
- Basic `@xyflow/react` canvas rendering workspace directories and files.

**Acceptance Criteria:**
- Running `CodeGraph: Open Canvas` in any workspace scans files in <500ms, renders a collapsible folder/file graph, and clicking a file opens it in VS Code.

---

### Phase 2: Multi-Language Static Engine & Incremental Cache (Weeks 2–3)
**Deliverables:**
- Bundle `web-tree-sitter` WASM + grammars for Python, JS/JSX, TS/TSX, C, and C++.
- Implement `python-extractor.ts`, `jsts-extractor.ts`, `cpp-extractor.ts` extracting LOC, symbol definitions, imports/`#include`s, and cross-file symbol usage heuristics.
- Implement `jsts-resolver.ts`, `python-resolver.ts`, and `cpp-resolver.ts` (with `compile_commands.json` support).
- Implement `cache-store.ts` in `globalStorageUri` keyed by content hash + incremental single-file re-indexing on save.
- Build synthetic multi-language test suite in `fixtures/` (Python + TS + C++).

**Acceptance Criteria:**
- Cold scan of a 1,500-file mixed repo completes in <3s; warm reload from cache completes in <300ms; editing a single file updates only affected nodes/edges in <150ms.
- Unit tests verify accurate import, `#include`, and symbol-edge extraction across all 4 languages.

---

### Phase 3: 3-Tier Semantic Zoom, Size Encoding & Layout Worker (Weeks 4–5)
**Deliverables:**
- `layout.worker.ts` integrating `elkjs` (hierarchical layered layout) + radial and force-directed layouts.
- 3-tier LOD rendering in `DirectoryNode.tsx` and `FileNode.tsx` (Macro blocks → Meso symbol outlines → Micro lazy Shiki syntax-highlighted code).
- Log-damped size scaling (`sizing.ts`) with toolbar switcher (`LOC`, `Symbol Count`, `Degree`).
- Interactive edge tooltips showing exact symbols crossing the boundary, plus click-to-scroll-to-line in Tier 3 cards.
- Instant search bar (`/` or `Cmd/Ctrl+F`) supporting `name:`, `path:`, `sym:` filters and auto-expanding collapsed folders to reveal matches.

**Acceptance Criteria:**
- Sustained 60fps pan/zoom on a 2,000-file repo with collapsed-folder default and multiple expanded directories.
- Zooming from Tier 1 → Tier 2 → Tier 3 smoothly reveals outlines and syntax-highlighted code without jank.

---

### Phase 4: Modern Node-Diagram Editing & `.codegraph/` Persistence (Week 6)
**Deliverables:**
- Full overlay editing in `overlay-store.ts` with undo/redo stack (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`):
  - Drag/reposition & pin/unpin nodes and frames.
  - Create/resize custom logical groups (`CustomGroupNode.tsx`).
  - Draw custom labeled virtual edges (`VirtualEdge.tsx`) and mute/restore noisy static edges.
  - Create/edit Markdown sticky notes (`NoteNode.tsx`).
- `view-store.ts` reading/writing deterministic sorted JSON to `.codegraph/default.json` and named `.codegraph/views/*.json`, plus auto-creating `.codegraph/.gitignore` for `.cache/`.
- `reconciler.ts` to handle renamed/deleted files gracefully on load.

**Acceptance Criteria:**
- Custom positions, groups, virtual edges, and muted edges persist across VS Code reloads and Git commits, producing clean minimal diffs in `.codegraph/`.

---

### Phase 5: Diff Mode & Coding-Agent Snapshots (Weeks 7–8)
**Deliverables:**
- `git-diff-provider.ts` supporting Working Tree vs HEAD, Staged, and Branch/Commit comparison.
- `snapshot-manager.ts` implementing 1-click **"Pin Baseline"** agent snapshots and snapshot switcher/cleanup UI.
- `structural-differ.ts` computing node/edge diff statuses, deleted tombstone nodes, and configurable 1–3 hop blast radius.
- Canvas Diff UI: color-coded nodes/edges, **"Diff + Blast Radius Only"** focus toggle, and Tier 3 inline unified/split diff rendering with 1-click "Open in VS Code Diff Editor".

**Acceptance Criteria:**
- Pinning a baseline, running a multi-file coding-agent edit across 10+ files (including added/deleted files and new imports), and toggling Diff Mode immediately highlights all modified/new/deleted nodes, broken/added edges, 1-hop callers, and inline code diffs.

---

### Phase 6: Hybrid LSP Enrichment, Polish & Packaging (Weeks 9–10)
**Deliverables:**
- `lsp-enricher.ts` lazily querying VS Code LSP providers (`tsserver`, `Pylance`, `clangd`) for expanded folders, focused nodes, and diffed files; visually distinguishing `verified (LSP)` vs `static` edges in tooltips.
- Export actions (SVG, PNG, Mermaid) and full keyboard shortcut map (`/` search, `E` expand, `D` diff mode, `F` fit view, `P` pin baseline).
- Performance profiling & memory audit on real-world 2,000–3,000 file Python, TS, and C++ repositories.
- `.vsix` packaging, README/docs, and Marketplace / Open VSX publishing checklist.

**Acceptance Criteria:**
- Clean `.vsix` installs with zero external dependencies; C++, Python, and TS repos enrich cleanly when `clangd`/`Pylance`/`tsserver` are active and degrade gracefully when offline or unconfigured.

---

## 6. Key Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **C++ macros, templates & complex build paths** | Static `tree-sitter` misses macro-generated symbols or non-standard include roots. | Parse `compile_commands.json` when available, pair headers/sources heuristically, upgrade via lazy `clangd` LSP enrichment, and clearly label edge provenance (`LSP` vs `Static`). |
| **Webview DOM lag on 2,000+ files** | Rendering thousands of rich HTML nodes drops frame rate. | Default to collapsed directories, enable `onlyRenderVisibleElements`, keep Tier 1/2 DOM minimal, and LRU-cap active Tier 3 Shiki code cards. |
| **Noisy Git diffs in `.codegraph/`** | Frequent saves create merge conflicts for teams. | Persist only on explicit save or structural user edits (never on pan/zoom), sort all JSON keys/arrays deterministically, and isolate caches/snapshots in `.codegraph/.cache/` (gitignored). |
| **LSP latency or missing language servers** | Blocking on LSP makes graph feel slow or broken. | Tier 1 static graph always renders immediately; Tier 2 LSP runs asynchronously with concurrency limits and graceful timeouts. |

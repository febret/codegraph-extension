# CodeGraph Canvas

**A local-first VS Code extension that turns your codebase into an interactive dependency map.**

CodeGraph parses Python, JavaScript, TypeScript, and C/C++ with Tree-sitter WASM (no configuration, no server), then renders files and directories as proportional, space-filling cards connected by the imports, calls, and includes between them. Layout, pins, groups, wire bundles, and notes are saved next to your code in `.codegraph/` — not in a cloud service.

![CodeGraph Canvas overview](docs/screenshots/01-overview.png)

> Every screenshot and the demo below are the extension's canvas rendering **this repository's own analysis graph** — 48 source files and 93 resolved dependency edges.

![Feature tour](docs/screenshots/tour.gif)

---

## Features

### Proportional treemaps of every file
Node area scales linearly with lines of code (with readable minimum/maximum guardrails), and each node's interior is a squarified treemap of its top-level symbols sized by their own line counts. A muted `top-level` tile appears when more than 10% of a file lives outside named symbols. Click any symbol tile to jump straight to that line in VS Code.

Fonts are zoom-compensated: titles and symbol labels grow only up to a maximum on-screen size, so zooming in reveals *longer names* instead of ever-larger text. Borders, wires, and handles clamp the same way.

### Focus on a file, trace its symbols
Click a file in the VS Code Explorer (or use **CodeGraph: Focus File in Canvas**) and the canvas switches to the file's containing directory or component view, selects it, and centers the camera on it.

Hovering a symbol inside a node highlights it and every other symbol in the same file that it calls or references (and the ones that reference it), dimming the rest and drawing muted right-angle connectors between symbol boxes.

![Intra-file symbol links](docs/screenshots/02-symbol-links.png)

### Scoped expansion views
Double-click any **Directory** or **Component Group** to open it as its own graph — internal dependencies drawn edge-to-edge, external dependencies summarized as compact incoming/outgoing arrow stubs on each node. A breadcrumb bar tracks where you are (`workspace › packages › webview › src › canvas`) and **Back**/**Esc** walk back up.

![Directory expanded view](docs/screenshots/03-directory-view.png)

### Component grouping
Opt-in mode that detects shared "hub" files with many importers, groups them into color-coded component nodes, and replaces their fan-in wires with colored border pins on the consuming nodes (toggle pins vs. full lines per group). Off by default so the first view is the plain import graph.

![Component pins](docs/screenshots/04-component-pins.png)

### Physical wire routing
- **Closest-side anchoring**: every edge leaves and enters the sides of the two boxes that actually face each other — top, right, bottom, or left.
- **Zip Ties**: hold **Z** and drag a line across a bundle of wires (or click **Auto-Bundle**) to clamp them into a movable, rotatable strap. Wires flow through the tie in parallel lanes and can be released at any time.
- **Edge control points**: double-click a wire to add a bend, drag to reroute it, double-click/right-click/× to remove it.

![Zip ties and routed wires](docs/screenshots/05-zip-ties.png)

### Coding-agent diff views
Pin a baseline snapshot before running an agent, then view Git working tree, staged changes, any branch/ref, or an agent baseline as a diff overlay: added/modified/deleted badges, tombstoned deleted files, and an N-hop blast radius. Everything is computed structurally from the same graph.

### Non-destructive, versioned layout
Pins, positions, component overrides, virtual links, zip ties, control points, muted edges, hidden nodes, notes, and visual settings live in `.codegraph/*.json` — deterministic, sorted JSON that diffs cleanly in Git. Edits autosave, and the layout survives window reloads.

### Global hiding
Hide any file, directory, or component group and it disappears together with all of its connections in every view. Restore individually or all at once from the Inspector.

### Canvas settings
The **Settings** dialog controls the look of the canvas: right sidebar, minimap, grid, zoom pill, node header toolbars, title/symbol font sizes, connection width and opacity, border thickness, symbol tile radius/padding, and every theme color (with a one-click "Theme" reset per color). Values are stored per view in `.codegraph/`.

![Canvas settings](docs/screenshots/06-settings.png)

---

## Quick start

### Install from a VSIX

```bash
git clone https://github.com/febret/codegraph-extension.git
cd codegraph-extension
npm install
npm run build
npm run package
code --install-extension codegraph-canvas-0.7.1.vsix
```

Then reload VS Code (`Developer: Reload Window`).

### Run from source

```bash
npm install
npm run build
```

Press **F5** with the repo open (the `.vscode/launch.json` runs the extension host), or side-load the packaged VSIX as above.

### Open the canvas

- Command palette → **CodeGraph: Open Dependency Canvas**
- Click the **CodeGraph** status-bar item
- Or **CodeGraph: Open Canvas in Diff Mode** / **CodeGraph: Pin Agent Baseline Snapshot**

---

## Using the canvas

| Action | How |
| --- | --- |
| Expand a directory / component | Double-click it, or click **Open** |
| Go back | **Back** button, **Esc**, or a breadcrumb |
| Select a node | Click it — its outgoing edges highlight cyan, incoming amber |
| Open a file at a symbol | Click the symbol tile |
| Focus a file from the editor | Click it in the Explorer, or right-click → **CodeGraph: Focus File in Canvas** |
| Add a wire bend | Double-click the wire; drag the handle to move it |
| Remove a bend | Double-click / right-click the handle, or the Inspector button |
| Zip-tie wires | Hold **Z** and drag across them, or **Auto-Bundle** |
| Remove a zip tie | Double-click it, right-click, or Inspector → **Zip Ties** |
| Hide a node | Node header eye icon, or Inspector → **Hide from CodeGraph** |
| Undo / redo | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` |
| Filter | Toolbar search (`name:`, `sym:` prefixes) |
| Change layout | ELK Layered, ELK Force, Radial, Grid |

Toolbar actions: size metric (LOC / symbols / degree / churn), component pins, zip tie, auto-bundle, link, group frame, sticky note, save, fit, Mermaid export, diff source, pin baseline, hide panel, settings.

---

## How analysis works

1. **Scan** the workspace (respecting `codegraph.excludeGlobs` and `codegraph.maxFiles`), detecting language by extension.
2. **Parse** each file with bundled Tree-sitter WASM grammars (`python`, `javascript`, `typescript`, `tsx`, `c`, `cpp`) to extract symbols, imports/includes, referenced identifiers, and intra-file symbol links. Results are cached by content hash.
3. **Resolve** imports per ecosystem:
   - TypeScript/JavaScript: relative paths, `tsconfig` path aliases, index files, extensions.
   - Python: auto-discovers source roots across nested projects (`.../src`, `__init__.py` packages, script dirs) and resolves absolute/relative imports and submodules.
   - C/C++: include directories and basename fallback.
4. **Enrich lazily** with the active language server (`tsserver`, `Pylance`, `clangd`) when you expand a directory or open a diff, upgrading edges to verified provenance.
5. **Render** a pure projection of the graph per scope (root, directory, component), with proportional sizing, treemaps, pins, and hiding applied.

---

## Persistence

Everything lives in the workspace, under `.codegraph/`:

```
.codegraph/
├── default.json            # layout, pins, groups, ties, waypoints, notes, visual settings
├── views/<name>.json       # additional named views
└── .cache/                 # gitignored: active view, agent baseline snapshots
```

The parse cache is machine-local in VS Code's extension storage. Because view files are deterministic JSON, you can commit a curated architecture map for your team.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `codegraph.maxFiles` | `3000` | Maximum source files to index. |
| `codegraph.enableLspEnrichment` | `true` | Use active language servers to verify edges on demand. |
| `codegraph.excludeGlobs` | node_modules, dist, build, .venv, … | Glob patterns excluded from scanning. |

## Development

```
packages/
├── shared/      # Graph IR, overlay schema, visual settings, IPC protocol
├── extension/   # Extension host: scanner, Tree-sitter parsers, resolvers, diffing, persistence
└── webview/     # React + React Flow + Zustand canvas
```

```bash
npm run build      # build shared → webview → extension
npm test           # Vitest: analyzer, treemap/edge algorithms, persistence, visual settings
npm run package    # produce codegraph-canvas-<version>.vsix
```

The webview keeps pan/zoom out of React state, clamps text and stroke sizes against the live zoom via CSS custom properties, and runs ELK layout in a Web Worker.

## Limitations

- Static analysis is intentionally heuristic; dynamic dispatch, runtime-only imports, and generated code may be missed. LSP enrichment fills gaps where a language server is active.
- Very large workspaces are capped by `codegraph.maxFiles`, and node area is clamped for readability at both ends.

## License

[MIT](LICENSE) © 2026 Alessandro Febretti

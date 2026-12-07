# CodeGraph Canvas

Local-first VS Code extension that turns a codebase into an interactive dependency map — Python, JavaScript, TypeScript, and C/C++.

![Overview](docs/screenshots/overview.png)

## Quick start

```bash
git clone https://github.com/febret/codegraph-extension.git
cd codegraph-extension
npm install
npm run build && npm run package
code --install-extension codegraph-canvas-*.vsix
```

Reload VS Code, then run **CodeGraph: Open Dependency Canvas** from the command palette (or click **CodeGraph** in the status bar). To hack on it, press **F5** instead of packaging.

## Features

- **Static analysis, no setup** — bundled Tree-sitter WASM for Python, JS/TS/TSX and C/C++, multi-root import resolution, content-hash cache, and lazy LSP verification via tsserver, Pylance, or clangd.
- **Proportional treemaps** — node area scales with LOC, and each file's interior is a squarified symbol map you can click to jump to code.
- **Zoom-stable typography** — text, borders, and wires cap at a maximum on-screen size: zoom in to read longer names, not larger text.
- **Explorer-to-canvas focus** — clicking a file in the Explorer opens its directory or component view and centers the canvas on it.
- **Symbol links** — hover a symbol to highlight everything it calls or references inside the same file, with muted right-angle connectors.

  ![Symbol links](docs/screenshots/symbol-links.png)

- **Scoped views** — double-click any directory or component to expand it; external dependencies become incoming/outgoing arrow stubs, and breadcrumbs or `Esc` navigate back.
- **Wire routing** — closest-side edge anchoring, draggable bend points, and held-**Z**/Auto-Bundle zip ties for managed cable bundles.
- **Component grouping** — optional color-coded hub groups rendered as their own nodes in every view, with border pins for consumers in the root view; off by default.
- **Diff views** — Git working tree, staged, or any ref, plus one-click agent baseline snapshots with blast radius and deleted-file tombstones.
- **Global hiding** — hide any file, directory, or component group everywhere and restore it from the Inspector.
- **Canvas settings** — sidebar, minimap, grid and node-toolbar toggles; font sizes; wire width and opacity; border thickness; tile geometry; theme-aware colors.

  ![Canvas settings](docs/screenshots/settings.png)

- **Local-first persistence** — layout, pins, ties, waypoints, groups, notes, and settings autosave to deterministic JSON in `.codegraph/`.

## Demo

![Feature tour](docs/screenshots/tour.gif)

## Development

```bash
npm run build    # shared → webview → extension
npm test         # analyzer, algorithms, persistence, settings
npm run package  # build a .vsix
```

`packages/shared` (graph IR, overlay schema) · `packages/extension` (parsing, resolvers, diffing, persistence) · `packages/webview` (React Flow canvas).

## License

[MIT](LICENSE)

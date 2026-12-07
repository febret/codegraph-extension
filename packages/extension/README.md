# CodeGraph Canvas

Interactive multi-language codebase dependency graph for Visual Studio Code.

## Features
- **Languages:** Python, JavaScript, TypeScript, TSX, C, and C++ (bundled `web-tree-sitter` WASM + lazy VS Code LSP enrichment).
- **Proportional Area & Space-Filling Symbol Treemaps:** Every node's area scales linearly with its Lines of Code (LOC). File interiors render a squarified treemap of symbol containers (classes, functions, structs, interfaces, plus muted top-level code) sized by each symbol's LOC. Click any symbol tile to jump straight to its definition in VS Code.
- **Component Grouping & Colored Border Pins (On by Default):** Frequently co-imported shared modules are automatically grouped into color-coded Component Group cards. Consumer nodes link to them via colored border pins instead of crossing lines (hover any pin to trace; toggle any group between Pins and Full Lines in 1 click).
- **Physical Wire Bundling ("Zip Ties"):** Hold `Z` (or click **Zip Tie**) and drag across wires to clamp them into a draggable parallel ribbon harness. Drag ties to bend wire bundles around modules, chain multiple ties, rotate in 15° steps, or click **Auto-Bundle**.
- **Coding-Agent Diff Mode:** Compare Git working tree, staged, branch/commit diffs, or 1-click **Pin Baseline** agent snapshots with deleted tombstones and 1–3 hop blast radius.
- **Repo-Tracked Overlays:** Save layouts, wire ties, custom groups, virtual links, and notes cleanly to `.codegraph/`.

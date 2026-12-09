import type { FileDiffSummary, FileNodeIR, SymbolKind, SymbolDef } from '@codegraph/shared';

export interface TreemapItem {
  id: string;
  label: string;
  value: number; // LOC
  kind: SymbolKind | 'top-level' | 'file';
  line?: number;
  endLine?: number;
  exported?: boolean;
  diffStatus?: 'added' | 'modified' | 'deleted';
}

export interface TreemapRect {
  item: TreemapItem;
  x: number;
  y: number;
  width: number;
  height: number;
}

function worstAspectRatio(row: number[], sideLength: number): number {
  if (row.length === 0 || sideLength <= 0) return Infinity;
  const sum = row.reduce((a, b) => a + b, 0);
  if (sum <= 0) return Infinity;
  const maxVal = Math.max(...row);
  const minVal = Math.min(...row);
  const s2 = sideLength * sideLength;
  const sum2 = sum * sum;
  return Math.max((s2 * maxVal) / sum2, sum2 / (s2 * minVal));
}

/**
 * Bruls-Huizing-van Wijk Squarified Treemap layout.
 * Produces space-filling rectangles with near-square aspect ratios, directly proportional to item.value.
 */
export function computeSquarifiedTreemap(
  items: TreemapItem[],
  width: number,
  height: number
): TreemapRect[] {
  if (items.length === 0 || width <= 2 || height <= 2) return [];

  const valid = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);

  if (valid.length === 0) return [];

  const totalValue = valid.reduce((acc, i) => acc + i.value, 0);
  const totalArea = width * height;
  const scale = totalArea / totalValue;

  const rects: TreemapRect[] = [];
  let rx = 0;
  let ry = 0;
  let rw = width;
  let rh = height;

  let idx = 0;
  while (idx < valid.length && rw > 0.5 && rh > 0.5) {
    const horizontalStrip = rw >= rh; // lay out along shorter side
    const shortSide = horizontalStrip ? rh : rw;

    const rowItems: TreemapItem[] = [];
    const rowAreas: number[] = [];

    while (idx < valid.length) {
      const nextItem = valid[idx];
      const nextArea = nextItem.value * scale;
      if (rowAreas.length === 0) {
        rowItems.push(nextItem);
        rowAreas.push(nextArea);
        idx++;
      } else {
        const currentWorst = worstAspectRatio(rowAreas, shortSide);
        const nextWorst = worstAspectRatio([...rowAreas, nextArea], shortSide);
        if (nextWorst <= currentWorst) {
          rowItems.push(nextItem);
          rowAreas.push(nextArea);
          idx++;
        } else {
          break;
        }
      }
    }

    const rowAreaSum = rowAreas.reduce((a, b) => a + b, 0);
    if (horizontalStrip) {
      // Vertical column of width stripW on the left of remaining rect
      const stripW = Math.min(rw, rowAreaSum / shortSide);
      let cursorY = ry;
      for (let i = 0; i < rowItems.length; i++) {
        const itemH = stripW > 0 ? rowAreas[i] / stripW : 0;
        rects.push({
          item: rowItems[i],
          x: rx,
          y: cursorY,
          width: stripW,
          height: Math.max(0, itemH),
        });
        cursorY += itemH;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      // Horizontal row of height stripH on the top of remaining rect
      const stripH = Math.min(rh, rowAreaSum / shortSide);
      let cursorX = rx;
      for (let i = 0; i < rowItems.length; i++) {
        const itemW = stripH > 0 ? rowAreas[i] / stripH : 0;
        rects.push({
          item: rowItems[i],
          x: cursorX,
          y: ry,
          width: Math.max(0, itemW),
          height: stripH,
        });
        cursorX += itemW;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  }

  return rects;
}

function selectTopContainers(symbols: SymbolDef[]): SymbolDef[] {
  const sorted = [...symbols].sort((a, b) => {
    const spanA = Math.max(1, a.endLine - a.startLine + 1);
    const spanB = Math.max(1, b.endLine - b.startLine + 1);
    return spanB - spanA;
  });

  const topContainers: SymbolDef[] = [];
  for (const sym of sorted) {
    const insideParent = topContainers.some(
      (p) => sym.startLine >= p.startLine && sym.endLine <= p.endLine && sym.id !== p.id
    );
    if (!insideParent) {
      topContainers.push(sym);
    }
  }
  return topContainers;
}

/**
 * Builds TreemapItems for a file node's symbol containers, plus a subtle muted
 * "top-level / module" tile when >10% of the file's LOC sits outside named symbols.
 * When diff info is provided, marks added/modified/removed symbols and appends
 * red tombstone tiles for symbols removed from a modified file.
 */
export function buildFileSymbolTreemapItems(
  file: FileNodeIR,
  diff?: FileDiffSummary
): TreemapItem[] {
  const items: TreemapItem[] = [];
  let coveredLines = 0;

  const addedSymbols = diff ? new Set(diff.addedSymbols) : undefined;
  const modifiedSymbols = diff ? new Set(diff.modifiedSymbols) : undefined;
  const removedSymbols = diff ? new Set(diff.removedSymbols) : undefined;
  const isWholeFileAdded = diff?.status === 'added';
  const isWholeFileDeleted = diff?.status === 'deleted';

  // Deduplicate nested symbols whose line range is completely inside a larger container
  // so area sums accurately reflect real LOC without double-counting methods inside classes
  const topContainers = selectTopContainers(file.symbols);
  const existingNames = new Set(topContainers.map((s) => s.name));

  for (const sym of topContainers) {
    const loc = Math.max(1, sym.endLine - sym.startLine + 1);
    coveredLines += loc;
    const diffStatus: TreemapItem['diffStatus'] = isWholeFileAdded
      ? 'added'
      : isWholeFileDeleted
        ? 'deleted'
        : addedSymbols?.has(sym.name)
          ? 'added'
          : removedSymbols?.has(sym.name)
            ? 'deleted'
            : modifiedSymbols?.has(sym.name)
              ? 'modified'
              : undefined;

    items.push({
      id: sym.id,
      label: sym.name,
      value: loc,
      kind: sym.kind,
      line: sym.startLine,
      endLine: sym.endLine,
      exported: sym.exported,
      diffStatus,
    });
  }

  // Append removed symbols from a modified file as red tombstone tiles so removals are visible
  if (diff && diff.status === 'modified') {
    const addedRemovedNames = new Set<string>();
    if (diff.removedSymbolNodes && diff.removedSymbolNodes.length > 0) {
      const removedTop = selectTopContainers(diff.removedSymbolNodes);
      for (const sym of removedTop) {
        if (existingNames.has(sym.name) || addedRemovedNames.has(sym.name)) continue;
        addedRemovedNames.add(sym.name);
        const loc = Math.max(1, sym.endLine - sym.startLine + 1);
        items.push({
          id: `${sym.id}::__removed__`,
          label: sym.name,
          value: loc,
          kind: sym.kind,
          exported: sym.exported,
          diffStatus: 'deleted',
        });
      }
    }
    for (const symName of diff.removedSymbols) {
      if (existingNames.has(symName) || addedRemovedNames.has(symName)) continue;
      addedRemovedNames.add(symName);
      items.push({
        id: `${file.id}::${symName}::__removed__`,
        label: symName,
        value: Math.max(4, Math.round(file.metrics.loc / Math.max(4, topContainers.length + 2))),
        kind: 'function',
        diffStatus: 'deleted',
      });
    }
  }

  const totalLoc = Math.max(1, file.metrics.loc);
  const uncovered = Math.max(0, totalLoc - coveredLines);
  if (items.length === 0) {
    items.push({
      id: `${file.id}::__module__`,
      label: 'module',
      value: totalLoc,
      kind: 'top-level',
      line: 1,
      diffStatus: isWholeFileAdded ? 'added' : isWholeFileDeleted ? 'deleted' : undefined,
    });
  } else if (uncovered / totalLoc > 0.1) {
    items.push({
      id: `${file.id}::__top_level__`,
      label: 'top-level',
      value: uncovered,
      kind: 'top-level',
      line: 1,
      diffStatus: isWholeFileAdded ? 'added' : isWholeFileDeleted ? 'deleted' : undefined,
    });
  }

  return items;
}

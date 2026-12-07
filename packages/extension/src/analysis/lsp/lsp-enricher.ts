import path from 'node:path';
import * as vscode from 'vscode';
import type { DependencyEdgeIR, WorkspaceGraphIR } from '@codegraph/shared';

function withTimeout<T>(promise: Thenable<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    Promise.resolve(promise).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

/**
 * Lazily enriches a small set of expanded/focused files using active VS Code language servers
 * (tsserver, Pylance, clangd). Never crawls the full workspace upfront.
 */
export async function enrichFilesWithLsp(
  workspaceRoot: string,
  graph: WorkspaceGraphIR,
  fileIds: string[]
): Promise<DependencyEdgeIR[]> {
  const updatedEdges = new Map<string, DependencyEdgeIR>();
  const targetFiles = fileIds.slice(0, 12); // Hard cap per batch for responsiveness

  for (const relPath of targetFiles) {
    const fileNode = graph.files[relPath];
    if (!fileNode || fileNode.symbols.length === 0) continue;

    const absPath = path.join(workspaceRoot, relPath);
    const uri = vscode.Uri.file(absPath);

    // Query references for up to 6 exported/top symbols in this file
    const candidateSymbols = fileNode.symbols.filter((s) => s.exported).slice(0, 6);
    for (const sym of candidateSymbols) {
      const pos = new vscode.Position(Math.max(0, sym.startLine - 1), 0);
      const locations = await withTimeout(
        vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeReferenceProvider',
          uri,
          pos
        ),
        1200
      );

      if (!locations || !Array.isArray(locations)) continue;

      for (const loc of locations) {
        const refRel = path.relative(workspaceRoot, loc.uri.fsPath).split(path.sep).join('/');
        if (!refRel || refRel === relPath || !graph.files[refRel]) continue;

        const edgeId = `${refRel}->${relPath}`;
        const existing = updatedEdges.get(edgeId) ??
          graph.edges[edgeId] ?? {
            id: edgeId,
            source: refRel,
            target: relPath,
            kind: 'call' as const,
            provenance: 'lsp' as const,
            symbols: [],
          };

        const cloned: DependencyEdgeIR = {
          ...existing,
          provenance: 'lsp',
          symbols: [...existing.symbols],
        };

        const line = loc.range.start.line + 1;
        const already = cloned.symbols.some(
          (s) => s.symbolName === sym.name && s.sourceLine === line
        );
        if (!already) {
          cloned.symbols.push({
            symbolName: sym.name,
            sourceLine: line,
            targetSymbolId: sym.id,
            targetLine: sym.startLine,
          });
        }

        graph.edges[edgeId] = cloned;
        updatedEdges.set(edgeId, cloned);
      }
    }
  }

  return [...updatedEdges.values()];
}

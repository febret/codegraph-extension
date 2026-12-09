import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DependencyEdgeIR,
  DirectoryNodeIR,
  FileNodeIR,
  LanguageId,
  SymbolRef,
  WorkspaceGraphIR,
} from '@codegraph/shared';
import { scanWorkspaceFiles, detectLanguage } from '../scanner/workspace-scanner.js';
import { TreeSitterPool } from './tree-sitter/parser-pool.js';
import { extractFromSyntaxTree, type RawImport } from './tree-sitter/extractors.js';
import { loadJsTsResolverConfig, resolveJsTsImport, type JsTsResolverConfig } from './resolvers/jsts-resolver.js';
import {
  buildPythonResolverIndex,
  resolvePythonImports,
  type PythonResolverIndex,
} from './resolvers/python-resolver.js';
import { loadCppResolverConfig, resolveCppInclude, type CppResolverConfig } from './resolvers/cpp-resolver.js';
import { AnalysisCacheStore, type CachedFileEntry } from './cache-store.js';

interface ParsedFileState {
  relPath: string;
  language: LanguageId;
  contentHash: string;
  loc: number;
  symbols: FileNodeIR['symbols'];
  internalSymbolLinks: NonNullable<FileNodeIR['internalSymbolLinks']>;
  imports: RawImport[];
  referencedIdentifiers: Map<string, number>;
}

function sha1(content: string): string {
  return crypto.createHash('sha1').update(content).digest('hex').slice(0, 16);
}

export class AnalyzerService {
  private workspaceRoot: string;
  private workspaceName: string;
  private pool: TreeSitterPool;
  private cache: AnalysisCacheStore | null;
  private parsedFiles = new Map<string, ParsedFileState>();
  private jstsConfig: JsTsResolverConfig = { paths: {} };
  private pyIndex: PythonResolverIndex = { sourceRoots: [''] };
  private cppConfig: CppResolverConfig = { includeDirs: [''], byBasename: new Map() };
  private currentGraph: WorkspaceGraphIR | null = null;

  constructor(options: {
    workspaceRoot: string;
    workspaceName?: string;
    grammarsDir: string;
    cacheDir?: string;
  }) {
    this.workspaceRoot = options.workspaceRoot;
    this.workspaceName = options.workspaceName ?? path.basename(options.workspaceRoot);
    this.pool = new TreeSitterPool(options.grammarsDir);
    this.cache = options.cacheDir
      ? new AnalysisCacheStore(options.cacheDir, sha1(options.workspaceRoot))
      : null;
  }

  getGraph(): WorkspaceGraphIR | null {
    return this.currentGraph;
  }

  async extractSymbolsFromSource(
    relPath: string,
    source: string
  ): Promise<{ loc: number; symbols: FileNodeIR['symbols']; language: LanguageId } | null> {
    const language = detectLanguage(relPath);
    if (!language) return null;
    await this.pool.init();
    const tree = await this.pool.parse(language, relPath, source);
    const extraction = extractFromSyntaxTree(language, relPath, tree, source);
    tree?.delete();
    return {
      loc: extraction.loc,
      symbols: extraction.symbols,
      language,
    };
  }

  async analyzeWorkspace(options: { maxFiles?: number; excludeGlobs?: string[] } = {}): Promise<WorkspaceGraphIR> {
    if (this.cache) {
      await this.cache.load();
    }
    await this.pool.init();

    const scanned = await scanWorkspaceFiles(this.workspaceRoot, options);
    this.parsedFiles.clear();

    for (const file of scanned) {
      await this.parseSingleFile(file.relPath, file.absPath, file.language);
    }

    const fileSet = new Set(this.parsedFiles.keys());
    this.jstsConfig = await loadJsTsResolverConfig(this.workspaceRoot);
    this.pyIndex = buildPythonResolverIndex(fileSet);
    this.cppConfig = await loadCppResolverConfig(this.workspaceRoot, fileSet);

    if (this.cache) {
      await this.cache.flush();
    }

    this.currentGraph = this.buildGraphIR();
    return this.currentGraph;
  }

  async updateFile(relPath: string): Promise<{ graph: WorkspaceGraphIR; updated: FileNodeIR | null; deleted: boolean }> {
    const absPath = path.join(this.workspaceRoot, relPath);
    const language = detectLanguage(relPath);
    if (!language) {
      return { graph: this.currentGraph ?? this.buildGraphIR(), updated: null, deleted: false };
    }

    try {
      await fs.access(absPath);
    } catch {
      this.parsedFiles.delete(relPath);
      this.cache?.delete(relPath);
      await this.cache?.flush();
      this.currentGraph = this.buildGraphIR();
      return { graph: this.currentGraph, updated: null, deleted: true };
    }

    await this.parseSingleFile(relPath, absPath, language);
    // Refresh resolvers if a new file appeared
    if (language === 'c' || language === 'cpp') {
      this.cppConfig = await loadCppResolverConfig(this.workspaceRoot, new Set(this.parsedFiles.keys()));
    } else if (language === 'python') {
      this.pyIndex = buildPythonResolverIndex(new Set(this.parsedFiles.keys()));
    }
    await this.cache?.flush();
    this.currentGraph = this.buildGraphIR();
    return {
      graph: this.currentGraph,
      updated: this.currentGraph.files[relPath] ?? null,
      deleted: false,
    };
  }

  private async parseSingleFile(relPath: string, absPath: string, language: LanguageId): Promise<void> {
    let source: string;
    try {
      source = await fs.readFile(absPath, 'utf8');
    } catch {
      return;
    }

    const contentHash = sha1(source);
    const cached = this.cache?.get(relPath, contentHash);
    if (cached) {
      this.parsedFiles.set(relPath, {
        relPath,
        language: cached.language,
        contentHash: cached.contentHash,
        loc: cached.loc,
        symbols: cached.symbols,
        internalSymbolLinks: cached.internalSymbolLinks ?? [],
        imports: cached.imports,
        referencedIdentifiers: new Map(cached.referencedIdentifiers),
      });
      return;
    }

    const tree = await this.pool.parse(language, relPath, source);
    const extraction = extractFromSyntaxTree(language, relPath, tree, source);
    tree?.delete();

    const state: ParsedFileState = {
      relPath,
      language,
      contentHash,
      loc: extraction.loc,
      symbols: extraction.symbols,
      internalSymbolLinks: extraction.internalSymbolLinks,
      imports: extraction.imports,
      referencedIdentifiers: extraction.referencedIdentifiers,
    };
    this.parsedFiles.set(relPath, state);

    const cacheEntry: CachedFileEntry = {
      contentHash,
      language,
      loc: extraction.loc,
      symbols: extraction.symbols,
      internalSymbolLinks: extraction.internalSymbolLinks,
      imports: extraction.imports,
      referencedIdentifiers: [...extraction.referencedIdentifiers.entries()],
    };
    this.cache?.set(relPath, cacheEntry);
  }

  private buildGraphIR(): WorkspaceGraphIR {
    const files: Record<string, FileNodeIR> = {};
    const directories: Record<string, DirectoryNodeIR> = {};
    const edges: Record<string, DependencyEdgeIR> = {};
    const fileSet = new Set(this.parsedFiles.keys());

    // 1. Build FileNodeIRs
    for (const [relPath, state] of this.parsedFiles.entries()) {
      const dir = path.posix.dirname(relPath);
      const dirId = dir === '.' ? '' : dir;
      files[relPath] = {
        id: relPath,
        dirId,
        name: path.posix.basename(relPath),
        language: state.language,
        contentHash: state.contentHash,
        metrics: {
          loc: state.loc,
          symbolCount: state.symbols.length,
          inDegree: 0,
          outDegree: 0,
        },
        symbols: state.symbols,
        internalSymbolLinks: state.internalSymbolLinks,
      };
    }

    // 2. Resolve imports/includes into DependencyEdgeIRs with symbol usage matching
    for (const [relPath, state] of this.parsedFiles.entries()) {
      for (const imp of state.imports) {
        let targets: string[] = [];
        if (state.language === 'javascript' || state.language === 'typescript') {
          const hit = resolveJsTsImport(relPath, imp.specifier, fileSet, this.jstsConfig);
          if (hit) targets = [hit];
        } else if (state.language === 'python') {
          targets = resolvePythonImports(relPath, imp.specifier, imp.importedNames, fileSet, this.pyIndex);
        } else {
          const hit = resolveCppInclude(relPath, imp.specifier, fileSet, this.cppConfig);
          if (hit) targets = [hit];
        }

        for (const target of targets) {
          if (!target || target === relPath) continue;

          const targetState = this.parsedFiles.get(target);
          const edgeId = `${relPath}->${target}`;
          const existing = edges[edgeId];

          const symbolRefs: SymbolRef[] = [];
          const targetSymbolsByName = new Map(
            (targetState?.symbols ?? []).map((s) => [s.name, s])
          );

          if (imp.importedNames.includes('*')) {
            for (const [symName, symDef] of targetSymbolsByName.entries()) {
              const refLine = state.referencedIdentifiers.get(symName);
              if (refLine !== undefined) {
                symbolRefs.push({
                  symbolName: symName,
                  sourceLine: refLine,
                  targetSymbolId: symDef.id,
                  targetLine: symDef.startLine,
                });
              }
            }
            if (symbolRefs.length === 0) {
              symbolRefs.push({
                symbolName: imp.specifier,
                sourceLine: imp.line,
              });
            }
          } else {
            for (const symName of imp.importedNames) {
              const targetSym = targetSymbolsByName.get(symName);
              symbolRefs.push({
                symbolName: symName,
                sourceLine: imp.line,
                targetSymbolId: targetSym?.id,
                targetLine: targetSym?.startLine,
              });
            }
          }

          if (existing) {
            const seen = new Set(existing.symbols.map((s) => `${s.symbolName}:${s.sourceLine}`));
            for (const ref of symbolRefs) {
              const key = `${ref.symbolName}:${ref.sourceLine}`;
              if (!seen.has(key)) {
                existing.symbols.push(ref);
                seen.add(key);
              }
            }
            if (existing.kind === 'type-only' && imp.kind !== 'type-only') {
              existing.kind = imp.kind;
            }
          } else {
            edges[edgeId] = {
              id: edgeId,
              source: relPath,
              target,
              kind: imp.kind,
              provenance: 'static',
              symbols: symbolRefs,
            };
          }
        }
      }
    }

    // 3. Compute inDegree / outDegree
    for (const edge of Object.values(edges)) {
      if (files[edge.source]) files[edge.source].metrics.outDegree++;
      if (files[edge.target]) files[edge.target].metrics.inDegree++;
    }

    // 4. Build DirectoryNodeIR hierarchy and aggregate metrics
    const ensureDir = (dirId: string): DirectoryNodeIR => {
      if (directories[dirId]) return directories[dirId];
      const isRoot = dirId === '';
      const parentRaw = isRoot ? null : path.posix.dirname(dirId);
      const parentId = isRoot ? null : parentRaw === '.' ? '' : parentRaw;
      const node: DirectoryNodeIR = {
        id: dirId,
        parentId,
        name: isRoot ? this.workspaceName : path.posix.basename(dirId),
        fileCount: 0,
        childDirIds: [],
        childFileIds: [],
        aggregatedMetrics: { loc: 0, symbolCount: 0, inDegree: 0, outDegree: 0 },
      };
      directories[dirId] = node;
      if (parentId !== null) {
        const parent = ensureDir(parentId);
        if (!parent.childDirIds.includes(dirId)) {
          parent.childDirIds.push(dirId);
        }
      }
      return node;
    };

    ensureDir('');

    for (const file of Object.values(files)) {
      const dir = ensureDir(file.dirId);
      dir.childFileIds.push(file.id);

      // Propagate metrics up the directory chain
      let cursor: DirectoryNodeIR | undefined = dir;
      while (cursor) {
        cursor.fileCount++;
        cursor.aggregatedMetrics.loc += file.metrics.loc;
        cursor.aggregatedMetrics.symbolCount += file.metrics.symbolCount;
        cursor.aggregatedMetrics.inDegree += file.metrics.inDegree;
        cursor.aggregatedMetrics.outDegree += file.metrics.outDegree;
        cursor = cursor.parentId !== null ? directories[cursor.parentId] : undefined;
      }
    }

    for (const dir of Object.values(directories)) {
      dir.childDirIds.sort();
      dir.childFileIds.sort();
    }

    return {
      version: 1,
      workspaceName: this.workspaceName,
      generatedAt: Date.now(),
      directories,
      files,
      edges,
    };
  }
}

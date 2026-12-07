import type Parser from 'web-tree-sitter';
import type { InternalSymbolLink, LanguageId, SymbolDef, SymbolKind } from '@codegraph/shared';

export interface RawImport {
  specifier: string;
  kind: 'import' | 'include' | 'type-only';
  importedNames: string[]; // Named symbols imported, or ['*'] for wildcard/include
  line: number;
}

export interface RawFileExtraction {
  loc: number;
  symbols: SymbolDef[];
  internalSymbolLinks: InternalSymbolLink[];
  imports: RawImport[];
  referencedIdentifiers: Map<string, number>; // identifier -> first reference line
}

function countLoc(source: string): number {
  let count = 0;
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) count++;
  }
  return count;
}

function stripQuotes(s: string): string {
  return s.replace(/^['"<]+|['">]+$/g, '');
}

function pushSymbol(
  symbols: SymbolDef[],
  relPath: string,
  name: string,
  kind: SymbolKind,
  exported: boolean,
  node: Parser.SyntaxNode
): void {
  if (!name) return;
  symbols.push({
    id: `${relPath}::${name}`,
    name,
    kind,
    exported,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
  });
}

function extractJsTs(relPath: string, root: Parser.SyntaxNode, source: string): RawFileExtraction {
  const symbols: SymbolDef[] = [];
  const imports: RawImport[] = [];
  const referencedIdentifiers = new Map<string, number>();

  function visit(node: Parser.SyntaxNode, isExported = false): void {
    const type = node.type;

    if (type === 'export_statement') {
      const sourceNode = node.childForFieldName('source');
      if (sourceNode) {
        const spec = stripQuotes(sourceNode.text);
        const names: string[] = [];
        for (const child of node.namedChildren) {
          if (child.type === 'export_clause') {
            for (const s of child.namedChildren) {
              const nm = s.childForFieldName('name')?.text;
              if (nm) names.push(nm);
            }
          }
        }
        imports.push({
          specifier: spec,
          kind: node.text.startsWith('export type') ? 'type-only' : 'import',
          importedNames: names.length > 0 ? names : ['*'],
          line: node.startPosition.row + 1,
        });
      }
      for (const child of node.namedChildren) {
        visit(child, true);
      }
      return;
    }

    if (type === 'import_statement') {
      const sourceNode = node.childForFieldName('source');
      if (sourceNode) {
        const spec = stripQuotes(sourceNode.text);
        const names: string[] = [];
        const isTypeOnly = /^import\s+type\b/.test(node.text);
        const clause = node.namedChildren.find((c) => c.type === 'import_clause');
        if (clause) {
          for (const child of clause.namedChildren) {
            if (child.type === 'identifier') {
              names.push(child.text);
            } else if (child.type === 'named_imports') {
              for (const specNode of child.namedChildren) {
                const nm = specNode.childForFieldName('name')?.text;
                if (nm) names.push(nm);
              }
            } else if (child.type === 'namespace_import') {
              names.push('*');
            }
          }
        }
        imports.push({
          specifier: spec,
          kind: isTypeOnly ? 'type-only' : 'import',
          importedNames: names.length > 0 ? names : ['*'],
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    if (type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      if (fn?.text === 'require' && args && args.namedChildren.length > 0) {
        const firstArg = args.namedChildren[0];
        if (firstArg.type === 'string') {
          imports.push({
            specifier: stripQuotes(firstArg.text),
            kind: 'import',
            importedNames: ['*'],
            line: node.startPosition.row + 1,
          });
        }
      }
    }

    if (type === 'function_declaration' || type === 'generator_function_declaration') {
      const name = node.childForFieldName('name')?.text ?? '';
      pushSymbol(symbols, relPath, name, 'function', isExported, node);
    } else if (type === 'class_declaration') {
      const name = node.childForFieldName('name')?.text ?? '';
      pushSymbol(symbols, relPath, name, 'class', isExported, node);
    } else if (type === 'interface_declaration') {
      const name = node.childForFieldName('name')?.text ?? '';
      pushSymbol(symbols, relPath, name, 'interface', isExported, node);
    } else if (type === 'type_alias_declaration') {
      const name = node.childForFieldName('name')?.text ?? '';
      pushSymbol(symbols, relPath, name, 'type', isExported, node);
    } else if (type === 'lexical_declaration' || type === 'variable_declaration') {
      for (const child of node.namedChildren) {
        if (child.type === 'variable_declarator') {
          const nameNode = child.childForFieldName('name');
          const valNode = child.childForFieldName('value');
          if (nameNode?.type === 'identifier') {
            const isFn =
              valNode?.type === 'arrow_function' || valNode?.type === 'function_expression';
            if (isExported || isFn) {
              pushSymbol(symbols, relPath, nameNode.text, isFn ? 'function' : 'variable', isExported, child);
            }
          }
        }
      }
    } else if (type === 'identifier' || type === 'type_identifier') {
      const nm = node.text;
      if (nm.length > 1 && !referencedIdentifiers.has(nm)) {
        referencedIdentifiers.set(nm, node.startPosition.row + 1);
      }
    }

    for (const child of node.namedChildren) {
      visit(child, false);
    }
  }

  visit(root, false);
  return { loc: countLoc(source), symbols, internalSymbolLinks: [], imports, referencedIdentifiers };
}

function extractPython(relPath: string, root: Parser.SyntaxNode, source: string): RawFileExtraction {
  const symbols: SymbolDef[] = [];
  const imports: RawImport[] = [];
  const referencedIdentifiers = new Map<string, number>();

  function visit(node: Parser.SyntaxNode, depth: number): void {
    const type = node.type;

    if (type === 'import_statement') {
      for (const child of node.namedChildren) {
        if (child.type === 'dotted_name') {
          imports.push({
            specifier: child.text,
            kind: 'import',
            importedNames: ['*'],
            line: node.startPosition.row + 1,
          });
        } else if (child.type === 'aliased_import') {
          const nm = child.childForFieldName('name')?.text;
          if (nm) {
            imports.push({
              specifier: nm,
              kind: 'import',
              importedNames: ['*'],
              line: node.startPosition.row + 1,
            });
          }
        }
      }
      return;
    }

    if (type === 'import_from_statement') {
      const moduleNode = node.childForFieldName('module_name');
      const spec = moduleNode?.text ?? '';
      const names: string[] = [];
      for (const child of node.namedChildren) {
        if (child === moduleNode) continue;
        if (child.type === 'dotted_name') {
          names.push(child.text);
        } else if (child.type === 'aliased_import') {
          const nm = child.childForFieldName('name')?.text;
          if (nm) names.push(nm);
        } else if (child.type === 'wildcard_import') {
          names.push('*');
        }
      }
      if (spec) {
        imports.push({
          specifier: spec,
          kind: 'import',
          importedNames: names.length > 0 ? names : ['*'],
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    if (type === 'class_definition') {
      const name = node.childForFieldName('name')?.text ?? '';
      pushSymbol(symbols, relPath, name, 'class', !name.startsWith('_'), node);
    } else if (type === 'function_definition') {
      const name = node.childForFieldName('name')?.text ?? '';
      const kind: SymbolKind = depth > 1 ? 'method' : 'function';
      if (depth <= 2) {
        pushSymbol(symbols, relPath, name, kind, !name.startsWith('_'), node);
      }
    } else if (type === 'identifier') {
      const nm = node.text;
      if (nm.length > 1 && !referencedIdentifiers.has(nm)) {
        referencedIdentifiers.set(nm, node.startPosition.row + 1);
      }
    }

    for (const child of node.namedChildren) {
      visit(child, type === 'class_definition' || type === 'function_definition' ? depth + 1 : depth);
    }
  }

  visit(root, 0);
  return { loc: countLoc(source), symbols, internalSymbolLinks: [], imports, referencedIdentifiers };
}

function extractCpp(relPath: string, root: Parser.SyntaxNode, source: string): RawFileExtraction {
  const symbols: SymbolDef[] = [];
  const imports: RawImport[] = [];
  const referencedIdentifiers = new Map<string, number>();

  function getDeclaratorName(node: Parser.SyntaxNode | null): string {
    if (!node) return '';
    if (
      node.type === 'identifier' ||
      node.type === 'field_identifier' ||
      node.type === 'type_identifier' ||
      node.type === 'qualified_identifier'
    ) {
      return node.text;
    }
    const inner = node.childForFieldName('declarator');
    if (inner) return getDeclaratorName(inner);
    for (const child of node.namedChildren) {
      const found = getDeclaratorName(child);
      if (found) return found;
    }
    return '';
  }

  function visit(node: Parser.SyntaxNode): void {
    const type = node.type;

    if (type === 'preproc_include') {
      const pathNode = node.childForFieldName('path');
      if (pathNode) {
        imports.push({
          specifier: stripQuotes(pathNode.text),
          kind: 'include',
          importedNames: ['*'],
          line: node.startPosition.row + 1,
        });
      }
      return;
    }

    if (type === 'class_specifier') {
      const name = node.childForFieldName('name')?.text ?? '';
      if (name) pushSymbol(symbols, relPath, name, 'class', true, node);
    } else if (type === 'struct_specifier') {
      const name = node.childForFieldName('name')?.text ?? '';
      if (name) pushSymbol(symbols, relPath, name, 'struct', true, node);
    } else if (type === 'namespace_definition') {
      const name = node.childForFieldName('name')?.text ?? '';
      if (name) pushSymbol(symbols, relPath, name, 'namespace', true, node);
    } else if (type === 'function_definition') {
      const decl = node.childForFieldName('declarator');
      const name = getDeclaratorName(decl);
      if (name) pushSymbol(symbols, relPath, name, 'function', true, node);
    } else if (type === 'identifier' || type === 'type_identifier') {
      const nm = node.text;
      if (nm.length > 1 && !referencedIdentifiers.has(nm)) {
        referencedIdentifiers.set(nm, node.startPosition.row + 1);
      }
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  }

  visit(root);
  return { loc: countLoc(source), symbols, internalSymbolLinks: [], imports, referencedIdentifiers };
}

const SKIP_SUBTREE_TYPES = new Set([
  'import_statement',
  'import_from_statement',
  'preproc_include',
  'comment',
  'line_comment',
  'block_comment',
]);

const IDENTIFIER_NODE_TYPES = new Set([
  'identifier',
  'type_identifier',
  'field_identifier',
  'property_identifier',
  'shorthand_property_identifier',
]);

/**
 * Extracts intra-file call/reference links between top-level symbol containers in the same file.
 * Matches the same top-level container deduplication used by the symbol treemap.
 */
function extractInternalSymbolLinks(
  root: Parser.SyntaxNode,
  symbols: SymbolDef[]
): InternalSymbolLink[] {
  if (symbols.length < 2) return [];

  const sortedBySpan = [...symbols].sort((a, b) => {
    const spanA = Math.max(1, a.endLine - a.startLine + 1);
    const spanB = Math.max(1, b.endLine - b.startLine + 1);
    return spanB - spanA;
  });

  const containers: SymbolDef[] = [];
  for (const sym of sortedBySpan) {
    const insideParent = containers.some(
      (p) => sym.startLine >= p.startLine && sym.endLine <= p.endLine && sym.id !== p.id
    );
    if (!insideParent) {
      containers.push(sym);
    }
  }
  if (containers.length < 2) return [];

  // Sort containers by startLine for fast lookup
  containers.sort((a, b) => a.startLine - b.startLine);

  const nameToContainers = new Map<string, SymbolDef[]>();
  const registerName = (key: string, sym: SymbolDef) => {
    if (!key || key.length <= 1) return;
    const list = nameToContainers.get(key) ?? [];
    if (!list.includes(sym)) list.push(sym);
    nameToContainers.set(key, list);
  };
  for (const sym of containers) {
    registerName(sym.name, sym);
    if (sym.name.includes('::')) {
      const shortName = sym.name.split('::').pop();
      if (shortName) registerName(shortName, sym);
    }
  }

  const findEnclosingContainer = (line: number): SymbolDef | null => {
    for (const sym of containers) {
      if (line >= sym.startLine && line <= sym.endLine) return sym;
      if (sym.startLine > line) break;
    }
    return null;
  };

  const links: InternalSymbolLink[] = [];
  const seen = new Set<string>();

  function walk(node: Parser.SyntaxNode): void {
    const type = node.type;
    if (SKIP_SUBTREE_TYPES.has(type)) return;

    if (IDENTIFIER_NODE_TYPES.has(type)) {
      const text = node.text;
      const targets = nameToContainers.get(text);
      if (targets) {
        const line = node.startPosition.row + 1;
        const enclosing = findEnclosingContainer(line);
        if (enclosing) {
          for (const target of targets) {
            if (target.id === enclosing.id) continue;
            const key = `${enclosing.id}=>${target.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              links.push({ from: enclosing.id, to: target.id });
            }
          }
        }
      }
      return;
    }

    for (const child of node.namedChildren) {
      walk(child);
    }
  }

  walk(root);
  return links;
}

export function extractFromSyntaxTree(
  lang: LanguageId,
  relPath: string,
  tree: Parser.Tree | null,
  source: string
): RawFileExtraction {
  if (!tree) {
    return {
      loc: countLoc(source),
      symbols: [],
      internalSymbolLinks: [],
      imports: [],
      referencedIdentifiers: new Map(),
    };
  }
  const base =
    lang === 'python'
      ? extractPython(relPath, tree.rootNode, source)
      : lang === 'c' || lang === 'cpp'
        ? extractCpp(relPath, tree.rootNode, source)
        : extractJsTs(relPath, tree.rootNode, source);

  base.internalSymbolLinks = extractInternalSymbolLinks(tree.rootNode, base.symbols);
  return base;
}

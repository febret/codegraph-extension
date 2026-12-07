import path from 'node:path';

export interface PythonResolverIndex {
  sourceRoots: string[]; // POSIX paths relative to workspace root, e.g. "", "src", "poly-arb/src"
}

/**
 * Discovers all Python source roots across a single-project or multi-subproject workspace:
 * - Workspace root ("")
 * - Any "src" or "<subproject>/src" directory
 * - Any parent directory of a package containing __init__.py
 * - Any directory containing Python scripts (for flat sibling imports)
 */
export function buildPythonResolverIndex(fileSet: Set<string>): PythonResolverIndex {
  const roots = new Set<string>(['']);

  for (const rel of fileSet) {
    if (!rel.endsWith('.py') && !rel.endsWith('.pyi')) continue;
    const dir = path.posix.dirname(rel);
    const dirNorm = dir === '.' ? '' : dir;

    // Sibling directory (supports flat scripts folders like scripts/run_all.py importing helper.py)
    roots.add(dirNorm);

    // If this is a package __init__.py, its parent directory is a package import root
    if (rel.endsWith('/__init__.py') || rel === '__init__.py') {
      const parent = path.posix.dirname(dirNorm);
      roots.add(parent === '.' ? '' : parent);
    }

    // Any ".../src/..." path implies ".../src" is a source root
    const parts = rel.split('/');
    for (let i = 0; i < parts.length - 1; i++) {
      if (parts[i] === 'src') {
        roots.add(parts.slice(0, i + 1).join('/'));
      }
    }
  }

  return {
    sourceRoots: [...roots].sort((a, b) => b.length - a.length),
  };
}

function tryModulePath(modPath: string, fileSet: Set<string>): string | null {
  const norm = path.posix.normalize(modPath).replace(/^\.\//, '');
  if (!norm || norm === '.') return null;
  if (fileSet.has(`${norm}.py`)) return `${norm}.py`;
  if (fileSet.has(`${norm}.pyi`)) return `${norm}.pyi`;
  if (fileSet.has(`${norm}/__init__.py`)) return `${norm}/__init__.py`;
  return null;
}

/**
 * Resolves a Python import statement to one or more workspace-relative file paths.
 * Supports:
 * - Relative imports (from . import x, from ..pkg import y)
 * - Multi-subproject absolute imports (poly-arb/src/polyarb/..., screener/src/...)
 * - Submodule imports (from pkg.sub import mod_a, mod_b)
 */
export function resolvePythonImports(
  fromRelPath: string,
  specifier: string,
  importedNames: string[],
  fileSet: Set<string>,
  index: PythonResolverIndex
): string[] {
  if (!specifier) return [];
  const targets = new Set<string>();

  const tryWithSubmodules = (baseModPath: string): boolean => {
    let foundSub = false;
    for (const nm of importedNames) {
      if (!nm || nm === '*') continue;
      const subHit = tryModulePath(`${baseModPath}/${nm}`, fileSet);
      if (subHit) {
        targets.add(subHit);
        foundSub = true;
      }
    }
    if (!foundSub) {
      const direct = tryModulePath(baseModPath, fileSet);
      if (direct) {
        targets.add(direct);
        return true;
      }
    }
    return foundSub;
  };

  // 1. Relative import (leading dots)
  const dotMatch = specifier.match(/^(\.+)(.*)$/);
  if (dotMatch) {
    const dots = dotMatch[1].length;
    const rest = dotMatch[2].replace(/\./g, '/');
    let baseDir = path.posix.dirname(fromRelPath);
    if (baseDir === '.') baseDir = '';
    for (let i = 1; i < dots; i++) {
      baseDir = baseDir.includes('/') ? path.posix.dirname(baseDir) : '';
    }
    const candidate = rest ? (baseDir ? `${baseDir}/${rest}` : rest) : baseDir;
    if (candidate) {
      tryWithSubmodules(candidate);
    }
    return [...targets];
  }

  // 2. Absolute import: prioritize source roots that are ancestors of fromRelPath (same subproject)
  const asPath = specifier.replace(/\./g, '/');
  const fromDir = path.posix.dirname(fromRelPath);
  const fromDirNorm = fromDir === '.' ? '' : fromDir;

  const localRoots: string[] = [];
  const otherRoots: string[] = [];
  for (const root of index.sourceRoots) {
    if (root === '' || fromDirNorm === root || fromDirNorm.startsWith(`${root}/`)) {
      localRoots.push(root);
    } else {
      otherRoots.push(root);
    }
  }

  for (const root of [...localRoots, ...otherRoots]) {
    const candidate = root ? `${root}/${asPath}` : asPath;
    if (tryWithSubmodules(candidate)) {
      return [...targets];
    }
  }

  // 3. Fallback: "from pkg.mod import symbol" where specifier is pkg.mod and pkg/mod.py wasn't found, try parent pkg
  const parts = asPath.split('/');
  if (parts.length > 1) {
    const parent = parts.slice(0, -1).join('/');
    for (const root of [...localRoots, ...otherRoots]) {
      const candidate = root ? `${root}/${parent}` : parent;
      const hit = tryModulePath(candidate, fileSet);
      if (hit) {
        targets.add(hit);
        return [...targets];
      }
    }
  }

  return [...targets];
}

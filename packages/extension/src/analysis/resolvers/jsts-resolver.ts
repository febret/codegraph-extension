import fs from 'node:fs/promises';
import path from 'node:path';

export interface JsTsResolverConfig {
  baseUrl?: string;
  paths: Record<string, string[]>;
}

const JS_TS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

export async function loadJsTsResolverConfig(workspaceRoot: string): Promise<JsTsResolverConfig> {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    try {
      const raw = await fs.readFile(path.join(workspaceRoot, name), 'utf8');
      // Strip single-line and multi-line comments for JSONC tolerance
      const cleaned = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(cleaned);
      const co = parsed?.compilerOptions ?? {};
      return {
        baseUrl: typeof co.baseUrl === 'string' ? co.baseUrl : undefined,
        paths: typeof co.paths === 'object' && co.paths ? co.paths : {},
      };
    } catch {
      // Try next config
    }
  }
  return { paths: {} };
}

function normalizePosix(p: string): string {
  return path.posix.normalize(p).replace(/^\.\//, '');
}

function tryMatchCandidate(candidate: string, fileSet: Set<string>): string | null {
  const norm = normalizePosix(candidate);
  if (fileSet.has(norm)) return norm;

  // Handle TS NodeNext ESM imports like "./foo.js" -> "./foo.ts"
  if (/\.(m|c)?js$/.test(norm)) {
    const stem = norm.replace(/\.(m|c)?js$/, '');
    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.jsx']) {
      if (fileSet.has(stem + ext)) return stem + ext;
    }
  }

  for (const ext of JS_TS_EXTS) {
    if (fileSet.has(norm + ext)) return norm + ext;
  }

  for (const ext of JS_TS_EXTS) {
    const idx = `${norm}/index${ext}`;
    if (fileSet.has(idx)) return idx;
  }

  return null;
}

export function resolveJsTsImport(
  fromRelPath: string,
  specifier: string,
  fileSet: Set<string>,
  config: JsTsResolverConfig
): string | null {
  if (!specifier) return null;

  // 1. Relative import
  if (specifier.startsWith('.')) {
    const dir = path.posix.dirname(fromRelPath);
    const joined = dir === '.' ? specifier : `${dir}/${specifier}`;
    return tryMatchCandidate(joined, fileSet);
  }

  // 2. tsconfig paths aliases
  for (const [pattern, targets] of Object.entries(config.paths)) {
    if (pattern.includes('*')) {
      const [prefix, suffix] = pattern.split('*');
      if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
        const wildcard = specifier.slice(prefix.length, specifier.length - suffix.length);
        for (const target of targets) {
          const mapped = target.replace('*', wildcard);
          const withBase = config.baseUrl ? `${config.baseUrl}/${mapped}` : mapped;
          const hit = tryMatchCandidate(withBase, fileSet);
          if (hit) return hit;
        }
      }
    } else if (specifier === pattern) {
      for (const target of targets) {
        const withBase = config.baseUrl ? `${config.baseUrl}/${target}` : target;
        const hit = tryMatchCandidate(withBase, fileSet);
        if (hit) return hit;
      }
    }
  }

  // 3. baseUrl resolution
  if (config.baseUrl) {
    const hit = tryMatchCandidate(`${config.baseUrl}/${specifier}`, fileSet);
    if (hit) return hit;
  }

  return null;
}

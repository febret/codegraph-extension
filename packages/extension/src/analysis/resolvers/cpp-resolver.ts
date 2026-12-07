import fs from 'node:fs/promises';
import path from 'node:path';

export interface CppResolverConfig {
  includeDirs: string[]; // POSIX paths relative to workspace root
  byBasename: Map<string, string[]>;
}

export async function loadCppResolverConfig(
  workspaceRoot: string,
  fileSet: Set<string>
): Promise<CppResolverConfig> {
  const includeDirSet = new Set<string>(['', 'include', 'src', 'inc']);

  // Parse compile_commands.json if available (root or build/)
  for (const candidate of ['compile_commands.json', 'build/compile_commands.json', 'out/compile_commands.json']) {
    try {
      const raw = await fs.readFile(path.join(workspaceRoot, candidate), 'utf8');
      const entries = JSON.parse(raw);
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          const cmd: string =
            typeof entry.command === 'string'
              ? entry.command
              : Array.isArray(entry.arguments)
                ? entry.arguments.join(' ')
                : '';
          const regex = /(?:-I|-isystem\s*)("([^"]+)"|'([^']+)'|(\S+))/g;
          let m: RegExpExecArray | null;
          while ((m = regex.exec(cmd)) !== null) {
            const rawDir = m[2] ?? m[3] ?? m[4];
            if (!rawDir) continue;
            const resolved = path.isAbsolute(rawDir)
              ? path.relative(workspaceRoot, rawDir)
              : path.relative(workspaceRoot, path.resolve(entry.directory ?? workspaceRoot, rawDir));
            if (!resolved.startsWith('..')) {
              includeDirSet.add(resolved.split(path.sep).join('/'));
            }
          }
        }
      }
      break;
    } catch {
      // Optional compile_commands.json
    }
  }

  const byBasename = new Map<string, string[]>();
  for (const rel of fileSet) {
    const base = path.posix.basename(rel);
    const list = byBasename.get(base) ?? [];
    list.push(rel);
    byBasename.set(base, list);
  }

  return {
    includeDirs: [...includeDirSet],
    byBasename,
  };
}

export function resolveCppInclude(
  fromRelPath: string,
  specifier: string,
  fileSet: Set<string>,
  config: CppResolverConfig
): string | null {
  if (!specifier) return null;
  const clean = specifier.replace(/\\/g, '/');

  // 1. Relative to current file directory
  const fromDir = path.posix.dirname(fromRelPath);
  const relCandidate = path.posix.normalize(fromDir === '.' ? clean : `${fromDir}/${clean}`);
  if (fileSet.has(relCandidate)) return relCandidate;

  // 2. Include directories from compile_commands.json / conventions
  for (const incDir of config.includeDirs) {
    const candidate = path.posix.normalize(incDir ? `${incDir}/${clean}` : clean);
    if (fileSet.has(candidate)) return candidate;
  }

  // 3. Suffix / basename fallback inside workspace
  const base = path.posix.basename(clean);
  const matches = config.byBasename.get(base);
  if (matches && matches.length > 0) {
    const suffixMatch = matches.find((m) => m.endsWith(`/${clean}`) || m === clean);
    if (suffixMatch) return suffixMatch;
    if (matches.length === 1) return matches[0];
  }

  return null;
}

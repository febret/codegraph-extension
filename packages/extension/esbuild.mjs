import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const distDir = path.join(__dirname, 'dist');

fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(__dirname, 'src/extension.ts')],
  bundle: true,
  outfile: path.join(distDir, 'extension.js'),
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  logLevel: 'info',
});

// Copy web-tree-sitter runtime wasm + language grammars
const grammarsDir = path.join(distDir, 'grammars');
fs.mkdirSync(grammarsDir, { recursive: true });

const treeSitterWasm = path.join(rootDir, 'node_modules/web-tree-sitter/tree-sitter.wasm');
fs.copyFileSync(treeSitterWasm, path.join(grammarsDir, 'tree-sitter.wasm'));

const wasmLanguages = ['python', 'javascript', 'typescript', 'tsx', 'c', 'cpp'];
for (const lang of wasmLanguages) {
  const src = path.join(rootDir, `node_modules/tree-sitter-wasms/out/tree-sitter-${lang}.wasm`);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(grammarsDir, `tree-sitter-${lang}.wasm`));
  }
}

// Copy built webview assets if present
const webviewSrc = path.resolve(__dirname, '../webview/dist');
const webviewDst = path.join(distDir, 'webview');
if (fs.existsSync(webviewSrc)) {
  fs.rmSync(webviewDst, { recursive: true, force: true });
  fs.cpSync(webviewSrc, webviewDst, { recursive: true });
}

console.log('Extension build complete.');

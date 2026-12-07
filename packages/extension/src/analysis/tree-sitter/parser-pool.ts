import fs from 'node:fs';
import path from 'node:path';
import Parser from 'web-tree-sitter';
import type { LanguageId } from '@codegraph/shared';

type GrammarKey = 'python' | 'javascript' | 'typescript' | 'tsx' | 'c' | 'cpp';

export class TreeSitterPool {
  private initialized = false;
  private grammarsDir: string;
  private languages = new Map<GrammarKey, Parser.Language>();
  private parser: Parser | null = null;

  constructor(grammarsDir: string) {
    this.grammarsDir = grammarsDir;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const runtimeWasm = path.join(this.grammarsDir, 'tree-sitter.wasm');
    await Parser.init({
      locateFile: () => runtimeWasm,
    });
    this.parser = new Parser();
    this.initialized = true;
  }

  private resolveGrammarKey(lang: LanguageId, relPath: string): GrammarKey {
    if (lang === 'typescript' && relPath.toLowerCase().endsWith('.tsx')) {
      return 'tsx';
    }
    return lang;
  }

  async getLanguage(lang: LanguageId, relPath: string): Promise<Parser.Language | null> {
    await this.init();
    const key = this.resolveGrammarKey(lang, relPath);
    const cached = this.languages.get(key);
    if (cached) return cached;

    const wasmPath = path.join(this.grammarsDir, `tree-sitter-${key}.wasm`);
    if (!fs.existsSync(wasmPath)) {
      return null;
    }

    const loaded = await Parser.Language.load(wasmPath);
    this.languages.set(key, loaded);
    return loaded;
  }

  async parse(lang: LanguageId, relPath: string, source: string): Promise<Parser.Tree | null> {
    const language = await this.getLanguage(lang, relPath);
    if (!language || !this.parser) return null;
    this.parser.setLanguage(language);
    return this.parser.parse(source);
  }
}

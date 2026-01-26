import type { DocumentSnapshot, CursorPosition } from './types';

export type EditHistory = {
  file: string;
  position: CursorPosition;
  text: string;
  timestamp: number;
};

export type CodeSnippet = {
  file: string;
  content: string;
  startLine: number;
  endLine: number;
  score?: number;
};

export type ContextOptions = {
  maxPrefixLines?: number;
  maxSuffixLines?: number;
  maxPrefixChars?: number;
  maxSuffixChars?: number;
  includeRecentEdits?: boolean;
  includeSemanticContext?: boolean;
  semanticTopK?: number;
  includeWebContext?: boolean;
  webSearchTopK?: number;
};

export type BuiltContext = {
  prefix: string;
  suffix: string;
  language: string;
  languageHint: string;
  recentEdits: EditHistory[];
  semanticSnippets: CodeSnippet[];
  webSearchResults: WebSearchResult[];
  prompt: string;
};

export type WebSearchResult = {
  title: string;
  url: string;
  snippet: string;
  content?: string;
};

export type SemanticIndexer = {
  search: (
    query: string,
    topK: number
  ) => Promise<Array<{ chunk: { file: string; content: string; startLine: number; endLine: number }; score: number }>>;
};

export type WebSearchService = {
  search: (query: string, topK: number, timeoutMs?: number) => Promise<WebSearchResult[]>;
};

/**
 * Core 版本上下文构建器：仅依赖 DocumentSnapshot / CursorPosition，不依赖 VS Code
 * 编辑器层负责维护 editHistory 和 indexer 实例，并在需要时注入或同步
 */
export class ContextBuilderCore {
  private editHistory: EditHistory[] = [];
  private readonly maxEditHistory = 10;
  private indexer?: SemanticIndexer;
  private webSearchService?: WebSearchService;

  /**
   * 供上层记录编辑历史（VS Code、CLI 各自实现策略）
   */
  recordEdit(edit: EditHistory) {
    this.editHistory.unshift(edit);
    if (this.editHistory.length > this.maxEditHistory) {
      this.editHistory = this.editHistory.slice(0, this.maxEditHistory);
    }
  }

  /**
   * 构建完整的上下文
   */
  async buildContext(
    document: DocumentSnapshot,
    cursor: CursorPosition,
    options: ContextOptions = {}
  ): Promise<BuiltContext> {
    const {
      maxPrefixLines = 50,
      maxSuffixLines = 10,
      maxPrefixChars = 400,
      maxSuffixChars = 120,
      includeRecentEdits = false,
      includeSemanticContext = false,
      semanticTopK = 3,
      includeWebContext = false,
      webSearchTopK = 3
    } = options;

    const allLines = document.text.split('\n');
    const startLine = Math.max(0, cursor.line - maxPrefixLines);
    const endLine = Math.min(allLines.length - 1, cursor.line + maxSuffixLines);

    const beforeLines = allLines.slice(startLine, cursor.line);
    const currentLine = allLines[cursor.line] ?? '';
    const beforeCursorInLine = currentLine.slice(0, cursor.character);
    beforeLines.push(beforeCursorInLine);

    const afterCursorInLine = currentLine.slice(cursor.character);
    const afterLines = [afterCursorInLine, ...allLines.slice(cursor.line + 1, endLine + 1)];

    let prefix = beforeLines.join('\n');
    let suffix = afterLines.join('\n');

    // 截断到字符限制
    prefix = prefix.slice(-maxPrefixChars);
    suffix = suffix.slice(0, maxSuffixChars);

    const language = document.languageId;
    const isFrontendTsLike =
      language === 'typescript' ||
      language === 'typescriptreact' ||
      language === 'javascript' ||
      language === 'javascriptreact' ||
      language === 'vue';
    const languageHint = isFrontendTsLike ? 'TypeScript/Vue frontend' : language;

    const recentEdits = includeRecentEdits
      ? this.getRecentEdits(document.uri, cursor)
      : [];

    const semanticSnippets = includeSemanticContext
      ? await this.collectSemanticContext(prefix, language, semanticTopK)
      : [];

    // 联网搜索：如果启用且本地语义结果不足，则补充网络搜索结果
    const webSearchResults = includeWebContext && this.webSearchService
      ? await this.collectWebContext(prefix, language, webSearchTopK, semanticSnippets.length)
      : [];

    const prompt = this.buildPrompt({
      prefix,
      suffix,
      languageHint,
      recentEdits,
      semanticSnippets,
      webSearchResults
    });

    return {
      prefix,
      suffix,
      language,
      languageHint,
      recentEdits,
      semanticSnippets,
      webSearchResults,
      prompt
    };
  }

  /**
   * 设置索引器（用于 RAG 检索）
   */
  setIndexer(indexer: SemanticIndexer | undefined) {
    this.indexer = indexer;
  }

  /**
   * 设置联网搜索服务
   */
  setWebSearchService(service: WebSearchService | undefined) {
    this.webSearchService = service;
  }

  /**
   * 判定当前场景（代码/注释/字符串）
   * 这里仅使用当前行文本和光标前内容进行启发式判断
   */
  detectContext(lineText: string, cursorChar: number): 'code' | 'comment' | 'string' {
    const textBeforeCursor = lineText.slice(0, cursorChar);

    // 检查是否在注释中
    if (textBeforeCursor.includes('//') || textBeforeCursor.match(/\/\*/)) {
      return 'comment';
    }

    // 检查是否在字符串中
    const countUnescaped = (text: string, quote: string) => {
      const regex = new RegExp(`(?<!\\\\)${quote}`, 'g');
      return (text.match(regex) || []).length;
    };

    const singleQuotes = countUnescaped(textBeforeCursor, '\'');
    const doubleQuotes = countUnescaped(textBeforeCursor, '"');
    const backticks = countUnescaped(textBeforeCursor, '`');

    // 奇数个未闭合引号视为在字符串中
    if (singleQuotes % 2 === 1 || doubleQuotes % 2 === 1 || backticks % 2 === 1) {
      return 'string';
    }

    return 'code';
  }

  /**
   * 获取最近的编辑历史
   */
  private getRecentEdits(currentFile: string, currentPosition: CursorPosition): EditHistory[] {
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    return this.editHistory
      .filter(edit => edit.timestamp > fiveMinutesAgo)
      .filter(edit => {
        if (edit.file === currentFile) {
          const distance = Math.abs(edit.position.line - currentPosition.line);
          return distance > 5;
        }
        return true;
      })
      .slice(0, 5);
  }

  /**
   * 收集语义上下文（需要索引器支持）
   */
  private async collectSemanticContext(
    query: string,
    language: string,
    topK: number
  ): Promise<CodeSnippet[]> {
    if (!this.indexer) {
      return [];
    }

    try {
      const results = await this.indexer.search(query, topK);
      return results.map(result => ({
        file: result.chunk.file,
        content: result.chunk.content,
        startLine: result.chunk.startLine,
        endLine: result.chunk.endLine,
        score: result.score
      }));
    } catch {
      return [];
    }
  }

  /**
   * 收集联网搜索上下文
   * @param prefix 光标前的代码
   * @param language 编程语言
   * @param topK 返回结果数量
   * @param localResultCount 本地语义搜索结果数量（如果本地结果充足，可能跳过联网搜索）
   */
  private async collectWebContext(
    prefix: string,
    language: string,
    topK: number,
    localResultCount: number
  ): Promise<WebSearchResult[]> {
    if (!this.webSearchService) {
      return [];
    }

    // 如果本地语义结果充足（>= 2），可能不需要联网搜索
    // 但这里仍然执行，让用户可以选择是否使用
    if (localResultCount >= 3) {
      // 可选：跳过联网搜索以提升性能
      // return [];
    }

    try {
      // 从 prefix 中提取搜索关键词
      const searchQuery = this.extractSearchQuery(prefix, language);
      if (!searchQuery || searchQuery.length < 3) {
        return [];
      }

      // 执行联网搜索（带超时保护）
      const results = await this.webSearchService.search(searchQuery, topK, 5000);
      return results;
    } catch (error) {
      // 联网搜索失败不影响补全流程
      console.debug('[ContextBuilder] Web search failed:', error);
      return [];
    }
  }

  /**
   * 从代码前缀中提取搜索关键词
   */
  private extractSearchQuery(prefix: string, language: string): string {
    // 提取最后几行代码
    const lines = prefix.split('\n').slice(-5);
    const lastLines = lines.join(' ').trim();

    // 提取可能的库名、API 名、函数名等
    // 简单策略：提取标识符和关键词
    const identifiers = lastLines.match(/\b[a-zA-Z_][a-zA-Z0-9_.]*\b/g) || [];
    
    // 过滤常见关键词
    const commonKeywords = new Set([
      'const', 'let', 'var', 'function', 'async', 'await', 'return', 'if', 'else',
      'import', 'from', 'export', 'class', 'interface', 'type', 'interface'
    ]);

    const filtered = identifiers
      .filter(id => !commonKeywords.has(id))
      .filter(id => id.length > 2)
      .slice(-3); // 取最后 3 个标识符

    if (filtered.length === 0) {
      return '';
    }

    // 组合搜索查询：语言 + 关键词
    const query = `${language} ${filtered.join(' ')}`;
    return query;
  }

  /**
   * 构建补全提示
   */
  private buildPrompt(params: {
    prefix: string;
    suffix: string;
    languageHint: string;
    recentEdits: EditHistory[];
    semanticSnippets: CodeSnippet[];
    webSearchResults: WebSearchResult[];
  }): string {
    const { prefix, suffix, languageHint, recentEdits, semanticSnippets, webSearchResults } = params;

    const promptLines = [
      'You are a TypeScript/Vue CODE COMPLETION engine.',
      'Output ONLY code tokens to insert at the cursor.',
      'Hard rules:',
      '1) Code only, no explanation.',
      '2) No markdown, no comments.',
      '3) Keep it short and syntactically correct.',
      '',
      `Language: ${languageHint}`
    ];

    if (semanticSnippets.length > 0) {
      promptLines.push('', 'Relevant code from project:');
      for (const snippet of semanticSnippets.slice(0, 3)) {
        promptLines.push(`// From ${snippet.file}:${snippet.startLine}`);
        promptLines.push(snippet.content.slice(0, 200));
      }
      promptLines.push('');
    }

    if (webSearchResults.length > 0) {
      promptLines.push('', 'Relevant information from web:');
      for (const result of webSearchResults.slice(0, 2)) {
        promptLines.push(`// ${result.title} (${result.url})`);
        promptLines.push(`// ${result.snippet.slice(0, 150)}`);
        if (result.content) {
          promptLines.push(`// ${result.content.slice(0, 200)}`);
        }
      }
      promptLines.push('');
    }

    if (recentEdits.length > 0) {
      promptLines.push('', 'Recent edits (for context):');
      for (const edit of recentEdits.slice(0, 3)) {
        const fileName = edit.file.split(/[/\\]/).pop() || edit.file;
        promptLines.push(`// ${fileName}:${edit.position.line + 1} - "${edit.text.slice(0, 50)}"`);
      }
      promptLines.push('');
    }

    promptLines.push(
      'User code before cursor:',
      prefix,
      '',
      'User code after cursor:',
      suffix,
      '',
      'Completion (code only):'
    );

    return promptLines.join('\n');
  }

  clearEditHistory() {
    this.editHistory = [];
  }
}


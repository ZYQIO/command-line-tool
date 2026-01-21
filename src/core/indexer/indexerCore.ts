import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import type { VectorStore, CodeChunk, SearchResult } from './types';
import { EmbeddingServiceCore } from './embeddingServiceCore';
import { FileVectorStoreCore } from './fileVectorStoreCore';
import { SqliteVectorStoreCore } from './sqliteVectorStoreCore';

export type FileEnumerator = {
  /**
   * 返回需要索引的文件绝对路径列表（应尽量尊重 .gitignore / 排除规则由上层处理）
   */
  getIndexableFiles(): Promise<string[]>;
};

export type IndexerCoreOptions = {
  maxFileSizeKB?: number;
  candidateLimit?: number;
  prefixLength?: number;
  /**
   * 默认只索引这些后缀
   */
  extensions?: string[];
};

/**
 * Core 索引器：构建/维护代码语义索引（不依赖 VS Code）
 * - 文件枚举由 FileEnumerator 注入
 * - 存储默认优先 SQLite（sql.js），失败回退 JSON
 */
export class IndexerCore {
  private vectorStore!: VectorStore;
  private isIndexing = false;
  private readonly chunkSize = 50;
  private readonly chunkOverlap = 10;
  private readonly maxFileSize: number;
  private candidateLimit: number;
  private prefixLength: number;
  private readonly extensions: string[];

  constructor(
    private workspaceRoot: string,
    private embeddingService: EmbeddingServiceCore,
    private enumerator: FileEnumerator,
    private log?: (msg: string) => void,
    opts?: IndexerCoreOptions
  ) {
    this.maxFileSize = (opts?.maxFileSizeKB ?? 500) * 1024;
    this.candidateLimit = opts?.candidateLimit ?? 2000;
    this.prefixLength = opts?.prefixLength ?? 8;
    this.extensions = opts?.extensions ?? ['.ts', '.tsx', '.js', '.jsx', '.vue'];
  }

  async initialize() {
    this.logLine('初始化索引器...');
    try {
      this.vectorStore = await SqliteVectorStoreCore.create(this.workspaceRoot, this.embeddingService, {
        candidateLimit: this.candidateLimit,
        prefixLength: this.prefixLength
      });
      this.logLine('向量存储: SQLite(sql.js)');
    } catch (e) {
      this.vectorStore = new FileVectorStoreCore(this.workspaceRoot, this.embeddingService);
      this.logLine(`向量存储: JSON(回退) - ${(e instanceof Error ? e.message : String(e))}`);
    }
    this.logLine('索引器初始化完成');
  }

  async buildIndex(progress?: (done: number, total: number) => void): Promise<void> {
    if (this.isIndexing) {
      this.logLine('索引构建已在进行中，跳过');
      return;
    }
    this.isIndexing = true;
    this.logLine('开始构建索引...');
    try {
      const files = await this.enumerator.getIndexableFiles();
      const filtered = files.filter(f => this.shouldIndexFile(f));
      this.logLine(`找到 ${filtered.length} 个文件需要索引（已包含过滤）`);

      let indexedCount = 0;
      for (const file of filtered) {
        try {
          await this.indexFile(file);
          indexedCount++;
          if (indexedCount % 10 === 0) {
            this.logLine(`已索引 ${indexedCount}/${filtered.length} 个文件`);
          }
          progress?.(indexedCount, filtered.length);
        } catch (error) {
          this.logLine(`索引文件失败 ${file}: ${error}`);
        }
      }

      const stats = await this.vectorStore.getStats();
      this.logLine(`索引构建完成: ${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件`);
      progress?.(filtered.length, filtered.length);
    } finally {
      this.isIndexing = false;
    }
  }

  async indexFile(filePath: string): Promise<void> {
    const stat = fs.statSync(filePath);
    if (stat.size > this.maxFileSize) {
      this.logLine(`跳过大文件: ${filePath} (${Math.round(stat.size / 1024)} KB)`);
      return;
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const fileHash = this.computeHash(content);

    const same = await this.vectorStore.hasFileHash(filePath, fileHash);
    if (same) return;

    const language = this.detectLanguage(filePath);
    const chunks = this.splitIntoChunks(content, filePath, language, fileHash);

    await this.vectorStore.deleteFileChunks(filePath);
    await this.vectorStore.addChunks(chunks);
  }

  async deleteFile(filePath: string): Promise<void> {
    await this.vectorStore.deleteFileChunks(filePath);
  }

  async clearIndex(): Promise<void> {
    await this.vectorStore.clear();
    this.logLine('索引已清空');
  }

  async getStats() {
    return await this.vectorStore.getStats();
  }

  async search(query: string, topK: number = 5): Promise<SearchResult[]> {
    try {
      const queryEmbedding = await this.embeddingService.generateEmbedding(query);
      return await this.vectorStore.search(queryEmbedding, topK);
    } catch (e) {
      this.logLine(`搜索失败: ${e}`);
      return [];
    }
  }

  private shouldIndexFile(filePath: string): boolean {
    const ext = path.extname(filePath);
    return this.extensions.includes(ext);
  }

  private splitIntoChunks(
    content: string,
    filePath: string,
    language: string,
    fileHash: string
  ): CodeChunk[] {
    const lines = content.split('\n');
    const chunks: CodeChunk[] = [];
    for (let i = 0; i < lines.length; i += this.chunkSize - this.chunkOverlap) {
      const endLine = Math.min(i + this.chunkSize, lines.length);
      const chunkLines = lines.slice(i, endLine);
      const chunkContent = chunkLines.join('\n');
      if (chunkContent.trim().length < 20) continue;
      chunks.push({
        id: `${filePath}:${i}-${endLine}`,
        file: filePath,
        fileHash,
        content: chunkContent,
        startLine: i,
        endLine: endLine - 1,
        language,
        timestamp: Date.now()
      });
    }
    return chunks;
  }

  private detectLanguage(filePath: string): string {
    const ext = path.extname(filePath);
    const langMap: Record<string, string> = {
      '.ts': 'typescript',
      '.tsx': 'typescriptreact',
      '.js': 'javascript',
      '.jsx': 'javascriptreact',
      '.vue': 'vue'
    };
    return langMap[ext] || 'javascript';
  }

  private computeHash(content: string): string {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  }

  private logLine(message: string) {
    this.log?.(`[indexer-core] ${message}`);
  }
}


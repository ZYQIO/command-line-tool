import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { VectorStore, CodeChunk, SearchResult } from './types';
import { EmbeddingService } from './embeddingService';
import { FileVectorStore } from './vectorStore';
import { FileWatcher } from './fileWatcher';
import { SqliteVectorStore } from './sqliteVectorStore';

/**
 * 主索引器：负责构建和维护代码语义索引
 */
export class Indexer {
  private vectorStore!: VectorStore;
  private fileWatcher: FileWatcher;
  private isIndexing = false;
  private readonly chunkSize = 50; // 每个代码块的行数
  private readonly chunkOverlap = 10; // 代码块之间的重叠行数
  private readonly maxFileSize: number; // 跳过超过阈值的文件（字节）
  private readonly jsonIndexFile = 'deepseek-index.json';

  constructor(
    private workspaceRoot: string,
    private embeddingService: EmbeddingService,
    private outputChannel?: vscode.OutputChannel,
    opts?: { maxFileSizeKB?: number; candidateLimit?: number; prefixLength?: number }
  ) {
    this.maxFileSize = (opts?.maxFileSizeKB ?? 500) * 1024;
    this.candidateLimit = opts?.candidateLimit ?? 2000;
    this.prefixLength = opts?.prefixLength ?? 8;
    this.fileWatcher = new FileWatcher(workspaceRoot);
  }

  private candidateLimit: number;
  private prefixLength: number;

  /**
   * 初始化索引器
   */
  async initialize() {
    this.log('初始化索引器...');

    // 初始化向量存储（优先 SQLite，失败则回退 JSON）
    try {
      this.vectorStore = await SqliteVectorStore.create(this.workspaceRoot, this.embeddingService, {
        candidateLimit: this.candidateLimit,
        prefixLength: this.prefixLength
      });
      this.log('向量存储: SQLite(sql.js)');
      await this.tryMigrateFromJson();
    } catch (e) {
      this.vectorStore = new FileVectorStore(this.workspaceRoot, this.embeddingService);
      this.log(`向量存储: JSON(回退) - ${(e instanceof Error ? e.message : String(e))}`);
    }

    // 开始监听文件变更
    this.fileWatcher.start(
      (uri) => this.onFileChanged(uri),
      (uri) => this.onFileDeleted(uri)
    );

    this.log('索引器初始化完成');
  }

  /**
   * 构建初始索引
   */
  async buildIndex(progress?: (done: number, total: number) => void): Promise<void> {
    if (this.isIndexing) {
      this.log('索引构建已在进行中，跳过');
      return;
    }

    this.isIndexing = true;
    this.log('开始构建索引...');

    try {
      const files = await this.getIndexableFiles();
      this.log(`找到 ${files.length} 个文件需要索引（已包含过滤）`);

      let indexedCount = 0;
      for (const file of files) {
        try {
          await this.indexFile(file);
          indexedCount++;
          if (indexedCount % 10 === 0) {
            this.log(`已索引 ${indexedCount}/${files.length} 个文件`);
          }
          progress?.(indexedCount, files.length);
        } catch (error) {
          this.log(`索引文件失败 ${file}: ${error}`);
        }
      }

      const stats = await this.vectorStore.getStats();
      this.log(`索引构建完成: ${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件`);
      progress?.(files.length, files.length);
    } finally {
      this.isIndexing = false;
    }
  }

  /**
   * 索引单个文件
   */
  private async indexFile(filePath: string): Promise<void> {
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > this.maxFileSize) {
        this.log(`跳过大文件: ${filePath} (${Math.round(stat.size / 1024)} KB)`);
        return;
      }

      const content = fs.readFileSync(filePath, 'utf-8');
      const fileHash = this.computeHash(content);

      // 如果文件 hash 未变化，跳过重建
      const same = await this.vectorStore.hasFileHash(filePath, fileHash);
      if (same) {
        return;
      }

      const language = this.detectLanguage(filePath);
      const chunks = this.splitIntoChunks(content, filePath, language, fileHash);

      // 删除旧索引后添加新索引
      await this.vectorStore.deleteFileChunks(filePath);
      await this.vectorStore.addChunks(chunks);
    } catch (error) {
      throw new Error(`索引文件失败: ${error}`);
    }
  }

  /**
   * 将文件内容分割成代码块
   */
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

      // 跳过太短的块
      if (chunkContent.trim().length < 20) {
        continue;
      }

      const chunk: CodeChunk = {
        id: `${filePath}:${i}-${endLine}`,
        file: filePath,
        fileHash,
        content: chunkContent,
        startLine: i,
        endLine: endLine - 1,
        language,
        timestamp: Date.now()
      };

      chunks.push(chunk);
    }

    return chunks;
  }

  /**
   * 检测文件语言
   */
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

  /**
   * 语义搜索
   */
  async search(query: string, topK: number = 5): Promise<SearchResult[]> {
    try {
      // 生成查询的嵌入向量
      const queryEmbedding = await this.embeddingService.generateEmbedding(query);

      // 搜索相似代码块
      const results = await this.vectorStore.search(queryEmbedding, topK);

      return results;
    } catch (error) {
      this.log(`搜索失败: ${error}`);
      return [];
    }
  }

  /**
   * 文件变更处理
   */
  private async onFileChanged(uri: vscode.Uri) {
    const filePath = uri.fsPath;
    this.log(`文件变更: ${filePath}`);
    
    // 延迟索引，避免频繁更新
    setTimeout(async () => {
      try {
        await this.indexFile(filePath);
      } catch (error) {
        this.log(`增量索引失败: ${error}`);
      }
    }, 1000);
  }

  /**
   * 文件删除处理
   */
  private async onFileDeleted(uri: vscode.Uri) {
    const filePath = uri.fsPath;
    this.log(`文件删除: ${filePath}`);
    await this.vectorStore.deleteFileChunks(filePath);
  }

  /**
   * 清空索引
   */
  async clearIndex(): Promise<void> {
    await this.vectorStore.clear();
    this.log('索引已清空');
  }

  /**
   * 获取索引统计
   */
  async getStats() {
    return await this.vectorStore.getStats();
  }

  /**
   * 销毁索引器
   */
  dispose() {
    this.fileWatcher.stop();
  }

  private log(message: string) {
    if (this.outputChannel) {
      this.outputChannel.appendLine(`[索引器] ${message}`);
    } else {
      console.log(`[索引器] ${message}`);
    }
  }

  /**
   * 如果 SQLite 存储为空且存在旧 JSON 索引，则尝试迁移
   */
  private async tryMigrateFromJson() {
    if (!(this.vectorStore instanceof SqliteVectorStore)) {
      return;
    }

    const stats = await this.vectorStore.getStats();
    if (stats.totalChunks > 0) {
      return; // 已有数据，无需迁移
    }

    const jsonPath = path.join(this.workspaceRoot, '.vscode', this.jsonIndexFile);
    if (!fs.existsSync(jsonPath)) {
      return;
    }

    try {
      const raw = fs.readFileSync(jsonPath, 'utf-8');
      const chunks = JSON.parse(raw) as CodeChunk[];
      if (Array.isArray(chunks) && chunks.length > 0) {
        this.log(`检测到旧 JSON 索引，开始迁移 ${chunks.length} 个代码块到 SQLite...`);
        await this.vectorStore.addChunks(chunks);
        const after = await this.vectorStore.getStats();
        this.log(`迁移完成: ${after.totalChunks} 个代码块，${after.totalFiles} 个文件`);
      }
    } catch (err) {
      this.log(`迁移旧索引失败: ${err}`);
    }
  }

  /**
   * 通过 vscode 的文件查找，尊重 .gitignore
   */
  private async getIndexableFiles(): Promise<string[]> {
    // 在 Cursor 环境中，RelativePattern 传 workspaceRoot(string) 可能会导致 findFiles 返回空
    // 这里改用工作区级 pattern，更通用且同样会尊重 .gitignore
    const uris = await vscode.workspace.findFiles(
      '**/*.{ts,tsx,js,jsx,vue}',
      '{**/node_modules/**,**/.git/**,**/dist/**,**/out/**,**/build/**}'
    );
    return uris.map(u => u.fsPath);
  }

  private computeHash(content: string): string {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  }
}

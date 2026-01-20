import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { VectorStore, CodeChunk, SearchResult } from './types';
import { EmbeddingService } from './embeddingService';

/**
 * 基于文件的简单向量存储实现
 * 使用 JSON 文件存储索引数据（生产环境建议使用 SQLite + pgvector 或 faiss）
 */
export class FileVectorStore implements VectorStore {
  private chunks: Map<string, CodeChunk> = new Map();
  private indexFile: string;

  constructor(
    private workspaceRoot: string,
    private embeddingService: EmbeddingService
  ) {
    // 索引文件存储在 .vscode 目录下
    const vscodeDir = path.join(workspaceRoot, '.vscode');
    if (!fs.existsSync(vscodeDir)) {
      fs.mkdirSync(vscodeDir, { recursive: true });
    }
    this.indexFile = path.join(vscodeDir, 'deepseek-index.json');
    this.load();
  }

  async addChunk(chunk: CodeChunk): Promise<void> {
    // 如果还没有嵌入向量，生成一个
    if (!chunk.embedding || chunk.embedding.length === 0) {
      chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
    }
    this.chunks.set(chunk.id, chunk);
    this.save();
  }

  async addChunks(chunks: CodeChunk[]): Promise<void> {
    // 批量生成嵌入向量
    const contents = chunks.map(c => c.content);
    const embeddings = await this.embeddingService.generateEmbeddings(contents);

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (!chunk.embedding || chunk.embedding.length === 0) {
        chunk.embedding = embeddings[i];
      }
      this.chunks.set(chunk.id, chunk);
    }

    this.save();
  }

  async updateChunk(chunk: CodeChunk): Promise<void> {
    // 如果内容改变，重新生成嵌入向量
    const existing = this.chunks.get(chunk.id);
    if (existing && existing.content !== chunk.content) {
      chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
    } else if (!chunk.embedding) {
      chunk.embedding = existing?.embedding || await this.embeddingService.generateEmbedding(chunk.content);
    }
    this.chunks.set(chunk.id, chunk);
    this.save();
  }

  async deleteChunk(id: string): Promise<void> {
    this.chunks.delete(id);
    this.save();
  }

  async deleteFileChunks(file: string): Promise<void> {
    const toDelete: string[] = [];
    for (const [id, chunk] of this.chunks.entries()) {
      if (chunk.file === file) {
        toDelete.push(id);
      }
    }
    for (const id of toDelete) {
      this.chunks.delete(id);
    }
    this.save();
  }

  async search(queryEmbedding: number[], topK: number): Promise<SearchResult[]> {
    const results: SearchResult[] = [];

    for (const chunk of this.chunks.values()) {
      if (!chunk.embedding || chunk.embedding.length === 0) {
        continue;
      }

      const score = this.embeddingService.cosineSimilarity(queryEmbedding, chunk.embedding);
      results.push({ chunk, score });
    }

    // 按分数排序，返回 Top-K
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  async clear(): Promise<void> {
    this.chunks.clear();
    this.save();
  }

  async getStats(): Promise<{ totalChunks: number; totalFiles: number }> {
    const files = new Set<string>();
    for (const chunk of this.chunks.values()) {
      files.add(chunk.file);
    }
    return {
      totalChunks: this.chunks.size,
      totalFiles: files.size
    };
  }

  async hasFileHash(file: string, hash: string): Promise<boolean> {
    for (const chunk of this.chunks.values()) {
      if (chunk.file === file && chunk.fileHash && chunk.fileHash === hash) {
        return true;
      }
    }
    return false;
  }

  private load() {
    try {
      if (fs.existsSync(this.indexFile)) {
        const data = fs.readFileSync(this.indexFile, 'utf-8');
        const chunks = JSON.parse(data) as CodeChunk[];
        this.chunks = new Map(chunks.map(c => [c.id, c]));
      }
    } catch (error) {
      console.error(`加载索引失败: ${error}`);
    }
  }

  private save() {
    try {
      const chunks = Array.from(this.chunks.values());
      fs.writeFileSync(this.indexFile, JSON.stringify(chunks, null, 2), 'utf-8');
    } catch (error) {
      console.error(`保存索引失败: ${error}`);
    }
  }
}

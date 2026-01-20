/**
 * 索引器相关类型定义
 */

export type CodeChunk = {
  id: string;
  file: string;
  fileHash?: string;
  content: string;
  startLine: number;
  endLine: number;
  embedding?: number[];
  language: string;
  timestamp: number;
};

export type SearchResult = {
  chunk: CodeChunk;
  score: number;
};

export interface VectorStore {
  /**
   * 添加代码块到索引
   */
  addChunk(chunk: CodeChunk): Promise<void>;

  /**
   * 批量添加代码块
   */
  addChunks(chunks: CodeChunk[]): Promise<void>;

  /**
   * 更新代码块
   */
  updateChunk(chunk: CodeChunk): Promise<void>;

  /**
   * 删除代码块
   */
  deleteChunk(id: string): Promise<void>;

  /**
   * 删除文件的所有代码块
   */
  deleteFileChunks(file: string): Promise<void>;

  /**
   * 语义搜索
   */
  search(queryEmbedding: number[], topK: number): Promise<SearchResult[]>;

  /**
   * 清空索引
   */
  clear(): Promise<void>;

  /**
   * 获取索引统计信息
   */
  getStats(): Promise<{ totalChunks: number; totalFiles: number }>;

  /**
   * 检查文件是否已使用给定 hash 索引过（用于增量跳过）
   */
  hasFileHash(file: string, hash: string): Promise<boolean>;
}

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
  addChunk(chunk: CodeChunk): Promise<void>;
  addChunks(chunks: CodeChunk[]): Promise<void>;
  updateChunk(chunk: CodeChunk): Promise<void>;
  deleteChunk(id: string): Promise<void>;
  deleteFileChunks(file: string): Promise<void>;
  search(queryEmbedding: number[], topK: number): Promise<SearchResult[]>;
  clear(): Promise<void>;
  getStats(): Promise<{ totalChunks: number; totalFiles: number }>;
  hasFileHash(file: string, hash: string): Promise<boolean>;
}


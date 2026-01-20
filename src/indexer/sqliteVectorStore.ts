import * as path from 'path';
import * as fs from 'fs';
import { EmbeddingService } from './embeddingService';
import type { CodeChunk, SearchResult, VectorStore } from './types';

// sql.js uses an async init
import initSqlJs from 'sql.js';
import type { Database, SqlJsStatic } from 'sql.js';

/**
 * SQLite 向量存储（基于 sql.js / WASM，无需原生编译）
 *
 * 说明：
 * - 主要优化点是避免每次写入都整份 JSON 重写
 * - 目前相似度检索仍是 O(N) 扫描（与旧实现一致），后续可再加 ANN/分桶优化
 */
export class SqliteVectorStore implements VectorStore {
  private db!: Database;
  private SQL!: SqlJsStatic;
  private dbFile: string;

  private constructor(
    private workspaceRoot: string,
    private embeddingService: EmbeddingService
  ) {
    const vscodeDir = path.join(workspaceRoot, '.vscode');
    if (!fs.existsSync(vscodeDir)) {
      fs.mkdirSync(vscodeDir, { recursive: true });
    }
    this.dbFile = path.join(vscodeDir, 'deepseek-index.sqlite');
  }

  static async create(workspaceRoot: string, embeddingService: EmbeddingService): Promise<SqliteVectorStore> {
    const store = new SqliteVectorStore(workspaceRoot, embeddingService);
    await store.init();
    return store;
  }

  private async init() {
    // 初始化 sql.js（WASM 由包内自带；在 VS Code 扩展中可直接通过 node resolution 找到）
    this.SQL = await initSqlJs({
      locateFile: (file: string) => {
        // 允许 sql.js 在 node_modules/sql.js/dist 下找到 wasm
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const dist = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'));
        return path.join(dist, file);
      }
    });

    if (fs.existsSync(this.dbFile)) {
      const buf = fs.readFileSync(this.dbFile);
      this.db = new this.SQL.Database(buf);
    } else {
      this.db = new this.SQL.Database();
    }

    this.migrate();
  }

  private migrate() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        file TEXT NOT NULL,
        fileHash TEXT,
        content TEXT NOT NULL,
        startLine INTEGER NOT NULL,
        endLine INTEGER NOT NULL,
        language TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        embedding TEXT
      );
    `);
    this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file);`);
    this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_filehash ON chunks(file, fileHash);`);
  }

  private persist() {
    const data = this.db.export();
    fs.writeFileSync(this.dbFile, Buffer.from(data));
  }

  async addChunk(chunk: CodeChunk): Promise<void> {
    if (!chunk.embedding || chunk.embedding.length === 0) {
      chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
    }
    this.upsertChunks([chunk]);
  }

  async addChunks(chunks: CodeChunk[]): Promise<void> {
    const contents = chunks.map(c => c.content);
    const embeddings = await this.embeddingService.generateEmbeddings(contents);
    for (let i = 0; i < chunks.length; i++) {
      if (!chunks[i].embedding || chunks[i].embedding!.length === 0) {
        chunks[i].embedding = embeddings[i];
      }
    }
    this.upsertChunks(chunks);
  }

  async updateChunk(chunk: CodeChunk): Promise<void> {
    // 简化：直接 upsert（如需智能重算可对比 content）
    if (!chunk.embedding || chunk.embedding.length === 0) {
      chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
    }
    this.upsertChunks([chunk]);
  }

  private upsertChunks(chunks: CodeChunk[]) {
    this.db.run('BEGIN;');
    try {
      const stmt = this.db.prepare(`
        INSERT INTO chunks (id, file, fileHash, content, startLine, endLine, language, timestamp, embedding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          file=excluded.file,
          fileHash=excluded.fileHash,
          content=excluded.content,
          startLine=excluded.startLine,
          endLine=excluded.endLine,
          language=excluded.language,
          timestamp=excluded.timestamp,
          embedding=excluded.embedding;
      `);

      for (const c of chunks) {
        stmt.run([
          c.id,
          c.file,
          c.fileHash ?? null,
          c.content,
          c.startLine,
          c.endLine,
          c.language,
          c.timestamp,
          c.embedding ? JSON.stringify(c.embedding) : null
        ]);
      }
      stmt.free();
      this.db.run('COMMIT;');
    } catch (e) {
      this.db.run('ROLLBACK;');
      throw e;
    } finally {
      this.persist();
    }
  }

  async deleteChunk(id: string): Promise<void> {
    this.db.run('DELETE FROM chunks WHERE id = ?;', [id]);
    this.persist();
  }

  async deleteFileChunks(file: string): Promise<void> {
    this.db.run('DELETE FROM chunks WHERE file = ?;', [file]);
    this.persist();
  }

  async search(queryEmbedding: number[], topK: number): Promise<SearchResult[]> {
    const results: SearchResult[] = [];
    const stmt = this.db.prepare('SELECT id, file, fileHash, content, startLine, endLine, language, timestamp, embedding FROM chunks;');
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as any;
        const embStr = row.embedding as string | null;
        if (!embStr) continue;
        let emb: number[];
        try {
          emb = JSON.parse(embStr);
        } catch {
          continue;
        }
        const score = this.embeddingService.cosineSimilarity(queryEmbedding, emb);
        results.push({
          chunk: {
            id: row.id,
            file: row.file,
            fileHash: row.fileHash ?? undefined,
            content: row.content,
            startLine: row.startLine,
            endLine: row.endLine,
            language: row.language,
            timestamp: row.timestamp,
            embedding: emb
          },
          score
        });
      }
    } finally {
      stmt.free();
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  async clear(): Promise<void> {
    this.db.run('DELETE FROM chunks;');
    this.persist();
  }

  async getStats(): Promise<{ totalChunks: number; totalFiles: number }> {
    const chunkRes = this.db.exec('SELECT COUNT(1) AS c FROM chunks;');
    const fileRes = this.db.exec('SELECT COUNT(DISTINCT file) AS f FROM chunks;');
    const totalChunks = (chunkRes[0]?.values?.[0]?.[0] as number) ?? 0;
    const totalFiles = (fileRes[0]?.values?.[0]?.[0] as number) ?? 0;
    return { totalChunks, totalFiles };
  }

  async hasFileHash(file: string, hash: string): Promise<boolean> {
    const res = this.db.exec('SELECT 1 FROM chunks WHERE file = ? AND fileHash = ? LIMIT 1;', [file, hash]);
    return (res[0]?.values?.length ?? 0) > 0;
  }
}


"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SqliteVectorStore = void 0;
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
// sql.js uses an async init
const sql_js_1 = __importDefault(require("sql.js"));
/**
 * SQLite 向量存储（基于 sql.js / WASM，无需原生编译）
 *
 * 说明：
 * - 主要优化点是避免每次写入都整份 JSON 重写
 * - 目前相似度检索仍是 O(N) 扫描（与旧实现一致），后续可再加 ANN/分桶优化
 */
class SqliteVectorStore {
    constructor(workspaceRoot, embeddingService) {
        this.workspaceRoot = workspaceRoot;
        this.embeddingService = embeddingService;
        const vscodeDir = path.join(workspaceRoot, '.vscode');
        if (!fs.existsSync(vscodeDir)) {
            fs.mkdirSync(vscodeDir, { recursive: true });
        }
        this.dbFile = path.join(vscodeDir, 'deepseek-index.sqlite');
    }
    static async create(workspaceRoot, embeddingService) {
        const store = new SqliteVectorStore(workspaceRoot, embeddingService);
        await store.init();
        return store;
    }
    async init() {
        // 初始化 sql.js（WASM 由包内自带；在 VS Code 扩展中可直接通过 node resolution 找到）
        this.SQL = await (0, sql_js_1.default)({
            locateFile: (file) => {
                // 允许 sql.js 在 node_modules/sql.js/dist 下找到 wasm
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                const dist = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'));
                return path.join(dist, file);
            }
        });
        if (fs.existsSync(this.dbFile)) {
            const buf = fs.readFileSync(this.dbFile);
            this.db = new this.SQL.Database(buf);
        }
        else {
            this.db = new this.SQL.Database();
        }
        this.migrate();
    }
    migrate() {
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
    persist() {
        const data = this.db.export();
        fs.writeFileSync(this.dbFile, Buffer.from(data));
    }
    async addChunk(chunk) {
        if (!chunk.embedding || chunk.embedding.length === 0) {
            chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
        }
        this.upsertChunks([chunk]);
    }
    async addChunks(chunks) {
        const contents = chunks.map(c => c.content);
        const embeddings = await this.embeddingService.generateEmbeddings(contents);
        for (let i = 0; i < chunks.length; i++) {
            if (!chunks[i].embedding || chunks[i].embedding.length === 0) {
                chunks[i].embedding = embeddings[i];
            }
        }
        this.upsertChunks(chunks);
    }
    async updateChunk(chunk) {
        // 简化：直接 upsert（如需智能重算可对比 content）
        if (!chunk.embedding || chunk.embedding.length === 0) {
            chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
        }
        this.upsertChunks([chunk]);
    }
    upsertChunks(chunks) {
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
        }
        catch (e) {
            this.db.run('ROLLBACK;');
            throw e;
        }
        finally {
            this.persist();
        }
    }
    async deleteChunk(id) {
        this.db.run('DELETE FROM chunks WHERE id = ?;', [id]);
        this.persist();
    }
    async deleteFileChunks(file) {
        this.db.run('DELETE FROM chunks WHERE file = ?;', [file]);
        this.persist();
    }
    async search(queryEmbedding, topK) {
        const results = [];
        const stmt = this.db.prepare('SELECT id, file, fileHash, content, startLine, endLine, language, timestamp, embedding FROM chunks;');
        try {
            while (stmt.step()) {
                const row = stmt.getAsObject();
                const embStr = row.embedding;
                if (!embStr)
                    continue;
                let emb;
                try {
                    emb = JSON.parse(embStr);
                }
                catch {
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
        }
        finally {
            stmt.free();
        }
        results.sort((a, b) => b.score - a.score);
        return results.slice(0, topK);
    }
    async clear() {
        this.db.run('DELETE FROM chunks;');
        this.persist();
    }
    async getStats() {
        const chunkRes = this.db.exec('SELECT COUNT(1) AS c FROM chunks;');
        const fileRes = this.db.exec('SELECT COUNT(DISTINCT file) AS f FROM chunks;');
        const totalChunks = chunkRes[0]?.values?.[0]?.[0] ?? 0;
        const totalFiles = fileRes[0]?.values?.[0]?.[0] ?? 0;
        return { totalChunks, totalFiles };
    }
    async hasFileHash(file, hash) {
        const res = this.db.exec('SELECT 1 FROM chunks WHERE file = ? AND fileHash = ? LIMIT 1;', [file, hash]);
        return (res[0]?.values?.length ?? 0) > 0;
    }
}
exports.SqliteVectorStore = SqliteVectorStore;
//# sourceMappingURL=sqliteVectorStore.js.map
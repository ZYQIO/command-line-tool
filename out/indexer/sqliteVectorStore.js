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
    constructor(workspaceRoot, embeddingService, opts) {
        this.workspaceRoot = workspaceRoot;
        this.embeddingService = embeddingService;
        this.candidateLimit = opts?.candidateLimit ?? 2000;
        this.prefixLength = opts?.prefixLength ?? 8;
        const vscodeDir = path.join(workspaceRoot, '.vscode');
        if (!fs.existsSync(vscodeDir)) {
            fs.mkdirSync(vscodeDir, { recursive: true });
        }
        this.dbFile = path.join(vscodeDir, 'deepseek-index.sqlite');
    }
    static async create(workspaceRoot, embeddingService, opts) {
        const store = new SqliteVectorStore(workspaceRoot, embeddingService, opts);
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
        await this.migrateSignaturesIfMissing();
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
        embedding TEXT,
        sig1 TEXT,
        sig2 TEXT,
        sig1p TEXT,
        sig2p TEXT
      );
    `);
        this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file);`);
        this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_filehash ON chunks(file, fileHash);`);
        this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_sig1p ON chunks(sig1p);`);
        this.db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_sig2p ON chunks(sig2p);`);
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
        INSERT INTO chunks (id, file, fileHash, content, startLine, endLine, language, timestamp, embedding, sig1, sig2, sig1p, sig2p)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          file=excluded.file,
          fileHash=excluded.fileHash,
          content=excluded.content,
          startLine=excluded.startLine,
          endLine=excluded.endLine,
          language=excluded.language,
          timestamp=excluded.timestamp,
          embedding=excluded.embedding,
          sig1=excluded.sig1,
          sig2=excluded.sig2,
          sig1p=excluded.sig1p,
          sig2p=excluded.sig2p;
      `);
            for (const c of chunks) {
                const emb = c.embedding ?? [];
                const sig1 = emb.length ? this.simhashHex(emb, 1) : null;
                const sig2 = emb.length ? this.simhashHex(emb, 2) : null;
                const sig1p = sig1 ? sig1.slice(0, 8) : null;
                const sig2p = sig2 ? sig2.slice(0, 8) : null;
                stmt.run([
                    c.id,
                    c.file,
                    c.fileHash ?? null,
                    c.content,
                    c.startLine,
                    c.endLine,
                    c.language,
                    c.timestamp,
                    c.embedding ? JSON.stringify(c.embedding) : null,
                    sig1,
                    sig2,
                    sig1p,
                    sig2p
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
        // 轻量候选集过滤：使用 SimHash 前缀（LSH 桶）取候选，再精算余弦
        const qSig1 = this.simhashHex(queryEmbedding, 1);
        const qSig2 = this.simhashHex(queryEmbedding, 2);
        const qP1 = qSig1.slice(0, this.prefixLength);
        const qP2 = qSig2.slice(0, this.prefixLength);
        const stmt = this.db.prepare('SELECT id, file, fileHash, content, startLine, endLine, language, timestamp, embedding FROM chunks WHERE sig1p = ? OR sig2p = ? LIMIT ?;');
        try {
            stmt.bind([qP1, qP2, this.candidateLimit]);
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
    /**
     * 为缺失 sig 的旧数据补齐签名，避免重建索引
     */
    async migrateSignaturesIfMissing() {
        const missing = this.db.exec('SELECT COUNT(1) AS c FROM chunks WHERE sig1 IS NULL OR sig2 IS NULL;');
        const cnt = missing[0]?.values?.[0]?.[0] ?? 0;
        if (cnt === 0)
            return;
        const stmt = this.db.prepare('SELECT id, embedding FROM chunks WHERE sig1 IS NULL OR sig2 IS NULL;');
        const updates = [];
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
                const sig1 = this.simhashHex(emb, 1);
                const sig2 = this.simhashHex(emb, 2);
                updates.push({
                    id: row.id,
                    sig1,
                    sig2,
                    sig1p: sig1.slice(0, this.prefixLength),
                    sig2p: sig2.slice(0, this.prefixLength)
                });
            }
        }
        finally {
            stmt.free();
        }
        if (updates.length === 0)
            return;
        this.db.run('BEGIN;');
        try {
            const up = this.db.prepare('UPDATE chunks SET sig1=?, sig2=?, sig1p=?, sig2p=? WHERE id=?;');
            for (const u of updates) {
                up.run([u.sig1, u.sig2, u.sig1p, u.sig2p, u.id]);
            }
            up.free();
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
    /**
     * 基于 feature-hashing 的 SimHash（64-bit）：
     * - 不需要存/生成随机超平面矩阵
     * - 计算快、可重复（seed 决定哈希）
     */
    simhashHex(vec, seed) {
        const acc = new Float64Array(64);
        for (let i = 0; i < vec.length; i++) {
            const v = vec[i];
            if (!v)
                continue;
            const h = this.fnv1a32((seed * 1000003) ^ i);
            // 用 h 派生 64 个 bit 的 +/-1，减少计算成本
            // 每 2 bit 取一次符号（0/1 -> +1，2/3 -> -1）
            for (let b = 0; b < 64; b++) {
                const two = (this.rotl32(h, b & 31) >>> ((b * 2) & 30)) & 3;
                acc[b] += (two < 2 ? 1 : -1) * v;
            }
        }
        // 打包 64-bit 到 16 hex chars
        let hi = 0n;
        let lo = 0n;
        for (let b = 0; b < 64; b++) {
            const bit = acc[b] >= 0 ? 1n : 0n;
            if (b < 32) {
                lo |= bit << BigInt(b);
            }
            else {
                hi |= bit << BigInt(b - 32);
            }
        }
        const hexHi = hi.toString(16).padStart(8, '0');
        const hexLo = lo.toString(16).padStart(8, '0');
        return `${hexHi}${hexLo}`;
    }
    fnv1a32(x) {
        // FNV-1a 32-bit for a single int
        let h = 0x811c9dc5;
        // 4 bytes
        for (let k = 0; k < 4; k++) {
            const byte = (x >>> (k * 8)) & 0xff;
            h ^= byte;
            h = Math.imul(h, 0x01000193);
        }
        return h >>> 0;
    }
    rotl32(x, r) {
        return ((x << r) | (x >>> (32 - r))) >>> 0;
    }
}
exports.SqliteVectorStore = SqliteVectorStore;
//# sourceMappingURL=sqliteVectorStore.js.map
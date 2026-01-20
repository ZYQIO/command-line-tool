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
Object.defineProperty(exports, "__esModule", { value: true });
exports.FileVectorStore = void 0;
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
/**
 * 基于文件的简单向量存储实现
 * 使用 JSON 文件存储索引数据（生产环境建议使用 SQLite + pgvector 或 faiss）
 */
class FileVectorStore {
    constructor(workspaceRoot, embeddingService) {
        this.workspaceRoot = workspaceRoot;
        this.embeddingService = embeddingService;
        this.chunks = new Map();
        // 索引文件存储在 .vscode 目录下
        const vscodeDir = path.join(workspaceRoot, '.vscode');
        if (!fs.existsSync(vscodeDir)) {
            fs.mkdirSync(vscodeDir, { recursive: true });
        }
        this.indexFile = path.join(vscodeDir, 'deepseek-index.json');
        this.load();
    }
    async addChunk(chunk) {
        // 如果还没有嵌入向量，生成一个
        if (!chunk.embedding || chunk.embedding.length === 0) {
            chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
        }
        this.chunks.set(chunk.id, chunk);
        this.save();
    }
    async addChunks(chunks) {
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
    async updateChunk(chunk) {
        // 如果内容改变，重新生成嵌入向量
        const existing = this.chunks.get(chunk.id);
        if (existing && existing.content !== chunk.content) {
            chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
        }
        else if (!chunk.embedding) {
            chunk.embedding = existing?.embedding || await this.embeddingService.generateEmbedding(chunk.content);
        }
        this.chunks.set(chunk.id, chunk);
        this.save();
    }
    async deleteChunk(id) {
        this.chunks.delete(id);
        this.save();
    }
    async deleteFileChunks(file) {
        const toDelete = [];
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
    async search(queryEmbedding, topK) {
        const results = [];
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
    async clear() {
        this.chunks.clear();
        this.save();
    }
    async getStats() {
        const files = new Set();
        for (const chunk of this.chunks.values()) {
            files.add(chunk.file);
        }
        return {
            totalChunks: this.chunks.size,
            totalFiles: files.size
        };
    }
    async hasFileHash(file, hash) {
        for (const chunk of this.chunks.values()) {
            if (chunk.file === file && chunk.fileHash && chunk.fileHash === hash) {
                return true;
            }
        }
        return false;
    }
    load() {
        try {
            if (fs.existsSync(this.indexFile)) {
                const data = fs.readFileSync(this.indexFile, 'utf-8');
                const chunks = JSON.parse(data);
                this.chunks = new Map(chunks.map(c => [c.id, c]));
            }
        }
        catch (error) {
            console.error(`加载索引失败: ${error}`);
        }
    }
    save() {
        try {
            const chunks = Array.from(this.chunks.values());
            fs.writeFileSync(this.indexFile, JSON.stringify(chunks, null, 2), 'utf-8');
        }
        catch (error) {
            console.error(`保存索引失败: ${error}`);
        }
    }
}
exports.FileVectorStore = FileVectorStore;
//# sourceMappingURL=vectorStore.js.map
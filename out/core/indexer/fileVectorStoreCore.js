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
exports.FileVectorStoreCore = void 0;
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
/**
 * JSON 向量存储（Core）：简单落盘，作为 sqlite 失败时的回退
 */
class FileVectorStoreCore {
    constructor(workspaceRoot, embeddingService) {
        this.workspaceRoot = workspaceRoot;
        this.embeddingService = embeddingService;
        this.chunks = new Map();
        const vscodeDir = path.join(workspaceRoot, '.vscode');
        if (!fs.existsSync(vscodeDir)) {
            fs.mkdirSync(vscodeDir, { recursive: true });
        }
        this.indexFile = path.join(vscodeDir, 'deepseek-index.json');
        this.load();
    }
    async addChunk(chunk) {
        if (!chunk.embedding || chunk.embedding.length === 0) {
            chunk.embedding = await this.embeddingService.generateEmbedding(chunk.content);
        }
        this.chunks.set(chunk.id, chunk);
        this.save();
    }
    async addChunks(chunks) {
        const contents = chunks.map(c => c.content);
        const embeddings = await this.embeddingService.generateEmbeddings(contents);
        for (let i = 0; i < chunks.length; i++) {
            if (!chunks[i].embedding || chunks[i].embedding.length === 0) {
                chunks[i].embedding = embeddings[i];
            }
            this.chunks.set(chunks[i].id, chunks[i]);
        }
        this.save();
    }
    async updateChunk(chunk) {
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
            if (!chunk.embedding || chunk.embedding.length === 0)
                continue;
            const score = this.embeddingService.cosineSimilarity(queryEmbedding, chunk.embedding);
            results.push({ chunk, score });
        }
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
        return { totalChunks: this.chunks.size, totalFiles: files.size };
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
        catch {
            // ignore
        }
    }
    save() {
        try {
            const chunks = Array.from(this.chunks.values());
            fs.writeFileSync(this.indexFile, JSON.stringify(chunks, null, 2), 'utf-8');
        }
        catch {
            // ignore
        }
    }
}
exports.FileVectorStoreCore = FileVectorStoreCore;
//# sourceMappingURL=fileVectorStoreCore.js.map
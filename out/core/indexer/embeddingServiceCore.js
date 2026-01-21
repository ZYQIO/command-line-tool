"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmbeddingServiceCore = void 0;
/**
 * 嵌入服务（Core）：负责生成文本的向量表示
 */
class EmbeddingServiceCore {
    constructor(client, embedModel = 'nomic-embed-text', timeoutMs = 30000) {
        this.client = client;
        this.embedModel = embedModel;
        this.timeoutMs = timeoutMs;
        this.cache = new Map();
        this.cacheSize = 100;
    }
    async generateEmbedding(text) {
        const cacheKey = this.getCacheKey(text);
        if (this.cache.has(cacheKey)) {
            return this.cache.get(cacheKey);
        }
        try {
            const embedding = await this.client.generateEmbedding({
                request: {
                    model: this.embedModel,
                    prompt: text
                },
                timeoutMs: this.timeoutMs
            });
            this.cache.set(cacheKey, embedding);
            this.trimCache();
            return embedding;
        }
        catch {
            // fallback：避免阻塞索引流程
            return new Array(768).fill(0);
        }
    }
    async generateEmbeddings(texts) {
        return await Promise.all(texts.map(t => this.generateEmbedding(t)));
    }
    setEmbedModel(model) {
        this.embedModel = model;
        this.cache.clear();
    }
    cosineSimilarity(a, b) {
        if (a.length !== b.length) {
            return 0;
        }
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        if (normA === 0 || normB === 0)
            return 0;
        return dot / (Math.sqrt(normA) * Math.sqrt(normB));
    }
    getCacheKey(text) {
        return text.slice(0, 100);
    }
    trimCache() {
        if (this.cache.size > this.cacheSize) {
            const entries = Array.from(this.cache.entries());
            const toDelete = entries.slice(0, Math.floor(this.cacheSize / 2));
            for (const [key] of toDelete) {
                this.cache.delete(key);
            }
        }
    }
}
exports.EmbeddingServiceCore = EmbeddingServiceCore;
//# sourceMappingURL=embeddingServiceCore.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmbeddingService = void 0;
/**
 * 嵌入服务：负责生成代码块的向量表示
 */
class EmbeddingService {
    constructor(client, embedModel = 'nomic-embed-text' // 默认使用 nomic-embed-text，也可以使用其他模型
    ) {
        this.client = client;
        this.embedModel = embedModel;
        this.cache = new Map();
        this.cacheSize = 100;
    }
    /**
     * 生成文本的嵌入向量
     */
    async generateEmbedding(text) {
        // 检查缓存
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
                timeoutMs: 10000,
                cancellationToken: undefined
            });
            // 缓存结果
            this.cache.set(cacheKey, embedding);
            this.trimCache();
            return embedding;
        }
        catch (error) {
            // 如果嵌入失败，返回零向量（避免阻塞索引）
            console.error(`嵌入生成失败: ${error}`);
            return new Array(768).fill(0); // 假设维度为 768
        }
    }
    /**
     * 批量生成嵌入向量
     */
    async generateEmbeddings(texts) {
        // 对于 ollama，可能需要逐个生成（如果模型不支持批量）
        // 这里使用 Promise.all 并行生成，但受限于并发控制
        const embeddings = await Promise.all(texts.map(text => this.generateEmbedding(text)));
        return embeddings;
    }
    /**
     * 设置嵌入模型
     */
    setEmbedModel(model) {
        this.embedModel = model;
        this.cache.clear(); // 清除缓存，因为模型变了
    }
    /**
     * 计算余弦相似度
     */
    cosineSimilarity(a, b) {
        if (a.length !== b.length) {
            return 0;
        }
        let dotProduct = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < a.length; i++) {
            dotProduct += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        if (normA === 0 || normB === 0) {
            return 0;
        }
        return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
    }
    getCacheKey(text) {
        // 使用文本的哈希作为缓存键
        return text.slice(0, 100); // 简单实现：使用前100个字符
    }
    trimCache() {
        if (this.cache.size > this.cacheSize) {
            const entries = Array.from(this.cache.entries());
            // 删除最旧的条目（简单策略：删除前一半）
            const toDelete = entries.slice(0, Math.floor(this.cacheSize / 2));
            for (const [key] of toDelete) {
                this.cache.delete(key);
            }
        }
    }
}
exports.EmbeddingService = EmbeddingService;
//# sourceMappingURL=embeddingService.js.map
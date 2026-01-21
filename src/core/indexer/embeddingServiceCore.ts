import type { OllamaClientCore } from '../ollamaClientCore';

/**
 * 嵌入服务（Core）：负责生成文本的向量表示
 */
export class EmbeddingServiceCore {
  private cache = new Map<string, number[]>();
  private readonly cacheSize = 100;

  constructor(
    private client: OllamaClientCore,
    private embedModel: string = 'nomic-embed-text',
    private timeoutMs: number = 30000
  ) {}

  async generateEmbedding(text: string): Promise<number[]> {
    const cacheKey = this.getCacheKey(text);
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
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
    } catch {
      // fallback：避免阻塞索引流程
      return new Array(768).fill(0);
    }
  }

  async generateEmbeddings(texts: string[]): Promise<number[][]> {
    return await Promise.all(texts.map(t => this.generateEmbedding(t)));
  }

  setEmbedModel(model: string) {
    this.embedModel = model;
    this.cache.clear();
  }

  cosineSimilarity(a: number[], b: number[]): number {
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
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  private getCacheKey(text: string): string {
    return text.slice(0, 100);
  }

  private trimCache() {
    if (this.cache.size > this.cacheSize) {
      const entries = Array.from(this.cache.entries());
      const toDelete = entries.slice(0, Math.floor(this.cacheSize / 2));
      for (const [key] of toDelete) {
        this.cache.delete(key);
      }
    }
  }
}


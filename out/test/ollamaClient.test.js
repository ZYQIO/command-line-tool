"use strict";
/**
 * OllamaClient 单元测试
 * 注意：需要先安装测试框架依赖
 * npm install --save-dev jest @types/jest ts-jest
 */
Object.defineProperty(exports, "__esModule", { value: true });
const ollamaClient_1 = require("../ollamaClient");
describe('OllamaClient', () => {
    const endpoint = 'http://127.0.0.1:11434';
    let client;
    beforeEach(() => {
        client = new ollamaClient_1.OllamaClient(endpoint, 1);
    });
    describe('generateText', () => {
        it('should generate text successfully', async () => {
            // 注意：这个测试需要本地运行 ollama 服务
            // 可以跳过或使用 mock
            const result = await client.generateText({
                request: {
                    model: 'deepseek-coder:6.7b-instruct',
                    prompt: 'Complete: const x = ',
                    options: {
                        num_predict: 10,
                        temperature: 0.1
                    }
                },
                timeoutMs: 5000
            });
            expect(result).toBeDefined();
            expect(typeof result).toBe('string');
        }, 10000);
        it('should handle timeout', async () => {
            await expect(client.generateText({
                request: {
                    model: 'deepseek-coder:6.7b-instruct',
                    prompt: 'test',
                    options: { num_predict: 10000 }
                },
                timeoutMs: 1 // 1ms 超时，应该立即失败
            })).rejects.toThrow();
        });
    });
    describe('generateEmbedding', () => {
        it('should generate embedding', async () => {
            // 需要先拉取嵌入模型: ollama pull nomic-embed-text
            const embedding = await client.generateEmbedding({
                request: {
                    model: 'nomic-embed-text',
                    prompt: 'test code'
                },
                timeoutMs: 5000
            });
            expect(Array.isArray(embedding)).toBe(true);
            expect(embedding.length).toBeGreaterThan(0);
        }, 10000);
    });
});
//# sourceMappingURL=ollamaClient.test.js.map
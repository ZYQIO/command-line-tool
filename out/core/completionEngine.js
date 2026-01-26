"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompletionEngine = void 0;
/**
 * 补全引擎（Core）：组合上下文构建、模型调用和后处理
 */
class CompletionEngine {
    constructor(deps) {
        this.contextBuilder = deps.contextBuilder;
        this.client = deps.client;
        this.postProcessor = deps.postProcessor;
        this.log = deps.log;
    }
    async complete(req) {
        const { doc, cursor, config, options } = req;
        const context = await this.contextBuilder.buildContext(doc, cursor, {
            includeRecentEdits: options?.includeRecentEdits ?? false,
            includeSemanticContext: options?.includeSemanticContext ?? config.enableIndex,
            includeWebContext: options?.includeWebContext ?? config.enableWebSearch ?? false,
            webSearchTopK: config.webSearchTopK ?? 3
        });
        const scene = this.contextBuilder.detectContext(this.getLineText(doc.text, cursor.line), cursor.character);
        if (scene === 'comment' || scene === 'string') {
            this.log?.(`[core] 场景: ${scene}，跳过补全`);
            return {
                insertText: null,
                debug: { prompt: context.prompt, scene, retries: 0 }
            };
        }
        const maxTokens = config.maxTokens;
        const timeoutMs = config.timeoutMs;
        const model = config.model;
        let text;
        if (options?.useStreaming) {
            let streamedText = '';
            text = await this.client.generateTextStream({
                request: {
                    model,
                    prompt: context.prompt,
                    options: {
                        num_predict: Math.min(maxTokens, 160),
                        temperature: 0.1,
                        top_p: 0.9,
                        stop: ['\n\n']
                    }
                },
                timeoutMs,
                onChunk: (chunk) => {
                    streamedText += chunk;
                }
            });
        }
        else {
            text = await this.client.generateText({
                request: {
                    model,
                    prompt: context.prompt,
                    options: {
                        num_predict: Math.min(maxTokens, 160),
                        temperature: 0.1,
                        top_p: 0.9,
                        stop: ['\n\n']
                    }
                },
                timeoutMs
            });
        }
        const processed = this.postProcessor.process(text, context.prefix, {
            maxLines: 3,
            fixIndentation: true,
            fixBrackets: true,
            removeDuplicates: true
        });
        const quality = this.postProcessor.evaluateQuality(processed, context.prefix);
        let retries = 0;
        let finalText = processed;
        if (quality.shouldRetry) {
            this.log?.(`[core] 质量分数: ${quality.score.toFixed(2)}，重试中...`);
            retries = 1;
            const retryText = await this.client.generateText({
                request: {
                    model,
                    prompt: context.prompt,
                    options: {
                        num_predict: Math.min(maxTokens, 160),
                        temperature: 0.2,
                        top_p: 0.9,
                        stop: ['\n\n']
                    }
                },
                timeoutMs: Math.floor(timeoutMs * 0.8)
            });
            const retryProcessed = this.postProcessor.process(retryText, context.prefix);
            const retryQuality = this.postProcessor.evaluateQuality(retryProcessed, context.prefix);
            if (retryQuality.score > quality.score) {
                finalText = retryProcessed;
            }
        }
        const insertText = finalText.trim() || null;
        return {
            insertText,
            debug: {
                prompt: context.prompt,
                scene,
                retries
            }
        };
    }
    getLineText(text, line) {
        const lines = text.split('\n');
        return lines[line] ?? '';
    }
}
exports.CompletionEngine = CompletionEngine;
//# sourceMappingURL=completionEngine.js.map
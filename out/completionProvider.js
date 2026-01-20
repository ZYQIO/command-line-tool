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
exports.CompletionProvider = void 0;
const vscode = __importStar(require("vscode"));
/**
 * 补全提供者：封装补全逻辑
 */
class CompletionProvider {
    constructor(client, contextBuilder, postProcessor, outputChannel) {
        this.client = client;
        this.contextBuilder = contextBuilder;
        this.postProcessor = postProcessor;
        this.outputChannel = outputChannel;
        this.lastRequestTime = 0;
        this.DEBOUNCE_MS = 300;
    }
    /**
     * 生成补全
     */
    async generateCompletion(document, position, options = {}) {
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
        const maxTokens = cfg.get('maxTokens', 160);
        const timeoutMs = cfg.get('timeoutMs', 15000);
        const enableIndex = cfg.get('enableIndex', false);
        try {
            // 构建上下文
            const context = await this.contextBuilder.buildContext(document, position, {
                includeRecentEdits: options.includeRecentEdits ?? false,
                includeSemanticContext: options.includeSemanticContext ?? enableIndex
            });
            // 检测场景（代码/注释/字符串）
            const scene = this.contextBuilder.detectContext(document, position);
            if (scene === 'comment' || scene === 'string') {
                // 在注释或字符串中，使用更保守的策略
                this.outputChannel.appendLine(`[补全] 场景: ${scene}，跳过补全`);
                return null;
            }
            // 生成补全
            let text;
            if (options.useStreaming) {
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
                    cancellationToken: options.cancellationToken,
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
                    timeoutMs,
                    cancellationToken: options.cancellationToken
                });
            }
            // 后处理
            const processed = this.postProcessor.process(text, context.prefix, {
                maxLines: 3,
                fixIndentation: true,
                fixBrackets: true,
                removeDuplicates: true
            });
            // 质量评估
            const quality = this.postProcessor.evaluateQuality(processed, context.prefix);
            if (quality.shouldRetry && !options.cancellationToken?.isCancellationRequested) {
                // 质量不佳，重试一次
                this.outputChannel.appendLine(`[补全] 质量分数: ${quality.score.toFixed(2)}，重试中...`);
                const retryText = await this.client.generateText({
                    request: {
                        model,
                        prompt: context.prompt,
                        options: {
                            num_predict: Math.min(maxTokens, 160),
                            temperature: 0.2, // 稍微提高温度
                            top_p: 0.9,
                            stop: ['\n\n']
                        }
                    },
                    timeoutMs: timeoutMs * 0.8, // 缩短超时
                    cancellationToken: options.cancellationToken
                });
                const retryProcessed = this.postProcessor.process(retryText, context.prefix);
                const retryQuality = this.postProcessor.evaluateQuality(retryProcessed, context.prefix);
                if (retryQuality.score > quality.score) {
                    return retryProcessed.trim() || null;
                }
            }
            return processed.trim() || null;
        }
        catch (e) {
            if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                return null; // 取消操作，静默返回
            }
            throw e;
        }
    }
    /**
     * 检查是否应该触发补全（debounce + 触发字符检查）
     */
    shouldTrigger(document, position) {
        // Debounce 检查
        const now = Date.now();
        if (now - this.lastRequestTime < this.DEBOUNCE_MS) {
            return false;
        }
        // 检查当前行是否为空
        const line = document.lineAt(position.line).text;
        if (!line.trim()) {
            return false;
        }
        // 检查触发字符
        const textBeforeCursor = line.slice(0, position.character);
        const lastNonSpaceChar = textBeforeCursor.trimEnd().slice(-1);
        const triggerChars = ['.', '(', '=', ',', ':', '>', '{', '['];
        return triggerChars.includes(lastNonSpaceChar);
    }
    /**
     * 记录请求时间（用于 debounce）
     */
    recordRequest() {
        this.lastRequestTime = Date.now();
    }
}
exports.CompletionProvider = CompletionProvider;
//# sourceMappingURL=completionProvider.js.map
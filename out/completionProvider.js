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
    constructor(engine, contextBuilderCore, clientCore, postProcessor, outputChannel) {
        this.engine = engine;
        this.contextBuilderCore = contextBuilderCore;
        this.clientCore = clientCore;
        this.postProcessor = postProcessor;
        this.outputChannel = outputChannel;
        this.lastRequestTime = 0;
        this.DEBOUNCE_MS = 0;
    }
    /**
     * 生成补全
     */
    async generateCompletion(document, position, options = {}) {
        try {
            const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
            const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
            const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
            const maxTokens = cfg.get('maxTokens', 160);
            const timeoutMs = cfg.get('timeoutMs', 15000);
            const maxConcurrent = cfg.get('maxConcurrent', 1);
            const enableIndex = cfg.get('enableIndex', false);
            const indexCandidateLimit = cfg.get('indexCandidateLimit', 2000);
            const indexPrefixLength = cfg.get('indexPrefixLength', 8);
            const maxIndexFileSizeKB = cfg.get('maxIndexFileSizeKB', 500);
            const config = {
                endpoint,
                model,
                maxTokens,
                timeoutMs,
                maxConcurrent,
                enableIndex,
                indexCandidateLimit,
                indexPrefixLength,
                maxIndexFileSizeKB
            };
            // 同步并发设置到 Core 客户端
            this.clientCore.setMaxConcurrent(maxConcurrent);
            const snapshot = {
                uri: document.uri.toString(),
                languageId: document.languageId,
                text: document.getText()
            };
            const cursor = {
                line: position.line,
                character: position.character
            };
            this.outputChannel.appendLine(`[补全] 开始调用 engine.complete，模型: ${model}, endpoint: ${endpoint}`);
            const result = await this.engine.complete({
                doc: snapshot,
                cursor,
                config,
                options: {
                    useStreaming: options.useStreaming,
                    includeRecentEdits: options.includeRecentEdits,
                    includeSemanticContext: options.includeSemanticContext ?? enableIndex
                }
            });
            this.outputChannel.appendLine(`[补全] engine.complete 返回，场景: ${result.debug?.scene || 'unknown'}, insertText: ${result.insertText ? `${result.insertText.length}字符` : 'null'}`);
            if (result.debug?.scene === 'comment' || result.debug?.scene === 'string') {
                this.outputChannel.appendLine(`[补全] 场景: ${result.debug.scene}，跳过补全`);
            }
            return result.insertText;
        }
        catch (e) {
            if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                this.outputChannel.appendLine(`[补全] 请求被取消: ${e.message}`);
                return null; // 取消操作，静默返回
            }
            this.outputChannel.appendLine(`[补全] 生成补全时出错: ${e instanceof Error ? e.message : String(e)}`);
            if (e instanceof Error && e.stack) {
                this.outputChannel.appendLine(`[补全] 错误堆栈: ${e.stack}`);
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
        // 触发策略简化为：只要不是空行且通过 debounce，就允许触发
        // 之前的“触发符号检测”在多种场景下误拒绝，导致 shouldTrigger=false。
        return true;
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
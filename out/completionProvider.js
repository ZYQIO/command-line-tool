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
        this.DEBOUNCE_MS = 300; // 降低去抖时间到 300ms，提升响应速度
        this.pendingRequests = new Map(); // 请求去重：相同位置只发起一次请求
        this.lastInputTime = 0; // 记录最后一次输入时间
    }
    /**
     * 生成补全（自动触发用，带请求去重和去抖）
     */
    async generateCompletion(document, position, options = {}) {
        // 请求去重：如果相同位置已有请求在进行，检查是否应该复用
        const requestKey = `${document.uri.toString()}:${position.line}:${position.character}`;
        const pending = this.pendingRequests.get(requestKey);
        if (pending) {
            // 检查取消状态：如果用户已经取消或光标已移动，不等待慢请求
            if (options.cancellationToken?.isCancellationRequested) {
                this.outputChannel.appendLine(`[补全] 请求已取消，跳过复用慢请求`);
                return null;
            }
            // 对于自动补全，如果已有请求在进行，直接返回 null（避免等待慢请求）
            // 这样可以让 VS Code 更快地触发下一次补全尝试
            this.outputChannel.appendLine(`[补全] 检测到相同位置的请求正在进行，自动补全跳过等待（避免阻塞）`);
            return null;
        }
        // 创建新请求，但添加早期取消机制
        const requestPromise = this._doGenerateCompletionWithEarlyCancel(document, position, options);
        this.pendingRequests.set(requestKey, requestPromise);
        try {
            const result = await requestPromise;
            return result;
        }
        finally {
            // 请求完成后立即清理（不再延迟，避免阻塞新请求）
            this.pendingRequests.delete(requestKey);
        }
    }
    /**
     * 带早期取消的补全生成（自动补全专用）
     * 如果请求超过 3 秒，自动取消并返回 null，避免等待过久
     */
    async _doGenerateCompletionWithEarlyCancel(document, position, options = {}) {
        const EARLY_CANCEL_MS = 3000; // 3 秒后自动取消
        // 创建早期取消的 CancellationTokenSource
        const earlyCancelSource = new vscode.CancellationTokenSource();
        const earlyCancelTimeout = setTimeout(() => {
            earlyCancelSource.cancel();
            this.outputChannel.appendLine(`[补全] 自动补全请求超过 ${EARLY_CANCEL_MS}ms，自动取消（避免等待过久）`);
        }, EARLY_CANCEL_MS);
        // 如果原 token 已取消，立即取消早期取消
        if (options.cancellationToken?.isCancellationRequested) {
            earlyCancelSource.cancel();
            clearTimeout(earlyCancelTimeout);
            return null;
        }
        // 监听原 token 的取消
        const sub = options.cancellationToken?.onCancellationRequested(() => {
            earlyCancelSource.cancel();
            clearTimeout(earlyCancelTimeout);
        });
        try {
            // 使用早期取消 token，但也要检查原 token
            const result = await this._doGenerateCompletion(document, position, {
                ...options,
                cancellationToken: earlyCancelSource.token
            });
            clearTimeout(earlyCancelTimeout);
            sub?.dispose();
            return result;
        }
        catch (e) {
            clearTimeout(earlyCancelTimeout);
            sub?.dispose();
            if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                this.outputChannel.appendLine(`[补全] 自动补全请求被取消（早期取消或用户取消）`);
                return null;
            }
            throw e;
        }
        finally {
            earlyCancelSource.dispose();
        }
    }
    /**
     * 手动触发补全（独立逻辑，不受自动补全优化影响）
     * 特点：
     * - 不经过去抖检查
     * - 不经过请求去重（每次手动触发都执行）
     * - 直接调用核心生成逻辑
     * - 确保稳定可靠，不受自动补全的优化策略影响
     * - 临时提高并发数，确保不被自动补全阻塞
     * - 增加详细日志，便于调试
     */
    async generateCompletionManual(document, position, options = {}) {
        this.outputChannel.appendLine(`[命令补全] 开始生成补全，位置: 行 ${position.line + 1}, 列 ${position.character}`);
        // 临时提高并发数，确保手动补全不被自动补全阻塞
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const originalMaxConcurrent = cfg.get('maxConcurrent', 1);
        const manualMaxConcurrent = Math.max(originalMaxConcurrent, 2); // 至少为 2，确保手动补全可以并行
        if (manualMaxConcurrent > originalMaxConcurrent) {
            this.outputChannel.appendLine(`[命令补全] 临时提高并发数: ${originalMaxConcurrent} -> ${manualMaxConcurrent}，确保不被阻塞`);
            this.clientCore.setMaxConcurrent(manualMaxConcurrent);
        }
        try {
            // 直接调用核心生成逻辑，不经过自动补全的优化（去抖、去重等）
            const result = await this._doGenerateCompletion(document, position, options);
            if (result) {
                this.outputChannel.appendLine(`[命令补全] 补全生成成功，长度: ${result.length} 字符`);
            }
            else {
                this.outputChannel.appendLine(`[命令补全] 补全生成返回 null（可能被取消或场景不匹配）`);
            }
            return result;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.outputChannel.appendLine(`[命令补全] 生成补全时出错: ${msg}`);
            if (e instanceof Error && e.stack) {
                this.outputChannel.appendLine(`[命令补全] 错误堆栈: ${e.stack}`);
            }
            throw e;
        }
        finally {
            // 恢复原始并发数
            if (manualMaxConcurrent > originalMaxConcurrent) {
                this.clientCore.setMaxConcurrent(originalMaxConcurrent);
                this.outputChannel.appendLine(`[命令补全] 恢复并发数: ${manualMaxConcurrent} -> ${originalMaxConcurrent}`);
            }
        }
    }
    /**
     * 实际执行补全生成
     */
    async _doGenerateCompletion(document, position, options = {}) {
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
            const enableWebSearch = cfg.get('enableWebSearch', false);
            const webSearchEndpoint = cfg.get('webSearchEndpoint', '');
            const webSearchApiKey = cfg.get('webSearchApiKey', '');
            const webSearchTopK = cfg.get('webSearchTopK', 3);
            const webSearchTimeoutMs = cfg.get('webSearchTimeoutMs', 5000);
            const config = {
                endpoint,
                model,
                maxTokens,
                timeoutMs,
                maxConcurrent,
                enableIndex,
                indexCandidateLimit,
                indexPrefixLength,
                maxIndexFileSizeKB,
                enableWebSearch,
                webSearchEndpoint,
                webSearchApiKey,
                webSearchTopK,
                webSearchTimeoutMs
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
            // 检查是否被取消
            if (options.cancellationToken?.isCancellationRequested) {
                this.outputChannel.appendLine(`[补全] 请求在开始前已被取消`);
                return null;
            }
            this.outputChannel.appendLine(`[补全] 开始调用 engine.complete，模型: ${model}, endpoint: ${endpoint}, timeout: ${timeoutMs}ms`);
            const startTime = Date.now();
            const result = await this.engine.complete({
                doc: snapshot,
                cursor,
                config,
                options: {
                    useStreaming: options.useStreaming,
                    includeRecentEdits: options.includeRecentEdits,
                    includeSemanticContext: options.includeSemanticContext ?? enableIndex,
                    includeWebContext: enableWebSearch
                }
            });
            const duration = Date.now() - startTime;
            this.outputChannel.appendLine(`[补全] engine.complete 完成，耗时: ${duration}ms, 场景: ${result.debug?.scene || 'unknown'}, insertText: ${result.insertText ? `${result.insertText.length}字符` : 'null'}`);
            // this.outputChannel.appendLine(`[补全] engine.complete 返回，场景: ${result.debug?.scene || 'unknown'}, insertText: ${result.insertText ? `${result.insertText.length}字符` : 'null'}`);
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
     * 检查是否应该触发补全（智能去抖：停止输入后立即触发）
     */
    shouldTrigger(document, position, suggestVisible = false) {
        const now = Date.now();
        // 如果建议列表打开，降低去抖要求（更积极触发）
        const debounceMs = suggestVisible ? 150 : this.DEBOUNCE_MS;
        // 如果用户停止输入超过 200ms，立即触发（不需要等待完整去抖时间）
        const timeSinceLastInput = now - this.lastInputTime;
        if (timeSinceLastInput > 200 && timeSinceLastInput < 2000) {
            return true;
        }
        // 标准去抖检查：距离上次请求至少 debounceMs
        if (now - this.lastRequestTime < debounceMs) {
            return false;
        }
        // 检查当前行是否为空
        const line = document.lineAt(position.line).text;
        if (!line.trim()) {
            return false;
        }
        // 触发策略简化为：只要不是空行且通过 debounce，就允许触发
        return true;
    }
    /**
     * 记录请求时间（用于 debounce）
     */
    recordRequest() {
        this.lastRequestTime = Date.now();
    }
    /**
     * 记录输入时间（用于检测用户是否停止输入）
     */
    recordInput() {
        this.lastInputTime = Date.now();
    }
}
exports.CompletionProvider = CompletionProvider;
//# sourceMappingURL=completionProvider.js.map
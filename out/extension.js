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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const completionProvider_1 = require("./completionProvider");
const embeddingService_1 = require("./indexer/embeddingService");
const indexer_1 = require("./indexer/indexer");
const settingsPanel_1 = require("./settingsPanel");
let statusBarItem;
let indexer = null;
// 用于“结果就绪后强制刷新 inline suggest”，避免 VS Code/Cursor 被其他 inline 建议抢占后不自动切换
const inlineResultCache = new Map();
const INLINE_CACHE_TTL_MS = 2500;
function makeInlineCacheKey(doc, pos) {
    return `${doc.uri.toString()}::${pos.line}:${pos.character}`;
}
function computeContextKey(doc, pos) {
    try {
        const line = doc.lineAt(pos.line).text;
        const before = line.slice(0, pos.character);
        // 控制长度，避免 key 过大
        return before.trimEnd().slice(-80);
    }
    catch {
        return '';
    }
}
function getCachedInlineResult(doc, pos) {
    // 先尝试精确匹配
    const exactKey = makeInlineCacheKey(doc, pos);
    let entry = inlineResultCache.get(exactKey);
    // 如果精确匹配失败，尝试相似位置匹配（同一行，列号相差不超过 3）
    if (!entry) {
        const currentCtx = computeContextKey(doc, pos);
        for (const [key, cached] of inlineResultCache.entries()) {
            if (cached.docUri === doc.uri.toString() &&
                cached.line === pos.line &&
                Math.abs(cached.character - pos.character) <= 3 &&
                cached.contextKey === currentCtx) {
                entry = cached;
                break;
            }
        }
    }
    if (!entry)
        return null;
    const expired = Date.now() - entry.createdAt > INLINE_CACHE_TTL_MS;
    if (expired) {
        inlineResultCache.delete(exactKey);
        return null;
    }
    // 只有当当前上下文一致时才复用
    const ctx = computeContextKey(doc, pos);
    if (ctx !== entry.contextKey) {
        inlineResultCache.delete(exactKey);
        return null;
    }
    // 命中后立即删除，避免重复触发/闪烁
    inlineResultCache.delete(exactKey);
    return entry.insertText;
}
async function activate(context) {
    const output = vscode.window.createOutputChannel('Local DeepSeek Coder');
    context.subscriptions.push(output);
    // 可选：自动展示输出通道，方便调试
    const enableLogging = vscode.workspace.getConfiguration('localDeepseekCoder').get('enableLogging', true);
    if (enableLogging) {
        output.show(true);
    }
    output.appendLine('[激活] Local DeepSeek Coder 扩展已激活');
    output.appendLine(`[激活] VS Code 版本: ${vscode.version}`);
    const workspaceFolders = vscode.workspace.workspaceFolders;
    const workspaceRoot = workspaceFolders?.[0]?.uri.fsPath;
    output.appendLine(`[激活] 工作区: ${workspaceRoot || '无'}`);
    // 检查 inline suggest 设置
    const inlineSuggestEnabled = vscode.workspace.getConfiguration('editor').get('inlineSuggest.enabled', true);
    output.appendLine(`[设置检查] editor.inlineSuggest.enabled = ${inlineSuggestEnabled}`);
    if (!inlineSuggestEnabled) {
        output.appendLine('[警告] inline suggest 功能未启用！请在设置中启用 editor.inlineSuggest.enabled');
        vscode.window.showWarningMessage('Local DeepSeek Coder: 请启用 editor.inlineSuggest.enabled 设置');
    }
    // 初始化配置
    const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
    const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
    const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
    const maxConcurrent = cfg.get('maxConcurrent', 1);
    const enableIndex = cfg.get('enableIndex', false);
    const candidateLimit = cfg.get('indexCandidateLimit', 2000);
    const prefixLength = cfg.get('indexPrefixLength', 8);
    const maxFileSizeKB = cfg.get('maxIndexFileSizeKB', 500);
    const enableWebSearch = cfg.get('enableWebSearch', false);
    const webSearchEndpoint = cfg.get('webSearchEndpoint', '');
    const webSearchApiKey = cfg.get('webSearchApiKey', '');
    // 初始化 Core 客户端和组件
    const { OllamaClientCore } = await Promise.resolve().then(() => __importStar(require('./core/ollamaClientCore')));
    const { ContextBuilderCore } = await Promise.resolve().then(() => __importStar(require('./core/contextBuilderCore')));
    const { PostProcessor } = await Promise.resolve().then(() => __importStar(require('./core/postProcessor')));
    const { CompletionEngine } = await Promise.resolve().then(() => __importStar(require('./core/completionEngine')));
    const { DuckDuckGoWebSearchService, HttpWebSearchService } = await Promise.resolve().then(() => __importStar(require('./core/webSearchService')));
    const clientCore = new OllamaClientCore(endpoint, maxConcurrent);
    const contextBuilderCore = new ContextBuilderCore();
    const postProcessor = new PostProcessor();
    // 初始化联网搜索服务
    if (enableWebSearch) {
        if (webSearchEndpoint) {
            // 使用 HTTP 服务（如 Skill）
            const webSearchService = new HttpWebSearchService(webSearchEndpoint, webSearchApiKey || undefined);
            contextBuilderCore.setWebSearchService(webSearchService);
            output.appendLine(`[联网搜索] 已启用 HTTP 搜索服务: ${webSearchEndpoint}`);
        }
        else {
            // 使用 DuckDuckGo（默认）
            const webSearchService = new DuckDuckGoWebSearchService();
            contextBuilderCore.setWebSearchService(webSearchService);
            output.appendLine('[联网搜索] 已启用 DuckDuckGo 搜索服务');
        }
    }
    const engine = new CompletionEngine({
        client: clientCore,
        contextBuilder: contextBuilderCore,
        postProcessor,
        log: (msg) => output.appendLine(msg)
    });
    const completionProvider = new completionProvider_1.CompletionProvider(engine, contextBuilderCore, clientCore, postProcessor, output);
    async function refreshIndexer(reason) {
        const newCfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const enabled = newCfg.get('enableIndex', false);
        const embed = newCfg.get('embedModel', 'nomic-embed-text');
        const newCandidateLimit = newCfg.get('indexCandidateLimit', 2000);
        const newPrefixLength = newCfg.get('indexPrefixLength', 8);
        const newMaxFileSizeKB = newCfg.get('maxIndexFileSizeKB', 500);
        if (!workspaceRoot) {
            output.appendLine(`[索引] 跳过：无工作区（reason=${reason}）`);
            return;
        }
        // disable
        if (!enabled) {
            if (indexer) {
                output.appendLine(`[索引] 关闭索引器（reason=${reason}）`);
                indexer.dispose();
                indexer = null;
                settingsPanel_1.SettingsPanel.updateIndexerForCurrent(undefined);
            }
            return;
        }
        // enable
        if (!indexer) {
            try {
                output.appendLine(`[索引] 启用索引器（reason=${reason}，embedModel=${embed}）`);
                const embeddingService = new embeddingService_1.EmbeddingService({
                    generateEmbedding: (args) => clientCore.generateEmbedding({
                        request: {
                            model: embed,
                            prompt: args.text
                        },
                        timeoutMs: args.timeoutMs
                    })
                }, embed);
                indexer = new indexer_1.Indexer(workspaceRoot, embeddingService, output, {
                    candidateLimit: newCandidateLimit,
                    prefixLength: newPrefixLength,
                    maxFileSizeKB: newMaxFileSizeKB
                });
                await indexer.initialize();
                contextBuilderCore.setIndexer({
                    search: (query, topK) => indexer.search(query, topK)
                });
                settingsPanel_1.SettingsPanel.updateIndexerForCurrent(indexer);
                // 如果已有落盘索引，则跳过启动时全量重建（Ctrl+R 不再每次重建）
                const stats = await indexer.getStats();
                if (stats.totalChunks > 0) {
                    output.appendLine(`[索引] 检测到已有索引：${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件（跳过全量构建）`);
                }
                else {
                    // 后台构建索引（首次启用或索引为空）
                    indexer.buildIndex().catch(err => {
                        output.appendLine(`[索引] 构建失败: ${err}`);
                    });
                }
                output.appendLine('[索引] 索引器已启用');
            }
            catch (error) {
                output.appendLine(`[索引] 初始化失败: ${error}`);
                vscode.window.showErrorMessage(`索引器初始化失败: ${error}`);
            }
            return;
        }
        // embedModel 变更：当前简单实现不会热切换已创建的 embedding service
        // 可通过“重建索引”或重载扩展来应用新模型
    }
    // 初始化索引器（如果启用）
    if (enableIndex) {
        await refreshIndexer('startup');
    }
    // 创建状态栏
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'localDeepseekCoder.showStatus';
    updateStatusBar('ready', model);
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);
    // 注册 Inline Completion Provider
    // Cursor 可能使用多种 scheme（vfs/untitled/自定义），这里不限制 scheme，避免 provider 根本不触发
    const selector = [
        { language: 'javascript' },
        { language: 'javascriptreact' },
        { language: 'typescript' },
        { language: 'typescriptreact' }
    ];
    const provider = {
        async provideInlineCompletionItems(document, position, context, token) {
            // 减少日志输出（仅在调试时启用）
            // output.appendLine(
            //   `[inline补全] 提供函数被调用: file=${document.fileName}, scheme=${document.uri.scheme}, line=${position.line + 1}, col=${position.character}, triggerKind=${context.triggerKind}`
            // );
            // 记录输入时间（用于检测用户是否停止输入，优化去抖策略）
            completionProvider.recordInput();
            // 先尝试返回缓存结果（用于“结果已生成但未展示”的场景）
            // 注意：getCachedInlineResult 会删除缓存，所以这里先检查但不删除
            const cacheKey = makeInlineCacheKey(document, position);
            const cacheEntry = inlineResultCache.get(cacheKey);
            const hasValidCache = cacheEntry &&
                (Date.now() - cacheEntry.createdAt <= INLINE_CACHE_TTL_MS) &&
                (computeContextKey(document, position) === cacheEntry.contextKey);
            if (hasValidCache) {
                output.appendLine('[inline补全] 命中缓存结果，直接返回以抢占展示');
                const range = new vscode.Range(position, position);
                // 命中后删除缓存，避免重复触发
                inlineResultCache.delete(cacheKey);
                return { items: [new vscode.InlineCompletionItem(cacheEntry.insertText, range)] };
            }
            // 如果补全列表已打开，让列表优先
            const suggestVisible = Boolean(context.selectedCompletionInfo);
            if (context.selectedCompletionInfo) {
                // 之前这里直接跳过会导致：IntelliSense/Copilot 的建议列表一出现，我们的 inline 永远不展示。
                // 现在改为“仍然尝试返回 inline”，让 VS Code 有机会显示 ghost text（用户选择共存策略）。
                output.appendLine('[inline补全] 检测到建议列表打开（selectedCompletionInfo 存在），仍然尝试返回 inline');
            }
            const forceWhenSuggestVisible = vscode.workspace
                .getConfiguration('localDeepseekCoder')
                .get('forceInlineWhenSuggestVisible', true);
            // 体验优化：如果建议列表已打开且用户选择“强制 inline”，尽早尝试关闭列表，减少“先弹出再关闭”的闪烁时间。
            if (suggestVisible && forceWhenSuggestVisible) {
                // 不 await：避免阻塞补全流程；尽快发出关闭指令即可
                void vscode.commands.executeCommand('hideSuggestWidget');
            }
            // 只在自动触发时响应
            if (context.triggerKind !== vscode.InlineCompletionTriggerKind.Automatic &&
                context.triggerKind !== vscode.InlineCompletionTriggerKind.Invoke) {
                output.appendLine(`[inline补全] triggerKind=${context.triggerKind} 非 Automatic/Invoke，跳过`);
                return;
            }
            // 检查是否应该触发（如果有缓存，已经在上面返回了，这里不需要再检查缓存）
            // 如果建议列表打开，传入 suggestVisible=true 以降低去抖要求
            if (!completionProvider.shouldTrigger(document, position, suggestVisible)) {
                // output.appendLine('[inline补全] shouldTrigger=false，跳过');
                return;
            }
            completionProvider.recordRequest();
            updateStatusBar('generating', model);
            // output.appendLine(`[inline补全] 文件: ${document.fileName}, 位置: 行 ${position.line + 1}, 列 ${position.character}`);
            // output.appendLine(`[inline补全] 开始调用 generateCompletion...`);
            try {
                const insertText = await completionProvider.generateCompletion(document, position, {
                    cancellationToken: token
                });
                // output.appendLine(`[inline补全] generateCompletion 返回: ${insertText ? `有结果(${insertText.length}字符)` : 'null（无结果）'}`);
                updateStatusBar('ready', model);
                if (!insertText) {
                    return;
                }
                const range = new vscode.Range(position, position);
                const completion = new vscode.InlineCompletionItem(insertText, range);
                let didForceRefresh = false;
                // 当建议列表打开时，VS Code 往往不会显示 inline ghost text。
                // 优化策略：立即关闭建议列表 + 返回 completion + 触发 refresh，争取最快展示
                if (suggestVisible && forceWhenSuggestVisible && !token.isCancellationRequested) {
                    try {
                        const active = vscode.window.activeTextEditor;
                        const sameDoc = active?.document.uri.toString() === document.uri.toString();
                        const samePos = active?.selection.active.line === position.line &&
                            active?.selection.active.character === position.character;
                        if (sameDoc && samePos) {
                            // 立即关闭建议列表（不等待）
                            void vscode.commands.executeCommand('hideSuggestWidget');
                            // 缓存结果（用于后续快速刷新）
                            const cacheKey = makeInlineCacheKey(document, position);
                            inlineResultCache.set(cacheKey, {
                                insertText,
                                createdAt: Date.now(),
                                docUri: document.uri.toString(),
                                line: position.line,
                                character: position.character,
                                contextKey: computeContextKey(document, position)
                            });
                            // 立即触发 inline suggest（不 await，避免阻塞）
                            void vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
                            didForceRefresh = true;
                            output.appendLine('[inline补全] suggest widget 打开：已关闭列表并触发 inline，同时返回 completion');
                        }
                    }
                    catch (e) {
                        output.appendLine(`[inline补全] 强制 inline 体验优化失败（忽略）: ${e}`);
                    }
                }
                // 关键：如果当前已经有别的 inline 建议在显示，VS Code/Cursor 有时不会自动切换到我们这条。
                // 做法：先把结果缓存起来，然后主动触发一次 inlineSuggest，让下一次 provider 调用能“秒回”并获得展示机会。
                try {
                    const active = vscode.window.activeTextEditor;
                    const sameDoc = active?.document.uri.toString() === document.uri.toString();
                    const samePos = active?.selection.active.line === position.line && active?.selection.active.character === position.character;
                    if (sameDoc && samePos && !token.isCancellationRequested && !didForceRefresh) {
                        const cacheKey = makeInlineCacheKey(document, position);
                        inlineResultCache.set(cacheKey, {
                            insertText,
                            createdAt: Date.now(),
                            docUri: document.uri.toString(),
                            line: position.line,
                            character: position.character,
                            contextKey: computeContextKey(document, position)
                        });
                        output.appendLine('[inline补全] 已缓存结果，触发 editor.action.inlineSuggest.trigger 以刷新展示');
                        // 触发后，provideInlineCompletionItems 会再次被调用，此时将命中缓存并立即返回
                        void vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
                    }
                }
                catch (e) {
                    output.appendLine(`[inline补全] 触发刷新失败（忽略）: ${e}`);
                }
                return { items: [completion] };
            }
            catch (e) {
                updateStatusBar('error', model);
                if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                    return;
                }
                const msg = e instanceof Error ? e.message : String(e);
                output.appendLine(`[inline补全错误] ${msg}`);
                return;
            }
        }
    };
    const disposable = vscode.languages.registerInlineCompletionItemProvider(selector, provider);
    context.subscriptions.push(disposable);
    output.appendLine(`[注册] Inline Completion Provider 已注册`);
    // 注册命令
    registerCommands(context, output, completionProvider);
    // 监听配置变更
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('localDeepseekCoder')) {
            const newCfg = vscode.workspace.getConfiguration('localDeepseekCoder');
            const newMaxConcurrent = newCfg.get('maxConcurrent', 1);
            clientCore.setMaxConcurrent(newMaxConcurrent);
            output.appendLine(`[配置] 最大并发数已更新: ${newMaxConcurrent}`);
            // 处理联网搜索配置变更
            if (e.affectsConfiguration('localDeepseekCoder.enableWebSearch') ||
                e.affectsConfiguration('localDeepseekCoder.webSearchEndpoint') ||
                e.affectsConfiguration('localDeepseekCoder.webSearchApiKey')) {
                const newEnableWebSearch = newCfg.get('enableWebSearch', false);
                const newWebSearchEndpoint = newCfg.get('webSearchEndpoint', '');
                const newWebSearchApiKey = newCfg.get('webSearchApiKey', '');
                if (newEnableWebSearch) {
                    if (newWebSearchEndpoint) {
                        const webSearchService = new HttpWebSearchService(newWebSearchEndpoint, newWebSearchApiKey || undefined);
                        contextBuilderCore.setWebSearchService(webSearchService);
                        output.appendLine(`[联网搜索] 已更新 HTTP 搜索服务: ${newWebSearchEndpoint}`);
                    }
                    else {
                        const webSearchService = new DuckDuckGoWebSearchService();
                        contextBuilderCore.setWebSearchService(webSearchService);
                        output.appendLine('[联网搜索] 已更新 DuckDuckGo 搜索服务');
                    }
                }
                else {
                    contextBuilderCore.setWebSearchService(undefined);
                    output.appendLine('[联网搜索] 已禁用联网搜索');
                }
            }
            if (e.affectsConfiguration('localDeepseekCoder.enableIndex') ||
                e.affectsConfiguration('localDeepseekCoder.embedModel') ||
                e.affectsConfiguration('localDeepseekCoder.indexCandidateLimit') ||
                e.affectsConfiguration('localDeepseekCoder.indexPrefixLength') ||
                e.affectsConfiguration('localDeepseekCoder.maxIndexFileSizeKB')) {
                refreshIndexer('configChanged').catch(err => output.appendLine(`[索引] refreshIndexer 失败: ${err}`));
            }
        }
    }));
}
function updateStatusBar(status, model) {
    const statusText = {
        ready: '$(check)',
        generating: '$(sync~spin)',
        error: '$(error)'
    }[status];
    const modelName = model.split(':')[0];
    statusBarItem.text = `${statusText} DeepSeek ${modelName}`;
    statusBarItem.tooltip = `Local DeepSeek Coder - ${model}\n状态: ${status === 'ready' ? '就绪' : status === 'generating' ? '生成中' : '错误'}`;
}
function registerCommands(context, output, completionProvider) {
    // 测试命令
    const testCommand = vscode.commands.registerCommand('localDeepseekCoder.test', () => {
        output.show();
        output.appendLine('[测试] 扩展已激活，输出通道正常');
        vscode.window.showInformationMessage('Local DeepSeek Coder 扩展已激活！请查看输出面板。');
    });
    context.subscriptions.push(testCommand);
    // 测试 ollama 连接
    const testOllamaCommand = vscode.commands.registerCommand('localDeepseekCoder.testOllama', async () => {
        output.show();
        output.appendLine('[测试] ===== 开始测试 ollama 连接 =====');
        vscode.window.showInformationMessage('开始测试 ollama...', { modal: false });
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
        const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
        const timeoutMs = cfg.get('timeoutMs', 8000);
        output.appendLine(`[测试] Endpoint: ${endpoint}`);
        output.appendLine(`[测试] Model: ${model}`);
        const { OllamaClientCore } = await Promise.resolve().then(() => __importStar(require('./core/ollamaClientCore')));
        const testClient = new OllamaClientCore(endpoint);
        const testPrompt = `你是一个代码补全引擎。只输出代码，不要解释。
语言：TypeScript
光标前：const arr = [1, 2, 3];
const doubled = arr.
光标后：（空）
在光标处继续：`;
        try {
            const startTime = Date.now();
            const text = await testClient.generateText({
                request: {
                    model,
                    prompt: testPrompt,
                    options: {
                        num_predict: 50,
                        temperature: 0.2,
                        top_p: 0.9,
                        stop: ['```', '\n\n']
                    }
                },
                timeoutMs: timeoutMs * 2
            });
            const duration = Date.now() - startTime;
            output.appendLine(`[测试] ✅ 请求成功！响应时间: ${duration}ms`);
            output.appendLine(`[测试] 响应内容: "${text}"`);
            vscode.window.showInformationMessage(`✅ ollama 测试成功！响应时间: ${duration}ms`);
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            output.appendLine(`[测试] ❌ 请求失败: ${msg}`);
            vscode.window.showErrorMessage(`❌ ollama 测试失败: ${msg}`);
        }
        output.appendLine('[测试] ===== 测试结束 =====');
    });
    context.subscriptions.push(testOllamaCommand);
    // 应用补全命令
    const applyCompletionCommand = vscode.commands.registerCommand('localDeepseekCoder.applyCompletion', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('请先打开一个文件');
            return;
        }
        const document = editor.document;
        const position = editor.selection.active;
        const language = document.languageId;
        if (!['javascript', 'javascriptreact', 'typescript', 'typescriptreact'].includes(language)) {
            vscode.window.showWarningMessage('当前文件类型不支持补全');
            return;
        }
        output.appendLine(`[命令补全] 开始应用补全，位置: 行 ${position.line + 1}, 列 ${position.character}`);
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'DeepSeek 正在生成补全...',
            cancellable: true
        }, async (progress, cancellationToken) => {
            try {
                progress.report({ increment: 0, message: '正在请求模型...' });
                // 使用独立的手动补全方法，不受自动补全优化影响
                const insertText = await completionProvider.generateCompletionManual(document, position, {
                    cancellationToken
                });
                if (cancellationToken.isCancellationRequested) {
                    return;
                }
                if (!insertText) {
                    vscode.window.showWarningMessage('未能生成补全内容');
                    return;
                }
                progress.report({ increment: 50, message: '正在应用补全...' });
                await editor.edit(editBuilder => {
                    editBuilder.insert(position, insertText);
                });
                progress.report({ increment: 100 });
                output.appendLine(`[命令补全] 成功应用补全: "${insertText}"`);
                vscode.window.showInformationMessage(`✅ 已应用补全: ${insertText.substring(0, 30)}...`);
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                output.appendLine(`[命令补全错误] ${msg}`);
                vscode.window.showErrorMessage(`补全失败: ${msg}`);
            }
        });
    });
    context.subscriptions.push(applyCompletionCommand);
    // 显示状态命令
    const showStatusCommand = vscode.commands.registerCommand('localDeepseekCoder.showStatus', () => {
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
        const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
        const enableIndex = cfg.get('enableIndex', false);
        let message = `**Local DeepSeek Coder 状态**\n\n`;
        message += `模型: ${model}\n`;
        message += `端点: ${endpoint}\n`;
        message += `索引: ${enableIndex ? '已启用' : '已禁用'}\n`;
        if (indexer && enableIndex) {
            indexer.getStats().then(stats => {
                message += `索引统计: ${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件\n`;
                vscode.window.showInformationMessage(message);
            }).catch(() => {
                vscode.window.showInformationMessage(message);
            });
        }
        else {
            vscode.window.showInformationMessage(message);
        }
    });
    context.subscriptions.push(showStatusCommand);
    // 重建索引命令
    const rebuildIndexCommand = vscode.commands.registerCommand('localDeepseekCoder.rebuildIndex', async () => {
        if (!indexer) {
            vscode.window.showWarningMessage('索引器未启用，请在设置中启用 localDeepseekCoder.enableIndex');
            return;
        }
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: '正在重建索引...',
            cancellable: false
        }, async (progress) => {
            try {
                progress.report({ increment: 0, message: '清空旧索引...' });
                await indexer.clearIndex();
                progress.report({ increment: 50, message: '构建新索引...' });
                await indexer.buildIndex();
                const stats = await indexer.getStats();
                vscode.window.showInformationMessage(`✅ 索引重建完成: ${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件`);
            }
            catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                vscode.window.showErrorMessage(`索引重建失败: ${msg}`);
            }
        });
    });
    context.subscriptions.push(rebuildIndexCommand);
    // 打开设置面板命令
    const openSettingsPanelCommand = vscode.commands.registerCommand('localDeepseekCoder.openSettingsPanel', () => {
        try {
            output.appendLine('[设置面板] 命令被调用');
            settingsPanel_1.SettingsPanel.createOrShow(context.extensionUri, indexer);
            output.appendLine('[设置面板] 面板已创建');
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            output.appendLine(`[设置面板] 错误: ${msg}`);
            if (error instanceof Error && error.stack) {
                output.appendLine(`[设置面板] 堆栈: ${error.stack}`);
            }
            vscode.window.showErrorMessage(`打开设置面板失败: ${msg}`);
        }
    });
    context.subscriptions.push(openSettingsPanelCommand);
    output.appendLine(`[注册] 命令 'localDeepseekCoder.openSettingsPanel' 已注册`);
}
function deactivate() {
    if (indexer) {
        indexer.dispose();
    }
}
//# sourceMappingURL=extension.js.map
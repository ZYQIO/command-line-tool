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
const ollamaClient_1 = require("./ollamaClient");
function activate(context) {
    // 使用 console.log 确保能看到日志（在开发者工具中）
    console.log('[Local DeepSeek Coder] 扩展激活函数被调用');
    console.error('[Local DeepSeek Coder] 这是错误日志测试 - 如果看到这条说明扩展已激活');
    const output = vscode.window.createOutputChannel('Local DeepSeek Coder');
    context.subscriptions.push(output);
    // 立即显示输出通道
    output.show(true);
    output.appendLine('[激活] Local DeepSeek Coder 扩展已激活');
    output.appendLine(`[激活] VS Code 版本: ${vscode.version}`);
    output.appendLine(`[激活] 工作区: ${vscode.workspace.workspaceFolders?.map(f => f.uri.fsPath).join(', ') || '无'}`);
    // 检查 inline suggest 设置
    const inlineSuggestEnabled = vscode.workspace.getConfiguration('editor').get('inlineSuggest.enabled', true);
    output.appendLine(`[设置检查] editor.inlineSuggest.enabled = ${inlineSuggestEnabled}`);
    if (!inlineSuggestEnabled) {
        output.appendLine('[警告] inline suggest 功能未启用！请在设置中启用 editor.inlineSuggest.enabled');
        vscode.window.showWarningMessage('Local DeepSeek Coder: 请启用 editor.inlineSuggest.enabled 设置');
    }
    output.appendLine('[激活] 如果看到这条消息，说明扩展已成功激活！');
    // 提取补全逻辑到共享函数，供 inline 和命令式补全复用
    async function generateCompletion(document, position, cancellationToken) {
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
        const model = cfg.get('model', 'deepseek-coder:6.7b-instruct');
        const maxTokens = cfg.get('maxTokens', 160);
        const timeoutMs = cfg.get('timeoutMs', 15000);
        const client = new ollamaClient_1.OllamaClient(endpoint);
        // 只取光标前最多 50 行，光标后最多 10 行
        const startLine = Math.max(0, position.line - 50);
        const endLine = Math.min(document.lineCount - 1, position.line + 10);
        const beforeRange = new vscode.Range(new vscode.Position(startLine, 0), position);
        const afterRange = new vscode.Range(position, new vscode.Position(endLine, document.lineAt(endLine).text.length));
        const prefix = document.getText(beforeRange);
        const suffix = document.getText(afterRange);
        const language = document.languageId;
        const isFrontendTsLike = language === 'typescript' ||
            language === 'typescriptreact' ||
            language === 'javascript' ||
            language === 'javascriptreact' ||
            language === 'vue';
        const languageHint = isFrontendTsLike ? 'TypeScript/Vue frontend' : language;
        const promptLines = [
            'You are a TypeScript/Vue CODE COMPLETION engine.',
            'Output ONLY code tokens to insert at the cursor.',
            'Hard rules:',
            '1) Code only, no explanation.',
            '2) No markdown, no comments.',
            '3) Keep it short and syntactically correct.',
            '',
            `Language: ${languageHint}`,
            'User code before cursor:',
            prefix.slice(-400),
            '',
            'User code after cursor:',
            suffix.slice(0, 120),
            '',
            'Completion (code only):'
        ];
        const prompt = promptLines.join('\n');
        try {
            const text = await client.generateText({
                request: {
                    model,
                    prompt,
                    options: {
                        num_predict: Math.min(maxTokens, 160),
                        temperature: 0.1,
                        top_p: 0.9,
                        stop: ['\n\n']
                    }
                },
                timeoutMs,
                cancellationToken
            });
            // 后处理：过滤掉解释性文本，只保留代码
            let insertText = text.replace(/\r\n/g, '\n').trim();
            const codeBlockMatch = insertText.match(/```(?:typescript|javascript|ts|js)?\s*\n([\s\S]*?)```/);
            if (codeBlockMatch) {
                insertText = codeBlockMatch[1].trim();
            }
            insertText = insertText
                .replace(/^Sure[, ]+here is[^\n]*\n?/i, '')
                .replace(/^Here is[^\n]*\n?/i, '')
                .replace(/^The (code|answer|solution) is[^\n]*\n?/i, '')
                .replace(/^You can use[^\n]*\n?/i, '')
                .replace(/^To complete[^\n]*\n?/i, '')
                .trim();
            if (insertText.includes(' is ') || insertText.includes(' means ') || insertText.includes(' method ')) {
                const lines = insertText.split('\n');
                const codeLine = lines.find(line => {
                    const trimmed = line.trim();
                    return trimmed.length > 0 &&
                        !trimmed.startsWith('The ') &&
                        !trimmed.startsWith('This ') &&
                        !trimmed.includes(' is ') &&
                        (trimmed.includes('(') || trimmed.includes('[') || trimmed.includes('=>') || trimmed.endsWith(';'));
                });
                if (codeLine) {
                    insertText = codeLine.trim();
                }
            }
            const lines = insertText.split('\n').filter(l => l.trim().length > 0);
            insertText = lines.slice(0, 3).join('\n').trim();
            if (!insertText.trim() && text.trim().length > 0) {
                const originalLines = text.split('\n').filter(l => l.trim().length > 0);
                const codeLine = originalLines.find(line => {
                    const trimmed = line.trim();
                    return trimmed.length > 0 &&
                        (trimmed.includes('(') || trimmed.includes('[') || trimmed.includes('=>') ||
                            trimmed.includes('.') || trimmed.endsWith(';') || trimmed.endsWith(')'));
                });
                if (codeLine) {
                    insertText = codeLine.trim();
                }
                else if (originalLines.length > 0) {
                    insertText = originalLines[0].trim();
                }
            }
            return insertText.trim() || null;
        }
        catch (e) {
            if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                return null; // 取消操作，静默返回
            }
            throw e;
        }
    }
    // Debounce 机制：避免频繁请求
    let lastRequestTime = 0;
    const DEBOUNCE_MS = 300;
    const provider = {
        async provideInlineCompletionItems(document, position, context, token) {
            // 优化1：如果补全列表已打开，让列表优先，不触发 inline
            if (context.selectedCompletionInfo) {
                output.appendLine('[跳过] 补全列表已打开，让列表优先');
                return;
            }
            // 优化2：只在自动触发时响应（手动触发留给命令式补全）
            if (context.triggerKind !== vscode.InlineCompletionTriggerKind.Automatic) {
                return;
            }
            // 优化3：Debounce - 避免频繁请求
            const now = Date.now();
            if (now - lastRequestTime < DEBOUNCE_MS) {
                return;
            }
            lastRequestTime = now;
            const line = document.lineAt(position.line).text;
            if (!line.trim()) {
                return;
            }
            // 优化4：仅在常见补全位置才触发
            const currentLineText = document.lineAt(position.line).text;
            const textBeforeCursor = currentLineText.slice(0, position.character);
            const lastNonSpaceChar = textBeforeCursor.trimEnd().slice(-1);
            const triggerChars = ['.', '(', '=', ',', ':', '>', '{', '['];
            if (!triggerChars.includes(lastNonSpaceChar)) {
                return;
            }
            output.appendLine(`[inline补全] 文件: ${document.fileName}, 位置: 行 ${position.line + 1}, 列 ${position.character}`);
            try {
                const insertText = await generateCompletion(document, position, token);
                if (!insertText) {
                    return;
                }
                const range = new vscode.Range(position, position);
                const completion = new vscode.InlineCompletionItem(insertText, range);
                return { items: [completion] };
            }
            catch (e) {
                if (e instanceof Error && (e.name === 'AbortError' || e.message.includes('aborted'))) {
                    return; // 取消操作，静默返回
                }
                const msg = e instanceof Error ? e.message : String(e);
                output.appendLine(`[inline补全错误] ${msg}`);
                return;
            }
        }
    };
    const selector = [
        { language: 'javascript', scheme: 'file' },
        { language: 'javascriptreact', scheme: 'file' },
        { language: 'typescript', scheme: 'file' },
        { language: 'typescriptreact', scheme: 'file' }
    ];
    const disposable = vscode.languages.registerInlineCompletionItemProvider(selector, provider);
    context.subscriptions.push(disposable);
    output.appendLine(`[注册] Inline Completion Provider 已注册`);
    output.appendLine(`[注册] 支持的语言: javascript, javascriptreact, typescript, typescriptreact`);
    // 添加测试命令
    output.appendLine(`[注册] 正在注册命令...`);
    const testCommand = vscode.commands.registerCommand('localDeepseekCoder.test', () => {
        output.show();
        output.appendLine('[测试] 扩展已激活，输出通道正常');
        vscode.window.showInformationMessage('Local DeepSeek Coder 扩展已激活！请查看输出面板。');
    });
    context.subscriptions.push(testCommand);
    output.appendLine(`[注册] 命令 'localDeepseekCoder.test' 已注册`);
    // 添加测试命令 - 测试 ollama 连接和模型响应速度
    const testOllamaCommand = vscode.commands.registerCommand('localDeepseekCoder.testOllama', async () => {
        // 使用已有的 output 通道
        output.show();
        output.appendLine('[测试] ===== 命令被调用 =====');
        output.appendLine('[测试] ===== 开始测试 ollama 连接和模型响应速度 =====');
        // 立即显示通知，确认命令被执行
        vscode.window.showInformationMessage('开始测试 ollama...', { modal: false });
        const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
        const endpoint = cfg.get('ollamaEndpoint', 'http://127.0.0.1:11434');
        const model = cfg.get('model', 'deepseek-coder:6.7b');
        const timeoutMs = cfg.get('timeoutMs', 8000);
        output.appendLine(`[测试] Endpoint: ${endpoint}`);
        output.appendLine(`[测试] Model: ${model}`);
        output.appendLine(`[测试] Timeout: ${timeoutMs}ms`);
        const client = new ollamaClient_1.OllamaClient(endpoint);
        // 简单的测试 prompt
        const testPrompt = `你是一个代码补全引擎。只输出代码，不要解释。
语言：TypeScript
光标前：const arr = [1, 2, 3];
const doubled = arr.
光标后：（空）
在光标处继续：`;
        try {
            const startTime = Date.now();
            output.appendLine(`[测试] 开始请求，时间: ${new Date().toISOString()}`);
            const text = await client.generateText({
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
                timeoutMs: timeoutMs * 2, // 测试时给双倍超时时间（约16秒）
                cancellationToken: undefined
            });
            const endTime = Date.now();
            const duration = endTime - startTime;
            output.appendLine(`[测试] ✅ 请求成功！`);
            output.appendLine(`[测试] 响应时间: ${duration}ms (${(duration / 1000).toFixed(2)}秒)`);
            output.appendLine(`[测试] 响应内容: "${text}"`);
            output.appendLine(`[测试] 响应长度: ${text.length} 字符`);
            vscode.window.showInformationMessage(`✅ ollama 测试成功！响应时间: ${duration}ms`, '查看详情').then(selection => {
                if (selection === '查看详情') {
                    output.show();
                }
            });
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            output.appendLine(`[测试] ❌ 请求失败: ${msg}`);
            if (e instanceof Error && e.stack) {
                output.appendLine(`[测试] 堆栈: ${e.stack}`);
            }
            vscode.window.showErrorMessage(`❌ ollama 测试失败: ${msg}`, '查看详情').then(selection => {
                if (selection === '查看详情') {
                    output.show();
                }
            });
        }
        output.appendLine('[测试] ===== 测试结束 =====');
    });
    context.subscriptions.push(testOllamaCommand);
    output.appendLine(`[注册] 命令 'localDeepseekCoder.testOllama' 已注册`);
    // 添加命令式补全命令：强制应用 DeepSeek 补全（不依赖 inline 显示）
    const applyCompletionCommand = vscode.commands.registerCommand('localDeepseekCoder.applyCompletion', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('请先打开一个文件');
            return;
        }
        const document = editor.document;
        const position = editor.selection.active;
        // 检查语言
        const language = document.languageId;
        if (!['javascript', 'javascriptreact', 'typescript', 'typescriptreact'].includes(language)) {
            vscode.window.showWarningMessage('当前文件类型不支持补全');
            return;
        }
        output.appendLine(`[命令补全] 开始应用补全，位置: 行 ${position.line + 1}, 列 ${position.character}`);
        // 显示进度提示
        const progressOptions = {
            location: vscode.ProgressLocation.Notification,
            title: 'DeepSeek 正在生成补全...',
            cancellable: true
        };
        await vscode.window.withProgress(progressOptions, async (progress, cancellationToken) => {
            try {
                progress.report({ increment: 0, message: '正在请求模型...' });
                const insertText = await generateCompletion(document, position, cancellationToken);
                if (cancellationToken.isCancellationRequested) {
                    return;
                }
                if (!insertText) {
                    vscode.window.showWarningMessage('未能生成补全内容');
                    return;
                }
                progress.report({ increment: 50, message: '正在应用补全...' });
                // 直接插入补全内容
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
    output.appendLine(`[注册] 命令 'localDeepseekCoder.applyCompletion' 已注册`);
}
function deactivate() {
    // no-op
}
//# sourceMappingURL=extension.js.map
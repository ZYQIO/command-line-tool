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
exports.ContextBuilder = void 0;
const vscode = __importStar(require("vscode"));
/**
 * 上下文构建器：负责收集和组装补全所需的上下文信息
 */
class ContextBuilder {
    constructor() {
        this.editHistory = [];
        this.maxEditHistory = 10;
        // 监听文档变更，记录编辑历史
        this.changeListener = vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.contentChanges.length > 0) {
                const change = e.contentChanges[0];
                const edit = {
                    file: e.document.fileName,
                    position: change.range.start,
                    text: change.text,
                    timestamp: Date.now()
                };
                this.editHistory.unshift(edit);
                // 只保留最近的编辑历史
                if (this.editHistory.length > this.maxEditHistory) {
                    this.editHistory = this.editHistory.slice(0, this.maxEditHistory);
                }
            }
        });
    }
    /**
     * 构建完整的上下文
     */
    async buildContext(document, position, options = {}) {
        const { maxPrefixLines = 50, maxSuffixLines = 10, maxPrefixChars = 400, maxSuffixChars = 120, includeRecentEdits = false, includeSemanticContext = false, semanticTopK = 3 } = options;
        // 收集当前窗口上下文
        const startLine = Math.max(0, position.line - maxPrefixLines);
        const endLine = Math.min(document.lineCount - 1, position.line + maxSuffixLines);
        const beforeRange = new vscode.Range(new vscode.Position(startLine, 0), position);
        const afterRange = new vscode.Range(position, new vscode.Position(endLine, document.lineAt(endLine).text.length));
        let prefix = document.getText(beforeRange);
        let suffix = document.getText(afterRange);
        // 截断到字符限制
        prefix = prefix.slice(-maxPrefixChars);
        suffix = suffix.slice(0, maxSuffixChars);
        // 语言识别
        const language = document.languageId;
        const isFrontendTsLike = language === 'typescript' ||
            language === 'typescriptreact' ||
            language === 'javascript' ||
            language === 'javascriptreact' ||
            language === 'vue';
        const languageHint = isFrontendTsLike ? 'TypeScript/Vue frontend' : language;
        // 收集最近编辑历史
        const recentEdits = includeRecentEdits
            ? this.getRecentEdits(document.fileName, position)
            : [];
        // 收集语义上下文（如果启用索引）
        const semanticSnippets = includeSemanticContext
            ? await this.collectSemanticContext(prefix, language, semanticTopK)
            : [];
        // 构建提示
        const prompt = this.buildPrompt({
            prefix,
            suffix,
            languageHint,
            recentEdits,
            semanticSnippets
        });
        return {
            prefix,
            suffix,
            language,
            languageHint,
            recentEdits,
            semanticSnippets,
            prompt
        };
    }
    /**
     * 获取最近的编辑历史
     */
    getRecentEdits(currentFile, currentPosition) {
        // 返回最近5分钟内、同一文件或相关文件的编辑
        const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
        return this.editHistory
            .filter(edit => edit.timestamp > fiveMinutesAgo)
            .filter(edit => {
            // 排除当前位置附近的编辑（避免重复）
            if (edit.file === currentFile) {
                const distance = Math.abs(edit.position.line - currentPosition.line);
                return distance > 5;
            }
            return true;
        })
            .slice(0, 5);
    }
    /**
     * 设置索引器（用于 RAG 检索）
     */
    setIndexer(indexer) {
        this.indexer = indexer;
    }
    /**
     * 收集语义上下文（需要索引器支持）
     */
    async collectSemanticContext(query, language, topK) {
        if (!this.indexer) {
            return [];
        }
        try {
            const results = await this.indexer.search(query, topK);
            return results.map(result => ({
                file: result.chunk.file,
                content: result.chunk.content,
                startLine: result.chunk.startLine,
                endLine: result.chunk.endLine,
                score: result.score
            }));
        }
        catch (error) {
            console.error(`语义检索失败: ${error}`);
            return [];
        }
    }
    /**
     * 构建补全提示
     */
    buildPrompt(params) {
        const { prefix, suffix, languageHint, recentEdits, semanticSnippets } = params;
        const promptLines = [
            'You are a TypeScript/Vue CODE COMPLETION engine.',
            'Output ONLY code tokens to insert at the cursor.',
            'Hard rules:',
            '1) Code only, no explanation.',
            '2) No markdown, no comments.',
            '3) Keep it short and syntactically correct.',
            '',
            `Language: ${languageHint}`
        ];
        // 添加语义上下文（如果存在）
        if (semanticSnippets.length > 0) {
            promptLines.push('', 'Relevant code from project:');
            for (const snippet of semanticSnippets.slice(0, 3)) {
                promptLines.push(`// From ${snippet.file}:${snippet.startLine}`);
                promptLines.push(snippet.content.slice(0, 200));
            }
            promptLines.push('');
        }
        // 添加最近编辑（如果存在）
        if (recentEdits.length > 0) {
            promptLines.push('', 'Recent edits (for context):');
            for (const edit of recentEdits.slice(0, 3)) {
                const fileName = edit.file.split(/[/\\]/).pop() || edit.file;
                promptLines.push(`// ${fileName}:${edit.position.line + 1} - "${edit.text.slice(0, 50)}"`);
            }
            promptLines.push('');
        }
        promptLines.push('User code before cursor:', prefix, '', 'User code after cursor:', suffix, '', 'Completion (code only):');
        return promptLines.join('\n');
    }
    /**
     * 判定当前场景（代码/注释/字符串）
     */
    detectContext(document, position) {
        const line = document.lineAt(position.line).text;
        const textBeforeCursor = line.slice(0, position.character);
        // 检查是否在注释中
        if (textBeforeCursor.includes('//') || textBeforeCursor.match(/\/\*/)) {
            return 'comment';
        }
        // 检查是否在字符串中
        const countUnescaped = (text, quote) => {
            const regex = new RegExp(`(?<!\\\\)${quote}`, 'g');
            return (text.match(regex) || []).length;
        };
        const singleQuotes = countUnescaped(textBeforeCursor, '\'');
        const doubleQuotes = countUnescaped(textBeforeCursor, '"');
        const backticks = countUnescaped(textBeforeCursor, '`');
        // 奇数个未闭合引号视为在字符串中
        if (singleQuotes % 2 === 1 || doubleQuotes % 2 === 1 || backticks % 2 === 1) {
            return 'string';
        }
        return 'code';
    }
    /**
     * 清除编辑历史
     */
    clearEditHistory() {
        this.editHistory = [];
    }
    dispose() {
        this.changeListener?.dispose();
    }
}
exports.ContextBuilder = ContextBuilder;
//# sourceMappingURL=contextBuilder.js.map
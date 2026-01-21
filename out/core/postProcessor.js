"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PostProcessor = void 0;
/**
 * 补全后处理器（Core 版本）：不依赖 VS Code，仅处理字符串
 */
class PostProcessor {
    /**
     * 处理补全文本
     */
    process(text, prefix, options = {}) {
        const { maxLines = 3, fixIndentation = true, fixBrackets = true, removeDuplicates = true } = options;
        let processed = text;
        // 1. 移除 Markdown 代码块
        processed = this.removeMarkdownCodeBlocks(processed);
        // 2. 移除解释性文本
        processed = this.removeExplanatoryText(processed);
        // 3. 移除重复前缀
        if (removeDuplicates) {
            processed = this.removeDuplicatePrefix(processed, prefix);
        }
        // 4. 修正缩进
        if (fixIndentation) {
            processed = this.fixIndentation(processed, prefix);
        }
        // 5. 修正括号平衡
        if (fixBrackets) {
            processed = this.fixBracketBalance(processed);
        }
        // 6. 限制行数
        processed = this.limitLines(processed, maxLines);
        return processed.trim();
    }
    /**
     * 移除 Markdown 代码块标记
     */
    removeMarkdownCodeBlocks(text) {
        const codeBlockMatch = text.match(/```(?:typescript|javascript|ts|js|vue)?\s*\n([\s\S]*?)```/);
        if (codeBlockMatch) {
            return codeBlockMatch[1].trim();
        }
        return text;
    }
    /**
     * 移除解释性文本
     */
    removeExplanatoryText(text) {
        return text
            .replace(/^Sure[, ]+here is[^\n]*\n?/i, '')
            .replace(/^Here is[^\n]*\n?/i, '')
            .replace(/^The (code|answer|solution) is[^\n]*\n?/i, '')
            .replace(/^You can use[^\n]*\n?/i, '')
            .replace(/^To complete[^\n]*\n?/i, '')
            .replace(/^This (code|function|method)[^\n]*\n?/i, '')
            .trim();
    }
    /**
     * 移除与前缀重复的内容
     */
    removeDuplicatePrefix(text, prefix) {
        if (!prefix.trim())
            return text;
        const prefixLines = prefix.split('\n').filter(l => l.trim());
        if (prefixLines.length === 0)
            return text;
        const lastPrefixLine = prefixLines[prefixLines.length - 1].trim();
        const textLines = text.split('\n');
        // 如果第一行与最后一行前缀相同，移除它
        if (textLines.length > 0 && textLines[0].trim() === lastPrefixLine) {
            return textLines.slice(1).join('\n');
        }
        return text;
    }
    /**
     * 修正缩进
     */
    fixIndentation(text, prefix) {
        if (!prefix.trim())
            return text;
        // 获取前缀最后一行的缩进
        const prefixLines = prefix.split('\n').filter(l => l.trim());
        if (prefixLines.length === 0)
            return text;
        const lastPrefixLine = prefixLines[prefixLines.length - 1];
        const baseIndent = lastPrefixLine.match(/^(\s*)/)?.[1] || '';
        // 获取文本第一行的缩进
        const textLines = text.split('\n');
        if (textLines.length === 0)
            return text;
        const firstLine = textLines[0];
        const firstLineIndent = firstLine.match(/^(\s*)/)?.[1] || '';
        // 如果第一行没有缩进，但前缀最后一行有缩进，可能需要添加缩进
        // 这里采用保守策略：只修正明显的缩进错误
        if (firstLineIndent.length === 0 && baseIndent.length > 0) {
            // 检查第一行是否应该缩进（例如，如果前缀以 { 或 ( 结尾）
            const lastChar = lastPrefixLine.trim().slice(-1);
            if (lastChar === '{' || lastChar === '(' || lastChar === '[') {
                // 保持原样，让代码自然缩进
                return text;
            }
        }
        return text;
    }
    /**
     * 修正括号平衡
     */
    fixBracketBalance(text) {
        const lines = text.split('\n');
        let openBraces = 0;
        let openParens = 0;
        let openBrackets = 0;
        for (const line of lines) {
            for (const char of line) {
                if (char === '{')
                    openBraces++;
                if (char === '}')
                    openBraces--;
                if (char === '(')
                    openParens++;
                if (char === ')')
                    openParens--;
                if (char === '[')
                    openBrackets++;
                if (char === ']')
                    openBrackets--;
            }
        }
        // 如果括号不平衡，尝试添加缺失的闭合括号
        let fixed = text;
        if (openBraces > 0) {
            fixed += '\n' + '}'.repeat(openBraces);
        }
        if (openParens > 0) {
            fixed += ')'.repeat(openParens);
        }
        if (openBrackets > 0) {
            fixed += ']'.repeat(openBrackets);
        }
        // 如果添加了太多闭合括号，可能表示补全被截断
        // 在这种情况下，返回原始文本的前几行
        if (openBraces > 2 || openParens > 2 || openBrackets > 2) {
            return lines.slice(0, Math.min(3, lines.length)).join('\n');
        }
        return fixed;
    }
    /**
     * 限制行数
     */
    limitLines(text, maxLines) {
        const lines = text.split('\n').filter(l => l.trim().length > 0);
        return lines.slice(0, maxLines).join('\n');
    }
    /**
     * 评估补全质量
     * @returns 质量分数 0-1，以及是否需要重试
     */
    evaluateQuality(text, prefix) {
        if (!text.trim()) {
            return { score: 0, shouldRetry: true };
        }
        let score = 1.0;
        // 检查是否太短
        if (text.trim().length < 5) {
            score -= 0.3;
        }
        // 检查是否包含解释性文本
        const hasExplanation = /^(Sure|Here|The|You|To|This)/i.test(text.trim());
        if (hasExplanation) {
            score -= 0.2;
        }
        // 检查括号平衡
        const openBraces = (text.match(/{/g) || []).length;
        const closeBraces = (text.match(/}/g) || []).length;
        const braceDiff = Math.abs(openBraces - closeBraces);
        if (braceDiff > 2) {
            score -= 0.2;
        }
        // 检查是否包含代码特征
        const hasCodeFeatures = /[(){}[\];,=]/.test(text);
        if (!hasCodeFeatures && text.length > 10) {
            score -= 0.2;
        }
        const shouldRetry = score < 0.5 && text.trim().length < 20;
        return { score: Math.max(0, score), shouldRetry };
    }
}
exports.PostProcessor = PostProcessor;
//# sourceMappingURL=postProcessor.js.map
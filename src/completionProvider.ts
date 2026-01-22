import * as vscode from 'vscode';
import { CompletionEngine } from './core/completionEngine';
import { ContextBuilderCore } from './core/contextBuilderCore';
import { PostProcessor } from './core/postProcessor';
import { OllamaClientCore } from './core/ollamaClientCore';
import type { CompletionConfig, DocumentSnapshot, CursorPosition } from './core/types';

/**
 * 补全提供者：封装补全逻辑
 */
export class CompletionProvider {
  private lastRequestTime = 0;
  private readonly DEBOUNCE_MS = 0;

  constructor(
    private engine: CompletionEngine,
    private contextBuilderCore: ContextBuilderCore,
    private clientCore: OllamaClientCore,
    private postProcessor: PostProcessor,
    private outputChannel: vscode.OutputChannel
  ) {}

  /**
   * 生成补全
   */
  async generateCompletion(
    document: vscode.TextDocument,
    position: vscode.Position,
    options: {
      useStreaming?: boolean;
      includeRecentEdits?: boolean;
      includeSemanticContext?: boolean;
      cancellationToken?: vscode.CancellationToken;
    } = {}
  ): Promise<string | null> {
    try {
      const cfg = vscode.workspace.getConfiguration('localDeepseekCoder');
      const model = cfg.get<string>('model', 'deepseek-coder:6.7b-instruct');
      const endpoint = cfg.get<string>('ollamaEndpoint', 'http://127.0.0.1:11434');
      const maxTokens = cfg.get<number>('maxTokens', 160);
      const timeoutMs = cfg.get<number>('timeoutMs', 15000);
      const maxConcurrent = cfg.get<number>('maxConcurrent', 1);
      const enableIndex = cfg.get<boolean>('enableIndex', false);
      const indexCandidateLimit = cfg.get<number>('indexCandidateLimit', 2000);
      const indexPrefixLength = cfg.get<number>('indexPrefixLength', 8);
      const maxIndexFileSizeKB = cfg.get<number>('maxIndexFileSizeKB', 500);

      const config: CompletionConfig = {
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

      const snapshot: DocumentSnapshot = {
        uri: document.uri.toString(),
        languageId: document.languageId,
        text: document.getText()
      };

      const cursor: CursorPosition = {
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
    } catch (e) {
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
  shouldTrigger(document: vscode.TextDocument, position: vscode.Position): boolean {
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

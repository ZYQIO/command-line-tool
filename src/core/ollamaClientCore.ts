export type CoreCancellationToken = {
  readonly isCancellationRequested: boolean;
  onCancellationRequested?(listener: () => void): { dispose(): void };
};

export type OllamaGenerateRequest = {
  model: string;
  prompt: string;
  stream?: boolean;
  options?: {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    num_predict?: number;
    stop?: string[];
  };
};

export type OllamaGenerateResponse = {
  response: string;
  done: boolean;
};

export type OllamaStreamChunk = {
  response: string;
  done: boolean;
};

export type OllamaEmbedRequest = {
  model: string;
  prompt: string;
};

export type OllamaEmbedResponse = {
  embedding: number[];
};

/**
 * 简单请求队列，用于限制并发
 */
class RequestQueue {
  private queue: Array<() => Promise<any>> = [];
  private running = 0;
  private maxConcurrent: number;

  constructor(maxConcurrent: number = 1) {
    this.maxConcurrent = maxConcurrent;
  }

  async enqueue<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const result = await task();
          resolve(result);
        } catch (error) {
          reject(error);
        }
      });
      this.process();
    });
  }

  private async process() {
    if (this.running >= this.maxConcurrent || this.queue.length === 0) {
      return;
    }

    this.running++;
    const task = this.queue.shift();
    if (task) {
      try {
        await task();
      } finally {
        this.running--;
        this.process();
      }
    }
  }

  setMaxConcurrent(max: number) {
    this.maxConcurrent = max;
  }
}

/**
 * Ollama 客户端（Core 版本）：不依赖 VS Code，仅依赖 fetch 和 AbortController
 */
export class OllamaClientCore {
  private requestQueue: RequestQueue;

  constructor(
    private readonly endpoint: string,
    maxConcurrent: number = 1
  ) {
    this.requestQueue = new RequestQueue(maxConcurrent);
  }

  /**
   * 设置最大并发请求数
   */
  setMaxConcurrent(max: number) {
    this.requestQueue.setMaxConcurrent(max);
  }

  /**
   * 非流式文本生成
   */
  async generateText(params: {
    request: OllamaGenerateRequest;
    timeoutMs: number;
    cancellationToken?: CoreCancellationToken;
  }): Promise<string> {
    return this.requestQueue.enqueue(async () => {
      const { request, timeoutMs, cancellationToken } = params;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const sub = cancellationToken?.onCancellationRequested?.(() => controller.abort());
      if (cancellationToken?.isCancellationRequested) {
        controller.abort();
      }

      try {
        const url = new URL('/api/generate', this.endpoint).toString();
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...request, stream: false }),
          signal: controller.signal
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`ollama 请求失败：${res.status} ${res.statusText}${text ? ` - ${text}` : ''}`);
        }

        const json = (await res.json()) as OllamaGenerateResponse;
        return json.response ?? '';
      } finally {
        clearTimeout(timeout);
        sub?.dispose();
      }
    });
  }

  /**
   * 流式文本生成
   */
  async generateTextStream(params: {
    request: OllamaGenerateRequest;
    timeoutMs: number;
    cancellationToken?: CoreCancellationToken;
    onChunk?: (chunk: string, done: boolean) => void;
  }): Promise<string> {
    return this.requestQueue.enqueue(async () => {
      const { request, timeoutMs, cancellationToken, onChunk } = params;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const sub = cancellationToken?.onCancellationRequested?.(() => controller.abort());
      if (cancellationToken?.isCancellationRequested) {
        controller.abort();
      }

      try {
        const url = new URL('/api/generate', this.endpoint).toString();
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...request, stream: true }),
          signal: controller.signal
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`ollama 请求失败：${res.status} ${res.statusText}${text ? ` - ${text}` : ''}`);
        }

        const reader = res.body?.getReader();
        const decoder = new TextDecoder();
        let fullResponse = '';
        let buffer = '';

        if (!reader) {
          throw new Error('无法读取响应流');
        }

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || ''; // 保留最后一个不完整的行

          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed === '') continue;
            const payload = trimmed.startsWith('data:') ? trimmed.slice('data:'.length).trim() : trimmed;
            if (payload === '[DONE]') {
              onChunk?.('', true);
              return fullResponse;
            }
            try {
              const json = JSON.parse(payload) as OllamaStreamChunk;
              if (json.response) {
                fullResponse += json.response;
                onChunk?.(json.response, json.done || false);
              }
              if (json.done) {
                return fullResponse;
              }
            } catch {
              // 忽略解析错误，继续处理下一行
            }
          }
        }

        // 处理剩余的 buffer
        if (buffer.trim()) {
          try {
            const payload = buffer.trim().startsWith('data:')
              ? buffer.trim().slice('data:'.length).trim()
              : buffer.trim();
            if (payload === '[DONE]') {
              onChunk?.('', true);
            } else {
              const json = JSON.parse(payload) as OllamaStreamChunk;
              if (json.response) {
                fullResponse += json.response;
                onChunk?.(json.response, json.done || false);
              }
            }
          } catch {
            // 忽略解析错误
          }
        }

        return fullResponse;
      } finally {
        clearTimeout(timeout);
        sub?.dispose();
      }
    });
  }

  /**
   * 生成文本嵌入向量
   */
  async generateEmbedding(params: {
    request: OllamaEmbedRequest;
    timeoutMs: number;
    cancellationToken?: CoreCancellationToken;
  }): Promise<number[]> {
    return this.requestQueue.enqueue(async () => {
      const { request, timeoutMs, cancellationToken } = params;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const sub = cancellationToken?.onCancellationRequested?.(() => controller.abort());
      if (cancellationToken?.isCancellationRequested) {
        controller.abort();
      }

      try {
        const url = new URL('/api/embed', this.endpoint).toString();
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal: controller.signal
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`ollama embed 请求失败：${res.status} ${res.statusText}${text ? ` - ${text}` : ''}`);
        }

        const json = (await res.json()) as OllamaEmbedResponse;
        return json.embedding ?? [];
      } finally {
        clearTimeout(timeout);
        sub?.dispose();
      }
    });
  }
}


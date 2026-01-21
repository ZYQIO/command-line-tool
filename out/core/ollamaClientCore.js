"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OllamaClientCore = void 0;
/**
 * 简单请求队列，用于限制并发
 */
class RequestQueue {
    constructor(maxConcurrent = 1) {
        this.queue = [];
        this.running = 0;
        this.maxConcurrent = maxConcurrent;
    }
    async enqueue(task) {
        return new Promise((resolve, reject) => {
            this.queue.push(async () => {
                try {
                    const result = await task();
                    resolve(result);
                }
                catch (error) {
                    reject(error);
                }
            });
            this.process();
        });
    }
    async process() {
        if (this.running >= this.maxConcurrent || this.queue.length === 0) {
            return;
        }
        this.running++;
        const task = this.queue.shift();
        if (task) {
            try {
                await task();
            }
            finally {
                this.running--;
                this.process();
            }
        }
    }
    setMaxConcurrent(max) {
        this.maxConcurrent = max;
    }
}
/**
 * Ollama 客户端（Core 版本）：不依赖 VS Code，仅依赖 fetch 和 AbortController
 */
class OllamaClientCore {
    constructor(endpoint, maxConcurrent = 1) {
        this.endpoint = endpoint;
        this.requestQueue = new RequestQueue(maxConcurrent);
    }
    /**
     * 设置最大并发请求数
     */
    setMaxConcurrent(max) {
        this.requestQueue.setMaxConcurrent(max);
    }
    /**
     * 非流式文本生成
     */
    async generateText(params) {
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
                const json = (await res.json());
                return json.response ?? '';
            }
            finally {
                clearTimeout(timeout);
                sub?.dispose();
            }
        });
    }
    /**
     * 流式文本生成
     */
    async generateTextStream(params) {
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
                    if (done)
                        break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || ''; // 保留最后一个不完整的行
                    for (const line of lines) {
                        const trimmed = line.trim();
                        if (trimmed === '')
                            continue;
                        const payload = trimmed.startsWith('data:') ? trimmed.slice('data:'.length).trim() : trimmed;
                        if (payload === '[DONE]') {
                            onChunk?.('', true);
                            return fullResponse;
                        }
                        try {
                            const json = JSON.parse(payload);
                            if (json.response) {
                                fullResponse += json.response;
                                onChunk?.(json.response, json.done || false);
                            }
                            if (json.done) {
                                return fullResponse;
                            }
                        }
                        catch {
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
                        }
                        else {
                            const json = JSON.parse(payload);
                            if (json.response) {
                                fullResponse += json.response;
                                onChunk?.(json.response, json.done || false);
                            }
                        }
                    }
                    catch {
                        // 忽略解析错误
                    }
                }
                return fullResponse;
            }
            finally {
                clearTimeout(timeout);
                sub?.dispose();
            }
        });
    }
    /**
     * 生成文本嵌入向量
     */
    async generateEmbedding(params) {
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
                const json = (await res.json());
                return json.embedding ?? [];
            }
            finally {
                clearTimeout(timeout);
                sub?.dispose();
            }
        });
    }
}
exports.OllamaClientCore = OllamaClientCore;
//# sourceMappingURL=ollamaClientCore.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OllamaClient = void 0;
class OllamaClient {
    constructor(endpoint) {
        this.endpoint = endpoint;
    }
    async generateText(params) {
        const { request, timeoutMs, cancellationToken } = params;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        const sub = cancellationToken?.onCancellationRequested(() => controller.abort());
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
    }
}
exports.OllamaClient = OllamaClient;
//# sourceMappingURL=ollamaClient.js.map
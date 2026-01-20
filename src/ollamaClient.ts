import type * as vscode from 'vscode';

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

export class OllamaClient {
  constructor(private readonly endpoint: string) {}

  async generateText(params: {
    request: OllamaGenerateRequest;
    timeoutMs: number;
    cancellationToken?: vscode.CancellationToken;
  }): Promise<string> {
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

      const json = (await res.json()) as OllamaGenerateResponse;
      return json.response ?? '';
    } finally {
      clearTimeout(timeout);
      sub?.dispose();
    }
  }
}


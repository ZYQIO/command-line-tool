"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HttpWebSearchService = exports.DuckDuckGoWebSearchService = void 0;
/**
 * DuckDuckGo 联网搜索服务实现
 * 使用 DuckDuckGo Instant Answer API 和 HTML 搜索
 */
class DuckDuckGoWebSearchService {
    constructor() {
        this.baseUrl = 'https://html.duckduckgo.com/html/';
        this.instantAnswerUrl = 'https://api.duckduckgo.com/';
        this.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    }
    async search(query, topK, timeoutMs = 5000) {
        try {
            // 使用 Promise.race 实现超时控制
            const searchPromise = this.performSearch(query, topK);
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error('Web search timeout')), timeoutMs);
            });
            return await Promise.race([searchPromise, timeoutPromise]);
        }
        catch (error) {
            // 超时或网络错误时返回空结果，不阻塞补全流程
            console.warn('[WebSearch] Search failed:', error);
            return [];
        }
    }
    async performSearch(query, topK) {
        const results = [];
        // 1. 先尝试 Instant Answer API（更快，但结果有限）
        try {
            const instantResults = await this.searchInstantAnswer(query);
            results.push(...instantResults);
        }
        catch (error) {
            // Instant Answer 失败不影响后续搜索
            console.debug('[WebSearch] Instant Answer failed:', error);
        }
        // 2. 如果结果不足，使用 HTML 搜索
        if (results.length < topK) {
            try {
                const htmlResults = await this.searchHtml(query, topK - results.length);
                results.push(...htmlResults);
            }
            catch (error) {
                console.debug('[WebSearch] HTML search failed:', error);
            }
        }
        return results.slice(0, topK);
    }
    /**
     * 使用 DuckDuckGo Instant Answer API
     */
    async searchInstantAnswer(query) {
        const url = `${this.instantAnswerUrl}?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent': this.userAgent
                }
            });
            if (!response.ok) {
                return [];
            }
            const data = await response.json();
            const results = [];
            // 提取 AbstractText
            if (data.AbstractText) {
                results.push({
                    title: data.Heading || data.AbstractText.slice(0, 50),
                    url: data.AbstractURL || '',
                    snippet: data.AbstractText
                });
            }
            // 提取 RelatedTopics
            if (Array.isArray(data.RelatedTopics)) {
                for (const topic of data.RelatedTopics.slice(0, 3)) {
                    if (topic.Text && topic.FirstURL) {
                        results.push({
                            title: topic.Text.slice(0, 100),
                            url: topic.FirstURL,
                            snippet: topic.Text
                        });
                    }
                }
            }
            return results;
        }
        catch (error) {
            return [];
        }
    }
    /**
     * 使用 DuckDuckGo HTML 搜索（需要解析 HTML）
     * 注意：由于 DuckDuckGo 的反爬虫机制，这个方法可能不稳定
     * 建议使用第三方服务或 Skill
     */
    async searchHtml(query, maxResults) {
        const url = `${this.baseUrl}?q=${encodeURIComponent(query)}`;
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent': this.userAgent,
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                }
            });
            if (!response.ok) {
                return [];
            }
            const html = await response.text();
            return this.parseHtmlResults(html, maxResults);
        }
        catch (error) {
            return [];
        }
    }
    /**
     * 解析 HTML 搜索结果
     */
    parseHtmlResults(html, maxResults) {
        const results = [];
        // 简单的正则解析（实际应该使用 HTML 解析器）
        // DuckDuckGo 的 HTML 结构可能会变化，这里提供基础实现
        const resultRegex = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g;
        const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([^<]*)<\/a>/g;
        let match;
        const titles = [];
        while ((match = resultRegex.exec(html)) !== null && titles.length < maxResults) {
            titles.push({
                url: match[1],
                title: match[2].trim()
            });
        }
        let snippetMatch;
        let snippetIndex = 0;
        while ((snippetMatch = snippetRegex.exec(html)) !== null && snippetIndex < titles.length) {
            if (titles[snippetIndex]) {
                results.push({
                    title: titles[snippetIndex].title,
                    url: titles[snippetIndex].url,
                    snippet: snippetMatch[1].trim()
                });
                snippetIndex++;
            }
        }
        return results;
    }
}
exports.DuckDuckGoWebSearchService = DuckDuckGoWebSearchService;
/**
 * 基于 HTTP 服务的联网搜索实现（用于集成 Skill 或其他服务）
 */
class HttpWebSearchService {
    constructor(endpoint, apiKey) {
        this.endpoint = endpoint;
        this.apiKey = apiKey;
    }
    async search(query, topK, timeoutMs = 5000) {
        try {
            const url = new URL(this.endpoint);
            url.searchParams.set('q', query);
            url.searchParams.set('topk', topK.toString());
            const headers = {
                'Content-Type': 'application/json',
                'User-Agent': 'Local-DeepSeek-Coder/1.0'
            };
            if (this.apiKey) {
                headers['Authorization'] = `Bearer ${this.apiKey}`;
            }
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await fetch(url.toString(), {
                    method: 'GET',
                    headers,
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }
                const data = await response.json();
                // 支持多种响应格式
                if (Array.isArray(data)) {
                    return data.map((item) => ({
                        title: item.title || item.heading || '',
                        url: item.url || item.link || '',
                        snippet: item.snippet || item.text || item.content || '',
                        content: item.content
                    }));
                }
                else if (data.results && Array.isArray(data.results)) {
                    return data.results.map((item) => ({
                        title: item.title || item.heading || '',
                        url: item.url || item.link || '',
                        snippet: item.snippet || item.text || item.content || '',
                        content: item.content
                    }));
                }
                return [];
            }
            catch (error) {
                clearTimeout(timeoutId);
                if (error.name === 'AbortError') {
                    throw new Error('Web search timeout');
                }
                throw error;
            }
        }
        catch (error) {
            console.warn('[WebSearch] HTTP search failed:', error);
            return [];
        }
    }
}
exports.HttpWebSearchService = HttpWebSearchService;
//# sourceMappingURL=webSearchService.js.map
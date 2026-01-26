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
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const readline = __importStar(require("readline"));
const ollamaClientCore_1 = require("./core/ollamaClientCore");
const contextBuilderCore_1 = require("./core/contextBuilderCore");
const postProcessor_1 = require("./core/postProcessor");
const completionEngine_1 = require("./core/completionEngine");
const embeddingServiceCore_1 = require("./core/indexer/embeddingServiceCore");
const indexerCore_1 = require("./core/indexer/indexerCore");
const webSearchService_1 = require("./core/webSearchService");
function parseArgs(argv) {
    // 返回类型明确为 string | null，避免类型推断问题
    const rest = argv.slice(2);
    const cmd = rest[0] && !rest[0].startsWith('-') ? rest[0] : null;
    const tokens = cmd ? rest.slice(1) : rest;
    const args = {};
    const positionals = [];
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (!t.startsWith('-')) {
            positionals.push(t);
            continue;
        }
        const key = t.replace(/^--?/, '');
        const next = tokens[i + 1];
        if (!next || next.startsWith('-')) {
            args[key] = true;
        }
        else {
            args[key] = next;
            i++;
        }
    }
    return { cmd, args, positionals };
}
function usage() {
    return [
        'ai-local (Core/CLI)',
        '',
        'Commands:',
        '  complete --file <path> --line <n> --col <n> [--endpoint <url>] [--model <name>] [--maxTokens <n>] [--timeoutMs <n>] [--web] [--webSearchEndpoint <url>] [--webSearchApiKey <key>]',
        '  index --root <dir> [--endpoint <url>] [--embedModel <name>]',
        '  reindex --root <dir> [--endpoint <url>] [--embedModel <name>]',
        '  search "<query>" --root <dir> [--topk <n>] [--endpoint <url>] [--embedModel <name>]',
        '  web-search "<query>" [--endpoint <url>] [--apiKey <key>] [--topk <n>] [--timeoutMs <n>]',
        '  chat --root <dir> [--endpoint <url>] [--model <name>] [--embedModel <name>] [--timeoutMs <n>] [--embedTimeoutMs <n>] [--stream] [--topk <n>] [--maxSnippetChars <n>] [--historyTurns <n>] [--webSearchEndpoint <url>] [--webSearchApiKey <key>]',
        '',
        'Examples:',
        '  ai-local complete --file src/extension.ts --line 10 --col 5',
        '  ai-local complete --file src/extension.ts --line 10 --col 5 --web',
        '  ai-local index --root .',
        '  ai-local search "how do we build index" --root . --topk 5',
        '  ai-local web-search "TypeScript async await best practices" --topk 5',
        '  ai-local chat --root .',
        '  ai-local chat --root . (然后在对话中输入: @web TypeScript async await best practices)'
    ].join('\n');
}
function getNumber(args, key, fallback) {
    const v = args[key];
    if (typeof v !== 'string')
        return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}
function getString(args, key, fallback) {
    const v = args[key];
    return typeof v === 'string' && v.length > 0 ? v : fallback;
}
class FsEnumerator {
    constructor(root) {
        this.root = root;
    }
    async getIndexableFiles() {
        const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.vue']);
        const ignoreDirs = new Set(['node_modules', '.git', 'dist', 'out', 'build']);
        const files = [];
        const walk = (dir) => {
            let entries;
            try {
                entries = fs.readdirSync(dir, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const e of entries) {
                const full = path.join(dir, e.name);
                if (e.isDirectory()) {
                    if (e.name.startsWith('.') && e.name !== '.vscode')
                        continue;
                    if (ignoreDirs.has(e.name))
                        continue;
                    walk(full);
                }
                else if (e.isFile()) {
                    if (exts.has(path.extname(e.name))) {
                        files.push(full);
                    }
                }
            }
        };
        walk(this.root);
        return files;
    }
}
async function main() {
    const { cmd, args, positionals } = parseArgs(process.argv);
    if (args.help || args.h) {
        process.stdout.write(usage() + '\n');
        process.exit(0);
    }
    if (!cmd) {
        process.stdout.write(usage() + '\n');
        process.exit(1);
    }
    const endpoint = getString(args, 'endpoint', 'http://127.0.0.1:11434');
    const model = getString(args, 'model', 'deepseek-coder:6.7b-instruct');
    const embedModel = getString(args, 'embedModel', 'nomic-embed-text');
    const embedTimeoutMs = getNumber(args, 'embedTimeoutMs', 30000);
    const stream = Boolean(args.stream);
    const maxSnippetChars = getNumber(args, 'maxSnippetChars', 200); // 减少代码片段长度，提升速度
    const historyTurns = getNumber(args, 'historyTurns', 2); // 减少历史轮数，提升速度
    if (cmd === 'complete') {
        const file = getString(args, 'file', '');
        const line = getNumber(args, 'line', -1);
        const col = getNumber(args, 'col', -1);
        if (!file || line < 0 || col < 0) {
            throw new Error('complete 需要 --file/--line/--col');
        }
        const text = fs.readFileSync(file, 'utf-8');
        const client = new ollamaClientCore_1.OllamaClientCore(endpoint, getNumber(args, 'maxConcurrent', 1));
        const contextBuilder = new contextBuilderCore_1.ContextBuilderCore();
        const postProcessor = new postProcessor_1.PostProcessor();
        const engine = new completionEngine_1.CompletionEngine({
            client,
            contextBuilder,
            postProcessor
        });
        // 检查是否启用联网搜索（通过 --web 参数）
        const enableWebSearch = Boolean(args.web);
        const webSearchEndpoint = getString(args, 'webSearchEndpoint', '');
        const webSearchApiKey = getString(args, 'webSearchApiKey', '');
        const webSearchTopK = getNumber(args, 'webSearchTopK', 3);
        const webSearchTimeoutMs = getNumber(args, 'webSearchTimeoutMs', 5000);
        // 如果启用联网搜索，初始化搜索服务
        if (enableWebSearch) {
            const { DuckDuckGoWebSearchService, HttpWebSearchService } = await Promise.resolve().then(() => __importStar(require('./core/webSearchService')));
            if (webSearchEndpoint) {
                const webSearchService = new HttpWebSearchService(webSearchEndpoint, webSearchApiKey || undefined);
                contextBuilder.setWebSearchService(webSearchService);
                process.stderr.write(`[complete] 启用联网搜索 (HTTP: ${webSearchEndpoint})\n`);
            }
            else {
                const webSearchService = new DuckDuckGoWebSearchService();
                contextBuilder.setWebSearchService(webSearchService);
                process.stderr.write('[complete] 启用联网搜索 (DuckDuckGo)\n');
            }
        }
        const config = {
            endpoint,
            model,
            maxTokens: getNumber(args, 'maxTokens', 160),
            timeoutMs: getNumber(args, 'timeoutMs', 15000),
            maxConcurrent: getNumber(args, 'maxConcurrent', 1),
            enableIndex: false,
            enableWebSearch,
            webSearchEndpoint,
            webSearchApiKey,
            webSearchTopK,
            webSearchTimeoutMs
        };
        const res = await engine.complete({
            doc: { uri: path.resolve(file), languageId: 'typescript', text },
            cursor: { line, character: col },
            config,
            options: {
                includeWebContext: enableWebSearch
            }
        });
        process.stdout.write((res.insertText ?? '') + '\n');
        return;
    }
    if (cmd === 'web-search') {
        const query = positionals.join(' ').trim();
        if (!query) {
            throw new Error('web-search 需要 query，例如：ai-local web-search "TypeScript async await"');
        }
        const topK = getNumber(args, 'topk', 5);
        const timeoutMs = getNumber(args, 'timeoutMs', 5000);
        const searchEndpoint = getString(args, 'endpoint', '');
        const apiKey = getString(args, 'apiKey', '');
        let searchService;
        if (searchEndpoint) {
            searchService = new webSearchService_1.HttpWebSearchService(searchEndpoint, apiKey || undefined);
            process.stderr.write(`[web-search] 使用 HTTP 搜索服务: ${searchEndpoint}\n`);
        }
        else {
            searchService = new webSearchService_1.DuckDuckGoWebSearchService();
            process.stderr.write('[web-search] 使用 DuckDuckGo 搜索\n');
        }
        process.stderr.write(`[web-search] 搜索: "${query}" (topK=${topK}, timeout=${timeoutMs}ms)\n`);
        const startTime = Date.now();
        const results = await searchService.search(query, topK, timeoutMs);
        const duration = Date.now() - startTime;
        process.stderr.write(`[web-search] 完成，耗时: ${duration}ms，结果数: ${results.length}\n`);
        process.stdout.write(JSON.stringify(results, null, 2) + '\n');
        return;
    }
    if (cmd === 'index' || cmd === 'reindex' || cmd === 'search' || cmd === 'chat') {
        const root = getString(args, 'root', process.cwd());
        const absRoot = path.resolve(root);
        const client = new ollamaClientCore_1.OllamaClientCore(endpoint, getNumber(args, 'maxConcurrent', 1));
        const embedding = new embeddingServiceCore_1.EmbeddingServiceCore(client, embedModel, embedTimeoutMs);
        const enumerator = new FsEnumerator(absRoot);
        const indexer = new indexerCore_1.IndexerCore(absRoot, embedding, enumerator, (m) => process.stderr.write(m + '\n'), {
            maxFileSizeKB: getNumber(args, 'maxIndexFileSizeKB', 500),
            candidateLimit: getNumber(args, 'indexCandidateLimit', 2000),
            prefixLength: getNumber(args, 'indexPrefixLength', 8)
        });
        await indexer.initialize();
        if (cmd === 'reindex') {
            await indexer.clearIndex();
            await indexer.buildIndex();
            const stats = await indexer.getStats();
            process.stdout.write(JSON.stringify(stats) + '\n');
            return;
        }
        if (cmd === 'index') {
            await indexer.buildIndex();
            const stats = await indexer.getStats();
            process.stdout.write(JSON.stringify(stats) + '\n');
            return;
        }
        if (cmd === 'search') {
            const query = positionals.join(' ').trim();
            if (!query) {
                throw new Error('search 需要 query，例如：ai-local search "xxx" --root .');
            }
            const topK = getNumber(args, 'topk', 5);
            const results = await indexer.search(query, topK);
            process.stdout.write(JSON.stringify(results, null, 2) + '\n');
            return;
        }
        // chat: 交互式对话，结合索引做代码上下文
        if (cmd === 'chat') {
            const rl = readline.createInterface({
                input: process.stdin,
                output: process.stdout
            });
            const history = [];
            // 初始化联网搜索服务（如果可用）
            const webSearchEndpoint = getString(args, 'webSearchEndpoint', '');
            const webSearchApiKey = getString(args, 'webSearchApiKey', '');
            const webSearchTopK = getNumber(args, 'webSearchTopK', 3);
            const webSearchTimeoutMs = getNumber(args, 'webSearchTimeoutMs', 5000);
            let webSearchService = null;
            const initWebSearch = async () => {
                if (webSearchService)
                    return webSearchService;
                const { DuckDuckGoWebSearchService, HttpWebSearchService } = await Promise.resolve().then(() => __importStar(require('./core/webSearchService')));
                if (webSearchEndpoint) {
                    webSearchService = new HttpWebSearchService(webSearchEndpoint, webSearchApiKey || undefined);
                }
                else {
                    webSearchService = new DuckDuckGoWebSearchService();
                }
                return webSearchService;
            };
            const ask = () => {
                rl.question('you> ', async (line) => {
                    const content = line.trim();
                    if (!content) {
                        return ask();
                    }
                    if (content === '/exit' || content === '/quit') {
                        rl.close();
                        return;
                    }
                    // 检测 @web 指令
                    const useWebSearch = content.includes('@web');
                    const queryContent = useWebSearch ? content.replace(/@web\s*/g, '').trim() : content;
                    if (useWebSearch && !queryContent) {
                        process.stderr.write('[chat] @web 指令需要提供查询内容\n');
                        return ask();
                    }
                    history.push({ role: 'user', content: queryContent });
                    // 语义检索项目代码
                    const topK = getNumber(args, 'topk', 1); // 默认只取 1 个最相关的代码片段，提升速度
                    const t0 = Date.now();
                    process.stderr.write(`[chat] searching topK=${topK} ...\n`);
                    const snippets = await indexer.search(queryContent, topK);
                    process.stderr.write(`[chat] search done in ${Date.now() - t0}ms (hits=${snippets.length})\n`);
                    // 如果使用 @web，执行联网搜索
                    let webResults = [];
                    if (useWebSearch) {
                        try {
                            const searchService = await initWebSearch();
                            process.stderr.write(`[chat] @web 联网搜索: "${queryContent}" ...\n`);
                            const webT0 = Date.now();
                            webResults = await searchService.search(queryContent, webSearchTopK, webSearchTimeoutMs);
                            process.stderr.write(`[chat] @web 搜索完成，耗时: ${Date.now() - webT0}ms，结果数: ${webResults.length}\n`);
                        }
                        catch (e) {
                            const msg = e instanceof Error ? e.message : String(e);
                            process.stderr.write(`[chat] @web 搜索失败: ${msg}\n`);
                        }
                    }
                    const snippetBlocks = snippets.map((r) => {
                        const rel = path.relative(absRoot, r.chunk.file);
                        const clipped = r.chunk.content.length > maxSnippetChars
                            ? r.chunk.content.slice(0, maxSnippetChars) + '\n// ...'
                            : r.chunk.content;
                        return `// From ${rel}:${r.chunk.startLine}\n${clipped}`;
                    });
                    // 格式化联网搜索结果
                    const webBlocks = webResults.map((r, i) => {
                        const snippet = r.snippet || '';
                        const content = r.content || '';
                        const text = content.length > 0 ? content.slice(0, 400) : snippet.slice(0, 400);
                        return `[${i + 1}] ${r.title}\nURL: ${r.url}\nContent: ${text}`;
                    });
                    const recent = history.slice(-Math.max(2, historyTurns * 2)); // N 轮对话（user+assistant）
                    const convo = recent
                        .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content}`)
                        .join('\n');
                    // 构建 prompt，根据是否有联网搜索结果调整角色说明
                    const roleDescription = webResults.length > 0
                        ? 'You are a helpful assistant. You can answer questions using the web search results provided below. Answer in the same language as the user.'
                        : 'You are a coding assistant. Answer in the same language as the user.';
                    // 精简 prompt，减少 token 数
                    const systemPrompt = [
                        roleDescription,
                        '',
                        snippetBlocks.length > 0 ? `Code context from project:\n${snippetBlocks.join('\n\n')}` : '',
                        webBlocks.length > 0 ? `Web search results (use these to answer the user's question):\n${webBlocks.join('\n\n')}` : '',
                        convo ? `Recent conversation:\n${convo}` : '',
                        'User question:',
                        queryContent,
                        '',
                        'Assistant:'
                    ].filter(Boolean).join('\n');
                    try {
                        const genT0 = Date.now();
                        process.stderr.write(`[chat] generating (model=${model}) ...\n`);
                        const maxTokens = getNumber(args, 'maxTokens', 160); // 减少默认 token 数，提升速度
                        const timeoutMs = getNumber(args, 'timeoutMs', 120000);
                        let answer = '';
                        if (stream) {
                            process.stdout.write('ai-local> ');
                            await client.generateTextStream({
                                request: {
                                    model,
                                    prompt: systemPrompt,
                                    options: {
                                        num_predict: maxTokens,
                                        temperature: 0.2,
                                        top_p: 0.9
                                    }
                                },
                                timeoutMs,
                                onChunk: (chunk, done) => {
                                    if (chunk) {
                                        answer += chunk;
                                        process.stdout.write(chunk);
                                    }
                                    if (done) {
                                        // noop
                                    }
                                }
                            });
                            process.stdout.write('\n');
                        }
                        else {
                            const text = await client.generateText({
                                request: {
                                    model,
                                    prompt: systemPrompt,
                                    options: {
                                        num_predict: maxTokens,
                                        temperature: 0.2,
                                        top_p: 0.9
                                    }
                                },
                                timeoutMs
                            });
                            answer = text.trim();
                            process.stdout.write(`ai-local> ${answer}\n`);
                        }
                        process.stderr.write(`[chat] generate done in ${Date.now() - genT0}ms\n`);
                        history.push({ role: 'assistant', content: answer.trim() });
                    }
                    catch (e) {
                        const msg = e instanceof Error ? e.message : String(e);
                        process.stderr.write(`Error: ${msg}\n`);
                    }
                    ask();
                });
            };
            process.stdout.write('进入对话模式（输入 /exit 退出）\n');
            ask();
            return;
        }
    }
    throw new Error(`未知命令: ${cmd}`);
}
main().catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`Error: ${msg}\n\n${usage()}\n`);
    process.exit(1);
});
//# sourceMappingURL=cli.js.map
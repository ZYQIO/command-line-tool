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
function parseArgs(argv) {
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
        '  complete --file <path> --line <n> --col <n> [--endpoint <url>] [--model <name>] [--maxTokens <n>] [--timeoutMs <n>]',
        '  index --root <dir> [--endpoint <url>] [--embedModel <name>]',
        '  reindex --root <dir> [--endpoint <url>] [--embedModel <name>]',
        '  search "<query>" --root <dir> [--topk <n>] [--endpoint <url>] [--embedModel <name>]',
        '  chat --root <dir> [--endpoint <url>] [--model <name>] [--embedModel <name>] [--timeoutMs <n>] [--embedTimeoutMs <n>] [--stream] [--topk <n>] [--maxSnippetChars <n>] [--historyTurns <n>]',
        '',
        'Examples:',
        '  ai-local complete --file src/extension.ts --line 10 --col 5',
        '  ai-local index --root .',
        '  ai-local search "how do we build index" --root . --topk 5',
        '  ai-local chat --root .'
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
        const config = {
            endpoint,
            model,
            maxTokens: getNumber(args, 'maxTokens', 160),
            timeoutMs: getNumber(args, 'timeoutMs', 15000),
            maxConcurrent: getNumber(args, 'maxConcurrent', 1),
            enableIndex: false
        };
        const res = await engine.complete({
            doc: { uri: path.resolve(file), languageId: 'typescript', text },
            cursor: { line, character: col },
            config
        });
        process.stdout.write((res.insertText ?? '') + '\n');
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
                    history.push({ role: 'user', content });
                    // 语义检索项目代码
                    const topK = getNumber(args, 'topk', 1); // 默认只取 1 个最相关的代码片段，提升速度
                    const t0 = Date.now();
                    process.stderr.write(`[chat] searching topK=${topK} ...\n`);
                    const snippets = await indexer.search(content, topK);
                    process.stderr.write(`[chat] search done in ${Date.now() - t0}ms (hits=${snippets.length})\n`);
                    const snippetBlocks = snippets.map((r) => {
                        const rel = path.relative(absRoot, r.chunk.file);
                        const clipped = r.chunk.content.length > maxSnippetChars
                            ? r.chunk.content.slice(0, maxSnippetChars) + '\n// ...'
                            : r.chunk.content;
                        return `// From ${rel}:${r.chunk.startLine}\n${clipped}`;
                    });
                    const recent = history.slice(-Math.max(2, historyTurns * 2)); // N 轮对话（user+assistant）
                    const convo = recent
                        .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content}`)
                        .join('\n');
                    // 精简 prompt，减少 token 数
                    const systemPrompt = [
                        'You are a coding assistant. Answer in the same language as the user.',
                        '',
                        snippetBlocks.length > 0 ? `Code context:\n${snippetBlocks.join('\n\n')}` : '',
                        convo ? `Recent:\n${convo}` : '',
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
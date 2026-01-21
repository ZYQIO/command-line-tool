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
exports.IndexerCore = void 0;
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const crypto = __importStar(require("crypto"));
const fileVectorStoreCore_1 = require("./fileVectorStoreCore");
const sqliteVectorStoreCore_1 = require("./sqliteVectorStoreCore");
/**
 * Core 索引器：构建/维护代码语义索引（不依赖 VS Code）
 * - 文件枚举由 FileEnumerator 注入
 * - 存储默认优先 SQLite（sql.js），失败回退 JSON
 */
class IndexerCore {
    constructor(workspaceRoot, embeddingService, enumerator, log, opts) {
        this.workspaceRoot = workspaceRoot;
        this.embeddingService = embeddingService;
        this.enumerator = enumerator;
        this.log = log;
        this.isIndexing = false;
        this.chunkSize = 50;
        this.chunkOverlap = 10;
        this.maxFileSize = (opts?.maxFileSizeKB ?? 500) * 1024;
        this.candidateLimit = opts?.candidateLimit ?? 2000;
        this.prefixLength = opts?.prefixLength ?? 8;
        this.extensions = opts?.extensions ?? ['.ts', '.tsx', '.js', '.jsx', '.vue'];
    }
    async initialize() {
        this.logLine('初始化索引器...');
        try {
            this.vectorStore = await sqliteVectorStoreCore_1.SqliteVectorStoreCore.create(this.workspaceRoot, this.embeddingService, {
                candidateLimit: this.candidateLimit,
                prefixLength: this.prefixLength
            });
            this.logLine('向量存储: SQLite(sql.js)');
        }
        catch (e) {
            this.vectorStore = new fileVectorStoreCore_1.FileVectorStoreCore(this.workspaceRoot, this.embeddingService);
            this.logLine(`向量存储: JSON(回退) - ${(e instanceof Error ? e.message : String(e))}`);
        }
        this.logLine('索引器初始化完成');
    }
    async buildIndex(progress) {
        if (this.isIndexing) {
            this.logLine('索引构建已在进行中，跳过');
            return;
        }
        this.isIndexing = true;
        this.logLine('开始构建索引...');
        try {
            const files = await this.enumerator.getIndexableFiles();
            const filtered = files.filter(f => this.shouldIndexFile(f));
            this.logLine(`找到 ${filtered.length} 个文件需要索引（已包含过滤）`);
            let indexedCount = 0;
            for (const file of filtered) {
                try {
                    await this.indexFile(file);
                    indexedCount++;
                    if (indexedCount % 10 === 0) {
                        this.logLine(`已索引 ${indexedCount}/${filtered.length} 个文件`);
                    }
                    progress?.(indexedCount, filtered.length);
                }
                catch (error) {
                    this.logLine(`索引文件失败 ${file}: ${error}`);
                }
            }
            const stats = await this.vectorStore.getStats();
            this.logLine(`索引构建完成: ${stats.totalChunks} 个代码块，${stats.totalFiles} 个文件`);
            progress?.(filtered.length, filtered.length);
        }
        finally {
            this.isIndexing = false;
        }
    }
    async indexFile(filePath) {
        const stat = fs.statSync(filePath);
        if (stat.size > this.maxFileSize) {
            this.logLine(`跳过大文件: ${filePath} (${Math.round(stat.size / 1024)} KB)`);
            return;
        }
        const content = fs.readFileSync(filePath, 'utf-8');
        const fileHash = this.computeHash(content);
        const same = await this.vectorStore.hasFileHash(filePath, fileHash);
        if (same)
            return;
        const language = this.detectLanguage(filePath);
        const chunks = this.splitIntoChunks(content, filePath, language, fileHash);
        await this.vectorStore.deleteFileChunks(filePath);
        await this.vectorStore.addChunks(chunks);
    }
    async deleteFile(filePath) {
        await this.vectorStore.deleteFileChunks(filePath);
    }
    async clearIndex() {
        await this.vectorStore.clear();
        this.logLine('索引已清空');
    }
    async getStats() {
        return await this.vectorStore.getStats();
    }
    async search(query, topK = 5) {
        try {
            const queryEmbedding = await this.embeddingService.generateEmbedding(query);
            return await this.vectorStore.search(queryEmbedding, topK);
        }
        catch (e) {
            this.logLine(`搜索失败: ${e}`);
            return [];
        }
    }
    shouldIndexFile(filePath) {
        const ext = path.extname(filePath);
        return this.extensions.includes(ext);
    }
    splitIntoChunks(content, filePath, language, fileHash) {
        const lines = content.split('\n');
        const chunks = [];
        for (let i = 0; i < lines.length; i += this.chunkSize - this.chunkOverlap) {
            const endLine = Math.min(i + this.chunkSize, lines.length);
            const chunkLines = lines.slice(i, endLine);
            const chunkContent = chunkLines.join('\n');
            if (chunkContent.trim().length < 20)
                continue;
            chunks.push({
                id: `${filePath}:${i}-${endLine}`,
                file: filePath,
                fileHash,
                content: chunkContent,
                startLine: i,
                endLine: endLine - 1,
                language,
                timestamp: Date.now()
            });
        }
        return chunks;
    }
    detectLanguage(filePath) {
        const ext = path.extname(filePath);
        const langMap = {
            '.ts': 'typescript',
            '.tsx': 'typescriptreact',
            '.js': 'javascript',
            '.jsx': 'javascriptreact',
            '.vue': 'vue'
        };
        return langMap[ext] || 'javascript';
    }
    computeHash(content) {
        return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    }
    logLine(message) {
        this.log?.(`[indexer-core] ${message}`);
    }
}
exports.IndexerCore = IndexerCore;
//# sourceMappingURL=indexerCore.js.map
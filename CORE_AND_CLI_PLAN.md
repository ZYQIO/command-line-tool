# Core + CLI + VS Code 扩展（保留）重构规划

## 目标

- **保留 VS Code 扩展功能**：自动补全、索引、设置面板、状态栏等能力继续可用（面向 VS Code 用户）。
- **抽离编辑器无关 Core**：把补全/索引/RAG 等核心逻辑下沉为可复用库，不依赖 VS Code API。
- **新增 CLI/脚本入口**：在 Cursor 等可能限制扩展的编辑器里，通过命令行调用同一套 Core 能力。
- **为多前端留扩展点**：未来可接入 HTTP Server、其他编辑器/IDE。

---

## 总体架构

### 1) Core 层（新建：`src/core/*`）

**约束**：纯 TypeScript，**不依赖** `vscode` 包，不使用 `vscode.TextDocument/Position/Uri` 等类型。

**职责**：
- **补全引擎**：输入「文档快照 + 光标位置 + 语言 + 配置」输出补全文本。
- **上下文构建**：prefix/suffix 截取、提示词拼接、可选语义片段注入（RAG）。
- **后处理与质量评估**：去 markdown/解释、缩进/括号修正、质量评分/重试策略。
- **索引/RAG**：文件扫描、切块、嵌入生成、向量检索。
- **LLM/Embedding 客户端**：封装 Ollama（generate/embed），统一超时、取消、并发。

**建议模块**：
- `src/core/types.ts`：Core DTO 定义
- `src/core/completionEngine.ts`
- `src/core/contextBuilderCore.ts`
- `src/core/postProcessor.ts`
- `src/core/ollamaClientCore.ts`
- `src/core/indexer/*`（indexerCore / vectorStore / embeddingService / types）

---

### 2) VS Code 扩展层（保留：`src/extension.ts` 等）

**职责**（轻薄适配层）：
- 将 VS Code API 数据结构转换为 Core DTO（DocumentSnapshot、CursorPosition、Config）。
- 注册 VS Code 能力：InlineCompletionProvider、命令、WebView 设置面板、状态栏。
- 读取/监听 VS Code 配置，并映射给 Core。

**原则**：
- 扩展层不再直接拼 prompt 或处理索引细节；这些都下沉 Core。
- 扩展层只做“把事件/数据喂给 Core + 把结果呈现出来”。

---

### 3) CLI/脚本层（新建：`src/cli.ts` 或 `src/bin/ai.ts`）

**目标**：任何环境（含 Cursor 终端、CI、普通 shell）可调用。

**初版命令建议**：
- `ai-local complete --file <path> --line <n> --col <n>`：输出补全文本（或可选直接 apply）
- `ai-local search "<query>" --topk 5`：语义检索输出（文件+行号+片段+score）
- `ai-local index` / `ai-local reindex`：构建/重建索引

**与 Core 的关系**：
- CLI 只负责参数解析、文件读写、输出格式；智能逻辑都走 Core。

---

## Core 公共接口（建议）

### Core 类型（`src/core/types.ts`）

- `DocumentSnapshot`
  - `uri: string`
  - `languageId: string`
  - `text: string`
- `CursorPosition`
  - `line: number`
  - `character: number`
- `CompletionConfig`
  - `endpoint: string`
  - `model: string`
  - `embedModel?: string`
  - `maxTokens: number`
  - `timeoutMs: number`
  - `maxConcurrent: number`
  - `enableIndex: boolean`
  - `indexCandidateLimit?: number`
  - `indexPrefixLength?: number`
  - `maxIndexFileSizeKB?: number`
- `CompletionRequest`
  - `doc: DocumentSnapshot`
  - `cursor: CursorPosition`
  - `config: CompletionConfig`
  - `options?: { useStreaming?: boolean; includeSemanticContext?: boolean; includeRecentEdits?: boolean }`
- `CompletionResult`
  - `insertText: string | null`
  - `debug?: { prompt?: string; scene?: 'code'|'comment'|'string'; retries?: number }`
- `SearchRequest`
  - `query: string`
  - `topK: number`
- `SearchResult`
  - `file: string`
  - `startLine: number`
  - `endLine: number`
  - `content: string`
  - `score: number`

### Core API（建议）

- `completionEngine.complete(req: CompletionRequest): Promise<CompletionResult>`
- `indexer.buildIndex(): Promise<void>`
- `indexer.search(query: string, topK: number): Promise<SearchResult[]>`

---

## 迁移步骤（推荐顺序）

### Step 1：抽离 Types + 最小 Core
- 新建 `src/core/types.ts`
- 新建 `src/core/postProcessor.ts`（从现有 `PostProcessor` 迁移）
- 新建 `src/core/ollamaClientCore.ts`（从现有 `OllamaClient` 迁移）

### Step 2：抽离补全引擎（不改用户体验）
- 新建 `src/core/contextBuilderCore.ts`：只处理 prefix/suffix、prompt 拼接、scene 检测（不依赖 VS Code）
- 新建 `src/core/completionEngine.ts`：组合调用 client + postProcessor

### Step 3：扩展层改为调用 Core
- `CompletionProvider.generateCompletion(...)` 内部改成调用 `completionEngine.complete(...)`
- 保持现有命令、设置面板、状态栏不变

### Step 4：索引/RAG 下沉 Core
- 将 `src/indexer/*` 重构为可注入文件枚举器接口：
  - VS Code 端：用 `vscode.workspace.findFiles`
  - CLI 端：用 `glob/fs` 扫描
- 复用 vectorStore（JSON/SQLite）与 embeddingService

### Step 5：新增 CLI
- 新建 `src/cli.ts`（或 `src/bin/ai.ts`）
- 将 CLI 输出格式化（plain text / JSON / diff）
- 在 `package.json` 增加 `bin` 或 scripts

---

## 兼容性与注意事项

- **VS Code 体验不回退**：扩展仍是首要 UI/UX 入口；Core 只做内部复用。
- **Cursor 等编辑器**：优先通过 CLI 使用（终端/任务运行），避免依赖 inline completion provider。
- **配置复用**：Core Config 对齐现有 `localDeepseekCoder.*`，VS Code 端仅做映射。
- **可观测性**：Core 层提供可选 `debug` 输出，扩展层通过 OutputChannel 打印。

---

## 可选扩展（后续）

- **本地 HTTP Server**：把 Core 暴露为 `localhost` 服务，供任意客户端调用。
- **更多脚本能力**：`summarize-diff` / `explain-file` / `fix` 等。


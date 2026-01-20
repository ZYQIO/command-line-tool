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
exports.SettingsPanel = void 0;
const vscode = __importStar(require("vscode"));
/**
 * 设置面板 WebView 提供者
 */
class SettingsPanel {
    constructor(panel, extensionUri) {
        this._disposables = [];
        this._panel = panel;
        this._extensionUri = extensionUri;
        // 设置 WebView 内容
        this._panel.webview.html = this._getHtmlForWebview(this._panel.webview);
        // 监听消息
        this._panel.webview.onDidReceiveMessage((message) => {
            switch (message.command) {
                case 'getConfig':
                    this._handleGetConfig();
                    break;
                case 'updateConfig':
                    this._handleUpdateConfig(message.key, message.value);
                    break;
                case 'testConnection':
                    this._handleTestConnection();
                    break;
                case 'rebuildIndex':
                    this._handleRebuildIndex();
                    break;
                case 'getIndexStats':
                    this._handleGetIndexStats();
                    break;
            }
        }, null, this._disposables);
        // 监听面板关闭
        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
        // 监听配置变更
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration('localDeepseekCoder')) {
                this._handleGetConfig();
            }
        }, null, this._disposables);
        // 等待 WebView 准备好后发送初始配置
        setTimeout(() => {
            this._handleGetConfig();
        }, 100);
    }
    static createOrShow(extensionUri, indexer) {
        try {
            const column = vscode.window.activeTextEditor
                ? vscode.window.activeTextEditor.viewColumn
                : undefined;
            // 如果已经有面板，直接显示
            if (SettingsPanel.currentPanel) {
                SettingsPanel.currentPanel._panel.reveal(column);
                SettingsPanel.currentPanel._indexer = indexer; // 更新索引器引用
                return;
            }
            // 创建新面板
            const panel = vscode.window.createWebviewPanel('settingsPanel', 'Local DeepSeek Coder 设置', column || vscode.ViewColumn.One, {
                enableScripts: true,
                localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
                retainContextWhenHidden: true
            });
            SettingsPanel.currentPanel = new SettingsPanel(panel, extensionUri);
            SettingsPanel.currentPanel._indexer = indexer;
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`创建设置面板失败: ${msg}`);
            console.error('SettingsPanel.createOrShow error:', error);
        }
    }
    /** 更新当前已打开面板的索引器引用（如果面板存在） */
    static updateIndexerForCurrent(indexer) {
        if (SettingsPanel.currentPanel) {
            SettingsPanel.currentPanel._indexer = indexer;
            // 同步刷新统计/状态
            SettingsPanel.currentPanel._handleGetIndexStats().catch(() => undefined);
        }
    }
    setIndexer(indexer) {
        this._indexer = indexer;
    }
    dispose() {
        SettingsPanel.currentPanel = undefined;
        // 清理资源
        this._panel.dispose();
        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }
    _handleGetConfig() {
        const config = vscode.workspace.getConfiguration('localDeepseekCoder');
        const configData = {
            ollamaEndpoint: config.get('ollamaEndpoint', 'http://127.0.0.1:11434'),
            model: config.get('model', 'deepseek-coder:6.7b-instruct'),
            maxTokens: config.get('maxTokens', 80),
            timeoutMs: config.get('timeoutMs', 15000),
            enableIndex: config.get('enableIndex', false),
            maxConcurrent: config.get('maxConcurrent', 1),
            embedModel: config.get('embedModel', 'nomic-embed-text'),
            enableLogging: config.get('enableLogging', true),
            indexCandidateLimit: config.get('indexCandidateLimit', 2000),
            indexPrefixLength: config.get('indexPrefixLength', 8),
            maxIndexFileSizeKB: config.get('maxIndexFileSizeKB', 500)
        };
        this._panel.webview.postMessage({
            command: 'configData',
            data: configData
        });
    }
    async _handleUpdateConfig(key, value) {
        const config = vscode.workspace.getConfiguration('localDeepseekCoder');
        // 前端可能传入带前缀的 key，这里做兼容处理
        const normalizedKey = typeof key === 'string' && key.startsWith('localDeepseekCoder.')
            ? key.replace(/^localDeepseekCoder\./, '')
            : key;
        await config.update(normalizedKey, value, vscode.ConfigurationTarget.Global);
        this._panel.webview.postMessage({
            command: 'configUpdated',
            key: normalizedKey,
            value
        });
        vscode.window.showInformationMessage(`配置已更新: ${normalizedKey} = ${value}`);
    }
    async _handleTestConnection() {
        const config = vscode.workspace.getConfiguration('localDeepseekCoder');
        const endpoint = config.get('ollamaEndpoint', 'http://127.0.0.1:11434');
        const model = config.get('model', 'deepseek-coder:6.7b-instruct');
        this._panel.webview.postMessage({
            command: 'testStatus',
            status: 'testing',
            message: '正在测试连接...'
        });
        try {
            const startTime = Date.now();
            const response = await fetch(`${endpoint}/api/tags`);
            const duration = Date.now() - startTime;
            if (response.ok) {
                const data = await response.json();
                const models = data.models || [];
                const modelExists = models.some((m) => m.name === model || m.name.startsWith(model.split(':')[0]));
                this._panel.webview.postMessage({
                    command: 'testStatus',
                    status: 'success',
                    message: `连接成功！响应时间: ${duration}ms`,
                    details: {
                        endpoint,
                        model,
                        modelExists,
                        availableModels: models.map((m) => m.name).slice(0, 5)
                    }
                });
            }
            else {
                throw new Error(`HTTP ${response.status}`);
            }
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this._panel.webview.postMessage({
                command: 'testStatus',
                status: 'error',
                message: `连接失败: ${msg}`
            });
        }
    }
    async _handleRebuildIndex() {
        if (!this._indexer) {
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'error',
                message: '索引器未启用'
            });
            return;
        }
        this._panel.webview.postMessage({
            command: 'indexStatus',
            status: 'building',
            message: '正在重建索引...'
        });
        try {
            await this._indexer.clearIndex();
            await this._indexer.buildIndex((done, total) => {
                this._panel.webview.postMessage({
                    command: 'indexProgress',
                    done,
                    total
                });
            });
            const stats = await this._indexer.getStats();
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'success',
                message: `索引重建完成`,
                stats
            });
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'error',
                message: `重建失败: ${msg}`
            });
        }
    }
    async _handleGetIndexStats() {
        if (!this._indexer) {
            this._panel.webview.postMessage({
                command: 'indexStats',
                stats: null
            });
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'error',
                message: '索引器未启用'
            });
            return;
        }
        try {
            const stats = await this._indexer.getStats();
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'success',
                message: '索引器已启用'
            });
            this._panel.webview.postMessage({
                command: 'indexStats',
                stats
            });
        }
        catch (error) {
            this._panel.webview.postMessage({
                command: 'indexStats',
                stats: null
            });
            this._panel.webview.postMessage({
                command: 'indexStatus',
                status: 'error',
                message: '获取索引统计失败'
            });
        }
    }
    _getHtmlForWebview(webview) {
        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Local DeepSeek Coder 设置</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            padding: 20px;
            line-height: 1.6;
        }
        
        .container {
            max-width: 800px;
            margin: 0 auto;
        }
        
        h1 {
            margin-bottom: 10px;
            color: var(--vscode-textLink-foreground);
        }
        
        .subtitle {
            color: var(--vscode-descriptionForeground);
            margin-bottom: 30px;
        }
        
        .section {
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 4px;
            padding: 20px;
            margin-bottom: 20px;
        }
        
        .section-title {
            font-size: 18px;
            font-weight: 600;
            margin-bottom: 15px;
            color: var(--vscode-textLink-foreground);
        }
        
        .form-group {
            margin-bottom: 20px;
        }
        
        label {
            display: block;
            margin-bottom: 5px;
            font-weight: 500;
            color: var(--vscode-foreground);
        }
        
        .description {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            margin-bottom: 8px;
        }
        
        input[type="text"],
        input[type="number"],
        select {
            width: 100%;
            padding: 8px;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 2px;
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
        }
        
        input[type="checkbox"] {
            width: 18px;
            height: 18px;
            cursor: pointer;
        }
        
        .checkbox-group {
            display: flex;
            align-items: center;
            gap: 8px;
        }
        
        button {
            padding: 8px 16px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 2px;
            cursor: pointer;
            font-size: var(--vscode-font-size);
            margin-right: 10px;
            margin-top: 10px;
        }
        
        button:hover {
            background: var(--vscode-button-hoverBackground);
        }
        
        button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        
        .status {
            padding: 10px;
            border-radius: 4px;
            margin-top: 10px;
            display: none;
        }
        
        .status.success {
            background: var(--vscode-testing-iconPassed);
            color: white;
            display: block;
        }
        
        .status.error {
            background: var(--vscode-testing-iconFailed);
            color: white;
            display: block;
        }
        
        .status.info {
            background: var(--vscode-testing-iconQueued);
            color: white;
            display: block;
        }

        .progress {
            margin-top: 10px;
            background: var(--vscode-editor-inactiveSelectionBackground);
            border-radius: 4px;
            padding: 6px;
        }
        .progress-bar {
            height: 8px;
            background: var(--vscode-textLink-foreground);
            border-radius: 4px;
            width: 0%;
            transition: width 0.2s ease;
        }
        .progress-text {
            margin-top: 6px;
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
        }

        .grid-3 {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
            gap: 12px;
        }
        
        .stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
            gap: 15px;
            margin-top: 15px;
        }
        
        .stat-item {
            background: var(--vscode-editor-inactiveSelectionBackground);
            padding: 15px;
            border-radius: 4px;
            text-align: center;
        }
        
        .stat-value {
            font-size: 24px;
            font-weight: 600;
            color: var(--vscode-textLink-foreground);
        }
        
        .stat-label {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            margin-top: 5px;
        }
        
        .loading {
            display: inline-block;
            width: 16px;
            height: 16px;
            border: 2px solid var(--vscode-foreground);
            border-top-color: transparent;
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
            margin-left: 10px;
        }
        
        @keyframes spin {
            to { transform: rotate(360deg); }
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>Local DeepSeek Coder 设置</h1>
        <p class="subtitle">配置本地代码补全扩展</p>
        
        <!-- 连接设置 -->
        <div class="section">
            <div class="section-title">连接设置</div>
            
            <div class="form-group">
                <label>Ollama 端点</label>
                <div class="description">ollama HTTP 服务地址</div>
                <input type="text" id="ollamaEndpoint" placeholder="http://127.0.0.1:11434">
            </div>
            
            <div class="form-group">
                <label>模型名称</label>
                <div class="description">ollama 中的模型名称</div>
                <input type="text" id="model" placeholder="deepseek-coder:6.7b-instruct">
            </div>
            
            <button onclick="testConnection()">测试连接</button>
            <div id="connectionStatus" class="status"></div>
        </div>
        
        <!-- 补全设置 -->
        <div class="section">
            <div class="section-title">补全设置</div>
            
            <div class="form-group">
                <label>最大 Token 数</label>
                <div class="description">每次补全的最大 token 数（建议 80-100）</div>
                <input type="number" id="maxTokens" min="10" max="500" step="10">
            </div>
            
            <div class="form-group">
                <label>超时时间（毫秒）</label>
                <div class="description">调用 ollama 的超时时间（建议 15000+）</div>
                <input type="number" id="timeoutMs" min="1000" max="60000" step="1000">
            </div>
            
            <div class="form-group">
                <label>最大并发数</label>
                <div class="description">同时处理的请求数（建议 1-2）</div>
                <input type="number" id="maxConcurrent" min="1" max="3" step="1">
            </div>
        </div>
        
        <!-- 索引设置 -->
        <div class="section">
            <div class="section-title">索引设置</div>
            
            <div class="form-group">
                <div class="checkbox-group">
                    <input type="checkbox" id="enableIndex">
                    <label for="enableIndex">启用项目级语义索引</label>
                </div>
                <div class="description">启用后会自动构建代码索引，提供更准确的上下文补全</div>
            </div>
            
            <div class="form-group">
                <label>嵌入模型</label>
                <div class="description">用于生成嵌入向量的模型名称</div>
                <input type="text" id="embedModel" placeholder="nomic-embed-text">
            </div>

            <div class="form-group grid-3">
                <div>
                    <label>候选上限</label>
                    <div class="description">LSH 候选集上限（越小越快，越大越准）</div>
                    <input type="number" id="indexCandidateLimit" min="100" max="10000" step="100">
                </div>
                <div>
                    <label>前缀长度</label>
                    <div class="description">LSH 前缀长度（hex 字符数，越长候选越少）</div>
                    <input type="number" id="indexPrefixLength" min="4" max="16" step="1">
                </div>
                <div>
                    <label>大文件阈值 (KB)</label>
                    <div class="description">超过此大小的文件会跳过索引</div>
                    <input type="number" id="maxIndexFileSizeKB" min="50" max="5000" step="50">
                </div>
            </div>
            
            <button onclick="rebuildIndex()">重建索引</button>
            <button onclick="refreshStats()">刷新统计</button>
            <div id="indexStatus" class="status"></div>
            <div id="indexProgress" class="progress" style="display:none;">
                <div id="indexProgressBar" class="progress-bar"></div>
                <div id="indexProgressText" class="progress-text"></div>
            </div>
            
            <div id="indexStats" class="stats" style="display: none;">
                <div class="stat-item">
                    <div class="stat-value" id="statChunks">-</div>
                    <div class="stat-label">代码块</div>
                </div>
                <div class="stat-item">
                    <div class="stat-value" id="statFiles">-</div>
                    <div class="stat-label">文件数</div>
                </div>
            </div>
        </div>
        
        <!-- 其他设置 -->
        <div class="section">
            <div class="section-title">其他设置</div>
            
            <div class="form-group">
                <div class="checkbox-group">
                    <input type="checkbox" id="enableLogging">
                    <label for="enableLogging">启用详细日志</label>
                </div>
            </div>
        </div>
        
        <!-- 保存按钮 -->
        <div style="text-align: right; margin-top: 20px;">
            <button onclick="saveAll()" style="background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground);">
                保存所有设置
            </button>
        </div>
    </div>
    
    <script>
        const vscode = acquireVsCodeApi();
        let autoSaveTimer = null;
        
        // 加载配置
        function loadConfig() {
            vscode.postMessage({ command: 'getConfig' });
        }
        
        // 保存配置
        function saveConfig(key, value) {
            vscode.postMessage({ command: 'updateConfig', key: key, value: value });
        }

        function debounceSave(key, value) {
            if (autoSaveTimer) clearTimeout(autoSaveTimer);
            autoSaveTimer = setTimeout(() => {
                saveConfig(key, value);
            }, 250);
        }

        function setupAutoSave() {
            // text inputs
            document.getElementById('ollamaEndpoint').addEventListener('input', (e) => debounceSave('ollamaEndpoint', e.target.value));
            document.getElementById('model').addEventListener('input', (e) => debounceSave('model', e.target.value));
            document.getElementById('embedModel').addEventListener('input', (e) => debounceSave('embedModel', e.target.value));

            // number inputs
            document.getElementById('maxTokens').addEventListener('change', (e) => saveConfig('maxTokens', parseInt(e.target.value || '0')));
            document.getElementById('timeoutMs').addEventListener('change', (e) => saveConfig('timeoutMs', parseInt(e.target.value || '0')));
            document.getElementById('maxConcurrent').addEventListener('change', (e) => saveConfig('maxConcurrent', parseInt(e.target.value || '0')));
            document.getElementById('indexCandidateLimit').addEventListener('change', (e) => saveConfig('indexCandidateLimit', parseInt(e.target.value || '0')));
            document.getElementById('indexPrefixLength').addEventListener('change', (e) => saveConfig('indexPrefixLength', parseInt(e.target.value || '0')));
            document.getElementById('maxIndexFileSizeKB').addEventListener('change', (e) => saveConfig('maxIndexFileSizeKB', parseInt(e.target.value || '0')));

            // checkboxes
            document.getElementById('enableIndex').addEventListener('change', (e) => {
                saveConfig('enableIndex', !!e.target.checked);
                // 让扩展侧有时间初始化索引器，再刷新统计/状态
                setTimeout(refreshStats, 800);
            });
            document.getElementById('enableLogging').addEventListener('change', (e) => saveConfig('enableLogging', !!e.target.checked));
        }
        
        // 保存所有设置
        function saveAll() {
            const config = {
                ollamaEndpoint: document.getElementById('ollamaEndpoint').value,
                model: document.getElementById('model').value,
                maxTokens: parseInt(document.getElementById('maxTokens').value),
                timeoutMs: parseInt(document.getElementById('timeoutMs').value),
                maxConcurrent: parseInt(document.getElementById('maxConcurrent').value),
                enableIndex: document.getElementById('enableIndex').checked,
                embedModel: document.getElementById('embedModel').value,
                enableLogging: document.getElementById('enableLogging').checked,
                indexCandidateLimit: parseInt(document.getElementById('indexCandidateLimit').value),
                indexPrefixLength: parseInt(document.getElementById('indexPrefixLength').value),
                maxIndexFileSizeKB: parseInt(document.getElementById('maxIndexFileSizeKB').value)
            };
            
            for (const [key, value] of Object.entries(config)) {
                // 后端使用 getConfiguration('localDeepseekCoder')，这里 key 不需要带前缀
                saveConfig(key, value);
            }
        }
        
        // 测试连接
        function testConnection() {
            const statusDiv = document.getElementById('connectionStatus');
            statusDiv.className = 'status info';
            statusDiv.textContent = '正在测试连接...';
            statusDiv.style.display = 'block';
            
            vscode.postMessage({ command: 'testConnection' });
        }
        
        // 重建索引
        function rebuildIndex() {
            const statusDiv = document.getElementById('indexStatus');
            statusDiv.className = 'status info';
            statusDiv.textContent = '正在重建索引...';
            statusDiv.style.display = 'block';

            const prog = document.getElementById('indexProgress');
            const bar = document.getElementById('indexProgressBar');
            const text = document.getElementById('indexProgressText');
            prog.style.display = 'block';
            bar.style.width = '0%';
            text.textContent = '0%';
            
            vscode.postMessage({ command: 'rebuildIndex' });
        }
        
        // 刷新统计
        function refreshStats() {
            vscode.postMessage({ command: 'getIndexStats' });
        }
        
        // 监听消息
        window.addEventListener('message', event => {
            const message = event.data;
            
            switch (message.command) {
                case 'configData':
                    const data = message.data;
                    document.getElementById('ollamaEndpoint').value = data.ollamaEndpoint;
                    document.getElementById('model').value = data.model;
                    document.getElementById('maxTokens').value = data.maxTokens;
                    document.getElementById('timeoutMs').value = data.timeoutMs;
                    document.getElementById('maxConcurrent').value = data.maxConcurrent;
                    document.getElementById('enableIndex').checked = data.enableIndex;
                    document.getElementById('embedModel').value = data.embedModel;
                    document.getElementById('enableLogging').checked = data.enableLogging;
                    document.getElementById('indexCandidateLimit').value = data.indexCandidateLimit;
                    document.getElementById('indexPrefixLength').value = data.indexPrefixLength;
                    document.getElementById('maxIndexFileSizeKB').value = data.maxIndexFileSizeKB;
                    
                    // 更新索引状态提示（避免卡在旧的“未启用”）
                    const indexStatusDiv0 = document.getElementById('indexStatus');
                    if (data.enableIndex) {
                        indexStatusDiv0.className = 'status info';
                        indexStatusDiv0.textContent = '索引器初始化中...';
                        indexStatusDiv0.style.display = 'block';
                    } else {
                        indexStatusDiv0.className = 'status error';
                        indexStatusDiv0.textContent = '索引器未启用';
                        indexStatusDiv0.style.display = 'block';
                    }

                    if (data.enableIndex) {
                        refreshStats();
                    }
                    break;
                    
                case 'testStatus':
                    const statusDiv = document.getElementById('connectionStatus');
                    statusDiv.className = \`status \${message.status}\`;
                    statusDiv.textContent = message.message;
                    statusDiv.style.display = 'block';
                    break;
                    
                case 'indexStatus':
                    const indexStatusDiv = document.getElementById('indexStatus');
                    indexStatusDiv.className = \`status \${message.status}\`;
                    indexStatusDiv.textContent = message.message;
                    indexStatusDiv.style.display = 'block';

                    if (message.status !== 'building') {
                        document.getElementById('indexProgress').style.display = 'none';
                    }
                    
                    if (message.stats) {
                        refreshStats();
                    }
                    break;
                    
                case 'indexStats':
                    if (message.stats) {
                        document.getElementById('statChunks').textContent = message.stats.totalChunks || 0;
                        document.getElementById('statFiles').textContent = message.stats.totalFiles || 0;
                        document.getElementById('indexStats').style.display = 'grid';
                        // 有统计就说明索引器可用：自动切换为成功提示
                        const indexStatusDiv1 = document.getElementById('indexStatus');
                        indexStatusDiv1.className = 'status success';
                        indexStatusDiv1.textContent = '索引器已启用';
                        indexStatusDiv1.style.display = 'block';
                    } else {
                        document.getElementById('indexStats').style.display = 'none';
                    }
                    break;

                case 'indexProgress':
                    const prog = document.getElementById('indexProgress');
                    const bar = document.getElementById('indexProgressBar');
                    const t = document.getElementById('indexProgressText');
                    prog.style.display = 'block';
                    const pct = Math.min(100, Math.round((message.done / Math.max(1, message.total)) * 100));
                    bar.style.width = pct + '%';
                    t.textContent = pct + '% (' + message.done + '/' + message.total + ')';
                    break;
            }
        });
        
        // 页面加载时获取配置
        loadConfig();
        setupAutoSave();
        
        // 定期刷新统计（如果索引启用）
        setInterval(() => {
            if (document.getElementById('enableIndex').checked) {
                refreshStats();
            }
        }, 30000); // 每30秒刷新一次
    </script>
</body>
</html>`;
    }
}
exports.SettingsPanel = SettingsPanel;
//# sourceMappingURL=settingsPanel.js.map
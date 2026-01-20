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
exports.FileWatcher = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
/**
 * 文件监听器：监听工作区文件变更，触发索引更新
 */
class FileWatcher {
    constructor(workspaceRoot) {
        this.workspaceRoot = workspaceRoot;
        this.watchers = new Map();
    }
    /**
     * 开始监听
     */
    start(onChange, onDelete) {
        this.onChangeCallback = onChange;
        this.onDeleteCallback = onDelete;
        // 监听工作区文件变更
        const pattern = new vscode.RelativePattern(this.workspaceRoot, '**/*.{ts,tsx,js,jsx,vue}');
        const watcher = vscode.workspace.createFileSystemWatcher(pattern);
        watcher.onDidCreate((uri) => {
            this.onChangeCallback?.(uri);
        });
        watcher.onDidChange((uri) => {
            this.onChangeCallback?.(uri);
        });
        watcher.onDidDelete((uri) => {
            this.onDeleteCallback?.(uri);
        });
        this.watchers.set('workspace', watcher);
    }
    /**
     * 停止监听
     */
    stop() {
        for (const watcher of this.watchers.values()) {
            watcher.dispose();
        }
        this.watchers.clear();
    }
    /**
     * 获取需要索引的文件列表
     */
    async getIndexableFiles() {
        const files = [];
        const extensions = ['.ts', '.tsx', '.js', '.jsx', '.vue'];
        const walkDir = (dir) => {
            try {
                const entries = fs.readdirSync(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);
                    // 跳过 node_modules、.git 等目录
                    if (entry.isDirectory()) {
                        if (entry.name.startsWith('.') || entry.name === 'node_modules') {
                            continue;
                        }
                        walkDir(fullPath);
                    }
                    else if (entry.isFile()) {
                        const ext = path.extname(entry.name);
                        if (extensions.includes(ext)) {
                            files.push(fullPath);
                        }
                    }
                }
            }
            catch (error) {
                // 忽略权限错误等
            }
        };
        walkDir(this.workspaceRoot);
        return files;
    }
}
exports.FileWatcher = FileWatcher;
//# sourceMappingURL=fileWatcher.js.map
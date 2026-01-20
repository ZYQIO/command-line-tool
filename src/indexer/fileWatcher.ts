import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

/**
 * 文件监听器：监听工作区文件变更，触发索引更新
 */
export class FileWatcher {
  private watchers: Map<string, vscode.FileSystemWatcher> = new Map();
  private onChangeCallback?: (uri: vscode.Uri) => void;
  private onDeleteCallback?: (uri: vscode.Uri) => void;

  constructor(private workspaceRoot: string) {}

  /**
   * 开始监听
   */
  start(
    onChange: (uri: vscode.Uri) => void,
    onDelete: (uri: vscode.Uri) => void
  ) {
    this.onChangeCallback = onChange;
    this.onDeleteCallback = onDelete;

    // 监听工作区文件变更
    const pattern = new vscode.RelativePattern(
      this.workspaceRoot,
      '**/*.{ts,tsx,js,jsx,vue}'
    );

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
  async getIndexableFiles(): Promise<string[]> {
    const files: string[] = [];
    const extensions = ['.ts', '.tsx', '.js', '.jsx', '.vue'];

    const walkDir = (dir: string) => {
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
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name);
            if (extensions.includes(ext)) {
              files.push(fullPath);
            }
          }
        }
      } catch (error) {
        // 忽略权限错误等
      }
    };

    walkDir(this.workspaceRoot);
    return files;
  }
}

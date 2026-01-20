# 设置面板无法显示 - 排查指南

## 快速检查清单

### 1. 确认扩展已重新加载
- **方法 1**：按 `F5` 启动扩展开发主机（Extension Development Host）
- **方法 2**：在扩展开发主机中，按 `Ctrl+R` 或 `Cmd+R` 重新加载窗口
- **方法 3**：完全重启 VS Code

### 2. 检查命令是否注册
1. 按 `Ctrl+Shift+P` (Windows/Linux) 或 `Cmd+Shift+P` (Mac)
2. 输入 `Local DeepSeek Coder: 打开设置面板`
3. 如果命令不存在，说明扩展未正确加载

### 3. 检查输出面板
1. 打开输出面板：`视图` → `输出` 或 `Ctrl+Shift+U`
2. 在输出通道下拉菜单中选择 `Local DeepSeek Coder`
3. 查看是否有错误信息：
   - 查找 `[设置面板]` 相关的日志
   - 查找 `[注册]` 相关的日志，确认命令已注册

### 4. 检查开发者工具
1. 在扩展开发主机中，按 `Ctrl+Shift+I` (Windows/Linux) 或 `Cmd+Option+I` (Mac)
2. 打开开发者工具
3. 查看 Console 标签页是否有错误

## 常见问题及解决方案

### 问题 1: 命令不存在
**症状**：在命令面板中找不到 `Local DeepSeek Coder: 打开设置面板`

**解决方案**：
1. 确认 `package.json` 中已定义命令：
   ```json
   {
     "command": "localDeepseekCoder.openSettingsPanel",
     "title": "打开设置面板"
   }
   ```
2. 重新编译：`npm run build`
3. 重新加载扩展

### 问题 2: 命令执行但面板不显示
**症状**：执行命令后没有任何反应

**解决方案**：
1. 检查输出面板是否有错误信息
2. 检查开发者工具 Console 是否有错误
3. 确认 `extensionUri` 是否正确传递

### 问题 3: WebView 显示空白
**症状**：面板打开了但是显示空白

**解决方案**：
1. 打开开发者工具（`Ctrl+Shift+I`）
2. 查看 Console 是否有 JavaScript 错误
3. 检查 Network 标签页，确认资源是否加载失败

### 问题 4: 配置无法加载
**症状**：面板显示但配置项为空

**解决方案**：
1. 检查 WebView 消息传递是否正常
2. 在开发者工具 Console 中运行：
   ```javascript
   vscode.postMessage({ command: 'getConfig' });
   ```
3. 查看是否有响应

## 调试步骤

### 步骤 1: 验证编译
```bash
npm run build
```
确认没有编译错误。

### 步骤 2: 检查输出日志
1. 打开输出面板
2. 查找以下日志：
   - `[注册] 命令 'localDeepseekCoder.openSettingsPanel' 已注册`
   - `[设置面板] 命令被调用`
   - `[设置面板] 面板已创建`

### 步骤 3: 手动测试命令
在 VS Code 开发者工具 Console 中运行：
```javascript
vscode.commands.executeCommand('localDeepseekCoder.openSettingsPanel');
```

### 步骤 4: 检查扩展激活
确认扩展已激活：
1. 查看输出面板是否有 `[激活] Local DeepSeek Coder 扩展已激活`
2. 如果没有，检查 `package.json` 中的 `activationEvents`

## 代码检查点

### 1. extension.ts
确认以下代码存在：
```typescript
import { SettingsPanel } from './settingsPanel';

// 在 activate 函数中
const openSettingsPanelCommand = vscode.commands.registerCommand(
  'localDeepseekCoder.openSettingsPanel', 
  () => {
    SettingsPanel.createOrShow(context.extensionUri, indexer);
  }
);
context.subscriptions.push(openSettingsPanelCommand);
```

### 2. settingsPanel.ts
确认 `createOrShow` 方法存在且正确实现。

### 3. package.json
确认命令已注册：
```json
{
  "command": "localDeepseekCoder.openSettingsPanel",
  "title": "打开设置面板",
  "category": "Local DeepSeek Coder"
}
```

## 如果仍然无法解决

1. **完全重启**：
   - 关闭所有 VS Code 窗口
   - 重新打开项目
   - 按 `F5` 启动扩展开发主机

2. **清理并重建**：
   ```bash
   rm -rf node_modules out
   npm install
   npm run build
   ```

3. **检查 VS Code 版本**：
   - 确认 VS Code 版本 >= 1.85.0
   - 检查 `package.json` 中的 `engines.vscode`

4. **查看完整错误日志**：
   - 打开开发者工具
   - 查看所有错误和警告
   - 截图或复制错误信息

## 测试命令

运行以下命令测试各个功能：

```bash
# 1. 编译
npm run build

# 2. 检查 TypeScript 错误
npx tsc --noEmit

# 3. 运行测试（如果有）
npm test
```

---

**最后更新**：2024-12-19

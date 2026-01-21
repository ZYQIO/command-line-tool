# RTX 4070 Ti 12GB 部署 Qwen2.5 30B 指南

## 你的硬件配置

根据任务管理器显示：
- ✅ **GPU**: NVIDIA GeForce RTX 4070 Ti（12GB 专用显存）
- ✅ **内存**: 63.9 GB RAM（充足）
- ✅ **CPU**: Intel i5-13400（10核16线程）
- ✅ **磁盘**: NVMe SSD，346GB 可用空间

## 重要限制

⚠️ **RTX 4070 Ti 的 12GB 显存无法直接运行完整版 Qwen2.5 30B**
- 完整版 30B 模型需要约 24GB+ 显存
- **必须使用量化版本**

## 推荐部署方案

### 方案 1：4-bit 量化版本（推荐，平衡性能和质量）

```bash
# 拉取 4-bit 量化版本
ollama pull qwen2.5:30b-q4_K_M

# 测试运行
ollama run qwen2.5:30b-q4_K_M "你好，介绍一下你自己"
```

**显存需求**：约 18-20GB（会使用部分系统内存作为共享显存）
**质量**：接近完整版的 95-98%
**速度**：较快，适合日常使用

### 方案 2：3-bit 量化版本（显存占用更小）

```bash
# 拉取 3-bit 量化版本
ollama pull qwen2.5:30b-q3_K_M

# 测试运行
ollama run qwen2.5:30b-q3_K_M "你好"
```

**显存需求**：约 14-16GB
**质量**：接近完整版的 90-95%
**速度**：快

### 方案 3：完整版 14B（备选）

如果量化版本不可用或质量不满意：

```bash
# 拉取完整版 14B
ollama pull qwen2.5:14b

# 测试运行
ollama run qwen2.5:14b "你好"
```

**显存需求**：约 16GB（可能略超，但可以尝试）
**质量**：完整质量，但参数量较小
**速度**：快

## 优化配置

### 1. 调整上下文长度

在你的项目配置中（`ollamaClient.ts` 或配置文件中）：

```typescript
const config = {
  endpoint: 'http://localhost:11434',
  model: 'qwen2.5:30b-q4_K_M',  // 使用量化版本
  options: {
    num_ctx: 2048,        // 降低上下文长度（默认 4096）
    num_predict: 1024,    // 减小最大生成长度
    temperature: 0.7,
    top_p: 0.9,
    top_k: 40
  }
};
```

### 2. 监控显存使用

```bash
# 实时监控 GPU 使用情况
nvidia-smi -l 1

# 或在 PowerShell 中
while ($true) { nvidia-smi; Start-Sleep -Seconds 2 }
```

### 3. 设置环境变量（可选）

```powershell
# 限制 GPU 层数（如果 Ollama 支持）
$env:OLLAMA_NUM_GPU = "1"

# 设置共享显存（利用你的 64GB RAM）
# Ollama 会自动使用系统内存作为共享显存
```

## 部署步骤

### 步骤 1：安装 Ollama

```powershell
# 如果未安装，使用 winget
winget install Ollama.Ollama

# 或下载安装包
# https://ollama.com/download
```

### 步骤 2：验证 NVIDIA 驱动

```powershell
# 检查 NVIDIA 驱动和 CUDA
nvidia-smi

# 应该显示 RTX 4070 Ti 和驱动版本
```

### 步骤 3：拉取量化模型

```powershell
# 推荐：4-bit 量化
ollama pull qwen2.5:30b-q4_K_M

# 等待下载完成（约 18-20GB）
```

### 步骤 4：测试运行

```powershell
# 简单测试
ollama run qwen2.5:30b-q4_K_M "用中文介绍一下你自己"

# 监控显存使用（另开一个终端）
nvidia-smi -l 1
```

### 步骤 5：在项目中使用

```typescript
import { OllamaClient } from './src/ollamaClient';

const client = new OllamaClient('http://localhost:11434');

// 使用量化版本
const response = await client.generateText({
  request: {
    model: 'qwen2.5:30b-q4_K_M',  // 使用量化版本
    prompt: '你好，请介绍一下你自己',
    options: {
      num_ctx: 2048,      // 降低上下文长度
      num_predict: 1024,
      temperature: 0.7,
      top_p: 0.9
    }
  },
  timeoutMs: 60000  // 量化版本可能需要更长时间
});

console.log(response);
```

## 性能预期

### RTX 4070 Ti + Qwen2.5 30B-q4_K_M

- **首次加载时间**：30-60 秒
- **生成速度**：约 15-30 tokens/秒（取决于上下文长度）
- **显存占用**：约 10-12GB（专用显存）+ 6-8GB（共享显存）
- **质量**：接近完整版的 95-98%

### 对比完整版 30B（需要 24GB+ 显存）

| 指标 | 完整版 30B | 4-bit 量化 | 3-bit 量化 |
|------|-----------|-----------|-----------|
| 显存需求 | 24GB+ | 18-20GB | 14-16GB |
| 质量 | 100% | 95-98% | 90-95% |
| 速度 | 基准 | 略快 | 更快 |
| RTX 4070 Ti | ❌ 无法运行 | ✅ 可用 | ✅ 可用 |

## 常见问题

### Q: 为什么我的脚本检测不到 NVIDIA GPU？

**A**: PowerShell 的 `Win32_VideoController` 可能优先显示集成显卡。使用以下命令确认：

```powershell
# 方法 1：使用 nvidia-smi
nvidia-smi

# 方法 2：查看所有显卡
Get-CimInstance Win32_VideoController | Where-Object { $_.Name -like "*NVIDIA*" } | Format-List Name, AdapterRAM
```

### Q: 运行模型时显存不足怎么办？

**A**: 
1. 确保使用量化版本（`qwen2.5:30b-q4_K_M`）
2. 减小 `num_ctx` 参数（从 4096 降到 2048）
3. 关闭其他占用 GPU 的程序
4. Ollama 会自动使用系统内存作为共享显存（你有 64GB，足够）

### Q: 量化版本质量会下降很多吗？

**A**: 
- 4-bit 量化：质量下降约 2-5%，几乎感觉不到
- 3-bit 量化：质量下降约 5-10%，大多数场景仍可用
- 对于代码补全、文本生成等任务，量化版本通常足够好

### Q: 如何选择量化版本？

**A**: 
- **优先选择 4-bit**：平衡性能和质量
- **如果 4-bit 仍然 OOM**：使用 3-bit
- **如果追求最佳质量**：考虑使用 `qwen2.5:14b` 完整版

## 验证部署

运行以下测试脚本验证部署：

```powershell
# test-ollama.ps1
Write-Host "Testing Ollama connection..." -ForegroundColor Green

# 检查 Ollama 服务
$response = Invoke-WebRequest -Uri "http://localhost:11434/api/tags" -UseBasicParsing -ErrorAction SilentlyContinue
if ($response) {
    Write-Host "✓ Ollama service is running" -ForegroundColor Green
    $models = ($response.Content | ConvertFrom-Json).models
    Write-Host "`nInstalled models:" -ForegroundColor Yellow
    $models | ForEach-Object { Write-Host "  - $($_.name)" }
} else {
    Write-Host "✗ Ollama service is not running" -ForegroundColor Red
    Write-Host "  Start it with: ollama serve" -ForegroundColor Yellow
}

# 检查 GPU
Write-Host "`nChecking GPU..." -ForegroundColor Green
$nvidia = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>$null
if ($nvidia) {
    Write-Host "✓ $nvidia" -ForegroundColor Green
} else {
    Write-Host "✗ NVIDIA GPU not detected" -ForegroundColor Red
}
```

## 总结

✅ **你的 RTX 4070 Ti 12GB 可以运行 Qwen2.5 30B，但必须使用量化版本**

**推荐配置**：
- 模型：`qwen2.5:30b-q4_K_M`（4-bit 量化）
- 上下文长度：2048（降低显存占用）
- 利用系统内存：你的 64GB RAM 可以作为共享显存

**预期效果**：
- 质量：接近完整版的 95-98%
- 速度：15-30 tokens/秒
- 显存：10-12GB（专用）+ 6-8GB（共享）

开始部署吧！🚀

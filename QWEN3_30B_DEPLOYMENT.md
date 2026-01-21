# Qwen3 30B A3B 本地部署需求

## 硬件要求

### RTX 4070 Ti / RTX 4060 Ti 16GB / RTX 3080 Ti（12-16GB 显存）
**你的配置：RTX 4070 Ti 12GB + 64GB RAM**
- ✅ **可以使用量化版本**：4-bit 或 8-bit 量化
- ⚠️ **无法运行完整版 30B**：需要至少 24GB 显存
- ✅ **推荐模型**：
  - `qwen2.5:30b-q4_K_M`（4-bit 量化，约需 18-20GB）
  - `qwen2.5:30b-q3_K_M`（3-bit 量化，约需 14-16GB）
  - `qwen2.5:14b`（完整版，约需 16GB）
- ✅ **内存充足**：64GB RAM 完全够用
- ✅ **磁盘空间充足**：346GB 可用空间足够

### 最低配置（可能运行缓慢）
- **GPU**: NVIDIA GPU，显存 ≥ 24GB（如 RTX 3090、RTX 4090、A100 等）
- **内存**: 系统内存 ≥ 32GB RAM
- **存储**: 至少 60GB 可用磁盘空间（用于模型文件和临时文件）
- **CPU**: 多核处理器（8核以上推荐）

### 推荐配置（流畅运行）
- **GPU**: NVIDIA GPU，显存 ≥ 40GB（如 A100 40GB、RTX 6000 Ada 等）
- **内存**: 系统内存 ≥ 64GB RAM
- **存储**: SSD，至少 100GB 可用空间
- **CPU**: 16核以上，支持 AVX2 指令集

### 高性能配置（最佳体验）
- **GPU**: NVIDIA A100 80GB 或 H100
- **内存**: 128GB+ RAM
- **存储**: NVMe SSD，200GB+ 可用空间
- **CPU**: 32核以上

## 软件要求

### 操作系统
- **Linux**: Ubuntu 20.04+ / CentOS 8+ / Debian 11+（推荐）
- **Windows**: Windows 10/11（需要 WSL2 或 Docker）
- **macOS**: macOS 12+（Apple Silicon 或 Intel）

### 必需软件
1. **NVIDIA 驱动**: ≥ 525.60.13（CUDA 12.0+）
2. **CUDA Toolkit**: 11.8+ 或 12.0+（推荐 12.x）
3. **cuDNN**: 8.6+（与 CUDA 版本匹配）
4. **Ollama**: 最新版本（≥ 0.1.0）
   ```bash
   # Linux/macOS
   curl -fsSL https://ollama.com/install.sh | sh
   
   # Windows (PowerShell)
   winget install Ollama.Ollama
   ```

### Python 环境（如果使用 Python API）
- Python 3.8+
- pip / conda

## 模型下载与部署

### 通过 Ollama 部署（推荐）

**针对 RTX 4070 Ti 12GB 的推荐方案**：

1. **拉取量化版本的 Qwen2.5 30B**（推荐）:
   ```bash
   # 4-bit 量化版本（推荐，平衡性能和质量）
   ollama pull qwen2.5:30b-q4_K_M
   
   # 或 3-bit 量化版本（显存占用更小，但质量略降）
   ollama pull qwen2.5:30b-q3_K_M
   ```

2. **如果量化版本不可用，尝试完整版 14B**:
   ```bash
   # 14B 完整版（约需 16GB 显存，可能超出但可以尝试）
   ollama pull qwen2.5:14b
   ```

3. **验证模型是否可用**:
   ```bash
   ollama list
   ollama run qwen2.5:30b-q4_K_M "你好"
   ```

**注意**：如果遇到显存不足（OOM），Ollama 会自动回退到 CPU 模式或使用系统内存作为共享显存。

3. **配置 Ollama 服务**:
   - 默认运行在 `http://localhost:11434`
   - 可通过环境变量配置：
     ```bash
     export OLLAMA_HOST=0.0.0.0:11434  # Linux/macOS
     set OLLAMA_HOST=0.0.0.0:11434      # Windows
     ```

### 手动部署（高级用户）

如果模型不在 Ollama 官方仓库，需要：

1. **下载模型文件**（GGUF/GGML 格式）
2. **创建 Modelfile**:
   ```dockerfile
   FROM /path/to/qwen3-30b.gguf
   PARAMETER temperature 0.7
   PARAMETER top_p 0.9
   ```

3. **导入模型**:
   ```bash
   ollama create qwen3-30b -f Modelfile
   ```

## 性能优化建议

### GPU 优化（针对 RTX 4070 Ti 12GB）

- **量化**: **必须使用量化版本**，完整版 30B 无法在 12GB 显存上运行
  ```bash
  # 推荐：4-bit 量化（平衡性能和质量）
  ollama pull qwen2.5:30b-q4_K_M
  
  # 备选：3-bit 量化（显存占用更小）
  ollama pull qwen2.5:30b-q3_K_M
  ```

- **上下文长度优化**: 减小 `num_ctx` 参数以降低显存占用
  ```typescript
  // 在项目配置中
  options: {
    num_ctx: 2048,      // 从默认 4096 降低到 2048
    num_predict: 1024,  // 减小最大生成长度
    // ...
  }
  ```

- **批处理**: 调整 `num_batch` 参数（Ollama 会自动优化）
- **共享显存**: 利用系统内存（你有 64GB）作为共享显存

### 内存优化
- 关闭不必要的后台程序
- 使用 swap 文件（Linux）或虚拟内存（Windows）
- 考虑使用 CPU 模式（速度较慢但显存要求低）

### 配置示例

在项目中使用时，可通过环境变量或配置文件设置：

```typescript
// 示例配置
const config = {
  endpoint: 'http://localhost:11434',
  model: 'qwen2.5:30b',
  options: {
    num_ctx: 4096,        // 上下文长度
    num_predict: 2048,    // 最大生成token数
    temperature: 0.7,
    top_p: 0.9,
    top_k: 40
  }
};
```

## 常见问题排查

### 1. 显存不足（OOM）- RTX 4070 Ti 12GB 常见问题
- **解决方案**: 
  - ✅ **必须使用量化版本**：`qwen2.5:30b-q4_K_M` 或 `qwen2.5:30b-q3_K_M`
  - ✅ 减小 `num_ctx` 参数（从 4096 降到 2048 或更小）
  - ✅ 利用系统内存：Ollama 会自动使用你的 64GB RAM 作为共享显存
  - ⚠️ 如果仍然 OOM，考虑使用 `qwen2.5:14b`（完整版，约需 16GB）
  - 最后手段：使用 CPU 模式（`OLLAMA_NUM_GPU=0`，但会很慢）

### 2. 模型下载失败
- **解决方案**:
  - 检查网络连接
  - 使用代理或镜像源
  - 手动下载模型文件

### 3. 推理速度慢
- **解决方案**:
  - 确保使用 GPU 而非 CPU
  - 检查 GPU 驱动和 CUDA 版本
  - 使用量化模型
  - 减小上下文长度

### 4. Ollama 服务无法启动
- **解决方案**:
  ```bash
   # 检查服务状态
   ollama serve
   
   # 查看日志
   ollama logs
   ```

## 测试部署

使用项目中的 `OllamaClient` 测试连接：

```typescript
import { OllamaClient } from './src/ollamaClient';

const client = new OllamaClient('http://localhost:11434');

// 测试生成
const response = await client.generateText({
  request: {
    model: 'qwen2.5:30b',
    prompt: '你好，请介绍一下你自己',
    options: {
      temperature: 0.7,
      num_predict: 100
    }
  },
  timeoutMs: 30000
});

console.log(response);
```

## 参考资源

- [Ollama 官方文档](https://ollama.com/docs)
- [Qwen 官方 GitHub](https://github.com/QwenLM/Qwen)
- [NVIDIA CUDA 文档](https://docs.nvidia.com/cuda/)
- [模型量化指南](https://github.com/ggerganov/llama.cpp#quantization)

## 注意事项

⚠️ **重要提示**:
- Qwen3 30B 是大型模型，首次运行需要较长时间加载
- 确保有足够的磁盘空间存储模型文件（约 60GB）
- GPU 显存不足时，模型会自动回退到 CPU 模式（速度会显著下降）
- 建议在生产环境使用前进行充分测试

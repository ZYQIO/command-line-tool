# 查看本地电脑硬件配置指南

## Windows 系统（推荐方法）

### 方法 1：使用系统信息（最简单）

1. **打开系统信息**：
   - 按 `Win + R`，输入 `msinfo32`，回车
   - 或搜索"系统信息"

2. **查看关键信息**：
   - **处理器**：查看"处理器"项
   - **内存**：查看"已安装的物理内存"
   - **显卡**：展开"组件" → "显示"，查看显卡型号和显存

### 方法 2：使用任务管理器（快速）

1. 按 `Ctrl + Shift + Esc` 打开任务管理器
2. 切换到"性能"标签页：
   - **CPU**：查看核心数和频率
   - **内存**：查看总容量和使用情况
   - **GPU**：查看显卡型号和显存（如果有独立显卡）

### 方法 3：使用 PowerShell 命令（详细）

打开 PowerShell（管理员权限），运行以下命令：

```powershell
# 查看 CPU 信息
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed

# 查看内存信息
Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property capacity -Sum | Select-Object @{Name="TotalRAM(GB)";Expression={[math]::Round($_.Sum / 1GB, 2)}}

# 查看显卡信息（包括显存）
Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, DriverVersion

# 查看磁盘空间
Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, @{Name="Size(GB)";Expression={[math]::Round($_.Size / 1GB, 2)}}, @{Name="FreeSpace(GB)";Expression={[math]::Round($_.FreeSpace / 1GB, 2)}}

# 一键查看所有关键信息
Write-Host "=== CPU 信息 ===" -ForegroundColor Green
Get-CimInstance Win32_Processor | Format-Table Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed -AutoSize

Write-Host "`n=== 内存信息 ===" -ForegroundColor Green
$totalRAM = (Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property capacity -Sum).Sum / 1GB
Write-Host "总内存: $([math]::Round($totalRAM, 2)) GB"

Write-Host "`n=== 显卡信息 ===" -ForegroundColor Green
Get-CimInstance Win32_VideoController | Format-Table Name, @{Name="显存(GB)";Expression={[math]::Round($_.AdapterRAM / 1GB, 2)}}, DriverVersion -AutoSize

Write-Host "`n=== 磁盘空间 ===" -ForegroundColor Green
Get-CimInstance Win32_LogicalDisk | Format-Table DeviceID, @{Name="总容量(GB)";Expression={[math]::Round($_.Size / 1GB, 2)}}, @{Name="可用空间(GB)";Expression={[math]::Round($_.FreeSpace / 1GB, 2)}} -AutoSize
```

### 方法 4：使用命令行（CMD）

打开命令提示符（CMD），运行：

```cmd
# 查看系统信息
systeminfo

# 查看磁盘空间
wmic logicaldisk get name,size,freespace

# 查看显卡
wmic path win32_VideoController get name,AdapterRAM
```

### 方法 5：检查 NVIDIA GPU（如果使用 NVIDIA 显卡）

```powershell
# 检查 NVIDIA 驱动和 GPU
nvidia-smi

# 如果命令不存在，说明可能：
# 1. 没有 NVIDIA GPU
# 2. 没有安装 NVIDIA 驱动
```

如果 `nvidia-smi` 可用，会显示：
- GPU 型号
- 显存大小（Total Memory）
- CUDA 版本
- 驱动版本

---

## Linux 系统

### 查看 CPU
```bash
lscpu
# 或
cat /proc/cpuinfo | grep "model name" | head -1
cat /proc/cpuinfo | grep "cpu cores" | head -1
```

### 查看内存
```bash
free -h
# 或
cat /proc/meminfo | grep MemTotal
```

### 查看显卡
```bash
# NVIDIA GPU
nvidia-smi

# 通用显卡信息
lspci | grep -i vga
# 或
lshw -C display
```

### 查看磁盘空间
```bash
df -h
```

### 一键查看所有信息
```bash
echo "=== CPU ===" && lscpu | grep -E "Model name|CPU\(s\)|Thread|Core"
echo -e "\n=== 内存 ===" && free -h
echo -e "\n=== 显卡 ===" && nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null || lspci | grep -i vga
echo -e "\n=== 磁盘 ===" && df -h | grep -E "^/dev"
```

---

## macOS 系统

### 方法 1：关于本机
- 点击苹果菜单 → "关于本机"
- 点击"系统报告"查看详细信息

### 方法 2：终端命令
```bash
# CPU 信息
sysctl -n machdep.cpu.brand_string
sysctl -n hw.ncpu

# 内存信息
sysctl hw.memsize | awk '{print $2/1024/1024/1024 " GB"}'

# 显卡信息
system_profiler SPDisplaysDataType

# 磁盘空间
df -h
```

---

## 快速检查脚本（Windows PowerShell）

创建一个快速检查脚本 `check-hardware.ps1`：

```powershell
# check-hardware.ps1
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "   硬件配置检查工具" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# CPU
Write-Host "`n[CPU]" -ForegroundColor Yellow
$cpu = Get-CimInstance Win32_Processor
Write-Host "  型号: $($cpu.Name)"
Write-Host "  核心数: $($cpu.NumberOfCores)"
Write-Host "  逻辑处理器: $($cpu.NumberOfLogicalProcessors)"
Write-Host "  频率: $([math]::Round($cpu.MaxClockSpeed / 1000, 2)) GHz"

# 内存
Write-Host "`n[内存]" -ForegroundColor Yellow
$totalRAM = (Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property capacity -Sum).Sum / 1GB
Write-Host "  总容量: $([math]::Round($totalRAM, 2)) GB"

# 显卡
Write-Host "`n[显卡]" -ForegroundColor Yellow
$gpus = Get-CimInstance Win32_VideoController
foreach ($gpu in $gpus) {
    $vramGB = if ($gpu.AdapterRAM -gt 0) { [math]::Round($gpu.AdapterRAM / 1GB, 2) } else { "未知" }
    Write-Host "  型号: $($gpu.Name)"
    Write-Host "  显存: $vramGB GB"
    Write-Host "  驱动版本: $($gpu.DriverVersion)"
    Write-Host ""
}

# NVIDIA GPU 详细信息（如果可用）
Write-Host "[NVIDIA GPU 详细信息]" -ForegroundColor Yellow
$nvidiaSmi = & nvidia-smi --query-gpu=name,memory.total,driver_version,cuda_version --format=csv,noheader 2>$null
if ($nvidiaSmi) {
    Write-Host $nvidiaSmi
} else {
    Write-Host "  未检测到 NVIDIA GPU 或未安装驱动" -ForegroundColor Gray
}

# 磁盘空间
Write-Host "`n[磁盘空间]" -ForegroundColor Yellow
Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 } | ForEach-Object {
    $sizeGB = [math]::Round($_.Size / 1GB, 2)
    $freeGB = [math]::Round($_.FreeSpace / 1GB, 2)
    $usedGB = $sizeGB - $freeGB
    $percent = [math]::Round(($usedGB / $sizeGB) * 100, 1)
    Write-Host "  $($_.DeviceID)  总容量: $sizeGB GB | 可用: $freeGB GB | 已用: $percent%"
}

# Qwen3 30B 部署建议
Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "   Qwen3 30B 部署建议" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$recommendations = @()

# 检查显存
$hasNvidiaGPU = $null -ne (Get-Command nvidia-smi -ErrorAction SilentlyContinue)
if ($hasNvidiaGPU) {
    $nvidiaInfo = nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>$null
    if ($nvidiaInfo) {
        $vramGB = [int]($nvidiaInfo -replace '\D','') / 1024
        if ($vramGB -ge 40) {
            $recommendations += "✓ GPU 显存充足 ($vramGB GB)，推荐配置"
        } elseif ($vramGB -ge 24) {
            $recommendations += "⚠ GPU 显存勉强够用 ($vramGB GB)，建议使用量化版本"
        } else {
            $recommendations += "✗ GPU 显存不足 ($vramGB GB)，必须使用量化版本或 CPU 模式"
        }
    }
} else {
    $recommendations += "✗ 未检测到 NVIDIA GPU，将使用 CPU 模式（速度较慢）"
}

# 检查内存
if ($totalRAM -ge 64) {
    $recommendations += "✓ 内存充足 ($([math]::Round($totalRAM, 0)) GB)"
} elseif ($totalRAM -ge 32) {
    $recommendations += "⚠ 内存勉强够用 ($([math]::Round($totalRAM, 0)) GB)"
} else {
    $recommendations += "✗ 内存不足 ($([math]::Round($totalRAM, 0)) GB)，建议至少 32GB"
}

# 检查磁盘空间
$cDrive = Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DeviceID -eq "C:" }
if ($cDrive) {
    $freeGB = [math]::Round($cDrive.FreeSpace / 1GB, 2)
    if ($freeGB -ge 100) {
        $recommendations += "✓ 磁盘空间充足 ($freeGB GB 可用)"
    } elseif ($freeGB -ge 60) {
        $recommendations += "⚠ 磁盘空间勉强够用 ($freeGB GB 可用)"
    } else {
        $recommendations += "✗ 磁盘空间不足 ($freeGB GB 可用)，建议至少 60GB"
    }
}

foreach ($rec in $recommendations) {
    Write-Host "  $rec"
}

Write-Host ""
```

**使用方法**：
```powershell
# 保存脚本后运行
.\check-hardware.ps1
```

---

## 在线工具推荐

如果命令行不方便，也可以使用：
- **CPU-Z**：查看 CPU、内存、主板详细信息
- **GPU-Z**：查看显卡详细信息（包括显存）
- **HWiNFO64**：全面的硬件信息工具

---

## 针对 Qwen3 30B 的关键检查项

1. **GPU 显存**：至少 24GB（推荐 40GB+）
   ```powershell
   nvidia-smi
   ```

2. **系统内存**：至少 32GB（推荐 64GB+）
   ```powershell
   (Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property capacity -Sum).Sum / 1GB
   ```

3. **可用磁盘空间**：至少 60GB（推荐 100GB+）
   ```powershell
   Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, @{Name="FreeSpace(GB)";Expression={[math]::Round($_.FreeSpace / 1GB, 2)}}
   ```

4. **CUDA 支持**：检查是否安装了 CUDA
   ```powershell
   nvidia-smi  # 会显示 CUDA 版本
   ```

---

## 常见问题

### Q: 如何查看显存大小？
**A**: 
- Windows: `nvidia-smi` 或任务管理器 → 性能 → GPU
- 如果没有 NVIDIA GPU，则无法运行 GPU 加速的模型

### Q: 如何知道我的 GPU 是否支持 CUDA？
**A**: 
- 运行 `nvidia-smi`，如果显示信息则支持
- 查看 [NVIDIA CUDA 兼容性列表](https://developer.nvidia.com/cuda-gpus)

### Q: 内存显示的单位是什么？
**A**: 
- PowerShell 中通常以字节为单位，需要除以 1GB 转换为 GB
- `AdapterRAM` 字段的单位是字节

### Q: 如何检查是否有足够的空间安装模型？
**A**: 
- 运行磁盘检查命令，确保至少有 60-100GB 可用空间
- 模型文件通常存储在用户目录下的 `.ollama` 文件夹

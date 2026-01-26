# 测试 ollama 服务的 PowerShell 脚本

$endpoint = "http://127.0.0.1:11434"
$model = "deepseek-coder:6.7b-instruct"

Write-Host "===== 测试 Ollama 服务 =====" -ForegroundColor Cyan
Write-Host "Endpoint: $endpoint" -ForegroundColor Yellow
Write-Host "Model: $model" -ForegroundColor Yellow
Write-Host ""

# 1. 测试服务是否运行
Write-Host "[1] 测试服务连接..." -ForegroundColor Green
try {
    $response = Invoke-WebRequest -Uri "$endpoint/api/tags" -Method GET -TimeoutSec 5
    Write-Host "✅ 服务连接正常" -ForegroundColor Green
    $models = ($response.Content | ConvertFrom-Json).models
    Write-Host "已安装的模型:" -ForegroundColor Yellow
    foreach ($m in $models) {
        Write-Host "  - $($m.name)" -ForegroundColor Gray
    }
} catch {
    Write-Host "❌ 服务连接失败: $_" -ForegroundColor Red
    Write-Host "请确保 ollama 服务正在运行: ollama serve" -ForegroundColor Yellow
    exit 1
}

Write-Host ""

# 2. 测试模型是否存在
Write-Host "[2] 测试模型是否存在..." -ForegroundColor Green
$modelExists = $false
foreach ($m in $models) {
    if ($m.name -eq $model -or $m.name -like "$model*") {
        $modelExists = $true
        Write-Host "✅ 模型存在: $($m.name)" -ForegroundColor Green
        break
    }
}
if (-not $modelExists) {
    Write-Host "❌ 模型不存在: $model" -ForegroundColor Red
    Write-Host "请先拉取模型: ollama pull $model" -ForegroundColor Yellow
    exit 1
}

Write-Host ""

# 3. 测试生成速度
Write-Host "[3] 测试生成速度..." -ForegroundColor Green
$testPrompt = @"
你是一个代码补全引擎。只输出代码，不要解释。
语言：TypeScript
光标前：const arr = [1, 2, 3];
const doubled = arr.
光标后：（空）
在光标处继续：
"@

$body = @{
    model = $model
    prompt = $testPrompt
    stream = $false
    options = @{
        num_predict = 50
        temperature = 0.2
        top_p = 0.9
    }
} | ConvertTo-Json -Depth 10

try {
    $startTime = Get-Date
    $response = Invoke-WebRequest -Uri "$endpoint/api/generate" -Method POST -Body $body -ContentType "application/json" -TimeoutSec 30
    $duration = ((Get-Date) - $startTime).TotalMilliseconds
    $result = $response.Content | ConvertFrom-Json
    
    Write-Host "✅ 生成成功！" -ForegroundColor Green
    Write-Host "响应时间: $([math]::Round($duration, 2))ms" -ForegroundColor Cyan
    Write-Host "响应内容: `"$($result.response)`"" -ForegroundColor Gray
    
    if ($duration -gt 5000) {
        Write-Host "⚠️  响应时间较慢（>5秒），建议检查 ollama 配置或使用更快的模型" -ForegroundColor Yellow
    } elseif ($duration -gt 3000) {
        Write-Host "⚠️  响应时间偏慢（>3秒）" -ForegroundColor Yellow
    } else {
        Write-Host "✅ 响应速度正常" -ForegroundColor Green
    }
} catch {
    Write-Host "❌ 生成失败: $_" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===== 测试完成 =====" -ForegroundColor Cyan

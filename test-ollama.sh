#!/bin/bash
# 测试 ollama 服务的 Bash 脚本

ENDPOINT="http://127.0.0.1:11434"
MODEL="deepseek-coder:6.7b-instruct"

echo "===== 测试 Ollama 服务 ====="
echo "Endpoint: $ENDPOINT"
echo "Model: $MODEL"
echo ""

# 1. 测试服务是否运行
echo "[1] 测试服务连接..."
if curl -s --max-time 5 "$ENDPOINT/api/tags" > /dev/null 2>&1; then
    echo "✅ 服务连接正常"
    echo "已安装的模型:"
    curl -s "$ENDPOINT/api/tags" | jq -r '.models[].name' | sed 's/^/  - /'
else
    echo "❌ 服务连接失败"
    echo "请确保 ollama 服务正在运行: ollama serve"
    exit 1
fi

echo ""

# 2. 测试模型是否存在
echo "[2] 测试模型是否存在..."
MODEL_EXISTS=$(curl -s "$ENDPOINT/api/tags" | jq -r ".models[].name" | grep -E "^$MODEL" | head -1)
if [ -n "$MODEL_EXISTS" ]; then
    echo "✅ 模型存在: $MODEL_EXISTS"
else
    echo "❌ 模型不存在: $MODEL"
    echo "请先拉取模型: ollama pull $MODEL"
    exit 1
fi

echo ""

# 3. 测试生成速度
echo "[3] 测试生成速度..."
TEST_PROMPT='你是一个代码补全引擎。只输出代码，不要解释。
语言：TypeScript
光标前：const arr = [1, 2, 3];
const doubled = arr.
光标后：（空）
在光标处继续：'

BODY=$(cat <<EOF
{
  "model": "$MODEL",
  "prompt": "$TEST_PROMPT",
  "stream": false,
  "options": {
    "num_predict": 50,
    "temperature": 0.2,
    "top_p": 0.9
  }
}
EOF
)

START_TIME=$(date +%s%N)
RESPONSE=$(curl -s --max-time 30 -X POST "$ENDPOINT/api/generate" \
    -H "Content-Type: application/json" \
    -d "$BODY")

if [ $? -eq 0 ]; then
    END_TIME=$(date +%s%N)
    DURATION_MS=$((($END_TIME - $START_TIME) / 1000000))
    
    RESULT=$(echo "$RESPONSE" | jq -r '.response')
    
    echo "✅ 生成成功！"
    echo "响应时间: ${DURATION_MS}ms"
    echo "响应内容: \"$RESULT\""
    
    if [ $DURATION_MS -gt 5000 ]; then
        echo "⚠️  响应时间较慢（>5秒），建议检查 ollama 配置或使用更快的模型"
    elif [ $DURATION_MS -gt 3000 ]; then
        echo "⚠️  响应时间偏慢（>3秒）"
    else
        echo "✅ 响应速度正常"
    fi
else
    echo "❌ 生成失败"
    exit 1
fi

echo ""
echo "===== 测试完成 ====="

#!/bin/bash

echo "🦐 海鲜冷库温度监控系统 - 启动脚本"
echo "======================================"

echo "📦 安装 Node.js 依赖..."
cd node-server
npm install
cd ..

echo "📦 安装 Python 依赖..."
cd python-analyzer
pip3 install -r requirements.txt
cd ..

echo "📦 安装 React 依赖..."
cd react-client
npm install
cd ..

echo ""
echo "🚀 启动所有服务..."
echo ""

echo "🐍 启动 Python 分析服务 (端口 5001)..."
cd python-analyzer
python3 analyzer.py &
PYTHON_PID=$!
cd ..

sleep 3

echo "🟢 启动 Node.js 服务 (端口 3001)..."
cd node-server
node server.js &
NODE_PID=$!
cd ..

sleep 3

echo "⚛️  启动 React 前端 (端口 3000)..."
cd react-client
npm start &
REACT_PID=$!
cd ..

echo ""
echo "✅ 所有服务已启动！"
echo "   - Python 分析服务: http://localhost:5001"
echo "   - Node.js 服务: http://localhost:3001"
echo "   - React 前端: http://localhost:3000"
echo ""
echo "⚠️  按 Ctrl+C 停止所有服务"
echo "======================================"

cleanup() {
    echo ""
    echo "🛑 正在停止所有服务..."
    kill $PYTHON_PID 2>/dev/null
    kill $NODE_PID 2>/dev/null
    kill $REACT_PID 2>/dev/null
    echo "✅ 所有服务已停止"
    exit 0
}

trap cleanup SIGINT

wait

# 🦐 海鲜冷库温度监控系统

一个完整的冷库温度失控动态监控分析大屏，包含三个核心服务：

## 系统架构

```
温度计每秒发送数据 → Node.js 服务 → 存储数据 → 转发给 Python 分析服务
                                                       ↓
                                         计算温度上升趋势 → 检测异常 → 触发警报
                                                               ↓
                                                      React 可视化大屏
                                                     (温度曲线 + 警报闪红光)
```

## 项目结构

```
ba7/
├── node-server/          # Node.js 温度接收服务
│   ├── package.json
│   └── server.js         # 主服务文件
├── python-analyzer/      # Python 异常分析服务
│   ├── requirements.txt
│   └── analyzer.py       # 分析算法
├── react-client/         # React 前端可视化
│   ├── package.json
│   ├── public/
│   │   └── index.html
│   └── src/
│       ├── index.js
│       └── App.js
└── start-all.sh          # 一键启动脚本
```

## 功能说明

### 1. Node.js 服务 (端口 3001)
- 接收冷库温度计每秒发送的温度数据
- 存储到 SQLite 内存数据库
- 通过 Socket.io 实时推送给前端
- 转发数据给 Python 分析服务

### 2. Python 分析服务 (端口 5001)
- 使用 numpy 进行线性回归计算温度趋势
- 公式：温度上升速度 = 斜率（温度/秒）
- 检测三个异常条件：
  - 温度超标（超过阈值）
  - 温度快速上升（斜率 > 0.05°C/秒）
  - 温度加速上升（近期斜率 > 历史斜率 × 1.5）

### 3. React 前端 (端口 3000)
- 6个冷库状态实时监控
- 温度趋势曲线图
- 实时警报信息列表
- **严重警报时冷库格子闪红光**

## 快速启动

### 方式一：一键启动（推荐）

```bash
chmod +x start-all.sh
./start-all.sh
```

### 方式二：分别启动

**终端 1 - Python 分析服务：**
```bash
cd python-analyzer
pip install -r requirements.txt
python analyzer.py
```

**终端 2 - Node.js 服务：**
```bash
cd node-server
npm install
node server.js
```

**终端 3 - React 前端：**
```bash
cd react-client
npm install
npm start
```

## 访问地址

启动后，在浏览器中访问：**http://localhost:3000**

## 模拟故障

系统会在启动 **60秒后** 自动模拟一号冷库（CS-001）的故障：
- 温度以 0.3°C/0.5秒 的速度持续上升
- 当温度超标且加速上升时，会触发严重警报
- 一号冷库的格子会开始闪烁红光

## 技术栈

- **Node.js**: Express, Socket.io, SQLite
- **Python**: Flask, numpy
- **React**: Socket.io-client, Recharts

## API 接口

### Node.js 服务

- `GET /api/cold-storages` - 获取所有冷库信息
- `GET /api/temperature/:id` - 获取指定冷库的历史温度
- `POST /api/temperature` - 接收温度数据
- `POST /api/alert` - 接收警报并转发

### Python 服务

- `POST /analyze` - 分析温度数据
- `GET /status/:id` - 获取冷库状态
- `GET /health` - 健康检查

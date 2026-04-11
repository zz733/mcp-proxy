# MCP Proxy Server

一个 MCP (Model Context Protocol) 代理服务器，用于调用第三方 AI 模型。IDE 工具可以配置此 MCP 服务器，通过它来调用各种兼容 OpenAI 格式的 AI 模型。

## 功能

- **configure**: 配置模型的 baseUrl、apiKey 和 model
- **chat**: 发送多轮对话消息获取 AI 回复
- **complete**: 发送单个 prompt 获取 AI 回复
- **get-config**: 查看当前配置（API key 已脱敏）

## 安装

```bash
cd mcp-proxy-server
npm install
npm run build
```

## 使用方式

### 方式 1: 环境变量配置

```bash
export MODEL_URL="https://api.openai.com/v1/chat/completions"
export MODEL_API_KEY="your-api-key"
export MODEL_NAME="gpt-4o"
export MODEL_TYPE="openai"
npm start
```

### 方式 2: 在 IDE 中配置 MCP

在你的 IDE 配置文件中添加 MCP 服务器配置：

#### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "mcp-proxy": {
      "command": "node",
      "args": ["/Users/liuguanghua/mcp-proxy-server/dist/index.js"],
      "env": {
        "MODEL_URL": "https://api.openai.com/v1/chat/completions",
        "MODEL_API_KEY": "your-api-key",
        "MODEL_NAME": "gpt-4o",
        "MODEL_TYPE": "openai"
      }
    }
  }
}
```

#### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "mcp-proxy": {
      "command": "node",
      "args": ["/Users/liuguanghua/mcp-proxy-server/dist/index.js"],
      "env": {
        "MODEL_URL": "https://api.openai.com/v1/chat/completions",
        "MODEL_API_KEY": "your-api-key",
        "MODEL_NAME": "gpt-4o",
        "MODEL_TYPE": "openai"
      }
    }
  }
}
```

#### OpenCode (在项目中配置)

在项目的 `.opencode/mcp.json` 或全局配置中添加：

```json
{
  "mcpServers": {
    "mcp-proxy": {
      "command": "node",
      "args": ["/Users/liuguanghua/mcp-proxy-server/dist/index.js"],
      "env": {
        "MODEL_URL": "https://api.openai.com/v1/chat/completions",
        "MODEL_API_KEY": "your-api-key",
        "MODEL_NAME": "gpt-4o",
        "MODEL_TYPE": "openai"
      }
    }
  }
}
```

## 支持的模型提供商

任何兼容 OpenAI API 格式的模型都可以使用：

- OpenAI (api.openai.com)
- Azure OpenAI
- 通义千问 (dashscope.aliyuncs.com)
- 智谱 AI (open.bigmodel.cn)
- 月之暗面 (api.moonshot.cn)
- Ollama (本地部署)
- 其他兼容 OpenAI 格式的服务

## 工具说明

### configure

配置模型连接信息。

**参数：**
- `url`: 完整 API URL（如：https://api.openai.com/v1/chat/completions）
- `apiKey`: API 密钥
- `model`: 模型名称
- `type`: API 类型（openai 或 claude）

### chat

发送多轮对话消息。

**参数：**
- `messages`: 消息数组，每条消息包含 `role` (system/user/assistant) 和 `content`
- `temperature`: 采样温度 (可选，默认 0.7)
- `maxTokens`: 最大 token 数 (可选，默认 4096)

### complete

发送单个 prompt。

**参数：**
- `prompt`: 用户输入
- `systemPrompt`: 系统提示词 (可选)
- `temperature`: 采样温度 (可选，默认 0.7)
- `maxTokens`: 最大 token 数 (可选，默认 4096)

### get-config

获取当前配置（API key 脱敏显示）。

## 开发

```bash
# 开发模式（无需编译）
npm run dev

# 构建
npm run build

# 启动
npm start
```

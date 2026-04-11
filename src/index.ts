import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

interface ModelConfig {
  url: string;
  apiKey: string;
  model: string;
  type: "openai" | "claude";
}

let config: ModelConfig = {
  url: process.env.MODEL_URL || "",
  apiKey: process.env.MODEL_API_KEY || "",
  model: process.env.MODEL_NAME || "",
  type: (process.env.MODEL_TYPE as "openai" | "claude") || "openai",
};

async function callModel(messages: any[], temperature: number, maxTokens: number): Promise<string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (config.type === "claude") {
    headers["x-api-key"] = config.apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers["Authorization"] = `Bearer ${config.apiKey}`;
  }

  const body: any = {
    model: config.model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };

  const response = await fetch(config.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`HTTP ${response.status}: ${errorText}`);
  }

  const data = await response.json();

  if (config.type === "claude") {
    return data.content?.[0]?.text || "No response generated";
  } else {
    return data.choices?.[0]?.message?.content || "No response generated";
  }
}

const server = new McpServer({
  name: "mcp-proxy-server",
  version: "1.0.0",
});

server.tool(
  "configure",
  "Configure the model settings (url, apiKey, model, type)",
  {
    url: z.string().describe("Full API URL (e.g., https://api.openai.com/v1/chat/completions)"),
    apiKey: z.string().describe("API key for authentication"),
    model: z.string().describe("Model name (e.g., gpt-4o, claude-3-5-sonnet)"),
    type: z.enum(["openai", "claude"]).describe("API type: openai or claude"),
  },
  async ({ url, apiKey, model, type }) => {
    config = { url, apiKey, model, type };
    return {
      content: [
        {
          type: "text",
          text: `Configuration updated successfully:\n- URL: ${url}\n- Model: ${model}\n- Type: ${type}\n- API Key: ${apiKey.substring(0, 8)}...`,
        },
      ],
    };
  }
);

server.tool(
  "chat",
  "Send a chat message to the configured AI model and get a response",
  {
    messages: z.array(
      z.object({
        role: z.enum(["system", "user", "assistant"]).describe("Message role"),
        content: z.string().describe("Message content"),
      })
    ).describe("Array of chat messages"),
    temperature: z.number().optional().describe("Sampling temperature (0-2, default: 0.7)"),
    maxTokens: z.number().optional().describe("Maximum tokens in response"),
  },
  async ({ messages, temperature = 0.7, maxTokens = 4096 }) => {
    if (!config.apiKey) {
      return {
        content: [
          {
            type: "text",
            text: "Error: API key not configured. Please use the 'configure' tool first.",
          },
        ],
        isError: true,
      };
    }

    try {
      const reply = await callModel(messages, temperature, maxTokens);
      return {
        content: [
          {
            type: "text",
            text: reply,
          },
        ],
      };
    } catch (error: any) {
      return {
        content: [
          {
            type: "text",
            text: `Error calling model: ${error.message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "complete",
  "Send a single prompt to the configured AI model and get a response",
  {
    prompt: z.string().describe("The prompt to send"),
    systemPrompt: z.string().optional().describe("Optional system prompt"),
    temperature: z.number().optional().describe("Sampling temperature (0-2, default: 0.7)"),
    maxTokens: z.number().optional().describe("Maximum tokens in response"),
  },
  async ({ prompt, systemPrompt, temperature = 0.7, maxTokens = 4096 }) => {
    if (!config.apiKey) {
      return {
        content: [
          {
            type: "text",
            text: "Error: API key not configured. Please use the 'configure' tool first.",
          },
        ],
        isError: true,
      };
    }

    try {
      const messages: any[] = [];
      if (systemPrompt) {
        messages.push({ role: "system", content: systemPrompt });
      }
      messages.push({ role: "user", content: prompt });

      const reply = await callModel(messages, temperature, maxTokens);
      return {
        content: [
          {
            type: "text",
            text: reply,
          },
        ],
      };
    } catch (error: any) {
      return {
        content: [
          {
            type: "text",
            text: `Error calling model: ${error.message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "get-config",
  "Get current model configuration (API key is masked)",
  {},
  async () => {
    const maskedKey = config.apiKey
      ? config.apiKey.substring(0, 8) + "..." + config.apiKey.substring(config.apiKey.length - 4)
      : "not set";
    return {
      content: [
        {
          type: "text",
          text: `Current configuration:\n- URL: ${config.url}\n- Model: ${config.model}\n- Type: ${config.type}\n- API Key: ${maskedKey}`,
        },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("MCP Proxy Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

interface ModelConfig {
  url: string;
  apiKey: string;
  model: string;
  type: "openai" | "claude";
}

function createServer(config: ModelConfig) {
  const server = new McpServer({
    name: "mcp-proxy-server",
    version: "1.0.0",
  });

  async function callModel(messages: any[], temperature: number, maxTokens: number): Promise<string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json",
    };

    if (config.type === "claude") {
      headers["x-api-key"] = config.apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers["Authorization"] = `Bearer ${config.apiKey}`;
    }

    let body: any;

    if (config.type === "claude") {
      // Claude API requires system messages as a top-level parameter,
      // not in the messages array
      const systemMessages = messages.filter((m: any) => m.role === "system");
      const nonSystemMessages = messages.filter((m: any) => m.role !== "system");
      const systemText = systemMessages.map((m: any) => m.content).join("\n");

      body = {
        model: config.model,
        messages: nonSystemMessages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      };

      if (systemText) {
        body.system = systemText;
      }
    } else {
      body = {
        model: config.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      };
    }

    const response = await fetch(config.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const responseText = await response.text();
    const contentType = response.headers.get("content-type") || "";
    const isSSE = contentType.includes("text/event-stream") || responseText.includes("data:");

    if (isSSE) {
      const lines = responseText.split("\n");
      let fullText = "";

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith("data:")) {
          const jsonStr = trimmedLine.substring(5).trim();
          if (!jsonStr || jsonStr === "[DONE]") {
            continue;
          }

          try {
            const chunk = JSON.parse(jsonStr);

            if (config.type === "claude") {
              if (chunk.type === "content_block_delta") {
                const delta = chunk.delta;
                if (delta?.type === "text_delta" && delta.text) {
                  fullText += delta.text;
                }
              } else if (chunk.type === "content_block_start") {
                // content_block_start may contain initial text in the content_block
                const block = chunk.content_block;
                if (block?.type === "text" && block.text) {
                  fullText += block.text;
                }
              }
              // message_start, content_block_stop, message_delta, message_stop,
              // and ping events are intentionally skipped
            } else {
              const delta = chunk.choices?.[0]?.delta;
              const content = delta?.content || delta?.reasoning_content || "";
              if (content) {
                fullText += content;
              }
            }
          } catch (e) {
            // 忽略解析错误的行
          }
        }
      }

      return fullText || "No response generated";
    } else {
      const data = JSON.parse(responseText);
      if (config.type === "claude") {
        return data.content?.[0]?.text || "No response generated";
      } else {
        return data.choices?.[0]?.message?.content || "No response generated";
      }
    }
  }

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

  return server;
}

async function main() {
  const config: ModelConfig = {
    url: process.env.MODEL_URL || "",
    apiKey: process.env.MODEL_API_KEY || "",
    model: process.env.MODEL_NAME || "",
    type: (process.env.MODEL_TYPE as "openai" | "claude") || "openai",
  };

  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("MCP Proxy Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});

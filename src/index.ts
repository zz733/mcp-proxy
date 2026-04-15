import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Maximum allowed length for user-supplied text fields to prevent abuse
const MAX_CONTENT_LENGTH = 100_000;
const MAX_PROMPT_LENGTH = 100_000;
const MAX_ERROR_LENGTH = 500;

/**
 * Validate that a URL is safe to use as an API endpoint.
 * Blocks private/internal IPs and non-HTTP(S) schemes to prevent SSRF.
 */
function validateUrl(urlString: string): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return { valid: false, reason: "Invalid URL format" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, reason: "Only http and https protocols are allowed" };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block cloud metadata endpoints
  if (hostname === "169.254.169.254" || hostname === "metadata.google.internal") {
    return { valid: false, reason: "Cloud metadata endpoints are not allowed" };
  }

  // Block link-local and loopback ranges (except explicit localhost for dev)
  const ipv4Match = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 127) return { valid: false, reason: "Loopback addresses are not allowed" };
    if (a === 10) return { valid: false, reason: "Private network addresses are not allowed" };
    if (a === 172 && b >= 16 && b <= 31) return { valid: false, reason: "Private network addresses are not allowed" };
    if (a === 192 && b === 168) return { valid: false, reason: "Private network addresses are not allowed" };
    if (a === 169 && b === 254) return { valid: false, reason: "Link-local addresses are not allowed" };
    if (a === 0) return { valid: false, reason: "Invalid address" };
  }

  if (hostname === "[::1]") {
    return { valid: false, reason: "Loopback addresses are not allowed" };
  }

  return { valid: true };
}

/** Mask an API key for safe display — only reveals the last 4 characters. */
function maskApiKey(key: string): string {
  if (!key) return "not set";
  if (key.length <= 4) return "****";
  return "****" + key.substring(key.length - 4);
}

/** Truncate and sanitize an upstream error message to prevent information leakage. */
function sanitizeErrorMessage(message: string): string {
  if (message.length <= MAX_ERROR_LENGTH) return message;
  return message.substring(0, MAX_ERROR_LENGTH) + "... (truncated)";
}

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

    const body: any = {
      model: config.model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: true,
    };

    const response = await fetch(config.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${sanitizeErrorMessage(errorText)}`);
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
                if (delta?.type === "text_delta") {
                  fullText += delta?.text || "";
                }
              } else if (chunk.type === "message_start") {
                fullText += chunk.message?.content?.[0]?.text || "";
              }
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
      url: z.string().url().describe("Full API URL (e.g., https://api.openai.com/v1/chat/completions)"),
      apiKey: z.string().describe("API key for authentication"),
      model: z.string().describe("Model name (e.g., gpt-4o, claude-3-5-sonnet)"),
      type: z.enum(["openai", "claude"]).describe("API type: openai or claude"),
    },
    async ({ url, apiKey, model, type }) => {
      const urlCheck = validateUrl(url);
      if (!urlCheck.valid) {
        return {
          content: [
            {
              type: "text",
              text: `Error: Invalid URL — ${urlCheck.reason}`,
            },
          ],
          isError: true,
        };
      }

      config = { url, apiKey, model, type };
      return {
        content: [
          {
            type: "text",
            text: `Configuration updated successfully:\n- URL: ${url}\n- Model: ${model}\n- Type: ${type}\n- API Key: ${maskApiKey(apiKey)}`,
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
          content: z.string().max(MAX_CONTENT_LENGTH).describe("Message content"),
        })
      ).describe("Array of chat messages"),
      temperature: z.number().min(0).max(2).optional().describe("Sampling temperature (0-2, default: 0.7)"),
      maxTokens: z.number().int().min(1).max(128000).optional().describe("Maximum tokens in response (1-128000)"),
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
      prompt: z.string().max(MAX_PROMPT_LENGTH).describe("The prompt to send"),
      systemPrompt: z.string().max(MAX_PROMPT_LENGTH).optional().describe("Optional system prompt"),
      temperature: z.number().min(0).max(2).optional().describe("Sampling temperature (0-2, default: 0.7)"),
      maxTokens: z.number().int().min(1).max(128000).optional().describe("Maximum tokens in response (1-128000)"),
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
      const maskedKey = maskApiKey(config.apiKey);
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

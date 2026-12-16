import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAnthropicPayload,
  callChatCompletion,
  extractJsonObject,
  isAnthropicNativeEndpoint,
  isUnsupportedTemperatureError,
  parseSseBodyToContent,
  shouldOmitTemperature,
} from "./llmClient";

describe("llmClient reasoning model temperature compatibility & Anthropic adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("proactively omits temperature for GPT-6, GPT-5, o1/o3/o4, and deepseek-reasoner", () => {
    expect(shouldOmitTemperature("gpt-6")).toBe(true);
    expect(shouldOmitTemperature("gpt-6-mini", "medium")).toBe(true);
    expect(shouldOmitTemperature("openai/gpt-6", "default")).toBe(true);
    expect(shouldOmitTemperature("gpt-5.4", "high")).toBe(true);
    expect(shouldOmitTemperature("o3-mini")).toBe(true);
    expect(shouldOmitTemperature("o4-mini")).toBe(true);
    expect(shouldOmitTemperature("deepseek-reasoner")).toBe(true);

    // Explicitly disabling reasoning on GPT-6/5 allows temperature
    expect(shouldOmitTemperature("gpt-6", "none")).toBe(false);
    // Standard non-reasoning models keep temperature
    expect(shouldOmitTemperature("gpt-4o", "default")).toBe(false);
    expect(shouldOmitTemperature("deepseek-chat", "default")).toBe(false);
    expect(shouldOmitTemperature("gemini-2.5-flash", "default")).toBe(false);
  });

  it("detects HTTP 400 unsupported temperature errors accurately", () => {
    expect(
      isUnsupportedTemperatureError(
        400,
        '{"error":{"message":"Unsupported parameter: temperature is not supported when reasoning is enabled"}}',
      ),
    ).toBe(true);
    expect(isUnsupportedTemperatureError(401, "Invalid API key temperature")).toBe(false);
    expect(isUnsupportedTemperatureError(400, "Invalid model ID")).toBe(false);
  });

  it("retries without temperature when an unknown model rejects temperature with HTTP 400", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(parsed);
      if (bodies.length === 1) {
        return {
          status: 400,
          ok: false,
          text: async () =>
            '{"error":{"message":"Unsupported parameter: temperature is not supported with this model"}}',
        };
      }
      return {
        status: 200,
        ok: true,
        text: async () => JSON.stringify({ choices: [{ message: { content: "PONG" } }] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await callChatCompletion({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "future-reasoning-model",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0.2,
    });

    expect(out).toBe("PONG");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toHaveProperty("temperature", 0.2);
    expect(bodies[1]).not.toHaveProperty("temperature");
  });

  it("builds native Anthropic Messages API payload with system, image blocks, and thinking", () => {
    expect(isAnthropicNativeEndpoint("https://api.anthropic.com/v1")).toBe(true);
    expect(isAnthropicNativeEndpoint("https://api.openai.com/v1")).toBe(false);

    const payload = buildAnthropicPayload({
      model: "claude-sonnet-4-6",
      reasoningEffort: "medium",
      messages: [
        { role: "system", content: "You are a tutor." },
        {
          role: "user",
          content: [
            { type: "text", text: "Read this formula" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          ],
        },
      ],
    });

    expect(payload.system).toBe("You are a tutor.");
    expect(payload).not.toHaveProperty("temperature");
    expect(payload.thinking).toEqual({ type: "enabled", budget_tokens: 4096 });
    expect(payload.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Read this formula" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: "AAAA" },
          },
        ],
      },
    ]);
  });

  it("parses OpenAI and Anthropic SSE streams and returns null for plain JSON", () => {
    const openaiSse = [
      'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}',
      'data: {"choices":[{"delta":{"content":"Hello "}}]}',
      'data: {"choices":[{"delta":{"content":"World"}}]}',
      "data: [DONE]",
    ].join("\n");
    expect(parseSseBodyToContent(openaiSse, "openai")).toBe("Hello World");

    const anthropicSse = [
      "event: content_block_delta",
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi "}}',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude"}}',
    ].join("\n");
    expect(parseSseBodyToContent(anthropicSse, "anthropic")).toBe("Hi Claude");

    expect(parseSseBodyToContent('{"choices":[{"message":{"content":"Plain"}}]}', "openai")).toBeNull();
  });

  it("extracts JSON object safely even when bodyMarkdown contains inner ```mermaid code fences", () => {
    const raw = [
      "```json",
      "{",
      '  "steps": [',
      "    {",
      '      "stepType": "teach",',
      '      "bodyMarkdown": "Overview:\\n```mermaid\\ngraph TD\\nA-->B\\n```"',
      "    }",
      "  ]",
      "}",
      "```",
    ].join("\n");

    const parsed = extractJsonObject(raw) as { steps: Array<{ bodyMarkdown: string }> };
    expect(parsed.steps).toHaveLength(1);
    expect(parsed.steps[0].bodyMarkdown).toContain("```mermaid");
  });

  it("extracts valid JSON object even when trailing notes contain braces or a second JSON block", () => {
    const rawWithTrailingBraces = [
      "```json",
      '{"items": [{"cardId": "c1", "prompt": "Test {brace} inside string?"}]}',
      "```",
      "Note: format uses {{c1::cloze}} syntax {extra}.",
    ].join("\n");
    const parsed1 = extractJsonObject(rawWithTrailingBraces) as { items: Array<{ cardId: string }> };
    expect(parsed1.items[0].cardId).toBe("c1");

    const concatenated = '{"a": 1, "b": 2}\n{"extra": true}';
    const parsed2 = extractJsonObject(concatenated) as { a: number; b: number };
    expect(parsed2.a).toBe(1);
    expect(parsed2.b).toBe(2);
  });
});

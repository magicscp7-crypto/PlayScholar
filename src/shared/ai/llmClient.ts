import {
  formatMessagesForManualBridge,
  requestManualBridge,
} from "../../main-window/pipeline/manualBridge";
import type { ReasoningEffort } from "../ipc/documents";

export function balanceInlineLatex(text: string): string {
  const withoutBlock = text.replace(/\$\$[\s\S]*?\$\$/g, "").replace(/\\\$/g, "");
  const count = (withoutBlock.match(/\$/g) ?? []).length;
  return count % 2 === 1 ? `${text}$` : text;
}

export function sanitizeClozeQuestion(
  question: string,
  answer: string,
): { text: string; fixed: boolean } {
  let out = balanceInlineLatex(question.trim());
  if (!/\{\{c\d+::.+?\}\}/.test(out)) {
    const ans = answer.trim();
    if (ans && out.includes(ans)) {
      out = out.replace(ans, `{{c1::${ans}}}`);
    } else if (ans) {
      out = `${out} {{c1::${ans}}}`;
    }
    return { text: out, fixed: true };
  }
  return { text: out, fixed: false };
}

export function extractJsonObject(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI response did not contain a valid JSON object.");
  }
  const slice = candidate.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch (firstErr) {
    const sanitized = slice
      .replace(/(?<!\\)\\([[\]{}_*])/g, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    try {
      return JSON.parse(sanitized);
    } catch {
      throw firstErr;
    }
  }
}

/**
 * Determines whether `temperature` should be proactively omitted from the request payload.
 * OpenAI reasoning models (o1/o3/o4, GPT-5/GPT-6 when reasoning is active or default),
 * DeepSeek Reasoner / R1, and Claude with extended thinking enabled reject custom temperature.
 */
export function shouldOmitTemperature(
  model: string,
  reasoningEffort?: ReasoningEffort,
): boolean {
  const normalized = model.trim().toLowerCase();
  if (!normalized) return false;

  // OpenAI o1 / o3 / o4 reasoning families always reject temperature
  if (/(?:^|\/)o(?:1|3|4)(?:[-.\d]|$)/i.test(normalized)) {
    return true;
  }

  // OpenAI GPT-5 / GPT-6 families reject temperature whenever reasoning is not explicitly disabled
  if (/(?:^|\/)gpt-(?:5|6)(?:[-.\d]|$)/i.test(normalized)) {
    return reasoningEffort !== "none";
  }

  // DeepSeek Reasoner / R1 models do not accept temperature on many endpoints
  if (/deepseek-reasoner|(?:^|\/|-)r1(?:[-.\d]|$)/i.test(normalized)) {
    return true;
  }

  // Claude extended thinking forbids non-1.0 temperature
  if (
    /claude/i.test(normalized) &&
    reasoningEffort &&
    reasoningEffort !== "default" &&
    reasoningEffort !== "none"
  ) {
    return true;
  }

  return false;
}

/**
 * Detects HTTP 400 error payloads caused by an unsupported `temperature` parameter,
 * allowing transparent single-shot retry without `temperature` for future reasoning models.
 */
export function isUnsupportedTemperatureError(status: number, body: string): boolean {
  if (status !== 400) return false;
  const lower = body.toLowerCase();
  return (
    lower.includes("temperature") &&
    (lower.includes("unsupported") ||
      lower.includes("not supported") ||
      lower.includes("cannot be set") ||
      lower.includes("does not support") ||
      lower.includes("invalid") ||
      lower.includes("reasoning"))
  );
}

export function isAnthropicNativeEndpoint(baseUrl: string): boolean {
  return /api\.anthropic\.com/i.test(baseUrl.trim());
}

interface GenericMessage {
  role?: string;
  content?: unknown;
}

/**
 * Converts OpenAI-style chat messages (including multimodal image_url data URLs)
 * into Anthropic Messages API payload format.
 */
export function buildAnthropicPayload(params: {
  model: string;
  messages: unknown[];
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (const rawMsg of params.messages) {
    const msg = (rawMsg ?? {}) as GenericMessage;
    const role = msg.role === "assistant" ? "assistant" : msg.role === "system" ? "system" : "user";

    if (role === "system") {
      if (typeof msg.content === "string" && msg.content.trim()) {
        systemParts.push(msg.content.trim());
      }
      continue;
    }

    if (typeof msg.content === "string") {
      anthropicMessages.push({ role, content: msg.content });
      continue;
    }

    if (Array.isArray(msg.content)) {
      const blocks: unknown[] = [];
      for (const part of msg.content) {
        const p = part as { type?: string; text?: string; image_url?: { url?: string } };
        if (p?.type === "text" && typeof p.text === "string") {
          blocks.push({ type: "text", text: p.text });
        } else if (p?.type === "image_url" && typeof p.image_url?.url === "string") {
          const dataMatch = p.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
          if (dataMatch) {
            blocks.push({
              type: "image",
              source: {
                type: "base64",
                media_type: dataMatch[1],
                data: dataMatch[2],
              },
            });
          } else {
            blocks.push({
              type: "image",
              source: {
                type: "url",
                url: p.image_url.url,
              },
            });
          }
        }
      }
      anthropicMessages.push({ role, content: blocks.length > 0 ? blocks : "" });
    }
  }

  const thinkingEnabled =
    params.reasoningEffort &&
    params.reasoningEffort !== "default" &&
    params.reasoningEffort !== "none";

  const payload: Record<string, unknown> = {
    model: params.model,
    max_tokens: thinkingEnabled ? 8192 : 4096,
    messages: anthropicMessages,
  };

  if (systemParts.length > 0) {
    payload.system = systemParts.join("\n\n");
  }

  if (thinkingEnabled) {
    const budgetMap: Record<string, number> = {
      low: 2048,
      medium: 4096,
      high: 6144,
    };
    payload.thinking = {
      type: "enabled",
      budget_tokens: budgetMap[params.reasoningEffort!] ?? 4096,
    };
  } else if (!shouldOmitTemperature(params.model, params.reasoningEffort)) {
    payload.temperature = params.temperature ?? 0.2;
  }

  return payload;
}

async function postJsonHttp(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ status: number; ok: boolean; body: string }> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<{ status: number; ok: boolean; body: string }>("proxy_http_json", {
      req: {
        url,
        method: "POST",
        headers,
        body,
      },
    });
  }

  const resp = await fetch(url, {
    method: "POST",
    headers,
    body,
  });
  const text = await resp.text().catch(() => "");
  return { status: resp.status, ok: resp.ok, body: text };
}

export async function callChatCompletion(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: unknown[];
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  allowManualBridge?: boolean;
  bridgeTitle?: string;
  validateBridgeResponse?: (raw: string) => void;
}): Promise<string> {
  const isManual =
    params.baseUrl.startsWith("manual://") || params.model === "manual-bridge";
  if (isManual) {
    if (params.allowManualBridge === false) {
      throw new Error("当前为手动桥接模式，实时动态出题需要配置可直接调用的 API Key 或本地 Ollama。");
    }
    const { promptText, hasImages } = formatMessagesForManualBridge(params.messages);
    return requestManualBridge({
      title: params.bridgeTitle ?? "手动桥接 AI 调用（桌面端 / 网页端）",
      promptText,
      hasImages,
      validate: params.validateBridgeResponse,
    });
  }

  const cleanBase = params.baseUrl.replace(/\/+$/, "");

  // Native Anthropic Claude Messages API support
  if (isAnthropicNativeEndpoint(cleanBase)) {
    const url = cleanBase.endsWith("/messages") ? cleanBase : `${cleanBase}/messages`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (params.apiKey.trim()) {
      headers["x-api-key"] = params.apiKey.trim();
    }

    const payload = buildAnthropicPayload({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      reasoningEffort: params.reasoningEffort,
    });

    let res = await postJsonHttp(url, headers, JSON.stringify(payload));
    if (!res.ok && "temperature" in payload && isUnsupportedTemperatureError(res.status, res.body)) {
      const retryPayload = { ...payload };
      delete retryPayload.temperature;
      res = await postJsonHttp(url, headers, JSON.stringify(retryPayload));
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.body.slice(0, 240)}`);
    }

    const data = JSON.parse(res.body) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const textContent = (data.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text!)
      .join("\n")
      .trim();
    if (!textContent) {
      throw new Error("Empty response from Anthropic API.");
    }
    return textContent;
  }

  // OpenAI-compatible Chat Completions API
  const url = cleanBase.endsWith("/chat/completions")
    ? cleanBase
    : `${cleanBase}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const payload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
  };

  if (!shouldOmitTemperature(params.model, params.reasoningEffort)) {
    payload.temperature = params.temperature ?? 0.2;
  }

  if (params.reasoningEffort && params.reasoningEffort !== "default") {
    const isDashScopeQwen =
      /dashscope\.aliyuncs\.com/i.test(params.baseUrl) || /qwen/i.test(params.model);
    if (isDashScopeQwen) {
      if (params.reasoningEffort === "none") {
        payload.enable_thinking = false;
      } else {
        payload.enable_thinking = true;
        payload.reasoning_effort = params.reasoningEffort;
      }
    } else {
      payload.reasoning_effort = params.reasoningEffort;
    }
  }

  let res = await postJsonHttp(url, headers, JSON.stringify(payload));

  // Automatic fallback: if a reasoning model rejects `temperature` with HTTP 400, strip and retry once
  if (!res.ok && "temperature" in payload && isUnsupportedTemperatureError(res.status, res.body)) {
    const retryPayload = { ...payload };
    delete retryPayload.temperature;
    res = await postJsonHttp(url, headers, JSON.stringify(retryPayload));
  }

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.body.slice(0, 240)}`);
  }

  const data = JSON.parse(res.body) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Empty response from AI provider.");
  }
  return content;
}

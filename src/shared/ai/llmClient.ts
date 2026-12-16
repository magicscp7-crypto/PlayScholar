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

function tryParseJsonSlice(slice: string): { ok: true; value: unknown } | { ok: false; error: unknown } {
  try {
    return { ok: true, value: JSON.parse(slice) };
  } catch (firstErr) {
    const sanitized = slice
      .replace(/(?<!\\)\\([[\]{}_*])/g, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    try {
      return { ok: true, value: JSON.parse(sanitized) };
    } catch {
      return { ok: false, error: firstErr };
    }
  }
}

/**
 * Scans `text` for balanced top-level `{ ... }` slices while respecting JSON string literals
 * and escape sequences, preventing trailing notes (containing `}` or extra JSON blocks) from
 * causing `Unexpected non-whitespace character after JSON`.
 */
export function extractBalancedJsonSlices(text: string): string[] {
  const slices: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          slices.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return slices;
}

export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();

  // Candidate 1: strip outer ```json ... ``` wrapper greedily (safe when JSON strings contain inner ```mermaid blocks)
  const candidates: string[] = [];
  const outerFence = trimmed.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  if (outerFence) {
    candidates.push(outerFence[1].trim());
  }

  // Candidate 2: raw string directly (handles prose before/after JSON and inner ``` code blocks)
  candidates.push(trimmed);

  // Candidate 3: explicit ```json ... ``` block (greedy up to last ```)
  const jsonFenceStart = trimmed.search(/```json\b/i);
  if (jsonFenceStart !== -1) {
    const afterHeader = trimmed.slice(jsonFenceStart).replace(/^```json\b\s*/i, "");
    const lastFence = afterHeader.lastIndexOf("```");
    candidates.push((lastFence !== -1 ? afterHeader.slice(0, lastFence) : afterHeader).trim());
  }

  let lastParseErr: unknown = null;
  for (const candidate of candidates) {
    // Pass A: greedy first '{' to last '}' (fast path for normal responses)
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      const res = tryParseJsonSlice(candidate.slice(start, end + 1));
      if (res.ok) return res.value;
      lastParseErr = res.error;
    }

    // Pass B: string-aware balanced top-level `{ ... }` scanner (handles trailing text/braces
    // or concatenated JSON objects that trigger `Unexpected non-whitespace character after JSON`)
    const balanced = extractBalancedJsonSlices(candidate).sort((a, b) => b.length - a.length);
    for (const slice of balanced) {
      const res = tryParseJsonSlice(slice);
      if (res.ok) return res.value;
      lastParseErr = res.error;
    }
  }

  if (lastParseErr) {
    throw lastParseErr;
  }
  const preview = trimmed.replace(/\s+/g, " ").slice(0, 140);
  throw new Error(
    preview
      ? `AI response did not contain a valid JSON object. (Preview: ${preview})`
      : "AI response did not contain a valid JSON object.",
  );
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
    max_tokens: thinkingEnabled ? 16384 : 8192,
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

const AI_STREAM_PREF_KEY = "playscholar_ai_stream_enabled";

export interface AiStreamLiveState {
  active: boolean;
  model: string;
  chars: number;
  reasoningChars: number;
  startedAt: number;
}

type StreamListener = (state: AiStreamLiveState | null) => void;
const streamListeners = new Set<StreamListener>();
let currentStreamState: AiStreamLiveState | null = null;
let lastStreamEmitAt = 0;
let pendingStreamTimer: ReturnType<typeof setTimeout> | null = null;
const STREAM_EMIT_MIN_INTERVAL_MS = 250;

function flushStreamState(next: AiStreamLiveState | null): void {
  if (pendingStreamTimer !== null) {
    clearTimeout(pendingStreamTimer);
    pendingStreamTimer = null;
  }
  lastStreamEmitAt = Date.now();
  currentStreamState = next;
  for (const listener of streamListeners) {
    try {
      listener(next);
    } catch {
      // ignore listener errors
    }
  }
}

function emitStreamState(next: AiStreamLiveState | null): void {
  // Always flush immediately on stream start (0 chars) or stream end (null / inactive)
  if (!next || !next.active || (next.chars === 0 && next.reasoningChars === 0)) {
    flushStreamState(next);
    return;
  }
  currentStreamState = next;
  const elapsed = Date.now() - lastStreamEmitAt;
  if (elapsed >= STREAM_EMIT_MIN_INTERVAL_MS) {
    flushStreamState(next);
  } else if (pendingStreamTimer === null) {
    pendingStreamTimer = setTimeout(() => {
      pendingStreamTimer = null;
      flushStreamState(currentStreamState);
    }, STREAM_EMIT_MIN_INTERVAL_MS - elapsed);
  }
}

export function subscribeAiStreamProgress(listener: StreamListener): () => void {
  streamListeners.add(listener);
  listener(currentStreamState);
  return () => {
    streamListeners.delete(listener);
  };
}

export function loadAiStreamEnabled(): boolean {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(AI_STREAM_PREF_KEY) : null;
    if (raw === null) return true; // Default ON
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveAiStreamEnabled(enabled: boolean): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(AI_STREAM_PREF_KEY, enabled ? "true" : "false");
    }
  } catch {
    // ignore storage errors
  }
  return enabled;
}

/**
 * Parses an SSE response body (`data: ...` lines) into assembled assistant text.
 * Returns `null` if the body is not SSE (e.g., plain JSON response from a server that ignored `stream: true`).
 */
export function parseSseBodyToContent(
  rawBody: string,
  provider: "openai" | "anthropic",
): string | null {
  const trimmed = rawBody.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") && !trimmed.includes("\ndata:") && !trimmed.startsWith("data:")) {
    return null;
  }

  let sawDataLine = false;
  const parts: string[] = [];

  for (const rawLine of rawBody.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    sawDataLine = true;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;

    try {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      if (provider === "anthropic") {
        if (parsed.type === "content_block_delta") {
          const delta = parsed.delta as { text?: string } | undefined;
          if (typeof delta?.text === "string") {
            parts.push(delta.text);
          }
        }
      } else {
        const choices = parsed.choices as
          | Array<{ delta?: { content?: string }; message?: { content?: string } }>
          | undefined;
        const deltaContent = choices?.[0]?.delta?.content;
        if (typeof deltaContent === "string") {
          parts.push(deltaContent);
        } else if (typeof choices?.[0]?.message?.content === "string") {
          parts.push(choices[0].message.content);
        }
      }
    } catch {
      // Ignore partial or non-JSON keepalive lines
    }
  }

  if (!sawDataLine) return null;
  return parts.join("");
}

function isUnsupportedStreamError(status: number, body: string): boolean {
  if (status < 400 || status >= 500) return false;
  return /stream|streaming|sse|not\s*supported/i.test(body);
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

async function postStreamHttp(
  url: string,
  headers: Record<string, string>,
  body: string,
  model: string,
): Promise<{ status: number; ok: boolean; body: string }> {
  const streamId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = Date.now();
  emitStreamState({ active: true, model, chars: 0, reasoningChars: 0, startedAt });

  try {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const [{ invoke }, { listen }] = await Promise.all([
        import("@tauri-apps/api/core"),
        import("@tauri-apps/api/event"),
      ]);
      const unlisten = await listen<{ streamId: string; chars: number; reasoningChars: number }>(
        "ai-stream-progress",
        (ev) => {
          if (ev.payload?.streamId !== streamId) return;
          emitStreamState({
            active: true,
            model,
            chars: ev.payload.chars ?? 0,
            reasoningChars: ev.payload.reasoningChars ?? 0,
            startedAt,
          });
        },
      );
      try {
        return await invoke<{ status: number; ok: boolean; body: string }>("proxy_http_stream", {
          req: {
            url,
            method: "POST",
            headers,
            body,
          },
          streamId,
        });
      } finally {
        unlisten();
      }
    }

    const resp = await fetch(url, {
      method: "POST",
      headers,
      body,
    });
    if (!resp.ok || !resp.body) {
      const text = await resp.text().catch(() => "");
      return { status: resp.status, ok: resp.ok, body: text };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let fullBody = "";
    let chars = 0;
    let reasoningChars = 0;
    let lineBuf = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunkText = decoder.decode(value, { stream: true });
      fullBody += chunkText;
      lineBuf += chunkText;
      let nl = lineBuf.indexOf("\n");
      while (nl !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (line.startsWith("data:")) {
          const data = line.slice(5).trim();
          if (data && data !== "[DONE]") {
            try {
              const obj = JSON.parse(data) as Record<string, unknown>;
              const choices = obj.choices as
                | Array<{ delta?: { content?: string; reasoning_content?: string } }>
                | undefined;
              const c = choices?.[0]?.delta?.content;
              const r = choices?.[0]?.delta?.reasoning_content;
              if (typeof c === "string") chars += c.length;
              if (typeof r === "string") reasoningChars += r.length;
              if (obj.type === "content_block_delta") {
                const delta = obj.delta as { text?: string; thinking?: string } | undefined;
                if (typeof delta?.text === "string") chars += delta.text.length;
                if (typeof delta?.thinking === "string") reasoningChars += delta.thinking.length;
              }
            } catch {
              // ignore non-JSON SSE lines
            }
          }
        }
        nl = lineBuf.indexOf("\n");
      }
      emitStreamState({ active: true, model, chars, reasoningChars, startedAt });
    }
    fullBody += decoder.decode();
    return { status: resp.status, ok: resp.ok, body: fullBody };
  } finally {
    emitStreamState(null);
  }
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
  bridgeSourceFile?: string;
  bridgePageRange?: string;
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
      sourceFile: params.bridgeSourceFile,
      pageRange: params.bridgePageRange,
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

    const useStream = loadAiStreamEnabled();
    const sendAnthropic = (p: Record<string, unknown>, stream: boolean) =>
      stream
        ? postStreamHttp(url, headers, JSON.stringify({ ...p, stream: true }), params.model)
        : postJsonHttp(url, headers, JSON.stringify(p));

    let res = await sendAnthropic(payload, useStream);
    if (!res.ok && "temperature" in payload && isUnsupportedTemperatureError(res.status, res.body)) {
      const retryPayload = { ...payload };
      delete retryPayload.temperature;
      res = await sendAnthropic(retryPayload, useStream);
    }
    // Auto-fallback to non-streaming if endpoint rejects stream: true
    if (useStream && !res.ok && isUnsupportedStreamError(res.status, res.body)) {
      const fallbackPayload = { ...payload };
      delete fallbackPayload.stream;
      res = await postJsonHttp(url, headers, JSON.stringify(fallbackPayload));
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.body.slice(0, 240)}`);
    }

    if (useStream) {
      const streamedText = parseSseBodyToContent(res.body, "anthropic");
      if (streamedText && streamedText.trim()) {
        return streamedText.trim();
      }
      // If SSE returned empty content, fallback once to non-streaming
      if (streamedText !== null) {
        const fbRes = await postJsonHttp(url, headers, JSON.stringify(payload));
        if (fbRes.ok) res = fbRes;
      }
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

  const useStream = loadAiStreamEnabled();
  const sendOpenAi = (p: Record<string, unknown>, stream: boolean) =>
    stream
      ? postStreamHttp(url, headers, JSON.stringify({ ...p, stream: true }), params.model)
      : postJsonHttp(url, headers, JSON.stringify(p));

  let activePayload = payload;
  let res = await sendOpenAi(activePayload, useStream);

  // Automatic fallback: if a reasoning model rejects `temperature` with HTTP 400, strip and retry once
  if (!res.ok && "temperature" in activePayload && isUnsupportedTemperatureError(res.status, res.body)) {
    const retryPayload = { ...activePayload };
    delete retryPayload.temperature;
    activePayload = retryPayload;
    res = await sendOpenAi(activePayload, useStream);
  }

  // Automatic fallback: if the provider rejects `stream: true`, seamlessly retry non-streaming
  if (useStream && !res.ok && isUnsupportedStreamError(res.status, res.body)) {
    res = await postJsonHttp(url, headers, JSON.stringify(activePayload));
  }

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.body.slice(0, 240)}`);
  }

  if (useStream) {
    const streamedContent = parseSseBodyToContent(res.body, "openai");
    if (streamedContent && streamedContent.trim()) {
      return streamedContent;
    }
    // If SSE stream was recognized but yielded empty content, fallback once to non-streaming
    if (streamedContent !== null) {
      const fbRes = await postJsonHttp(url, headers, JSON.stringify(activePayload));
      if (fbRes.ok) res = fbRes;
    }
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

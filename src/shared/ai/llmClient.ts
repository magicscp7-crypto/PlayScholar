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

  const url = `${params.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const payload: Record<string, unknown> = {
    model: params.model,
    temperature: params.temperature ?? 0.2,
    messages: params.messages,
  };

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

  const requestBody = JSON.stringify(payload);

  let rawResponseText: string;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    const proxied = await invoke<{ status: number; ok: boolean; body: string }>(
      "proxy_http_json",
      {
        req: {
          url,
          method: "POST",
          headers,
          body: requestBody,
        },
      },
    );
    if (!proxied.ok) {
      throw new Error(`HTTP ${proxied.status}: ${proxied.body.slice(0, 240)}`);
    }
    rawResponseText = proxied.body;
  } else {
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: requestBody,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    }
    rawResponseText = await resp.text();
  }

  const data = JSON.parse(rawResponseText) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Empty response from AI provider.");
  }
  return content;
}

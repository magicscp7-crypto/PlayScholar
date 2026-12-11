export interface ManualBridgeRequest {
  title: string;
  promptText: string;
  hasImages?: boolean;
  sourceFile?: string;
  pageRange?: string;
  validate?: (rawResponse: string) => void;
}

export type ManualBridgeHandler = (req: ManualBridgeRequest) => Promise<string>;

let activeHandler: ManualBridgeHandler | null = null;

/**
 * Registers or clears the active UI handler that fulfills manual AI bridge requests.
 */
export function registerManualBridgeHandler(handler: ManualBridgeHandler | null): void {
  activeHandler = handler;
}

interface RawMessageLike {
  role?: unknown;
  content?: unknown;
}

interface RawContentPartLike {
  type?: unknown;
  text?: unknown;
  image_url?: unknown;
}

const IMAGE_NOTE =
  "[注：本批包含原页截图，如在桌面端/网页端支持传图，可同步附上对应页截图]";
const CLOSING_REMINDER =
  "请严格只返回一个纯 JSON 代码块（不要对 { } [ ] _ 进行反斜杠转义，不要省略字段）。";

/**
 * Formats chat-completion messages into a single copy-ready prompt for external AI web/desktop apps.
 */
export function formatMessagesForManualBridge(messages: unknown[]): {
  promptText: string;
  hasImages: boolean;
} {
  const sections: string[] = [];
  let hasImages = false;
  let imageNoteAdded = false;

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const msg = raw as RawMessageLike;
    const role = typeof msg.role === "string" && msg.role.trim() ? msg.role.trim() : "user";
    const roleHeader = `[${role.toUpperCase()}]`;

    if (typeof msg.content === "string") {
      sections.push(`${roleHeader}\n${msg.content}`);
      continue;
    }

    if (Array.isArray(msg.content)) {
      const textParts: string[] = [];
      let messageHasImage = false;

      for (const rawPart of msg.content) {
        if (!rawPart || typeof rawPart !== "object") continue;
        const part = rawPart as RawContentPartLike;
        if (typeof part.text === "string" && part.text.length > 0) {
          textParts.push(part.text);
        }
        if (part.type === "image_url" || part.image_url !== undefined) {
          hasImages = true;
          messageHasImage = true;
        }
      }

      if (messageHasImage && !imageNoteAdded) {
        textParts.push(IMAGE_NOTE);
        imageNoteAdded = true;
      }

      if (textParts.length > 0) {
        sections.push(`${roleHeader}\n${textParts.join("\n\n")}`);
      }
    }
  }

  const body = sections.join("\n\n---\n\n");
  const promptText = body ? `${body}\n\n---\n\n${CLOSING_REMINDER}` : CLOSING_REMINDER;

  return { promptText, hasImages };
}

/**
 * Checks whether clipboard text is a genuine external AI JSON response
 * rather than our own copied prompt (handling Windows CRLF normalization
 * and rejecting prompt markers / invalid JSON).
 */
export function isValidBridgeClipboardJson(
  clipText: string,
  currentPrompt: string,
  lastCopiedPrompt: string,
  validate?: (rawResponse: string) => void,
): boolean {
  const norm = (s: string) => s.replace(/\r\n/g, "\n").trim();
  const normalizedClip = norm(clipText);
  if (!normalizedClip) return false;
  if (normalizedClip === norm(currentPrompt)) return false;
  if (lastCopiedPrompt && normalizedClip === norm(lastCopiedPrompt)) return false;
  if (
    normalizedClip.startsWith("[SYSTEM]") ||
    normalizedClip.startsWith("[USER]") ||
    normalizedClip.includes("\n[USER]\n") ||
    normalizedClip.includes(CLOSING_REMINDER)
  ) {
    return false;
  }

  if (validate) {
    try {
      validate(normalizedClip);
      return true;
    } catch {
      return false;
    }
  }

  const fenceMatch = normalizedClip.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : normalizedClip;
  const openIdx = candidate.indexOf("{");
  const closeIdx = candidate.lastIndexOf("}");
  if (openIdx === -1 || closeIdx <= openIdx) return false;
  try {
    JSON.parse(candidate.slice(openIdx, closeIdx + 1));
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a prompt to the registered manual bridge modal and resolves with the pasted response text.
 */
export async function requestManualBridge(req: ManualBridgeRequest): Promise<string> {
  if (!activeHandler) {
    throw new Error("手动桥接弹窗未就绪，请在主窗口重试。");
  }
  return activeHandler(req);
}

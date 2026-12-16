export interface GlanceSegment {
  text: string;
  role: "context" | "question" | "roman" | "translation";
  romanLabel?: string;
}

export interface GlanceToken {
  text: string;
  isTrap: boolean;
}

const TRAP_WORD_RE =
  /\b(EXCEPT|NOT|NEVER|ONLY|MOST|LEAST|FALSE|INCORRECT|WRONG|PRIMARY|WITHOUT|FIRST|LAST|ALL OF THE ABOVE|NONE OF THE ABOVE)\b/g;

const ROMAN_LINE_RE = /^\s*(I{1,3}|IV|V)\.\s+([\s\S]+)$/;
const TRANSLATION_LINE_RE = /^\s*(?:（|\()?(?:中文[:：]|Translation[:：])|^\s*（[\u4e00-\u9fff]/;

/**
 * Splits a question stem into scannable glance segments (context vs core question vs
 * Roman I/II/III/IV statements vs support translation lines) without touching LaTeX `$...$`
 * or Cloze `{{c1::...}}` markup.
 */
export function splitGlanceSegments(rawText: string): GlanceSegment[] {
  const normalized = (rawText ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n").map((l) => l.trim()).filter(Boolean);
  const segments: GlanceSegment[] = [];

  for (const line of lines) {
    if (TRANSLATION_LINE_RE.test(line)) {
      segments.push({ text: line, role: "translation" });
      continue;
    }
    const romanMatch = line.match(ROMAN_LINE_RE);
    if (romanMatch) {
      segments.push({
        text: romanMatch[2].trim(),
        role: "roman",
        romanLabel: `${romanMatch[1]}.`,
      });
      continue;
    }

    // Split multi-sentence English paragraphs safely outside `$...$` and `{{...}}`
    const sentences = splitSentencesSafe(line);
    if (sentences.length <= 1) {
      const isQ = /\?\s*$/.test(line);
      segments.push({ text: line, role: isQ ? "question" : "context" });
    } else {
      sentences.forEach((s, idx) => {
        const isLastQuestion =
          idx === sentences.length - 1 &&
          (/\?\s*$/.test(s) ||
            /^(?:Which|What|How|Why|When|Where|Who|Identify|Choose|Select|Evaluate)\b/i.test(s));
        segments.push({
          text: s,
          role: isLastQuestion ? "question" : "context",
        });
      });
    }
  }

  return segments;
}

function splitSentencesSafe(line: string): string[] {
  const result: string[] = [];
  let buf = "";
  let inMath = false;
  let braceDepth = 0;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "$" && line[i - 1] !== "\\") {
      inMath = !inMath;
    } else if (ch === "{" && line[i + 1] === "{") {
      braceDepth += 1;
    } else if (ch === "}" && line[i + 1] === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
    }
    buf += ch;

    if (
      !inMath &&
      braceDepth === 0 &&
      (ch === "." || ch === "?" || ch === "!") &&
      i + 2 < line.length &&
      line[i + 1] === " " &&
      /[A-Z"'(]/.test(line[i + 2])
    ) {
      // Avoid splitting common abbreviations like "e.g.", "i.e.", "Dr.", "Mr.", "P.14"
      if (/(?:e\.g|i\.e|Dr|Mr|Ms|Prof|vs|etc|P)\.$/.test(buf.trim())) {
        continue;
      }
      const trimmed = buf.trim();
      if (trimmed) result.push(trimmed);
      buf = "";
      i += 1; // skip the space
    }
  }
  const rest = buf.trim();
  if (rest) result.push(rest);
  return result;
}

/**
 * Tokenizes a single text segment into normal vs high-salience exam trap tokens
 * (e.g., EXCEPT, NOT, ONLY, MOST, FALSE) while leaving math `$...$` untouched.
 */
export function highlightTrapWords(text: string): GlanceToken[] {
  if (!text) return [];
  // Skip tokenizing inside math expressions so KaTeX stays intact
  if (text.includes("$") || text.includes("{{c")) {
    return [{ text, isTrap: false }];
  }
  const tokens: GlanceToken[] = [];
  let lastIdx = 0;
  TRAP_WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TRAP_WORD_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: text.slice(lastIdx, match.index), isTrap: false });
    }
    tokens.push({ text: match[0], isTrap: true });
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    tokens.push({ text: text.slice(lastIdx), isTrap: false });
  }
  return tokens.length > 0 ? tokens : [{ text, isTrap: false }];
}

/**
 * Extracts the shortest core question sentence from a card stem for lightweight
 * auto-read audio (so the user hears the core question instead of a 60-word wall of text).
 */
export function extractCoreAudioPrompt(rawText: string): string {
  const segs = splitGlanceSegments(rawText).filter((s) => s.role !== "translation");
  const coreQ = segs.find((s) => s.role === "question");
  if (coreQ) return coreQ.text;
  const firstNonRoman = segs.find((s) => s.role === "context");
  if (firstNonRoman) return firstNonRoman.text;
  return (rawText ?? "").split("\n")[0]?.trim() ?? "";
}

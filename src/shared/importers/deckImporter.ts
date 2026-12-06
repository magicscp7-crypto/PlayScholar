import type {
  CognitiveTier,
  CurriculumLessonKind,
  ImportCurriculumLessonInput,
  ImportCurriculumModuleInput,
  ImportCurriculumTreeInput,
  SaveStepInput,
  UpsertCardInput,
} from "../types";

export type ImportFormat = "auto" | "csv_tsv" | "markdown";

export interface LinkedDocumentRef {
  id: string;
  filename: string;
}

/**
 * Matches a short document hint (e.g. "L10", "HCI", "Week5", "Lecture 10.pdf")
 * against the user's selected LinkedDocumentRef list.
 */
function matchDocumentHint(
  hint: string | null,
  linkedDocs: LinkedDocumentRef[],
): LinkedDocumentRef | null {
  if (!hint || linkedDocs.length === 0) return null;
  const cleanHint = hint
    .replace(/\.(pdf|pptx|ppt|docx|md)$/i, "")
    .replace(/[|｜:：/\\-]+$/g, "")
    .trim()
    .toLowerCase();
  if (!cleanHint) return null;

  const compactHint = cleanHint.replace(/[\s_-]+/g, "");
  // Expand shorthand like L10 -> lecture 10, W4 -> week 4, Ch3 -> chapter 3, T4 -> topic 4
  const shorthandMatch = compactHint.match(/^(l|lec|w|wk|ch|t)(\d+)$/i);

  let bestDoc: LinkedDocumentRef | null = null;
  let bestScore = 0;

  for (const doc of linkedDocs) {
    const stem = doc.filename.replace(/\.(pdf|pptx|ppt|docx)$/i, "").toLowerCase();
    const compactStem = stem.replace(/[\s_-]+/g, "");
    let score = 0;

    if (stem === cleanHint || compactStem === compactHint) {
      score = 100;
    } else if (compactStem.includes(compactHint) && compactHint.length >= 2) {
      score = 80 + Math.min(15, compactHint.length);
    } else if (shorthandMatch) {
      const prefix = shorthandMatch[1].toLowerCase();
      const num = shorthandMatch[2];
      const prefixMap: Record<string, string[]> = {
        l: ["lecture", "lec", "l"],
        lec: ["lecture", "lec", "l"],
        w: ["week", "wk", "w"],
        wk: ["week", "wk", "w"],
        ch: ["chapter", "chap", "ch"],
        t: ["topic", "t"],
      };
      const aliases = prefixMap[prefix] ?? [prefix];
      const pattern = new RegExp(`(?:^|[^a-z0-9])(?:${aliases.join("|")})[\\s._-]*0*${num}(?:$|[^0-9])`, "i");
      if (pattern.test(stem)) {
        score = 85;
      }
    }

    if (score === 0) {
      const hintTokens = cleanHint.split(/[\s._-]+/).filter((t) => t.length >= 2);
      if (hintTokens.length > 0) {
        const stemTokens = new Set(stem.split(/[\s._-]+/).filter(Boolean));
        let hits = 0;
        for (const t of hintTokens) {
          if (stemTokens.has(t) || stem.includes(t)) hits++;
        }
        if (hits > 0) {
          score = Math.round((hits / hintTokens.length) * 60);
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestDoc = doc;
    }
  }

  return bestScore >= 40 ? bestDoc : null;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvOrTsv(raw: string, deckId: string, sourceTitle: string): UpsertCardInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) return [];
  const delimiter = lines[0].includes("\t") ? "\t" : ",";
  const cards: UpsertCardInput[] = [];

  for (let i = 0; i < lines.length; i++) {
    const cols = parseDelimitedLine(lines[i], delimiter);
    if (cols.length < 2) continue;

    // Skip obvious header row
    if (
      i === 0 &&
      /^(question|front|题干|问题)/i.test(cols[0]) &&
      /^(answer|back|option|a|答案)/i.test(cols[1])
    ) {
      continue;
    }

    // 6+ columns => MCQ: question, A, B, C, D, correct(0-3 or A-D), [explanation]
    if (cols.length >= 6 && cols[2] && cols[3] && cols[4]) {
      const rawCorrect = (cols[5] ?? "0").trim().toUpperCase();
      let correctIdx = 0;
      if (["A", "B", "C", "D"].includes(rawCorrect)) {
        correctIdx = rawCorrect.charCodeAt(0) - 65;
      } else {
        const parsed = Number.parseInt(rawCorrect, 10);
        correctIdx = Number.isNaN(parsed)
          ? 0
          : parsed >= 1 && parsed <= 4
            ? parsed - 1
            : Math.max(0, Math.min(3, parsed));
      }
      cards.push({
        deckId,
        cardType: "mcq",
        sourceTitle,
        pageNumber: i + 1,
        question: cols[0],
        options: [cols[1], cols[2], cols[3], cols[4]],
        correctOptionIndex: correctIdx,
        explanation: cols[6] ?? "",
        speechQuestion: cols[0],
        speechAnswer: cols[1 + correctIdx] ?? "",
      });
    } else {
      // 2-3 columns => Cloze / Q&A (Anki Front\tBack\tExtra)
      const q = cols[0];
      const a = cols[1];
      const exp = cols[2] ?? "";
      const hasClozeSyntax = /\{\{c\d+::/.test(q);
      cards.push({
        deckId,
        cardType: "cloze",
        sourceTitle,
        pageNumber: i + 1,
        question: hasClozeSyntax ? q : `${q} {{c1::${a}}}`,
        clozeAnswer: a,
        explanation: exp || a,
        speechQuestion: q,
        speechAnswer: a,
      });
    }
  }

  return cards;
}

/**
 * Extracts an explicit slide page number and optional source-document hint from tags like:
 * `[P.12]`, `[P.2 / Slide 57]`, `[P.6–P.7 / Slide 61–62]`, `[L10 P.5]`,
 * `[HCI P.22 / Slide 23]`, `[Week5.pdf | P.14]`, `[Slide 12]`, `[第12页]`, `(P.12)`.
 */
function extractProvenanceTag(
  text: string,
  fallbackPage: number,
  allowEmptyClean = false,
): { text: string; pageNumber: number; docHint: string | null; matched: boolean } {
  const m = text.match(
    /(?:\[|（|\()\s*(?:(?!P\.?\s*\d|Slide\s*\d|第\s*\d)([^[\]（）()]{1,60}?)\s*(?:[|｜:/·-]|\s+)\s*)?(?:P\.?|Slide|第)\s*(\d+)(?:\s*[-–—~]\s*(?:P\.?|Slide|第)?\s*\d+)?(?:\s*\/\s*(?:P\.?|Slide|第)\s*\d+(?:\s*[-–—~]\s*\d+)?)?\s*页?\s*(?:\]|）|\))/i,
  );
  if (!m) return { text, pageNumber: fallbackPage, docHint: null, matched: false };
  const rawHint = (m[1] ?? "").trim();
  const parsed = Number.parseInt(m[2], 10);
  const cleaned = text.replace(m[0], "").replace(/\s+/g, " ").trim();
  return {
    text: allowEmptyClean ? cleaned : (cleaned || text),
    pageNumber: Number.isNaN(parsed) || parsed <= 0 ? fallbackPage : parsed,
    docHint: rawHint.length > 0 ? rawHint : null,
    matched: true,
  };
}

/**
 * Unescapes common Gemini/Notion Markdown escapes (`\[`, `\]`, `\*`, `\_`) so
 * exported `* \[x\]` options and `\[P.2 / Slide 57\]` tags parse reliably.
 */
function normalizeExportedMarkdown(raw: string): string {
  return raw
    .replace(/\\\[/g, "[")
    .replace(/\\\]/g, "]")
    .replace(/^(\s*)[•●]\s+/gm, "$1- ");
}

function resolveCardDocument(
  docHint: string | null,
  sectionDoc: LinkedDocumentRef | null,
  linkedDocs: LinkedDocumentRef[],
  fallbackSourceTitle: string,
): { documentId: string | null; sourceTitle: string } {
  const matched = matchDocumentHint(docHint, linkedDocs);
  if (matched) {
    return { documentId: matched.id, sourceTitle: matched.filename };
  }
  if (sectionDoc) {
    return { documentId: sectionDoc.id, sourceTitle: sectionDoc.filename };
  }
  if (linkedDocs.length > 0) {
    return { documentId: linkedDocs[0].id, sourceTitle: linkedDocs[0].filename };
  }
  return {
    documentId: null,
    sourceTitle: docHint ? docHint : fallbackSourceTitle,
  };
}

function parseMarkdown(
  raw: string,
  deckId: string,
  sourceTitle: string,
  linkedDocs: LinkedDocumentRef[],
): UpsertCardInput[] {
  const normalized = normalizeExportedMarkdown(raw);
  const blocks = normalized
    .split(
      /\r?\n-{3,}\r?\n|\r?\n(?=#{1,3}\s+)|\r?\n\r?\n(?=Q[:：]|问[:：]|\[[^\]\n]{1,60}(?:P\.?|Slide|第)\s*\d+)/gi,
    )
    .map((b) => b.trim())
    .filter(Boolean);

  const cards: UpsertCardInput[] = [];
  let currentSectionDoc: LinkedDocumentRef | null = null;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    // Check if this block is a pure heading/source marker (e.g. "## Lecture 10.pdf" or "<!-- source: HCI.pdf -->")
    if (
      lines.length === 1 &&
      (/^(?:#{1,3}\s+|<!--\s*source[:：])/i.test(lines[0])) &&
      !/\{\{c\d+::/.test(lines[0])
    ) {
      const headingHint = lines[0]
        .replace(/^#{1,3}\s+/, "")
        .replace(/^<!--\s*source[:：]\s*/i, "")
        .replace(/-->$/, "")
        .trim();
      const matched = matchDocumentHint(headingHint, linkedDocs);
      if (matched) currentSectionDoc = matched;
      continue;
    }

    // MCQ block: lines with "- [x]" or "- [ ]"
    const optionLines = lines.filter((l) => /^[-*]\s+\[[ xX]\]\s+/.test(l));
    if (optionLines.length >= 2) {
      const qLine = lines
        .filter((l) => !/^[-*]\s+\[[ xX]\]\s+/.test(l) && !/^(解析|Exp|Explanation)[:：]/i.test(l))
        .map((l) => l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, ""))
        .join("\n");
      const expLine = lines
        .find((l) => /^(解析|Exp|Explanation)[:：]/i.test(l))
        ?.replace(/^(解析|Exp|Explanation)[:：]\s*/i, "");

      const options = optionLines.slice(0, 4).map((l) => l.replace(/^[-*]\s+\[[ xX]\]\s+/, ""));
      while (options.length < 4) options.push("-");
      const correctIdx = Math.max(
        0,
        optionLines.slice(0, 4).findIndex((l) => /^[-*]\s+\[[xX]\]\s+/.test(l)),
      );

      if (qLine) {
        const { text: cleanQ, pageNumber, docHint } = extractProvenanceTag(qLine, i + 1);
        const resolved = resolveCardDocument(docHint, currentSectionDoc, linkedDocs, sourceTitle);
        cards.push({
          deckId,
          documentId: resolved.documentId,
          cardType: "mcq",
          sourceTitle: resolved.sourceTitle,
          pageNumber,
          question: cleanQ,
          options,
          correctOptionIndex: correctIdx,
          explanation: expLine ?? "",
          speechQuestion: cleanQ,
          speechAnswer: options[correctIdx] ?? "",
        });
      }
      continue;
    }

    // Cloze syntax block: contains {{c1::...}}
    if (/\{\{c\d+::/.test(block)) {
      const expLineIdx = lines.findIndex((l) => /^(解析|中文答案|Exp|Explanation)[:：]/i.test(l));
      const expLine =
        expLineIdx !== -1
          ? lines
              .slice(expLineIdx)
              .map((l, idx) =>
                idx === 0 ? l.replace(/^(解析|中文答案|Exp|Explanation)[:：]\s*/i, "") : l,
              )
              .join("\n")
              .trim()
          : "";
      const bodyLines = expLineIdx !== -1 ? lines.slice(0, expLineIdx) : lines;
      const rawQ = bodyLines
        .map((l, idx) => (idx === 0 ? l.replace(/^#{1,3}\s+/, "") : l))
        .join("\n")
        .trim();
      const { text: cleanQ, pageNumber, docHint } = extractProvenanceTag(rawQ, i + 1);
      const resolved = resolveCardDocument(docHint, currentSectionDoc, linkedDocs, sourceTitle);
      const matches = [...cleanQ.matchAll(/\{\{c\d+::(.*?)\}\}/g)].map((m) =>
        m[1].split("::")[0],
      );
      cards.push({
        deckId,
        documentId: resolved.documentId,
        cardType: "cloze",
        sourceTitle: resolved.sourceTitle,
        pageNumber,
        question: cleanQ,
        clozeAnswer: matches.join(" / "),
        explanation: expLine || matches.join(" / "),
        speechQuestion: cleanQ.replace(/\{\{c\d+::.*?\}\}/g, "____"),
        speechAnswer: matches.join("，"),
      });
      continue;
    }

    // Q / A block (supports multi-line bilingual Q and A bodies)
    const qIdx = lines.findIndex((l) => /^(#{1,3}\s+|Q[:：]|问[:：])/i.test(l));
    const aIdx = lines.findIndex((l) => /^(A[:：]|答[:：])/i.test(l));

    if (qIdx !== -1 && aIdx !== -1 && aIdx > qIdx) {
      const qLine = lines
        .slice(qIdx, aIdx)
        .map((l, idx) =>
          idx === 0 ? l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, "") : l,
        )
        .join("\n")
        .trim();
      const aLine = lines
        .slice(aIdx)
        .map((l, idx) => (idx === 0 ? l.replace(/^(A|答)[:：]\s*/i, "") : l))
        .join("\n")
        .trim();

      if (qLine && aLine) {
        const { text: cleanQ, pageNumber, docHint } = extractProvenanceTag(qLine, i + 1);
        const resolved = resolveCardDocument(docHint, currentSectionDoc, linkedDocs, sourceTitle);
        cards.push({
          deckId,
          documentId: resolved.documentId,
          cardType: "cloze",
          sourceTitle: resolved.sourceTitle,
          pageNumber,
          question: `${cleanQ} {{c1::${aLine}}}`,
          clozeAnswer: aLine,
          explanation: aLine,
          speechQuestion: cleanQ,
          speechAnswer: aLine,
        });
      }
    }
  }

  return cards;
}

export function parseImportedDeck(
  raw: string,
  deckId: string,
  format: ImportFormat = "auto",
  sourceTitle = "Imported",
  linkedDocsOrId?: LinkedDocumentRef[] | string | null,
): UpsertCardInput[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const linkedDocs: LinkedDocumentRef[] = Array.isArray(linkedDocsOrId)
    ? linkedDocsOrId
    : linkedDocsOrId
      ? [{ id: linkedDocsOrId, filename: sourceTitle }]
      : [];

  if (format === "csv_tsv") {
    return parseCsvOrTsv(trimmed, deckId, sourceTitle).map((c) => {
      const { text, pageNumber, docHint } = extractProvenanceTag(c.question, c.pageNumber ?? 1);
      const resolved = resolveCardDocument(docHint, null, linkedDocs, sourceTitle);
      return {
        ...c,
        question: text,
        pageNumber,
        documentId: resolved.documentId,
        sourceTitle: resolved.sourceTitle,
      };
    });
  }
  if (format === "markdown") return parseMarkdown(trimmed, deckId, sourceTitle, linkedDocs);

  // Auto-detect: Markdown if contains headings, checkbox options, Q:/A:, or {{c1::}} without tabs
  const normalizedForDetect = normalizeExportedMarkdown(trimmed);
  const looksMarkdown =
    /^#{1,3}\s+/m.test(normalizedForDetect) ||
    /^[-*]\s+\[[ xX]\]/m.test(normalizedForDetect) ||
    /^(Q|A|问|答)[:：]/m.test(normalizedForDetect) ||
    (!normalizedForDetect.includes("\t") && /\{\{c\d+::/.test(normalizedForDetect));

  return looksMarkdown
    ? parseMarkdown(trimmed, deckId, sourceTitle, linkedDocs)
    : parseCsvOrTsv(trimmed, deckId, sourceTitle).map((c) => {
        const { text, pageNumber, docHint } = extractProvenanceTag(c.question, c.pageNumber ?? 1);
        const resolved = resolveCardDocument(docHint, null, linkedDocs, sourceTitle);
        return {
          ...c,
          question: text,
          pageNumber,
          documentId: resolved.documentId,
          sourceTitle: resolved.sourceTitle,
        };
      });
}

const CURRICULUM_TAG_RE = /\[(?:Teach|Check|Boss)\]|【微课】/i;
const TEACH_START_RE = /^(?:#{1,6}\s+|[-*]\s+)?(?:\[Teach\]|【微课】)(?:\s|$|:|：)/i;
const CHECK_OR_BOSS_START_RE = /^(?:#{1,6}\s+|[-*]\s+)?\[(?:Check|Boss)\](?:\s|$)/i;
const TIER_TAG_RE = /\[(C[1-5])\]/i;
const SYNTHESIS_PREFIX_RE = /^(?:\[串联\]|\[Synthesis\]|Module Synthesis)\s*[:：\-—]?\s*/i;

/**
 * Returns true if the raw text contains explicit curriculum markup (`[Teach]`, `【微课】`,
 * `[Check]`, `[Boss]`) or both `# ` module and `## ` lesson headings alongside cards.
 */
export function hasCurriculumMarkup(raw: string): boolean {
  const normalized = normalizeExportedMarkdown(raw);
  if (CURRICULUM_TAG_RE.test(normalized)) {
    return true;
  }
  const hasModuleHeading = /^#\s+\S/m.test(normalized);
  const hasLessonHeading = /^##\s+\S/m.test(normalized);
  if (hasModuleHeading && hasLessonHeading) {
    const hasCards =
      /^[-*]\s+\[[ xX]\]\s+/m.test(normalized) ||
      /\{\{c\d+::/.test(normalized) ||
      /^(?:Q|问)[:：]/m.test(normalized) ||
      (/^[A-D][.、)]\s+/m.test(normalized) && /^(?:Answer|答案)[:：]/im.test(normalized));
    if (hasCards) return true;
  }
  return false;
}

function extractCognitiveTier(text: string): { text: string; tier: CognitiveTier | null } {
  const match = text.match(TIER_TAG_RE);
  if (!match) return { text, tier: null };
  const tier = match[1].toUpperCase() as CognitiveTier;
  const cleaned = text.replace(match[0], "").replace(/\s{2,}/g, " ").trim();
  return { text: cleaned, tier };
}

function parseLessonHeading(rawHeading: string): {
  title: string;
  lessonKind: CurriculumLessonKind;
} {
  const trimmed = rawHeading.trim();
  if (SYNTHESIS_PREFIX_RE.test(trimmed)) {
    const stripped = trimmed.replace(SYNTHESIS_PREFIX_RE, "").trim();
    return {
      title: stripped || trimmed,
      lessonKind: "module_synthesis",
    };
  }
  return {
    title: trimmed,
    lessonKind: "standard",
  };
}

function synthesizeTeachSpeech(parts: {
  hook: string;
  analogy: string;
  bodyMarkdown: string;
  keyTakeaway: string;
}): string {
  const clean = (s: string) =>
    s
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\s+/g, " ")
      .trim();

  const segments = [parts.hook, parts.analogy, parts.bodyMarkdown, parts.keyTakeaway]
    .map(clean)
    .filter(Boolean);

  const joined = segments.join(" ");
  if (joined.length <= 420) return joined;
  return `${joined.slice(0, 417).trimEnd()}...`;
}

function parsePipeMicroOptions(inlineValue: string): {
  options: string[];
  answerIdx: number | null;
} {
  const rawParts = inlineValue
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean);
  const options: string[] = [];
  let answerIdx: number | null = null;

  rawParts.forEach((part, idx) => {
    let text = part;
    let isCorrect = false;

    if (/^(?:[-*]\s*)?\[[xX]\]\s*/.test(text)) {
      isCorrect = true;
      text = text.replace(/^(?:[-*]\s*)?\[[xX]\]\s*/, "");
    } else if (/^(?:[-*]\s*)?\[\s\]\s*/.test(text)) {
      text = text.replace(/^(?:[-*]\s*)?\[\s\]\s*/, "");
    } else if (/^\*\s*\S/.test(text)) {
      isCorrect = true;
      text = text.replace(/^\*\s*/, "");
    }

    if (/(?:\(correct\)|\[✓\]|[✓✔])\s*$/i.test(text)) {
      isCorrect = true;
      text = text.replace(/(?:\(correct\)|\[✓\]|[✓✔])\s*$/i, "").trim();
    }

    if (isCorrect && answerIdx === null) {
      answerIdx = idx;
    }
    options.push(text.trim());
  });

  return { options, answerIdx };
}

type TeachFieldKey =
  | "title"
  | "hook"
  | "analogy"
  | "microPrompt"
  | "options"
  | "microBridge"
  | "bodyMarkdown"
  | "workedExample"
  | "keyTakeaway"
  | "speechScript";

const TEACH_FIELD_PATTERNS: Array<{ key: TeachFieldKey; regex: RegExp }> = [
  { key: "title", regex: /^(?:标题|Title)\s*[:：]\s*(.*)$/i },
  { key: "hook", regex: /^(?:痛点|Hook)\s*[:：]\s*(.*)$/i },
  { key: "analogy", regex: /^(?:类比|Analogy)\s*[:：]\s*(.*)$/i },
  { key: "microPrompt", regex: /^(?:微猜想|Prompt)\s*[:：]\s*(.*)$/i },
  { key: "options", regex: /^(?:选项|Options)\s*[:：]\s*(.*)$/i },
  { key: "microBridge", regex: /^(?:过渡|Bridge)\s*[:：]\s*(.*)$/i },
  { key: "bodyMarkdown", regex: /^(?:正文|Body)\s*[:：]\s*(.*)$/i },
  { key: "workedExample", regex: /^(?:例题|Example)\s*[:：]\s*(.*)$/i },
  { key: "keyTakeaway", regex: /^(?:要点|Takeaway)\s*[:：]\s*(.*)$/i },
  { key: "speechScript", regex: /^(?:口播|Speech)\s*[:：]\s*(.*)$/i },
];

function matchTeachField(line: string): { key: TeachFieldKey; value: string } | null {
  const normalizedLine = line.replace(/^\s*(?:[-*]\s+)?\*\*([^*\n:：]+[:：])\*\*\s*/, "$1 ");
  for (const { key, regex } of TEACH_FIELD_PATTERNS) {
    const m = normalizedLine.trim().match(regex);
    if (m) {
      return { key, value: (m[1] ?? "").trim() };
    }
  }
  return null;
}

function parseTeachBlock(
  rawLines: string[],
  sectionDoc: LinkedDocumentRef | null,
  linkedDocs: LinkedDocumentRef[],
  fallbackSourceTitle: string,
): SaveStepInput {
  const firstLine = rawLines[0] ?? "";
  let headerRest = firstLine
    .replace(/^(?:#{1,6}\s+|[-*]\s+)?(?:\[Teach\]|【微课】)\s*[:：]?\s*/i, "")
    .trim();

  const tierRes = extractCognitiveTier(headerRest);
  const cognitiveTier: CognitiveTier = tierRes.tier ?? "C1";
  headerRest = tierRes.text;

  const provRes = extractProvenanceTag(headerRest, 0, true);
  const pageNumber = provRes.pageNumber > 0 ? provRes.pageNumber : null;
  const headerClean = provRes.text;

  const resolved = resolveCardDocument(
    provRes.docHint,
    sectionDoc,
    linkedDocs,
    fallbackSourceTitle,
  );

  const fields: Record<Exclude<TeachFieldKey, "options">, string[]> = {
    title: [],
    hook: [],
    analogy: [],
    microPrompt: [],
    microBridge: [],
    bodyMarkdown: [],
    workedExample: [],
    keyTakeaway: [],
    speechScript: [],
  };
  const microOptions: string[] = [];
  let microAnswerIdx: number | null = null;
  const unlabeledLines: string[] = [];

  if (headerClean) {
    const headerField = matchTeachField(headerClean);
    if (headerField) {
      if (headerField.key === "options") {
        if (headerField.value.includes("|")) {
          const parsed = parsePipeMicroOptions(headerField.value);
          microOptions.push(...parsed.options);
          microAnswerIdx = parsed.answerIdx;
        }
      } else if (headerField.value) {
        fields[headerField.key].push(headerField.value);
      }
    } else {
      fields.title.push(headerClean);
    }
  }

  let activeField: TeachFieldKey | null = null;
  let sawBlankSinceField = false;

  for (let i = 1; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      sawBlankSinceField = true;
      if (activeField === "bodyMarkdown" || activeField === "workedExample") {
        fields[activeField].push("");
      } else if (activeField === null && unlabeledLines.length > 0) {
        unlabeledLines.push("");
      }
      continue;
    }

    const fieldMatch = matchTeachField(trimmed);
    if (fieldMatch) {
      activeField = fieldMatch.key;
      sawBlankSinceField = false;
      if (fieldMatch.key === "options") {
        if (fieldMatch.value) {
          if (fieldMatch.value.includes("|")) {
            const parsed = parsePipeMicroOptions(fieldMatch.value);
            microOptions.push(...parsed.options);
            if (parsed.answerIdx !== null) microAnswerIdx = parsed.answerIdx;
          } else {
            microOptions.push(fieldMatch.value);
          }
        }
      } else if (fieldMatch.value) {
        fields[fieldMatch.key].push(fieldMatch.value);
      }
      continue;
    }

    if (activeField === "options") {
      const cbMatch = trimmed.match(/^(?:[-*]\s+)?\[([ xX])\]\s+(.+)$/);
      if (cbMatch) {
        if (cbMatch[1].toLowerCase() === "x" && microAnswerIdx === null) {
          microAnswerIdx = microOptions.length;
        }
        microOptions.push(cbMatch[2].trim());
        continue;
      }
      const letterMatch = trimmed.match(/^[A-D][.、)]\s+(.+)$/);
      if (letterMatch) {
        microOptions.push(letterMatch[1].trim());
        continue;
      }
      const ansMatch = trimmed.match(/^(?:Answer|答案)\s*[:：]\s*([A-D])/i);
      if (ansMatch) {
        microAnswerIdx = ansMatch[1].toUpperCase().charCodeAt(0) - 65;
        continue;
      }
      if (trimmed.includes("|") && !sawBlankSinceField) {
        const parsed = parsePipeMicroOptions(trimmed);
        microOptions.push(...parsed.options);
        if (parsed.answerIdx !== null) microAnswerIdx = parsed.answerIdx;
        continue;
      }
      // Line does not look like an option -> fall through as unlabeled paragraph
      activeField = null;
    }

    if (activeField === "bodyMarkdown" || activeField === "workedExample") {
      fields[activeField].push(rawLine.trimEnd());
    } else if (activeField && !sawBlankSinceField) {
      fields[activeField].push(trimmed);
    } else {
      activeField = null;
      unlabeledLines.push(rawLine.trimEnd());
    }
  }

  const joinClean = (arr: string[]) => arr.join("\n").trim();
  const title = joinClean(fields.title);
  const hook = joinClean(fields.hook);
  const analogy = joinClean(fields.analogy);
  const microPrompt = joinClean(fields.microPrompt);
  const microBridge = joinClean(fields.microBridge);
  const explicitBody = joinClean(fields.bodyMarkdown);
  const unlabeledBody = joinClean(unlabeledLines);
  const bodyMarkdown = [explicitBody, unlabeledBody].filter(Boolean).join("\n\n");
  const workedExample = joinClean(fields.workedExample);
  const keyTakeaway = joinClean(fields.keyTakeaway);
  const explicitSpeech = joinClean(fields.speechScript);
  const speechScript =
    explicitSpeech ||
    synthesizeTeachSpeech({ hook, analogy, bodyMarkdown, keyTakeaway });

  return {
    stepType: "teach",
    cognitiveTier,
    groundingMode: resolved.documentId || pageNumber ? "courseware_grounded" : "topic",
    title,
    hook,
    analogy,
    microPrompt,
    microOptions: microOptions.length > 0 ? microOptions : null,
    microAnswerIdx: microOptions.length > 0 ? microAnswerIdx : null,
    microBridge,
    bodyMarkdown,
    workedExample,
    keyTakeaway,
    speechScript,
    documentId: resolved.documentId,
    pageNumber,
  };
}

function stripQuestionTags(rawLines: string[]): {
  lines: string[];
  stepType: "check_card" | "boss_card";
  cognitiveTier: CognitiveTier;
  importance: number | undefined;
} {
  let stepType: "check_card" | "boss_card" = "check_card";
  let explicitTier: CognitiveTier | null = null;
  let importance: number | undefined;
  const cleanedLines: string[] = [];

  for (const line of rawLines) {
    let current = line.trim();
    if (/\[Boss\]/i.test(current)) {
      stepType = "boss_card";
      current = current.replace(/\[Boss\]/gi, "");
    }
    if (/\[Check\]/i.test(current)) {
      current = current.replace(/\[Check\]/gi, "");
    }
    const tierRes = extractCognitiveTier(current);
    if (tierRes.tier && !explicitTier) {
      explicitTier = tierRes.tier;
    }
    current = tierRes.text;

    if (/\[★★★\]/.test(current)) {
      importance = 3;
      current = current.replace(/\[★★★\]/g, "");
    } else if (/\[★★\]/.test(current)) {
      importance = 2;
      current = current.replace(/\[★★\]/g, "");
    }
    const normalized = current.replace(/\s{2,}/g, " ").trim();
    if (normalized) cleanedLines.push(normalized);
  }

  const cognitiveTier: CognitiveTier =
    explicitTier ?? (stepType === "boss_card" ? "C4" : "C2");

  return { lines: cleanedLines, stepType, cognitiveTier, importance };
}

function parseCurriculumQuestionBlock(
  rawLines: string[],
  deckId: string,
  blockIdx: number,
  sectionDoc: LinkedDocumentRef | null,
  linkedDocs: LinkedDocumentRef[],
  fallbackSourceTitle: string,
): SaveStepInput | null {
  const { lines, stepType, cognitiveTier, importance } = stripQuestionTags(rawLines);
  if (lines.length === 0) return null;

  const buildStep = (card: UpsertCardInput, hasExplicitPage: boolean): SaveStepInput => ({
    stepType,
    cognitiveTier,
    groundingMode: card.documentId || hasExplicitPage ? "courseware_grounded" : "topic",
    documentId: card.documentId ?? null,
    pageNumber: hasExplicitPage ? (card.pageNumber ?? null) : null,
    card: {
      ...card,
      ...(importance !== undefined ? { importance } : {}),
      cognitiveTier,
      curriculumLocked: true,
    },
  });

  // 1. Checkbox MCQ (- [x] / - [ ])
  const checkboxLines = lines.filter((l) => /^[-*]\s+\[[ xX]\]\s+/.test(l));
  if (checkboxLines.length >= 2) {
    const qLine = lines
      .filter((l) => !/^[-*]\s+\[[ xX]\]\s+/.test(l) && !/^(解析|Exp|Explanation)[:：]/i.test(l))
      .map((l) => l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, ""))
      .join("\n")
      .trim();
    const expLine = lines
      .find((l) => /^(解析|Exp|Explanation)[:：]/i.test(l))
      ?.replace(/^(解析|Exp|Explanation)[:：]\s*/i, "");

    const options = checkboxLines.slice(0, 4).map((l) => l.replace(/^[-*]\s+\[[ xX]\]\s+/, ""));
    while (options.length < 4) options.push("-");
    const correctIdx = Math.max(
      0,
      checkboxLines.slice(0, 4).findIndex((l) => /^[-*]\s+\[[xX]\]\s+/.test(l)),
    );

    if (!qLine) return null;
    const { text: cleanQ, pageNumber, docHint, matched } = extractProvenanceTag(qLine, blockIdx + 1);
    const resolved = resolveCardDocument(docHint, sectionDoc, linkedDocs, fallbackSourceTitle);
    return buildStep(
      {
        deckId,
        documentId: resolved.documentId,
        cardType: "mcq",
        sourceTitle: resolved.sourceTitle,
        pageNumber,
        question: cleanQ,
        options,
        correctOptionIndex: correctIdx,
        explanation: expLine ?? "",
        speechQuestion: cleanQ,
        speechAnswer: options[correctIdx] ?? "",
      },
      matched,
    );
  }

  // 2. Lettered MCQ (A. / B. / C. / D. + Answer:)
  const letterOptionRe = /^([A-D])[.、)]\s+(.+)$/;
  const letterLines = lines.filter((l) => letterOptionRe.test(l));
  if (letterLines.length >= 2) {
    const qLine = lines
      .filter(
        (l) =>
          !letterOptionRe.test(l) &&
          !/^(Answer|答案)[:：]/i.test(l) &&
          !/^(解析|Exp|Explanation)[:：]/i.test(l),
      )
      .map((l) => l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, ""))
      .join("\n")
      .trim();
    const answerLine = lines
      .find((l) => /^(Answer|答案)[:：]/i.test(l))
      ?.replace(/^(Answer|答案)[:：]\s*/i, "")
      .trim();
    const expLine = lines
      .find((l) => /^(解析|Exp|Explanation)[:：]/i.test(l))
      ?.replace(/^(解析|Exp|Explanation)[:：]\s*/i, "");

    const options = letterLines
      .slice(0, 4)
      .map((l) => l.match(letterOptionRe)?.[2]?.trim() ?? "");
    while (options.length < 4) options.push("-");

    let correctIdx = 0;
    if (answerLine) {
      const letterMatch = answerLine.match(/^(?:\*\*)?([A-D])\b/i);
      if (letterMatch) {
        correctIdx = Math.min(options.length - 1, letterMatch[1].toUpperCase().charCodeAt(0) - 65);
      } else {
        const num = Number.parseInt(answerLine, 10);
        if (!Number.isNaN(num) && num >= 1 && num <= 4) {
          correctIdx = num - 1;
        }
      }
    }

    if (!qLine) return null;
    const { text: cleanQ, pageNumber, docHint, matched } = extractProvenanceTag(qLine, blockIdx + 1);
    const resolved = resolveCardDocument(docHint, sectionDoc, linkedDocs, fallbackSourceTitle);
    return buildStep(
      {
        deckId,
        documentId: resolved.documentId,
        cardType: "mcq",
        sourceTitle: resolved.sourceTitle,
        pageNumber,
        question: cleanQ,
        options,
        correctOptionIndex: correctIdx,
        explanation: expLine ?? "",
        speechQuestion: cleanQ,
        speechAnswer: options[correctIdx] ?? "",
      },
      matched,
    );
  }

  // 3. Cloze ({{c1::...}})
  const joined = lines.join("\n");
  if (/\{\{c\d+::/.test(joined)) {
    const expLineIdx = lines.findIndex((l) => /^(解析|中文答案|Exp|Explanation)[:：]/i.test(l));
    const expLine =
      expLineIdx !== -1
        ? lines
            .slice(expLineIdx)
            .map((l, idx) =>
              idx === 0 ? l.replace(/^(解析|中文答案|Exp|Explanation)[:：]\s*/i, "") : l,
            )
            .join("\n")
            .trim()
        : "";
    const preExpLines = expLineIdx !== -1 ? lines.slice(0, expLineIdx) : lines;
    const bodyLines = preExpLines.filter((l) => !/^(Answer|答案)[:：]/i.test(l));
    const rawQ = bodyLines
      .map((l, idx) =>
        idx === 0 ? l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, "") : l,
      )
      .join("\n")
      .trim();
    if (!rawQ) return null;

    const { text: cleanQ, pageNumber, docHint, matched } = extractProvenanceTag(rawQ, blockIdx + 1);
    const resolved = resolveCardDocument(docHint, sectionDoc, linkedDocs, fallbackSourceTitle);
    const matches = [...cleanQ.matchAll(/\{\{c\d+::(.*?)\}\}/g)].map((m) =>
      m[1].split("::")[0],
    );
    const answerFallback = preExpLines
      .find((l) => /^(Answer|答案)[:：]/i.test(l))
      ?.replace(/^(Answer|答案)[:：]\s*/i, "")
      .trim();
    const clozeAnswer = matches.join(" / ") || answerFallback || "";
    return buildStep(
      {
        deckId,
        documentId: resolved.documentId,
        cardType: "cloze",
        sourceTitle: resolved.sourceTitle,
        pageNumber,
        question: cleanQ,
        clozeAnswer,
        explanation: expLine || clozeAnswer,
        speechQuestion: cleanQ.replace(/\{\{c\d+::.*?\}\}/g, "____"),
        speechAnswer: matches.length > 0 ? matches.join("，") : clozeAnswer,
      },
      matched,
    );
  }

  // 4. Q / A block
  const qIdx = lines.findIndex((l) => /^(#{1,3}\s+|Q[:：]|问[:：])/i.test(l));
  const aIdx = lines.findIndex((l) => /^(A[:：]|答[:：]|Answer[:：]|答案[:：])/i.test(l));
  if (qIdx !== -1 && aIdx !== -1 && aIdx > qIdx) {
    const expIdx = lines.findIndex(
      (l, idx) => idx > aIdx && /^(解析|Exp|Explanation)[:：]/i.test(l),
    );
    const qLine = lines
      .slice(qIdx, aIdx)
      .map((l, idx) =>
        idx === 0 ? l.replace(/^#{1,3}\s+/, "").replace(/^(Q|问)[:：]\s*/i, "") : l,
      )
      .join("\n")
      .trim();
    const aEnd = expIdx !== -1 ? expIdx : lines.length;
    const aLine = lines
      .slice(aIdx, aEnd)
      .map((l, idx) =>
        idx === 0 ? l.replace(/^(A[:：]|答[:：]|Answer[:：]|答案[:：])\s*/i, "") : l,
      )
      .join("\n")
      .trim();
    const expLine =
      expIdx !== -1
        ? lines
            .slice(expIdx)
            .map((l, idx) =>
              idx === 0 ? l.replace(/^(解析|Exp|Explanation)[:：]\s*/i, "") : l,
            )
            .join("\n")
            .trim()
        : "";

    if (qLine && aLine) {
      const { text: cleanQ, pageNumber, docHint, matched } = extractProvenanceTag(qLine, blockIdx + 1);
      const resolved = resolveCardDocument(docHint, sectionDoc, linkedDocs, fallbackSourceTitle);
      return buildStep(
        {
          deckId,
          documentId: resolved.documentId,
          cardType: "cloze",
          sourceTitle: resolved.sourceTitle,
          pageNumber,
          question: `${cleanQ} {{c1::${aLine}}}`,
          clozeAnswer: aLine,
          explanation: expLine || aLine,
          speechQuestion: cleanQ,
          speechAnswer: aLine,
        },
        matched,
      );
    }
  }

  return null;
}

function splitLessonBlocks(lines: string[]): string[][] {
  const blocks: string[][] = [];
  let current: string[] = [];
  let inTeach = false;
  let inFence = false;

  const flush = () => {
    if (current.some((l) => l.trim().length > 0)) {
      blocks.push(current);
    }
    current = [];
    inTeach = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }

    if (!inFence) {
      if (/^-{3,}$/.test(trimmed)) {
        flush();
        continue;
      }

      if (TEACH_START_RE.test(trimmed)) {
        flush();
        inTeach = true;
        current.push(line);
        continue;
      }

      if (CHECK_OR_BOSS_START_RE.test(trimmed)) {
        flush();
        inTeach = false;
        current.push(line);
        continue;
      }

      if (!inTeach && trimmed === "" && current.length > 0) {
        const nextLine = lines.slice(i + 1).find((l) => l.trim().length > 0)?.trim() ?? "";
        const nextStartsNewCard =
          /^(?:Q|问)[:：]/i.test(nextLine) ||
          /^###\s+/.test(nextLine) ||
          /^\[[^\]\n]{1,60}(?:P\.?|Slide|第)\s*\d+/i.test(nextLine);
        const currentText = current.join("\n");
        const currentLooksComplete =
          /^(?:Answer|答案|A|答|解析|Exp|Explanation)[:：]/im.test(currentText) ||
          /\{\{c\d+::/.test(currentText) ||
          /^[-*]\s+\[[ xX]\]\s+/m.test(currentText) ||
          /^[A-D][.、)]\s+/m.test(currentText);
        if (nextStartsNewCard || currentLooksComplete) {
          flush();
          continue;
        }
      }
    }

    current.push(line);
  }

  flush();
  return blocks;
}

/**
 * Parses hierarchical curriculum Markdown (`# Module`, `## Lesson`, `[Teach]`/`【微课】`,
 * `[Check]`, `[Boss]`, and standard card blocks) into an `ImportCurriculumTreeInput`.
 */
export function parseImportedCurriculum(
  raw: string,
  deckId: string,
  sourceTitle = "Curriculum",
  linkedDocs?: LinkedDocumentRef[] | string | null,
): ImportCurriculumTreeInput {
  const normalized = normalizeExportedMarkdown(raw).trim();
  const metaJson = JSON.stringify({ source: "markdown" });
  if (!normalized) {
    return { metaJson, modules: [] };
  }

  const docs: LinkedDocumentRef[] = Array.isArray(linkedDocs)
    ? linkedDocs
    : linkedDocs
      ? [{ id: linkedDocs, filename: sourceTitle }]
      : [];

  interface DraftLesson extends ImportCurriculumLessonInput {
    rawLines: string[];
  }
  interface DraftModule {
    title: string;
    description: string;
    lessons: DraftLesson[];
  }

  const draftModules: DraftModule[] = [];
  let currentModule: DraftModule | null = null;
  let currentLesson: DraftLesson | null = null;
  let inFence = false;

  const ensureModule = (): DraftModule => {
    if (!currentModule) {
      currentModule = {
        title: sourceTitle || "Module 1",
        description: "",
        lessons: [],
      };
      draftModules.push(currentModule);
    }
    return currentModule;
  };

  const ensureLesson = (): DraftLesson => {
    const mod = ensureModule();
    if (!currentLesson) {
      currentLesson = {
        title: "Lesson 1",
        subtitle: "",
        lessonKind: "standard",
        steps: [],
        rawLines: [],
      };
      mod.lessons.push(currentLesson);
    }
    return currentLesson;
  };

  const allLines = normalized.split(/\r?\n/);
  for (const line of allLines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      ensureLesson().rawLines.push(line);
      continue;
    }

    if (!inFence) {
      const h1Match = trimmed.match(/^#\s+(.+)$/);
      if (h1Match) {
        currentModule = {
          title: h1Match[1].trim(),
          description: "",
          lessons: [],
        };
        draftModules.push(currentModule);
        currentLesson = null;
        continue;
      }

      const h2Match = trimmed.match(/^##\s+(.+)$/);
      if (h2Match) {
        const mod = ensureModule();
        const { title, lessonKind } = parseLessonHeading(h2Match[1]);
        currentLesson = {
          title,
          subtitle: "",
          lessonKind,
          steps: [],
          rawLines: [],
        };
        mod.lessons.push(currentLesson);
        continue;
      }

      if (!currentLesson) {
        if (trimmed === "" || /^<!--[\s\S]*-->$/.test(trimmed) || /^-{3,}$/.test(trimmed)) {
          continue;
        }
        if (currentModule) {
          const descMatch = trimmed.match(/^>\s*(.+)$/);
          if (descMatch && !/^Exported from PlayScholar/i.test(descMatch[1])) {
            currentModule.description = currentModule.description
              ? `${currentModule.description}\n${descMatch[1].trim()}`
              : descMatch[1].trim();
            continue;
          }
        }
      }
    }

    ensureLesson().rawLines.push(line);
  }

  let currentSectionDoc: LinkedDocumentRef | null = null;

  const modules: ImportCurriculumModuleInput[] = draftModules
    .map((mod) => {
      const lessons: ImportCurriculumLessonInput[] = mod.lessons
        .map((lesson) => {
          const lessonDocMatch = matchDocumentHint(lesson.title, docs);
          if (lessonDocMatch) currentSectionDoc = lessonDocMatch;

          let subtitle = lesson.subtitle ?? "";
          const contentLines: string[] = [];

          for (const line of lesson.rawLines) {
            const trimmed = line.trim();
            const commentSubMatch = trimmed.match(/^<!--\s*subtitle\s*[:：]\s*(.+?)\s*-->$/i);
            if (commentSubMatch) {
              subtitle = commentSubMatch[1].trim();
              continue;
            }
            const sourceCommentMatch = trimmed.match(/^<!--\s*source\s*[:：]\s*(.+?)\s*-->$/i);
            if (sourceCommentMatch) {
              const matched = matchDocumentHint(sourceCommentMatch[1].trim(), docs);
              if (matched) currentSectionDoc = matched;
              continue;
            }
            if (/^<!--[\s\S]*-->$/.test(trimmed)) {
              continue;
            }
            if (!subtitle && lesson.steps.length === 0 && contentLines.every((l) => l.trim() === "")) {
              const quoteMatch = trimmed.match(/^>\s*(.+)$/);
              if (quoteMatch) {
                subtitle = quoteMatch[1].trim();
                continue;
              }
            }
            contentLines.push(line);
          }

          const blocks = splitLessonBlocks(contentLines);
          const steps: SaveStepInput[] = [];
          for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
            const blockLines = blocks[bIdx];
            const firstNonEmpty = blockLines.find((l) => l.trim().length > 0)?.trim() ?? "";
            if (!firstNonEmpty) continue;

            if (TEACH_START_RE.test(firstNonEmpty)) {
              steps.push(
                parseTeachBlock(blockLines, currentSectionDoc, docs, sourceTitle),
              );
            } else {
              const step = parseCurriculumQuestionBlock(
                blockLines,
                deckId,
                bIdx,
                currentSectionDoc,
                docs,
                sourceTitle,
              );
              if (step) steps.push(step);
            }
          }

          return {
            title: lesson.title,
            ...(subtitle ? { subtitle } : {}),
            lessonKind: lesson.lessonKind ?? "standard",
            steps,
          };
        })
        .filter((l) => l.steps.length > 0 || Boolean(l.title));

      return {
        title: mod.title,
        ...(mod.description ? { description: mod.description } : {}),
        lessons,
      };
    })
    .filter((m) => m.lessons.length > 0);

  return { metaJson, modules };
}

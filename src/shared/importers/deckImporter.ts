import type { UpsertCardInput } from "../types";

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
): { text: string; pageNumber: number; docHint: string | null } {
  const m = text.match(
    /(?:\[|（|\()\s*(?:(?!P\.?\s*\d|Slide\s*\d|第\s*\d)([^[\]（）()]{1,60}?)\s*(?:[|｜:/·-]|\s+)\s*)?(?:P\.?|Slide|第)\s*(\d+)(?:\s*[-–—~]\s*(?:P\.?|Slide|第)?\s*\d+)?(?:\s*\/\s*(?:P\.?|Slide|第)\s*\d+(?:\s*[-–—~]\s*\d+)?)?\s*页?\s*(?:\]|）|\))/i,
  );
  if (!m) return { text, pageNumber: fallbackPage, docHint: null };
  const rawHint = (m[1] ?? "").trim();
  const parsed = Number.parseInt(m[2], 10);
  const cleaned = text.replace(m[0], "").replace(/\s+/g, " ").trim();
  return {
    text: cleaned || text,
    pageNumber: Number.isNaN(parsed) || parsed <= 0 ? fallbackPage : parsed,
    docHint: rawHint.length > 0 ? rawHint : null,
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

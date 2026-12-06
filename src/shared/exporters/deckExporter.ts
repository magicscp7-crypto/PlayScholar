import type {
  CardRecord,
  CurriculumOverview,
  CurriculumStepRecord,
  DeckRecord,
} from "../types";

export type DeckExportFormat = "markdown" | "anki_tsv" | "csv" | "json";

function escapeCsvCell(value: string): string {
  const s = value ?? "";
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeTsvCell(value: string): string {
  return (value ?? "").replace(/\t/g, "  ").replace(/\r?\n/g, "<br>");
}

export function exportDeckToMarkdown(deck: DeckRecord | undefined, cards: CardRecord[]): string {
  const header = deck
    ? `# ${deck.name}\n\n> Exported from PlayScholar (${cards.length} cards)\n\n---\n\n`
    : `# PlayScholar Export (${cards.length} cards)\n\n---\n\n`;

  const blocks = cards.map((card) => {
    const provenance = `[${card.sourceTitle || "Manual"} P.${card.pageNumber || 1}]`;
    const imp = card.importance ?? 1;
    const stars = imp >= 3 ? " [★★★]" : imp === 2 ? " [★★]" : "";
    if (card.cardType === "mcq" && card.options?.length) {
      const letters = ["A", "B", "C", "D"];
      const opts = card.options
        .map((opt, idx) => `${letters[idx] ?? idx + 1}. ${opt}`)
        .join("\n");
      const correctLetter = letters[card.correctOptionIndex ?? 0] ?? "A";
      const lines = [
        `Q: ${provenance}${stars} ${card.question}`,
        opts,
        `Answer: ${correctLetter}`,
      ];
      if (card.explanation.trim()) {
        lines.push(`Explanation: ${card.explanation.trim()}`);
      }
      return lines.join("\n");
    }

    const lines = [`Q: ${provenance}${stars} ${card.question}`];
    if (card.clozeAnswer?.trim()) {
      lines.push(`Answer: ${card.clozeAnswer.trim()}`);
    }
    if (card.explanation.trim()) {
      lines.push(`Explanation: ${card.explanation.trim()}`);
    }
    return lines.join("\n");
  });

  return header + blocks.join("\n\n---\n\n") + "\n";
}

function formatTeachStepMarkdown(step: CurriculumStepRecord): string {
  const headerParts = ["[Teach]"];
  if (step.cognitiveTier) {
    headerParts.push(`[${step.cognitiveTier}]`);
  }
  if (step.pageNumber && step.pageNumber > 0) {
    headerParts.push(`[P.${step.pageNumber}]`);
  }

  const lines: string[] = [headerParts.join(" ")];
  const pushField = (label: string, value: string | undefined | null) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    if (trimmed.includes("\n")) {
      lines.push(`${label}:\n${trimmed}`);
    } else {
      lines.push(`${label}: ${trimmed}`);
    }
  };

  pushField("标题", step.title);
  pushField("痛点", step.hook);
  pushField("类比", step.analogy);
  pushField("微猜想", step.microPrompt);
  if (step.microOptions?.length) {
    lines.push("选项:");
    step.microOptions.forEach((opt, idx) => {
      const checked = step.microAnswerIdx === idx ? "x" : " ";
      lines.push(`- [${checked}] ${opt}`);
    });
  }
  pushField("过渡", step.microBridge);
  pushField("正文", step.bodyMarkdown);
  pushField("例题", step.workedExample);
  pushField("要点", step.keyTakeaway);
  pushField("口播", step.speechScript);

  return lines.join("\n");
}

function formatQuestionStepMarkdown(step: CurriculumStepRecord): string {
  const tag = step.stepType === "boss_card" ? "[Boss]" : "[Check]";
  const tier =
    step.cognitiveTier ||
    step.card?.cognitiveTier ||
    (step.stepType === "boss_card" ? "C4" : "C2");
  const card = step.card;

  if (!card) {
    const fallbackText = step.title?.trim() || step.bodyMarkdown?.trim() || "";
    return `${tag} [${tier}]${fallbackText ? ` ${fallbackText}` : ""}`;
  }

  const provenance = `[${card.sourceTitle || "Source"} P.${card.pageNumber || step.pageNumber || 1}]`;
  const lines: string[] = [`${tag} [${tier}] ${provenance} ${card.question}`];

  if (card.cardType === "mcq" && card.options?.length) {
    const letters = ["A", "B", "C", "D"];
    card.options.forEach((opt, idx) => {
      lines.push(`${letters[idx] ?? idx + 1}. ${opt}`);
    });
    const correctLetter = letters[card.correctOptionIndex ?? 0] ?? "A";
    lines.push(`Answer: ${correctLetter}`);
  } else if (card.clozeAnswer?.trim()) {
    lines.push(`Answer: ${card.clozeAnswer.trim()}`);
  }

  if (card.explanation.trim()) {
    lines.push(`Explanation: ${card.explanation.trim()}`);
  }

  return lines.join("\n");
}

/**
 * Exports a structured curriculum tree (modules, lessons, `[Teach]` 2-beat micro-lessons,
 * and `[Check]`/`[Boss]` cards) into PlayScholar Curriculum Markdown.
 */
export function exportCurriculumToMarkdown(
  deck: DeckRecord | undefined,
  overview: CurriculumOverview,
  stepsByLesson: Record<string, CurriculumStepRecord[]>,
): string {
  const sections: string[] = [];

  if (deck) {
    sections.push(`<!-- PlayScholar Curriculum: ${deck.name} -->`);
  }

  for (const mod of overview.modules) {
    const modLines: string[] = [`# ${mod.title}`];
    if (mod.description?.trim()) {
      modLines.push("", `> ${mod.description.trim()}`);
    }

    for (const lesson of mod.lessons) {
      const lessonPrefix = lesson.lessonKind === "module_synthesis" ? "[串联] " : "";
      modLines.push("", `## ${lessonPrefix}${lesson.title}`);
      if (lesson.subtitle?.trim()) {
        modLines.push(`> ${lesson.subtitle.trim()}`);
      }

      const steps = stepsByLesson[lesson.id] ?? [];
      if (steps.length > 0) {
        const renderedSteps = steps.map((step) =>
          step.stepType === "teach" || step.stepType === "rescue_teach"
            ? formatTeachStepMarkdown(step)
            : formatQuestionStepMarkdown(step),
        );
        modLines.push("", renderedSteps.join("\n\n---\n\n"));
      }
    }

    sections.push(modLines.join("\n"));
  }

  return sections.join("\n\n") + "\n";
}

export function exportDeckToAnkiTsv(cards: CardRecord[]): string {
  return cards
    .map((card) => {
      const front =
        card.cardType === "mcq" && card.options?.length
          ? `${card.question}<br><br>${card.options.map((o, i) => `${i + 1}. ${o}`).join("<br>")}`
          : card.question;
      const backAnswer =
        card.cardType === "mcq" && card.options && card.correctOptionIndex !== null
          ? card.options[card.correctOptionIndex] ?? ""
          : card.clozeAnswer ?? "";
      const back = [backAnswer, card.explanation].filter(Boolean).join("<br><br>");
      const tags = [
        "playscholar",
        card.cardType,
        `p${card.pageNumber}`,
        (card.importance ?? 1) >= 3 ? "high_yield" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `${escapeTsvCell(front)}\t${escapeTsvCell(back)}\t${tags}`;
    })
    .join("\n");
}

export function exportDeckToCsv(cards: CardRecord[]): string {
  const cols = [
    "card_type",
    "source_title",
    "page_number",
    "importance",
    "question",
    "option_a",
    "option_b",
    "option_c",
    "option_d",
    "correct_index",
    "cloze_answer",
    "explanation",
  ];
  const rows = cards.map((card) =>
    [
      card.cardType,
      card.sourceTitle,
      String(card.pageNumber),
      String(card.importance),
      card.question,
      card.options?.[0] ?? "",
      card.options?.[1] ?? "",
      card.options?.[2] ?? "",
      card.options?.[3] ?? "",
      card.correctOptionIndex !== null ? String(card.correctOptionIndex) : "",
      card.clozeAnswer ?? "",
      card.explanation,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [cols.join(","), ...rows].join("\n");
}

export function exportDeckToJson(deck: DeckRecord | undefined, cards: CardRecord[]): string {
  return JSON.stringify(
    {
      format: "playscholar-deck-v1",
      exportedAt: new Date().toISOString(),
      deck: deck ?? null,
      cards,
    },
    null,
    2,
  );
}

export function triggerTextDownload(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerBase64Download(filename: string, base64: string, mime = "application/zip"): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

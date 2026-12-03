import type { CardRecord, DeckRecord } from "../types";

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

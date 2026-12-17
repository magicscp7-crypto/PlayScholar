import { useMemo, useState } from "react";
import type { CardRecord } from "../../shared/types";
import type {
  KnowledgePointRecord,
  DocumentPageRecord,
} from "../../shared/ipc/documents";
import { upsertCard } from "../../shared/ipc/db";
import {
  auditGeneratedCards,
  normalize,
  refineFlaggedCard,
} from "../pipeline/cardAudit";
import { useTranslation } from "react-i18next";
export function QualityReview({
  points,
  pages,
  cards,
  go,
}: {
  points: KnowledgePointRecord[];
  pages: DocumentPageRecord[];
  cards: CardRecord[];
  go: (p: number) => void;
}) {
  const en = useTranslation().i18n.language.startsWith("en");
  const flags = useMemo(() => auditGeneratedCards(cards, en), [cards, en]);
  const [busy, set] = useState(false);
  const issues = useMemo(() => {
    const titles = new Map<string, string>();
    return points.filter((k) => {
      const t = normalize(k.title),
        prior = titles.get(t);
      titles.set(t, k.summary);
      return (
        k.status === "needs_review" ||
        (prior && prior !== k.summary) ||
        (k.status === "active" && !k.cardCount)
      );
    });
  }, [points]);
  const refine = async (c: CardRecord) => {
    set(true);
    try {
      const next = await refineFlaggedCard(
        c,
        points.find((k) => k.id === c.knowledgePointId)?.sourceExcerpt ||
          pages.find((p) => p.pageNumber === c.pageNumber)?.rawText ||
          "",
      );
      const details = (v: CardRecord) =>
        [v.question, ...(v.options ?? []), v.explanation].join("\n");
      if (
        confirm(
          (en ? "Apply this edit?" : "确认采用精修？") +
            "\n" +
            details(c) +
            "\n↓\n" +
            details(next),
        )
      )
        await upsertCard(next);
    } catch (e) {
      alert(String(e));
    } finally {
      set(false);
    }
  };
  return (
    <details className="rounded-lg border border-[var(--ps-hairline)] p-3 text-xs">
      <summary className="cursor-pointer">
        {en ? "Coverage & conflict review" : "遗漏与冲突复核"} · {issues.length}
        　{en ? "Card warnings" : "卡片质检"} · {flags.length}
      </summary>
      <div className="mt-2 max-h-64 space-y-2 overflow-auto">
        {issues.map((k) => (
          <button
            key={k.id}
            className="block text-left"
            onClick={() => k.pageNumber && go(k.pageNumber)}
          >
            P{k.pageNumber || "—"} ·{" "}
            {k.status === "needs_review"
              ? en
                ? "Source removed"
                : "来源移除"
              : k.cardCount
                ? en
                  ? "Check definition"
                  : "核对定义"
                : en
                  ? "Uncovered"
                  : "未出题"}{" "}
            · {k.title} · {k.summary}
          </button>
        ))}
        {flags.map(({ card, tags }) => (
          <div key={card.id}>
            <button
              className="text-[var(--ps-accent)]"
              onClick={() => go(card.pageNumber)}
            >
              P{card.pageNumber} · {tags.join(" / ")}
            </button>
            　{card.question.slice(0, 75)}　
            <button
              disabled={busy}
              className="underline"
              onClick={() => void refine(card)}
            >
              {en ? "Refine & compare" : "一键精修并对比"}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

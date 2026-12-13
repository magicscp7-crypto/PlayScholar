import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { Rating, type Grade } from "../../shared/fsrs/scheduler";
import { toggleCardFlag } from "../../shared/ipc/db";
import { getPageImageDataUrl } from "../../shared/ipc/documents";
import type { CardRecord, DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoPaginationBar,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";
import { SaoSystemAlert } from "../components/SaoSystemAlert";
import { VocabMicroStoryCard } from "../../main-window/components/VocabMicroStoryCard";

interface SaoPostMatchPageProps {
  flaggedCards: CardRecord[];
  decks: DeckRecord[];
  onQuickGrade: (card: CardRecord, grade: Grade) => Promise<void>;
  onDataChanged: () => void;
}

export function SaoPostMatchPage({
  flaggedCards,
  decks,
  onQuickGrade,
  onDataChanged,
}: SaoPostMatchPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [deckFilter, setDeckFilter] = useState("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 6;
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [previewImg, setPreviewImg] = useState<{ title: string; url: string } | null>(null);

  const visibleCards = useMemo(() => {
    if (deckFilter === "all") return flaggedCards;
    return flaggedCards.filter((c) => c.deckId === deckFilter);
  }, [flaggedCards, deckFilter]);

  const totalPages = Math.max(1, Math.ceil(visibleCards.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedCards = visibleCards.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handlePeekSource = async (card: CardRecord) => {
    if (!card.documentId || !card.pageNumber) return;
    playSaoClick();
    const url = await getPageImageDataUrl(card.documentId, card.pageNumber).catch(() => null);
    if (url) {
      setPreviewImg({ title: `${card.sourceTitle || "Slide"} · P.${card.pageNumber}`, url });
    }
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1120px] space-y-5">
      <SaoHoloPanel accent="gold" className="p-5">
        <SaoSectionTitle
          title={isEn ? "Post-Match Debrief" : "战后复盘 · 标红难点攻坚"}
          subtitle={
            isEn
              ? "Cards flagged during in-game overlay sessions are queued here for deep review."
              : "游戏期间在悬浮窗标红或答错的难点卡片都会汇总于此，集中消灭薄弱点。"
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)} className="min-w-[180px]">
                <option value="all">
                  {isEn ? `All Decks (${flaggedCards.length})` : `全部牌组 (${flaggedCards.length})`}
                </option>
                {decks.map((d) => {
                  const cnt = flaggedCards.filter((c) => c.deckId === d.id).length;
                  return (
                    <option key={d.id} value={d.id}>
                      [{d.deckKind === "learn" ? (isEn ? "Learn" : "初学") : isEn ? "Review" : "复习"}] {d.name} ({cnt})
                    </option>
                  );
                })}
              </SaoSelect>
              <SaoBadge tone={visibleCards.length > 0 ? "red" : "green"}>
                {visibleCards.length} {isEn ? "FLAGGED" : "待复盘"}
              </SaoBadge>
            </div>
          }
        />
      </SaoHoloPanel>

      <VocabMicroStoryCard flaggedCards={visibleCards} />

      {visibleCards.length === 0 ? (
        <SaoHoloPanel className="p-8 text-center text-xs">
          <div className="font-mono text-sm font-bold" style={{ color: "var(--sao-green)" }}>
            {isEn ? "ALL TARGETS CLEARED" : "所有标红难点已清空"}
          </div>
          <p className="mt-1" style={{ color: "var(--sao-text-sub)" }}>
            {isEn ? "No flagged cards pending debrief!" : "目前没有待复盘的标红卡片，继续保持！"}
          </p>
        </SaoHoloPanel>
      ) : (
        <div className="space-y-3">
          {pagedCards.map((card) => {
            const deck = decks.find((d) => d.id === card.deckId);
            const open = Boolean(revealed[card.id]);
            return (
              <SaoHoloPanel key={card.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <SaoBadge tone="red">{isEn ? "Flagged" : "标红"}</SaoBadge>
                    <SaoBadge tone="cyan">{deck?.name ?? "Deck"}</SaoBadge>
                    {card.pageNumber > 0 && <SaoBadge tone="muted">P.{card.pageNumber}</SaoBadge>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {card.documentId && card.pageNumber > 0 && (
                      <SaoActionBtn size="sm" onClick={() => void handlePeekSource(card)}>
                        {isEn ? "Peek Slide" : "查看原页"}
                      </SaoActionBtn>
                    )}
                    <SaoActionBtn
                      size="sm"
                      onClick={async () => {
                        await toggleCardFlag(card.id, false);
                        onDataChanged();
                      }}
                    >
                      {isEn ? "Clear Flag" : "取消标红"}
                    </SaoActionBtn>
                  </div>
                </div>

                <div className="text-xs leading-relaxed" style={{ color: "var(--sao-text)" }}>
                  <RichText text={card.question} />
                </div>

                {open ? (
                  <div className="space-y-3">
                    <div
                      className="border-l-2 p-3 text-xs leading-relaxed"
                      style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)" }}
                    >
                      <RichText
                        text={
                          card.cardType === "mcq" && card.options?.length && card.correctOptionIndex !== null
                            ? `${String.fromCharCode(65 + card.correctOptionIndex)}. ${card.options[card.correctOptionIndex] ?? ""}\n${card.explanation || ""}`
                            : card.clozeAnswer || card.explanation || ""
                        }
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          [Rating.Again, isEn ? "Again" : "重来", "danger"],
                          [Rating.Hard, isEn ? "Hard" : "困难", "default"],
                          [Rating.Good, isEn ? "Good" : "良好", "primary"],
                          [Rating.Easy, isEn ? "Easy" : "简单", "gold"],
                        ] as const
                      ).map(([grade, lbl, variant]) => (
                        <SaoActionBtn
                          key={grade}
                          size="sm"
                          variant={variant}
                          onClick={async () => {
                            playSaoConfirm();
                            await onQuickGrade(card, grade);
                            if (grade !== Rating.Again) {
                              await toggleCardFlag(card.id, false);
                              onDataChanged();
                            }
                          }}
                        >
                          {lbl}
                        </SaoActionBtn>
                      ))}
                    </div>
                  </div>
                ) : (
                  <SaoActionBtn
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      playSaoClick();
                      setRevealed((p) => ({ ...p, [card.id]: true }));
                    }}
                  >
                    {isEn ? "Reveal Answer" : "展开答案并评级"}
                  </SaoActionBtn>
                )}
              </SaoHoloPanel>
            );
          })}
          <SaoHoloPanel className="px-4 py-2">
            <SaoPaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={visibleCards.length}
              onPageChange={setPage}
              isEn={isEn}
              compact
            />
          </SaoHoloPanel>
        </div>
      )}

      {previewImg && (
        <SaoSystemAlert
          title={previewImg.title}
          onCancel={() => setPreviewImg(null)}
          hideConfirm
          cancelLabel={isEn ? "Close" : "关闭"}
        >
          <img src={previewImg.url} alt={previewImg.title} className="max-h-[70vh] w-full object-contain" />
        </SaoSystemAlert>
      )}
    </div>
  );
}

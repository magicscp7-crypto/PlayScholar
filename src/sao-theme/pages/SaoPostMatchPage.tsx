import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { Rating, type Grade } from "../../shared/fsrs/scheduler";
import { toggleCardFlag } from "../../shared/ipc/db";
import type { CardRecord, DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import { SaoActionBtn, SaoBadge, SaoHoloPanel, SaoSectionTitle } from "../components/SaoPrimitives";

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
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  return (
    <div className="sao-animate-enter mx-auto max-w-[1120px] space-y-5">
      <SaoHoloPanel accent="gold" className="p-5">
        <SaoSectionTitle
          title={isEn ? "Post-Match Debrief · Flagged Bosses" : "战后复盘舱 · 标红错题集中攻坚"}
          subtitle={
            isEn
              ? "Cards flagged during in-game overlay sessions are queued here for deep review."
              : "游戏期间在悬浮窗标红或答错的难点卡片都会汇总于此，集中消灭薄弱点。"
          }
          right={<SaoBadge tone={flaggedCards.length > 0 ? "red" : "green"}>{flaggedCards.length} FLAGGED</SaoBadge>}
        />
      </SaoHoloPanel>

      {flaggedCards.length === 0 ? (
        <SaoHoloPanel className="p-8 text-center text-xs">
          <div className="font-mono text-sm font-bold" style={{ color: "var(--sao-green)" }}>
            ALL TARGETS CLEARED
          </div>
          <p className="mt-1" style={{ color: "var(--sao-text-sub)" }}>
            {isEn ? "No flagged cards pending debrief!" : "目前没有待复盘的标红卡片，继续保持！"}
          </p>
        </SaoHoloPanel>
      ) : (
        <div className="space-y-3">
          {flaggedCards.map((card) => {
            const deck = decks.find((d) => d.id === card.deckId);
            const open = Boolean(revealed[card.id]);
            return (
              <SaoHoloPanel key={card.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SaoBadge tone="red">FLAGGED</SaoBadge>
                    <SaoBadge tone="cyan">{deck?.name ?? "Deck"}</SaoBadge>
                  </div>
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

                <div className="text-xs leading-relaxed" style={{ color: "var(--sao-text)" }}>
                  <RichText text={card.question} />
                </div>

                {open ? (
                  <div className="space-y-3">
                    <div
                      className="border-l-2 p-3 text-xs leading-relaxed"
                      style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)" }}
                    >
                      <RichText text={card.clozeAnswer || card.explanation || ""} />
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
        </div>
      )}
    </div>
  );
}

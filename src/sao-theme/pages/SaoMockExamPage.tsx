import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import type { CardRecord, DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";

interface SaoMockExamPageProps {
  decks: DeckRecord[];
  cards: CardRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
}

export function SaoMockExamPage({
  decks,
  cards,
  selectedDeckId,
  onSelectDeckId,
}: SaoMockExamPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [questionCount, setQuestionCount] = useState(15);
  const [durationMin, setDurationMin] = useState(15);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [examCards, setExamCards] = useState<CardRecord[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number | "knew" | "missed">>({});
  const [secondsLeft, setSecondsLeft] = useState(900);

  const pool = useMemo(() => {
    return cards.filter((c) => selectedDeckId === "all" || !selectedDeckId || c.deckId === selectedDeckId);
  }, [cards, selectedDeckId]);

  useEffect(() => {
    if (!running || finished) return;
    const id = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setFinished(true);
          setRunning(false);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, finished]);

  const startExam = () => {
    const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, Math.min(questionCount, pool.length));
    if (shuffled.length === 0) return;
    playSaoConfirm();
    setExamCards(shuffled);
    setCurrentIdx(0);
    setAnswers({});
    setSecondsLeft(durationMin * 60);
    setFinished(false);
    setRunning(true);
  };

  const scoreInfo = useMemo(() => {
    let correct = 0;
    for (const c of examCards) {
      const ans = answers[c.id];
      if (c.cardType === "mcq") {
        if (typeof ans === "number" && ans === c.correctOptionIndex) correct++;
      } else if (ans === "knew") {
        correct++;
      }
    }
    const pct = examCards.length > 0 ? Math.round((correct / examCards.length) * 100) : 0;
    return { correct, total: examCards.length, pct };
  }, [examCards, answers]);

  const current = examCards[currentIdx] ?? null;

  return (
    <div className="sao-animate-enter mx-auto max-w-[1100px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Boss Raid · Timed Mock Exam" : "限时模拟考场 · Boss 战演练"}
          subtitle={isEn ? "Simulate exam pressure with live countdown and instant score analysis" : "全真限时测验，结束后自动生成得分与错题战报"}
          right={
            running && (
              <SaoBadge tone={secondsLeft < 60 ? "red" : "gold"}>
                {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:{String(secondsLeft % 60).padStart(2, "0")}
              </SaoBadge>
            )
          }
        />

        {!running && !finished && (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Target Deck" : "选择考纲牌组"}
              </label>
              <SaoSelect value={selectedDeckId} onChange={(e) => onSelectDeckId(e.target.value)} className="min-w-[200px]">
                <option value="all">{isEn ? `All Decks (${cards.length})` : `全部牌组 (${cards.length})`}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.cardCount})
                  </option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Questions" : "题量"}
              </label>
              <SaoSelect value={questionCount} onChange={(e) => setQuestionCount(Number(e.target.value))}>
                {[10, 15, 20, 30, 50].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Timer (min)" : "限时（分钟）"}
              </label>
              <SaoSelect value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))}>
                {[10, 15, 30, 45, 60].map((m) => (
                  <option key={m} value={m}>{m} min</option>
                ))}
              </SaoSelect>
            </div>
            <SaoActionBtn variant="gold" disabled={pool.length === 0} onClick={startExam}>
              {isEn ? "ENTER BOSS ARENA" : "开始限时模考"}
            </SaoActionBtn>
          </div>
        )}
      </SaoHoloPanel>

      {running && current && (
        <SaoHoloPanel className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <SaoBadge tone="cyan">
              Q {currentIdx + 1} / {examCards.length}
            </SaoBadge>
            <SaoActionBtn
              size="sm"
              variant="danger"
              onClick={() => {
                setFinished(true);
                setRunning(false);
              }}
            >
              {isEn ? "Submit Exam" : "提前交卷"}
            </SaoActionBtn>
          </div>
          <SaoHealthBar percent={Math.round(((currentIdx + 1) / examCards.length) * 100)} tone="gold" />

          <div className="border p-4 text-sm leading-relaxed" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
            <RichText text={current.question} />
          </div>

          {current.cardType === "mcq" && current.options?.length ? (
            <div className="space-y-2">
              {current.options.map((opt, idx) => {
                const picked = answers[current.id] === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      playSaoClick();
                      setAnswers((prev) => ({ ...prev, [current.id]: idx }));
                    }}
                    className="flex w-full items-center gap-3 border px-3.5 py-2.5 text-left text-xs"
                    style={{
                      borderColor: picked ? "var(--sao-gold-bright)" : "var(--sao-border)",
                      backgroundColor: picked ? "var(--sao-gold-soft)" : "var(--sao-panel-elevated)",
                    }}
                  >
                    <span className="font-mono font-bold" style={{ color: "var(--sao-cyan)" }}>
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <RichText text={opt} />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex gap-2">
              <SaoActionBtn
                variant={answers[current.id] === "knew" ? "primary" : "default"}
                onClick={() => setAnswers((p) => ({ ...p, [current.id]: "knew" }))}
              >
                {isEn ? "I Know This" : "我掌握了"}
              </SaoActionBtn>
              <SaoActionBtn
                variant={answers[current.id] === "missed" ? "danger" : "default"}
                onClick={() => setAnswers((p) => ({ ...p, [current.id]: "missed" }))}
              >
                {isEn ? "Needs Review" : "没记住 / 不会"}
              </SaoActionBtn>
            </div>
          )}

          <div className="flex justify-between pt-2">
            <SaoActionBtn disabled={currentIdx === 0} onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}>
              {isEn ? "Prev" : "上一题"}
            </SaoActionBtn>
            {currentIdx + 1 < examCards.length ? (
              <SaoActionBtn variant="primary" onClick={() => setCurrentIdx((i) => i + 1)}>
                {isEn ? "Next" : "下一题"}
              </SaoActionBtn>
            ) : (
              <SaoActionBtn
                variant="gold"
                onClick={() => {
                  playSaoConfirm();
                  setFinished(true);
                  setRunning(false);
                }}
              >
                {isEn ? "Finish & Grade" : "交卷结算"}
              </SaoActionBtn>
            )}
          </div>
        </SaoHoloPanel>
      )}

      {finished && (
        <SaoHoloPanel accent="gold" className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[10px] font-bold tracking-widest" style={{ color: "var(--sao-gold-bright)" }}>
                BATTLE RESULT
              </div>
              <div className="mt-1 font-mono text-2xl font-bold">
                {scoreInfo.pct}% ({scoreInfo.correct} / {scoreInfo.total})
              </div>
            </div>
            <SaoActionBtn variant="gold" onClick={() => setFinished(false)}>
              {isEn ? "New Exam" : "再来一局"}
            </SaoActionBtn>
          </div>
          <SaoHealthBar percent={scoreInfo.pct} tone={scoreInfo.pct >= 80 ? "green" : scoreInfo.pct >= 60 ? "gold" : "red"} />
        </SaoHoloPanel>
      )}
    </div>
  );
}

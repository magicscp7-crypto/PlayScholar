import { useExam } from "../../shared/study/activity";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { toggleCardFlag } from "../../shared/ipc/db";
import type { CardRecord, DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoPaginationBar,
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
  const [minImportance, setMinImportance] = useState(1);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [examCards, setExamCards] = useState<CardRecord[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number | "knew" | "missed">>({});
  const [secondsLeft, setSecondsLeft] = useState(900);
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(new Set());
  const [wrongPage, setWrongPage] = useState(1);
  const WRONG_PER_PAGE = 5;

  const pool = useMemo(() => {
    return cards.filter((c) => {
      if (selectedDeckId !== "all" && selectedDeckId && c.deckId !== selectedDeckId) return false;
      if ((c.importance ?? 1) < minImportance) return false;
      return !c.suspended;
    });
  }, [cards, selectedDeckId, minImportance]);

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
    setFlaggedIds(new Set());
    setSecondsLeft(durationMin * 60);
    setFinished(false);
    setRunning(true);
  };

  const isCardCorrect = (c: CardRecord): boolean => {
    const ans = answers[c.id];
    if (c.cardType === "mcq") {
      return typeof ans === "number" && ans === c.correctOptionIndex;
    }
    return ans === "knew";
  };

  const scoreInfo = useMemo(() => {
    let correct = 0;
    const wrongCards: CardRecord[] = [];
    for (const c of examCards) {
      if (isCardCorrect(c)) correct++;
      else wrongCards.push(c);
    }
    const pct = examCards.length > 0 ? Math.round((correct / examCards.length) * 100) : 0;
    return { correct, total: examCards.length, pct, wrongCards };
  }, [examCards, answers]);

  useExam(running,finished,examCards,currentIdx,answers,c=>answers[c.id]===undefined?undefined:isCardCorrect(c));
  const current = examCards[currentIdx] ?? null;

  return (
    <div className="sao-animate-enter mx-auto max-w-[1140px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Timed Mock Exam" : "限时模拟考场"}
          subtitle={
            isEn
              ? "Simulate exam pressure with live countdown, question navigator, and wrong-answer debrief"
              : "全真限时测验，支持题号快速跳转与交卷后的错题逐题解析"
          }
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
                    [{d.deckKind === "learn" ? (isEn ? "Learn" : "初学") : isEn ? "Review" : "复习"}] {d.name} ({d.cardCount})
                  </option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Priority Filter" : "重点级别筛选"}
              </label>
              <SaoSelect value={minImportance} onChange={(e) => setMinImportance(Number(e.target.value))}>
                <option value={1}>{isEn ? "All Cards (★+)" : "全部卡片 (★+)"}</option>
                <option value={2}>{isEn ? "Key & Core (★★+)" : "仅重点与核心 (★★+)"}</option>
                <option value={3}>{isEn ? "Core Only (★★★)" : "仅最高频核心 (★★★)"}</option>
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
              {isEn ? `Start Exam (${Math.min(questionCount, pool.length)})` : `开始限时模考 (${Math.min(questionCount, pool.length)}题)`}
            </SaoActionBtn>
          </div>
        )}
      </SaoHoloPanel>

      {running && current && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Question Stage */}
          <SaoHoloPanel className="space-y-4 p-5 lg:col-span-9">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SaoBadge tone="cyan">
                  Q {currentIdx + 1} / {examCards.length}
                </SaoBadge>
                <SaoBadge tone="muted">{current.cardType === "mcq" ? "MCQ" : "CLOZE"}</SaoBadge>
              </div>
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

          {/* Question Navigator Grid */}
          <SaoHoloPanel className="space-y-3 p-4 lg:col-span-3">
            <div className="text-xs font-bold" style={{ color: "var(--sao-cyan)" }}>
              {isEn ? "Question Navigator" : "答题卡跳转"}
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {examCards.map((c, idx) => {
                const answered = answers[c.id] !== undefined;
                const active = idx === currentIdx;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      playSaoClick();
                      setCurrentIdx(idx);
                    }}
                    className="h-8 border font-mono text-xs font-semibold transition"
                    style={{
                      borderColor: active
                        ? "var(--sao-gold-bright)"
                        : answered
                          ? "var(--sao-cyan)"
                          : "var(--sao-border)",
                      backgroundColor: active
                        ? "var(--sao-gold-soft)"
                        : answered
                          ? "var(--sao-cyan-soft)"
                          : "var(--sao-panel-elevated)",
                      color: "var(--sao-text)",
                    }}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
            <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn
                ? `Answered: ${Object.keys(answers).length} / ${examCards.length}`
                : `已作答：${Object.keys(answers).length} / ${examCards.length}`}
            </div>
          </SaoHoloPanel>
        </div>
      )}

      {finished && (
        <div className="space-y-4">
          <SaoHoloPanel accent="gold" className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold" style={{ color: "var(--sao-gold-bright)" }}>
                  {isEn ? "Exam Result" : "模考结算"}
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

          {/* Wrong-Answer Detailed Debrief */}
          {scoreInfo.wrongCards.length > 0 && (() => {
            const totalWrongPages = Math.max(1, Math.ceil(scoreInfo.wrongCards.length / WRONG_PER_PAGE));
            const safeWrongPage = Math.min(wrongPage, totalWrongPages);
            const pagedWrong = scoreInfo.wrongCards.slice(
              (safeWrongPage - 1) * WRONG_PER_PAGE,
              safeWrongPage * WRONG_PER_PAGE,
            );
            return (
              <SaoHoloPanel className="space-y-3 p-5">
                <div className="text-xs font-bold" style={{ color: "var(--sao-red)" }}>
                  {isEn
                    ? `Wrong / Unanswered Review (${scoreInfo.wrongCards.length})`
                    : `错题与未答逐题解析（共 ${scoreInfo.wrongCards.length} 题）`}
                </div>
                <div className="space-y-3">
                  {pagedWrong.map((c, idx) => {
                    const globalIdx = (safeWrongPage - 1) * WRONG_PER_PAGE + idx;
                    const userAns = answers[c.id];
                    const isFlagged = flaggedIds.has(c.id) || c.flaggedForReview;
                    return (
                      <div
                        key={c.id}
                        className="space-y-2 border p-3.5 text-xs"
                        style={{ borderColor: "var(--sao-red)", backgroundColor: "var(--sao-panel-elevated)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <SaoBadge tone="red">#{globalIdx + 1}</SaoBadge>
                            {c.cardType === "mcq" && (
                              <SaoBadge tone="muted">
                                {isEn ? "Your choice: " : "你的选择: "}
                                {typeof userAns === "number" ? String.fromCharCode(65 + userAns) : isEn ? "None" : "未答"}
                              </SaoBadge>
                            )}
                            {c.cardType === "mcq" && c.correctOptionIndex !== null && (
                              <SaoBadge tone="green">
                                {isEn ? "Correct: " : "正确答案: "}
                                {String.fromCharCode(65 + c.correctOptionIndex)}
                              </SaoBadge>
                            )}
                          </div>
                          <SaoActionBtn
                            size="sm"
                            variant={isFlagged ? "danger" : "default"}
                            onClick={async () => {
                              await toggleCardFlag(c.id, true);
                              setFlaggedIds((prev) => new Set(prev).add(c.id));
                            }}
                          >
                            {isFlagged ? (isEn ? "Flagged" : "已标红") : isEn ? "Flag for Debrief" : "加入标红复盘"}
                          </SaoActionBtn>
                        </div>
                        <div className="font-semibold" style={{ color: "var(--sao-text)" }}>
                          <RichText text={c.question} />
                        </div>
                        <div className="border-l-2 pl-2.5" style={{ borderColor: "var(--sao-cyan)", color: "var(--sao-text-sub)" }}>
                          <RichText
                            text={
                              c.cardType === "mcq" && c.options?.length && c.correctOptionIndex !== null
                                ? `${String.fromCharCode(65 + c.correctOptionIndex)}. ${c.options[c.correctOptionIndex] ?? ""}\n${c.explanation || ""}`
                                : c.clozeAnswer || c.explanation || ""
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <SaoPaginationBar
                  page={safeWrongPage}
                  totalPages={totalWrongPages}
                  totalItems={scoreInfo.wrongCards.length}
                  onPageChange={setWrongPage}
                  isEn={isEn}
                />
              </SaoHoloPanel>
            );
          })()}
        </div>
      )}
    </div>
  );
}

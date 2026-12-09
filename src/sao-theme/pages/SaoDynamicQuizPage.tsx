import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import {
  getDynamicStatsSummary,
  listBufferedQuestions,
  submitDynamicAttempt,
  type BufferedQuestionRecord,
  type DynamicStatsSummary,
} from "../../shared/ipc/dynamic";
import type { DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";

interface SaoDynamicQuizPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenDynamicSettings: () => void;
}

export function SaoDynamicQuizPage({
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenDynamicSettings,
}: SaoDynamicQuizPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [stats, setStats] = useState<DynamicStatsSummary | null>(null);
  const [queue, setQueue] = useState<BufferedQuestionRecord[]>([]);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const deckFilter = selectedDeckId && selectedDeckId !== "all" ? [selectedDeckId] : undefined;

  const refresh = async () => {
    const [s, q] = await Promise.all([
      getDynamicStatsSummary(deckFilter).catch(() => null),
      listBufferedQuestions({ deckIds: deckFilter }).catch(() => []),
    ]);
    setStats(s);
    setQueue(q);
    setSelectedOpt(null);
    setSubmitted(false);
  };

  useEffect(() => {
    void refresh();
  }, [selectedDeckId]);

  const current = queue[0] ?? null;

  const handleSubmit = async (optIdx: number) => {
    if (!current || submitted) return;
    playSaoClick();
    setSelectedOpt(optIdx);
    setSubmitted(true);
    const isCorrect = optIdx === current.correctOptionIndex;
    const nowIso = new Date().toISOString();
    await submitDynamicAttempt({
      bufferId: current.id,
      kpId: current.kpId,
      deckId: current.deckId,
      probeAngle: current.probeAngle,
      scenarioTag: current.scenarioTag,
      cardType: current.cardType,
      question: current.question,
      options: current.options,
      correctOptionIndex: current.correctOptionIndex,
      clozeAnswer: current.clozeAnswer,
      explanation: current.explanation,
      userChoice: optIdx,
      isCorrect,
      confidence: "confident",
      rating: isCorrect ? 3 : 1,
      elapsedMs: 4000,
      surface: "main",
      fsrsState: isCorrect ? 2 : 1,
      dueAt: new Date(Date.now() + (isCorrect ? 86400_000 : 3600_000)).toISOString(),
      stability: isCorrect ? 3 : 0.5,
      difficulty: 5,
      elapsedDays: 0,
      scheduledDays: isCorrect ? 1 : 0,
      learningSteps: 0,
      reps: 1,
      lapses: isCorrect ? 0 : 1,
      lastReview: nowIso,
      masteryLevel: isCorrect ? "developing" : "fragile",
      masteryScore: isCorrect ? 0.65 : 0.25,
      dimensionStatsJson: "{}",
      recentScenariosJson: "[]",
      weakAnglesJson: "[]",
      misconceptionsJson: "[]",
    }).catch(() => {});
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1120px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Neural Pulse Dynamic Quiz Arena" : "动态实时变式出题竞技场"}
          subtitle={isEn ? "Live AI-generated scenario variants from your buffered pool" : "基于知识单元实时生成变式题，拒绝死记硬背"}
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect value={selectedDeckId} onChange={(e) => onSelectDeckId(e.target.value)} className="min-w-[180px]">
                <option value="all">{isEn ? "All Decks" : "全部牌组"}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SaoSelect>
              <SaoActionBtn size="sm" variant="primary" onClick={onOpenDynamicSettings}>
                {isEn ? "Model Routing" : "出题模型路由"}
              </SaoActionBtn>
            </div>
          }
        />

        {stats && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>BUFFER</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.readyBufferCount}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>UNITS</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.totalUnits}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>MASTERED</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.masteredUnits}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="mb-1 flex justify-between font-mono text-[10px]">
                <span style={{ color: "var(--sao-text-muted)" }}>MASTERY %</span>
                <span style={{ color: "var(--sao-cyan)" }}>
                  {stats.totalUnits > 0 ? Math.round((stats.masteredUnits / stats.totalUnits) * 100) : 0}%
                </span>
              </div>
              <SaoHealthBar
                percent={stats.totalUnits > 0 ? Math.round((stats.masteredUnits / stats.totalUnits) * 100) : 0}
                tone="green"
              />
            </div>
          </div>
        )}
      </SaoHoloPanel>

      {!current ? (
        <SaoHoloPanel className="p-8 text-center text-xs">
          <div style={{ color: "var(--sao-text-sub)" }}>
            {isEn
              ? "No buffered dynamic questions available for this deck yet. Enable Dynamic/Mixed mode or configure your AI model in Settings."
              : "当前缓存池暂无待刷动态变式题。请先配置 AI 模型并在学习中自动预生成。"}
          </div>
        </SaoHoloPanel>
      ) : (
        <SaoHoloPanel className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <SaoBadge tone="gold">{current.probeAngle.toUpperCase()}</SaoBadge>
            <SaoBadge tone="cyan">
              {isEn ? `${queue.length} queued` : `缓存池剩余 ${queue.length} 题`}
            </SaoBadge>
          </div>
          <div className="border p-4 text-sm leading-relaxed" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
            <RichText text={current.question} />
          </div>
          <div className="space-y-2">
            {(current.options ?? []).map((opt, idx) => {
              const isSel = selectedOpt === idx;
              const isCorr = current.correctOptionIndex === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => void handleSubmit(idx)}
                  className="flex w-full items-center gap-3 border px-3.5 py-2.5 text-left text-xs transition"
                  style={{
                    borderColor: submitted
                      ? isCorr
                        ? "var(--sao-green)"
                        : isSel
                          ? "var(--sao-red)"
                          : "var(--sao-border)"
                      : "var(--sao-border)",
                    backgroundColor: submitted && isCorr ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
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
          {submitted && (
            <div className="space-y-3">
              <div className="border-l-2 p-3 text-xs" style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)" }}>
                <RichText text={current.explanation} />
              </div>
              <div className="flex justify-end">
                <SaoActionBtn
                  variant="gold"
                  onClick={() => {
                    playSaoConfirm();
                    void refresh();
                  }}
                >
                  {isEn ? "Next Variant" : "下一变式题"}
                </SaoActionBtn>
              </div>
            </div>
          )}
        </SaoHoloPanel>
      )}
    </div>
  );
}

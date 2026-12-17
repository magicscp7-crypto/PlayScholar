import { useAttempt, elapsed } from "../../shared/study/activity";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { ensureDynamicBuffer } from "../../shared/dynamic/bufferManager";
import {
  clearBufferedQuestions,
  getDynamicStatsSummary,
  listBufferedQuestions,
  listDynamicAttempts,
  listKnowledgeUnits,
  resetDynamicMastery,
  submitDynamicAttempt,
  toggleKpMasterySuspended,
  type BufferedQuestionRecord,
  type DynamicAttemptRecord,
  type DynamicStatsSummary,
  type KnowledgeUnitRecord,
} from "../../shared/ipc/dynamic";
import type { DeckRecord } from "../../shared/types";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoPaginationBar,
  SaoSectionTitle,
  SaoSelect,
  SaoTabs,
} from "../components/SaoPrimitives";

interface SaoDynamicQuizPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenDynamicSettings: () => void;
}

type DynTab = "quiz" | "units" | "history";

export function SaoDynamicQuizPage({
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenDynamicSettings,
}: SaoDynamicQuizPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [tab, setTab] = useState<DynTab>("quiz");
  const [stats, setStats] = useState<DynamicStatsSummary | null>(null);
  const [queue, setQueue] = useState<BufferedQuestionRecord[]>([]);
  const [units, setUnits] = useState<KnowledgeUnitRecord[]>([]);
  const [attempts, setAttempts] = useState<DynamicAttemptRecord[]>([]);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [unitsPage, setUnitsPage] = useState(1);
  const [attemptsPage, setAttemptsPage] = useState(1);
  const UNITS_PER_PAGE = 10;
  const ATTEMPTS_PER_PAGE = 8;

  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const deckFilter = selectedDeckId && selectedDeckId !== "all" ? [selectedDeckId] : undefined;

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3200);
  };

  const refresh = useCallback(async () => {
    const [s, q, u, h] = await Promise.all([
      getDynamicStatsSummary(deckFilter).catch(() => null),
      listBufferedQuestions({ deckIds: deckFilter }).catch(() => []),
      listKnowledgeUnits(deckFilter).catch(() => []),
      listDynamicAttempts({ deckId: selectedDeckId !== "all" ? selectedDeckId : undefined, limit: 40 }).catch(() => []),
    ]);
    setStats(s);
    setQueue(q);
    setUnits(u);
    setAttempts(h);
    setSelectedOpt(null);
    setSubmitted(false);
  }, [selectedDeckId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleGenerateNow = async () => {
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await ensureDynamicBuffer({ deckIds: deckFilter, force: true });
      await refresh();
      if (res.skippedReason) {
        flash(res.skippedReason);
      } else {
        playSaoConfirm();
        flash(
          isEn
            ? `Generated ${res.generated} questions (pool: ${res.readyCount}).`
            : `已生成 ${res.generated} 道变式题（当前缓存池 ${res.readyCount} 题）。`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleClearBuffer = async () => {
    const cleared = await clearBufferedQuestions(deckFilter);
    await refresh();
    flash(isEn ? `Cleared ${cleared} buffered questions.` : `已清空 ${cleared} 道缓存题。`);
  };

  const handleResetMastery = async () => {
    const target = selectedDeckId !== "all" ? selectedDeckId : undefined;
    const count = await resetDynamicMastery(target);
    await refresh();
    flash(isEn ? `Reset mastery for ${count} units.` : `已重置 ${count} 个知识单元的掌握度。`);
  };

  const current = queue[0] ?? null;

  const watch = useAttempt(current?.id);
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
      trace:watch.current.sample(current.id,"dynamic",isCorrect),
      elapsedMs: elapsed(watch.current.sample(current.id,"dynamic")),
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
    <div className="sao-animate-enter mx-auto max-w-[1160px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Dynamic Variant Quiz" : "动态实时变式出题"}
          subtitle={
            isEn
              ? "Live AI-generated scenario variants from your knowledge units"
              : "基于知识单元实时生成变式题，支持手动补充缓存、单元掌握度追踪与答题复盘"
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect value={selectedDeckId} onChange={(e) => onSelectDeckId(e.target.value)} className="min-w-[180px]">
                <option value="all">{isEn ? "All Decks" : "全部牌组"}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.deckKind === "learn" ? (isEn ? "Learn" : "初学") : isEn ? "Review" : "复习"}] {d.name}
                  </option>
                ))}
              </SaoSelect>
              <SaoActionBtn
                size="sm"
                variant="gold"
                disabled={generating}
                onClick={() => void handleGenerateNow()}
              >
                {generating
                  ? isEn
                    ? "Generating..."
                    : "生成中..."
                  : isEn
                    ? "Generate Variants"
                    : "立即生成变式题"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" onClick={() => void handleClearBuffer()}>
                {isEn ? "Clear Buffer" : "清空缓存池"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" variant="primary" onClick={onOpenDynamicSettings}>
                {isEn ? "Model Routing" : "出题模型路由"}
              </SaoActionBtn>
            </div>
          }
        />

        {(notice || errorMsg) && (
          <div className="flex flex-wrap gap-2">
            {notice && <SaoBadge tone="green">{notice}</SaoBadge>}
            {errorMsg && <SaoBadge tone="red">{errorMsg}</SaoBadge>}
          </div>
        )}

        {stats && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Ready Buffer" : "缓存池待刷"}</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.readyBufferCount}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Knowledge Units" : "知识单元总数"}</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.totalUnits}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Mastered" : "已掌握单元"}</div>
              <div className="mt-1 font-mono text-xl font-bold">{stats.masteredUnits}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="mb-1 flex justify-between text-[11px]">
                <span style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Mastery Rate" : "掌握度"}</span>
                <span className="font-mono" style={{ color: "var(--sao-cyan)" }}>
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

        <SaoTabs
          activeId={tab}
          onSelect={setTab}
          items={[
            { id: "quiz", label: isEn ? `Live Quiz (${queue.length})` : `实时刷题 (${queue.length})` },
            { id: "units", label: isEn ? `Knowledge Units (${units.length})` : `知识单元 (${units.length})` },
            { id: "history", label: isEn ? `Recent Attempts (${attempts.length})` : `答题历史 (${attempts.length})` },
          ]}
        />
      </SaoHoloPanel>

      {/* TAB 1: Live Quiz */}
      {tab === "quiz" && (
        !current ? (
          <SaoHoloPanel className="space-y-3 p-8 text-center text-xs">
            <div style={{ color: "var(--sao-text-sub)" }}>
              {isEn
                ? "No buffered dynamic questions available for this deck yet. Click 'Generate Variants' above to create new questions."
                : "当前缓存池暂无待刷动态变式题。点击上方「立即生成变式题」即可实时生成。"}
            </div>
            <SaoActionBtn variant="gold" size="sm" disabled={generating} onClick={() => void handleGenerateNow()}>
              {generating ? (isEn ? "Generating..." : "生成中...") : isEn ? "Generate Variants Now" : "立即生成变式题"}
            </SaoActionBtn>
          </SaoHoloPanel>
        ) : (
          <SaoHoloPanel className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SaoBadge tone="gold">{current.probeAngle.toUpperCase()}</SaoBadge>
                {current.scenarioTag && <SaoBadge tone="muted">{current.scenarioTag}</SaoBadge>}
              </div>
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
        )
      )}

      {/* TAB 2: Knowledge Units */}
      {tab === "units" && (
        <SaoHoloPanel className="space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold" style={{ color: "var(--sao-cyan)" }}>
              {isEn ? `Knowledge Units (${units.length})` : `知识单元列表（${units.length} 个）`}
            </span>
            <SaoActionBtn size="sm" variant="danger" onClick={() => void handleResetMastery()}>
              {isEn ? "Reset Mastery" : "重置掌握度"}
            </SaoActionBtn>
          </div>
          {units.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: "var(--sao-text-sub)" }}>
              {isEn ? "No knowledge units yet. Audit courseware slides first." : "暂无知识单元，请先在「课件核对」完成知识点盘点。"}
            </div>
          ) : (
            (() => {
              const totalUnitPages = Math.max(1, Math.ceil(units.length / UNITS_PER_PAGE));
              const safeUnitPage = Math.min(unitsPage, totalUnitPages);
              const pagedUnits = units.slice(
                (safeUnitPage - 1) * UNITS_PER_PAGE,
                safeUnitPage * UNITS_PER_PAGE,
              );
              return (
                <div className="space-y-3">
                  <div className="space-y-2">
                    {pagedUnits.map((u) => (
                      <div
                        key={u.kpId}
                        className="flex flex-wrap items-center justify-between gap-3 border p-3 text-xs"
                        style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <SaoBadge tone={u.priorityTier === "S" ? "red" : u.priorityTier === "A" ? "gold" : "cyan"}>
                              {u.priorityTier || "B"}
                            </SaoBadge>
                            <SaoBadge
                              tone={
                                u.masteryLevel === "mastered"
                                  ? "green"
                                  : u.masteryLevel === "fragile"
                                    ? "red"
                                    : "muted"
                              }
                            >
                              {u.masteryLevel} · {Math.round(u.masteryScore * 100)}%
                            </SaoBadge>
                            <span className="font-semibold" style={{ color: "var(--sao-text)" }}>
                              {u.title}
                            </span>
                          </div>
                          <p className="line-clamp-2 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                            {u.summary}
                          </p>
                        </div>
                        <SaoActionBtn
                          size="sm"
                          variant={u.suspended ? "primary" : "default"}
                          onClick={async () => {
                            await toggleKpMasterySuspended(u.deckId, u.kpId, !u.suspended);
                            await refresh();
                          }}
                        >
                          {u.suspended ? (isEn ? "Resume" : "恢复出题") : isEn ? "Suspend" : "暂停出题"}
                        </SaoActionBtn>
                      </div>
                    ))}
                  </div>
                  <SaoPaginationBar
                    page={safeUnitPage}
                    totalPages={totalUnitPages}
                    totalItems={units.length}
                    onPageChange={setUnitsPage}
                    isEn={isEn}
                  />
                </div>
              );
            })()
          )}
        </SaoHoloPanel>
      )}

      {/* TAB 3: Recent Attempts */}
      {tab === "history" && (
        <SaoHoloPanel className="space-y-3 p-5">
          <div className="text-xs font-bold" style={{ color: "var(--sao-cyan)" }}>
            {isEn ? `Recent Attempts (${attempts.length})` : `近期变式答题记录（${attempts.length} 条）`}
          </div>
          {attempts.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: "var(--sao-text-sub)" }}>
              {isEn ? "No dynamic quiz attempts recorded yet." : "暂无动态变式答题记录。"}
            </div>
          ) : (
            (() => {
              const totalAttemptPages = Math.max(1, Math.ceil(attempts.length / ATTEMPTS_PER_PAGE));
              const safeAttemptPage = Math.min(attemptsPage, totalAttemptPages);
              const pagedAttempts = attempts.slice(
                (safeAttemptPage - 1) * ATTEMPTS_PER_PAGE,
                safeAttemptPage * ATTEMPTS_PER_PAGE,
              );
              return (
                <div className="space-y-3">
                  <div className="space-y-2">
                    {pagedAttempts.map((a) => (
                      <div
                        key={a.id}
                        className="space-y-1.5 border p-3 text-xs"
                        style={{
                          borderColor: a.isCorrect ? "var(--sao-border)" : "var(--sao-red)",
                          backgroundColor: "var(--sao-panel-elevated)",
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <SaoBadge tone={a.isCorrect ? "green" : "red"}>
                              {a.isCorrect ? (isEn ? "Correct" : "正确") : isEn ? "Wrong" : "答错"}
                            </SaoBadge>
                            <SaoBadge tone="cyan">{a.probeAngle}</SaoBadge>
                          </div>
                          <span className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                            {new Date(a.answeredAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="font-medium" style={{ color: "var(--sao-text)" }}>
                          <RichText text={a.question} />
                        </div>
                        {a.explanation && (
                          <div className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                            <RichText text={a.explanation} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  <SaoPaginationBar
                    page={safeAttemptPage}
                    totalPages={totalAttemptPages}
                    totalItems={attempts.length}
                    onPageChange={setAttemptsPage}
                    isEn={isEn}
                  />
                </div>
              );
            })()
          )}
        </SaoHoloPanel>
      )}
    </div>
  );
}

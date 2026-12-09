import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import {
  completeCurriculumLesson,
  completeCurriculumStep,
  getCurriculumOverview,
  getLessonSteps,
} from "../../shared/ipc/curriculum";
import type {
  CourseRecord,
  CurriculumLessonRecord,
  CurriculumOverview,
  CurriculumStepRecord,
  DeckRecord,
} from "../../shared/types";
import { SaoLinkStartIcon } from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";

interface SaoLearnPageProps {
  courses: CourseRecord[];
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenOverlayLearn: (deckOrCourseId: string) => void;
  onDataChanged: () => void;
}

export function SaoLearnPage({
  courses,
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenOverlayLearn,
  onDataChanged,
}: SaoLearnPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const learnDecks = decks.filter((d) => d.deckKind === "learn" || d.learningMode === "curriculum");
  const effectiveDeckId =
    learnDecks.some((d) => d.id === selectedDeckId)
      ? selectedDeckId
      : courses.find((c) => c.id === selectedDeckId)?.learnDeckId ??
        learnDecks[0]?.id ??
        decks[0]?.id ??
        "";

  const [overview, setOverview] = useState<CurriculumOverview | null>(null);
  const [activeLesson, setActiveLesson] = useState<CurriculumLessonRecord | null>(null);
  const [steps, setSteps] = useState<CurriculumStepRecord[]>([]);
  const [stepIdx, setStepIdx] = useState(0);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!effectiveDeckId) {
      setOverview(null);
      return;
    }
    void getCurriculumOverview(effectiveDeckId)
      .then((ov) => {
        setOverview(ov);
        setActiveLesson(null);
        setSteps([]);
      })
      .catch(() => setOverview(null));
  }, [effectiveDeckId]);

  const openLesson = async (lesson: CurriculumLessonRecord) => {
    playSaoClick();
    setActiveLesson(lesson);
    setStepIdx(0);
    setSelectedOpt(null);
    setRevealed(false);
    const list = await getLessonSteps(lesson.id);
    setSteps(list);
  };

  const currentStep = steps[stepIdx] ?? null;

  const handleAdvanceStep = async () => {
    if (!currentStep) return;
    playSaoConfirm();
    await completeCurriculumStep(currentStep.id);
    if (stepIdx + 1 < steps.length) {
      setStepIdx((i) => i + 1);
      setSelectedOpt(null);
      setRevealed(false);
    } else if (activeLesson) {
      await completeCurriculumLesson(activeLesson.id);
      const ov = await getCurriculumOverview(effectiveDeckId);
      setOverview(ov);
      setActiveLesson(null);
      setSteps([]);
      onDataChanged();
    }
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1180px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Zero-Foundation Floor Ascension" : "零基础微课关卡推进台"}
          subtitle={isEn ? "Progressive C1–C5 micro-lessons synced with your overlay HUD" : "C1–C5 渐进式微课，支持随时切入游戏内悬浮窗继续学习"}
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect
                value={effectiveDeckId}
                onChange={(e) => onSelectDeckId(e.target.value)}
                className="min-w-[200px]"
              >
                {(learnDecks.length > 0 ? learnDecks : decks).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SaoSelect>
              {effectiveDeckId && (
                <SaoActionBtn variant="gold" size="sm" onClick={() => onOpenOverlayLearn(effectiveDeckId)}>
                  <SaoLinkStartIcon className="h-3.5 w-3.5" />
                  <span>{isEn ? "Overlay Learn" : "悬浮窗微课"}</span>
                </SaoActionBtn>
              )}
            </div>
          }
        />

        {overview && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                {isEn ? "MODULES" : "课程模块数"}
              </div>
              <div className="mt-1 font-mono text-xl font-bold">{overview.modules.length}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                {isEn ? "LESSONS CLEARED" : "已通关微课"}
              </div>
              <div className="mt-1 font-mono text-xl font-bold">
                {overview.completedLessons} / {overview.totalLessons}
              </div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="mb-1.5 flex justify-between font-mono text-[10px]">
                <span style={{ color: "var(--sao-text-muted)" }}>{isEn ? "COMPLETION" : "通关进度"}</span>
                <span style={{ color: "var(--sao-cyan)" }}>
                  {overview.totalLessons > 0 ? Math.round((overview.completedLessons / overview.totalLessons) * 100) : 0}%
                </span>
              </div>
              <SaoHealthBar
                percent={overview.totalLessons > 0 ? Math.round((overview.completedLessons / overview.totalLessons) * 100) : 0}
                tone="green"
              />
            </div>
          </div>
        )}
      </SaoHoloPanel>

      {/* Active Lesson Interactive Stage */}
      {activeLesson && currentStep ? (
        <SaoHoloPanel className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SaoBadge tone="gold">{activeLesson.title}</SaoBadge>
              <SaoBadge tone="cyan">
                STEP {stepIdx + 1} / {steps.length} · {currentStep.stepType.toUpperCase()}
              </SaoBadge>
            </div>
            <SaoActionBtn size="sm" onClick={() => setActiveLesson(null)}>
              {isEn ? "Back to Map" : "返回关卡地图"}
            </SaoActionBtn>
          </div>

          <SaoHealthBar percent={Math.round(((stepIdx + 1) / Math.max(1, steps.length)) * 100)} tone="gold" />

          <div
            className="border p-4 text-sm leading-relaxed"
            style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)", color: "var(--sao-text)" }}
          >
            <RichText text={currentStep.bodyMarkdown || currentStep.microPrompt || currentStep.card?.question || ""} />
          </div>

          {(() => {
            const opts = currentStep.microOptions ?? currentStep.card?.options ?? null;
            const corrIdx = currentStep.microAnswerIdx ?? currentStep.card?.correctOptionIndex ?? null;
            if (!opts || opts.length === 0) return null;
            return (
              <div className="space-y-2">
                {opts.map((opt, idx) => {
                  const isSel = selectedOpt === idx;
                  const isCorr = corrIdx === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        playSaoClick();
                        setSelectedOpt(idx);
                        setRevealed(true);
                      }}
                      className="flex w-full items-center gap-3 border px-3.5 py-2.5 text-left text-xs transition"
                      style={{
                        borderColor: revealed
                          ? isCorr
                            ? "var(--sao-green)"
                            : isSel
                              ? "var(--sao-red)"
                              : "var(--sao-border)"
                          : isSel
                            ? "var(--sao-gold-bright)"
                            : "var(--sao-border)",
                        backgroundColor: revealed && isCorr ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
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
            );
          })()}

          {revealed && (currentStep.keyTakeaway || currentStep.card?.explanation) && (
            <div
              className="border-l-2 p-3 text-xs"
              style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)", color: "var(--sao-text)" }}
            >
              <RichText text={currentStep.keyTakeaway || currentStep.card?.explanation || ""} />
            </div>
          )}

          <div className="flex justify-end">
            <SaoActionBtn variant="gold" onClick={() => void handleAdvanceStep()}>
              {stepIdx + 1 < steps.length
                ? isEn
                  ? "Next Step"
                  : "下一节点"
                : isEn
                  ? "Complete Lesson"
                  : "通关本节微课"}
            </SaoActionBtn>
          </div>
        </SaoHoloPanel>
      ) : (
        <div className="space-y-4">
          {!overview || overview.modules.length === 0 ? (
            <SaoHoloPanel className="p-8 text-center text-xs" >
              <div style={{ color: "var(--sao-text-sub)" }}>
                {isEn
                  ? "No micro-lesson curriculum generated for this deck yet. Generate one from Courseware Audit or import a curriculum deck."
                  : "当前课程暂无微课大纲。可在「课件核对」导入课件生成，或在「牌组晶库」导入微课包。"}
              </div>
            </SaoHoloPanel>
          ) : (
            overview.modules.map((mod, mIdx) => (
              <SaoHoloPanel key={mod.id} className="space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SaoBadge tone="cyan">SECTOR {String(mIdx + 1).padStart(2, "0")}</SaoBadge>
                    <span className="text-sm font-bold" style={{ color: "var(--sao-text)" }}>
                      {mod.title}
                    </span>
                  </div>
                  <span className="font-mono text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                    {mod.lessons.filter((l) => l.status === "completed").length}/{mod.lessons.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {mod.lessons.map((lesson) => {
                    const done = lesson.status === "completed";
                    return (
                      <button
                        key={lesson.id}
                        type="button"
                        onClick={() => void openLesson(lesson)}
                        className="flex flex-col items-start justify-between border p-3.5 text-left transition hover:border-[var(--sao-gold-bright)]"
                        style={{
                          borderColor: done ? "var(--sao-green)" : "var(--sao-border)",
                          backgroundColor: done ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
                        }}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                            {lesson.title}
                          </span>
                          <SaoBadge tone={done ? "green" : "gold"}>
                            {done ? "CLEARED" : `L${lesson.orderIndex + 1}`}
                          </SaoBadge>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                          {lesson.subtitle || (isEn ? "Click to enter lesson" : "点击进入微课节点")}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </SaoHoloPanel>
            ))
          )}
        </div>
      )}
    </div>
  );
}

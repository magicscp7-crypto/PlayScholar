import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  runCoursewareCurriculumPlanner,
  runCoursewareLessonGenerator,
  runTopicLessonGenerator,
  runTopicSyllabusGenerator,
} from "../../main-window/pipeline/curriculumPipeline";
import { RichText } from "../../shared/components/RichText";
import {
  exportCurriculumToMarkdown,
  triggerTextDownload,
} from "../../shared/exporters/deckExporter";
import {
  completeCurriculumLesson,
  completeCurriculumStep,
  deleteCurriculumCourse,
  deleteCurriculumModule,
  ensureCourseLearnDeck,
  getCurriculumOverview,
  getLessonSteps,
  retrofitDeckIntoCurriculum,
  saveCurriculumOutline,
  saveLessonGeneratedContent,
} from "../../shared/ipc/curriculum";
import { createCourse } from "../../shared/ipc/db";
import {
  getAiSettings,
  listDocumentPages,
  listKnowledgePoints,
} from "../../shared/ipc/documents";
import type {
  CourseRecord,
  CurriculumLessonRecord,
  CurriculumOverview,
  CurriculumScale,
  CurriculumStepRecord,
  CurriculumTrack,
  DeckRecord,
} from "../../shared/types";
import { SaoLinkStartIcon, SaoPlusCrossIcon, SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";
import { SaoSystemAlert } from "../components/SaoSystemAlert";

interface SaoLearnPageProps {
  courses: CourseRecord[];
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenOverlayLearn: (deckOrCourseId: string) => void;
  onDataChanged: () => void;
}

type BuilderMode = "topic" | "courseware" | "retrofit";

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

  const activeDeck = decks.find((d) => d.id === effectiveDeckId);

  const [overview, setOverview] = useState<CurriculumOverview | null>(null);
  const [activeLesson, setActiveLesson] = useState<CurriculumLessonRecord | null>(null);
  const [activeModuleTitle, setActiveModuleTitle] = useState("");
  const [steps, setSteps] = useState<CurriculumStepRecord[]>([]);
  const [stepIdx, setStepIdx] = useState(0);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New Curriculum Builder Modal
  const [showBuilder, setShowBuilder] = useState(false);
  const [builderMode, setBuilderMode] = useState<BuilderMode>("topic");
  const [topicInput, setTopicInput] = useState("");
  const [track, setTrack] = useState<CurriculumTrack>("intuition");
  const [scale, setScale] = useState<CurriculumScale>("standard");
  const [sourceDeckId, setSourceDeckId] = useState(decks[0]?.id ?? "");

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3200);
  };

  const refreshOverview = useCallback(async (deckId: string) => {
    if (!deckId) {
      setOverview(null);
      return;
    }
    try {
      const ov = await getCurriculumOverview(deckId);
      setOverview(ov);
    } catch {
      setOverview(null);
    }
  }, []);

  useEffect(() => {
    setActiveLesson(null);
    setSteps([]);
    void refreshOverview(effectiveDeckId);
  }, [effectiveDeckId, refreshOverview]);

  const parseMeta = (ov: CurriculumOverview | null): {
    topic?: string;
    track?: CurriculumTrack;
    scale?: CurriculumScale;
    lessonKpMap?: Record<string, string[]>;
  } => {
    if (!ov?.curriculumMetaJson) return {};
    try {
      return JSON.parse(ov.curriculumMetaJson) as {
        topic?: string;
        track?: CurriculumTrack;
        scale?: CurriculumScale;
        lessonKpMap?: Record<string, string[]>;
      };
    } catch {
      return {};
    }
  };

  const generateLessonNow = async (
    lesson: CurriculumLessonRecord,
    moduleTitle: string,
  ): Promise<CurriculumStepRecord[]> => {
    if (!effectiveDeckId) return [];
    setBusyMsg(isEn ? `Generating lesson "${lesson.title}"...` : `正在生成微课「${lesson.title}」...`);
    setErrorMsg(null);
    try {
      const settings = await getAiSettings();
      const meta = parseMeta(overview);
      const effTrack: CurriculumTrack = meta.track ?? "intuition";
      const effScale: CurriculumScale = meta.scale ?? "standard";

      // Check if courseware KPs exist for this deck or lesson
      const allKps = await listKnowledgePoints(effectiveDeckId);
      let generatedSteps;
      if (lesson.documentId && allKps.length > 0) {
        const pages = await listDocumentPages(lesson.documentId);
        const lessonKps = allKps.filter(
          (kp) =>
            kp.documentId === lesson.documentId &&
            (lesson.pageStart == null || kp.pageNumber >= lesson.pageStart) &&
            (lesson.pageEnd == null || kp.pageNumber <= lesson.pageEnd),
        );
        generatedSteps = await runCoursewareLessonGenerator({
          settings,
          deckId: effectiveDeckId,
          lesson,
          points: lessonKps.length > 0 ? lessonKps : allKps.slice(0, 6),
          pages,
          track: effTrack,
        });
      } else {
        generatedSteps = await runTopicLessonGenerator({
          settings,
          deckId: effectiveDeckId,
          topic: meta.topic || activeDeck?.name || lesson.title,
          moduleTitle,
          lesson,
          track: effTrack,
          scale: effScale,
        });
      }

      const saved = await saveLessonGeneratedContent(lesson.id, generatedSteps);
      await refreshOverview(effectiveDeckId);
      onDataChanged();
      playSaoConfirm();
      return saved;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return [];
    } finally {
      setBusyMsg(null);
    }
  };

  const openLesson = async (lesson: CurriculumLessonRecord, moduleTitle: string) => {
    playSaoClick();
    setErrorMsg(null);
    setActiveLesson(lesson);
    setActiveModuleTitle(moduleTitle);
    setStepIdx(0);
    setSelectedOpt(null);
    setRevealed(false);

    let list = await getLessonSteps(lesson.id);
    if (list.length === 0) {
      list = await generateLessonNow(lesson, moduleTitle);
    }
    setSteps(list);
  };

  const handleBuildCurriculum = async () => {
    setErrorMsg(null);
    try {
      if (builderMode === "topic") {
        const topic = topicInput.trim();
        if (!topic) {
          setErrorMsg(isEn ? "Please enter a topic name." : "请输入想学习的主题名称。");
          return;
        }
        setBusyMsg(isEn ? `Generating syllabus for "${topic}"...` : `AI 正在为「${topic}」规划微课大纲...`);
        const settings = await getAiSettings();
        const modules = await runTopicSyllabusGenerator({
          settings,
          topic,
          track,
          scale,
        });
        const course = await createCourse({ name: topic, description: `AI ${track} / ${scale}` });
        const learnDeck = await ensureCourseLearnDeck(course.id);
        const ov = await saveCurriculumOutline(
          learnDeck.id,
          JSON.stringify({ topic, track, scale }),
          modules,
          false,
        );
        setShowBuilder(false);
        setTopicInput("");
        onSelectDeckId(learnDeck.id);
        setOverview(ov);
        onDataChanged();
        playSaoConfirm();
        flash(isEn ? `Created curriculum "${topic}"` : `已生成零基础微课「${topic}」`);
      } else if (builderMode === "courseware") {
        const targetId = sourceDeckId || effectiveDeckId;
        if (!targetId) return;
        setBusyMsg(isEn ? "Planning curriculum from audited courseware KPs..." : "正在根据课件知识点规划微课大纲...");
        const settings = await getAiSettings();
        const kps = await listKnowledgePoints(targetId);
        if (kps.length === 0) {
          throw new Error(
            isEn
              ? "No audited knowledge points found in this deck. Please audit slides in Courseware Audit first."
              : "该牌组尚未盘点课件知识点，请先在「课件核对」完成第 1 步盘点。",
          );
        }
        const deckObj = decks.find((d) => d.id === targetId);
        const plan = await runCoursewareCurriculumPlanner({
          settings,
          deckId: targetId,
          documentId: kps[0]?.documentId,
          sourceTitle: deckObj?.name || "Courseware",
          points: kps,
          track,
        });
        const learnDeck = await ensureCourseLearnDeck(targetId);
        const ov = await saveCurriculumOutline(
          learnDeck.id,
          JSON.stringify({ topic: deckObj?.name || "Courseware", track, lessonKpMap: plan.lessonKpMap }),
          plan.modules,
          false,
        );
        setShowBuilder(false);
        onSelectDeckId(learnDeck.id);
        setOverview(ov);
        onDataChanged();
        playSaoConfirm();
        flash(isEn ? "Courseware curriculum generated." : "课件微课大纲已生成。");
      } else {
        const targetId = sourceDeckId || effectiveDeckId;
        if (!targetId) return;
        setBusyMsg(isEn ? "Converting deck into progressive curriculum..." : "正在将现有牌组编排为渐进微课...");
        const ov = await retrofitDeckIntoCurriculum(targetId, 4);
        setShowBuilder(false);
        onSelectDeckId(targetId);
        setOverview(ov);
        onDataChanged();
        playSaoConfirm();
        flash(isEn ? "Deck converted into curriculum." : "已将牌组编排为微课路径。");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleExportCurriculum = async () => {
    if (!overview || overview.modules.length === 0) return;
    const stepsByLesson: Record<string, CurriculumStepRecord[]> = {};
    for (const mod of overview.modules) {
      for (const lesson of mod.lessons) {
        stepsByLesson[lesson.id] = await getLessonSteps(lesson.id);
      }
    }
    const md = exportCurriculumToMarkdown(activeDeck, overview, stepsByLesson);
    const filename = `${(activeDeck?.name || "PlayScholar-Curriculum").replace(/[\\/:*?"<>|]+/g, "_")}.md`;
    triggerTextDownload(filename, md, "text/markdown;charset=utf-8");
    playSaoConfirm();
    flash(isEn ? "Curriculum exported as Markdown." : "微课大纲与讲义已导出为 Markdown。");
  };

  const handleDeleteModule = async (moduleId: string) => {
    const ov = await deleteCurriculumModule(moduleId);
    setOverview(ov);
    onDataChanged();
    flash(isEn ? "Module removed." : "已删除该模块。");
  };

  const handleDeleteCourse = async () => {
    if (!effectiveDeckId) return;
    await deleteCurriculumCourse(effectiveDeckId, false);
    setOverview(null);
    setActiveLesson(null);
    onDataChanged();
    flash(isEn ? "Curriculum course deleted." : "已删除当前微课课程。");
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
      await refreshOverview(effectiveDeckId);
      setActiveLesson(null);
      setSteps([]);
      onDataChanged();
      flash(isEn ? "Lesson completed!" : "已通关本节微课！");
    }
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1180px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Learn From Scratch" : "零基础微课推进台"}
          subtitle={
            isEn
              ? "Generate C1–C5 progressive micro-lessons from any topic, courseware, or existing deck"
              : "支持按主题 AI 生成、从课件知识点规划或将现有牌组编排为 C1–C5 渐进微课"
          }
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
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={() => {
                  setSourceDeckId(effectiveDeckId || decks[0]?.id || "");
                  setShowBuilder(true);
                }}
              >
                <SaoPlusCrossIcon className="h-3.5 w-3.5" />
                <span>{isEn ? "New Curriculum" : "新建微课"}</span>
              </SaoActionBtn>
              {effectiveDeckId && (
                <SaoActionBtn variant="gold" size="sm" onClick={() => onOpenOverlayLearn(effectiveDeckId)}>
                  <SaoLinkStartIcon className="h-3.5 w-3.5" />
                  <span>{isEn ? "Overlay Learn" : "悬浮窗微课"}</span>
                </SaoActionBtn>
              )}
              {overview && overview.modules.length > 0 && (
                <>
                  <SaoActionBtn size="sm" onClick={() => void handleExportCurriculum()}>
                    {isEn ? "Export MD" : "导出讲义"}
                  </SaoActionBtn>
                  <SaoActionBtn size="sm" variant="danger" onClick={() => void handleDeleteCourse()}>
                    <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                  </SaoActionBtn>
                </>
              )}
            </div>
          }
        />

        {(busyMsg || errorMsg || notice) && (
          <div className="flex flex-wrap items-center gap-2">
            {busyMsg && <SaoBadge tone="cyan">{busyMsg}</SaoBadge>}
            {notice && <SaoBadge tone="green">{notice}</SaoBadge>}
            {errorMsg && <SaoBadge tone="red">{errorMsg}</SaoBadge>}
          </div>
        )}

        {overview && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                {isEn ? "Modules" : "课程模块数"}
              </div>
              <div className="mt-1 font-mono text-xl font-bold">{overview.modules.length}</div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                {isEn ? "Lessons Cleared" : "已通关微课"}
              </div>
              <div className="mt-1 font-mono text-xl font-bold">
                {overview.completedLessons} / {overview.totalLessons}
              </div>
            </div>
            <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="mb-1.5 flex justify-between text-[11px]">
                <span style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Completion" : "通关进度"}</span>
                <span className="font-mono" style={{ color: "var(--sao-cyan)" }}>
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
            <div className="flex flex-wrap items-center gap-2">
              <SaoBadge tone="gold">{activeLesson.title}</SaoBadge>
              <SaoBadge tone="cyan">
                {stepIdx + 1} / {steps.length} · {currentStep.stepType.toUpperCase()}
              </SaoBadge>
              {currentStep.cognitiveTier && <SaoBadge tone="muted">{currentStep.cognitiveTier}</SaoBadge>}
            </div>
            <div className="flex items-center gap-2">
              <SaoActionBtn
                size="sm"
                disabled={Boolean(busyMsg)}
                onClick={() => void generateLessonNow(activeLesson, activeModuleTitle).then(setSteps)}
              >
                {isEn ? "Regenerate" : "重新生成"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" onClick={() => setActiveLesson(null)}>
                {isEn ? "Back to Map" : "返回关卡地图"}
              </SaoActionBtn>
            </div>
          </div>

          <SaoHealthBar percent={Math.round(((stepIdx + 1) / Math.max(1, steps.length)) * 100)} tone="gold" />

          {currentStep.hook && (
            <div className="border-l-2 px-3 py-2 text-xs" style={{ borderColor: "var(--sao-gold-bright)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <RichText text={currentStep.hook} />
            </div>
          )}

          {currentStep.analogy && (
            <div className="border-l-2 px-3 py-2 text-xs" style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <RichText text={currentStep.analogy} />
            </div>
          )}

          <div
            className="border p-4 text-sm leading-relaxed"
            style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)", color: "var(--sao-text)" }}
          >
            <RichText text={currentStep.bodyMarkdown || currentStep.microPrompt || currentStep.card?.question || ""} />
          </div>

          {currentStep.workedExample && (
            <div className="border p-3 text-xs" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
              <div className="mb-1 font-semibold" style={{ color: "var(--sao-cyan)" }}>
                {isEn ? "Worked Example" : "例题拆解"}
              </div>
              <RichText text={currentStep.workedExample} />
            </div>
          )}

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

          {(revealed || currentStep.stepType === "teach") && (currentStep.keyTakeaway || currentStep.card?.explanation) && (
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
            <SaoHoloPanel className="space-y-3 p-8 text-center text-xs">
              <div style={{ color: "var(--sao-text-sub)" }}>
                {isEn
                  ? "No micro-lesson curriculum generated for this deck yet. Click 'New Curriculum' above to generate one."
                  : "当前课程暂无微课大纲。点击上方「新建微课」，支持按主题 AI 生成、从课件知识点规划或编排现有牌组。"}
              </div>
              <SaoActionBtn variant="primary" size="sm" onClick={() => setShowBuilder(true)}>
                <SaoPlusCrossIcon className="h-3.5 w-3.5" />
                <span>{isEn ? "Create Curriculum Now" : "立即创建微课"}</span>
              </SaoActionBtn>
            </SaoHoloPanel>
          ) : (
            overview.modules.map((mod, mIdx) => (
              <SaoHoloPanel key={mod.id} className="space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SaoBadge tone="cyan">M{String(mIdx + 1).padStart(2, "0")}</SaoBadge>
                    <span className="text-sm font-bold" style={{ color: "var(--sao-text)" }}>
                      {mod.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {mod.lessons.filter((l) => l.status === "completed").length}/{mod.lessons.length}
                    </span>
                    <SaoActionBtn size="sm" variant="danger" onClick={() => void handleDeleteModule(mod.id)}>
                      <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                    </SaoActionBtn>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {mod.lessons.map((lesson) => {
                    const done = lesson.status === "completed";
                    const outlineOnly = !done && lesson.stepCount === 0;
                    return (
                      <button
                        key={lesson.id}
                        type="button"
                        disabled={Boolean(busyMsg)}
                        onClick={() => void openLesson(lesson, mod.title)}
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
                          <SaoBadge tone={done ? "green" : outlineOnly ? "muted" : "gold"}>
                            {done
                              ? isEn
                                ? "DONE"
                                : "已通关"
                              : outlineOnly
                                ? isEn
                                  ? "Generate"
                                  : "点击生成"
                                : `L${lesson.orderIndex + 1}`}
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

      {/* New Curriculum Builder Modal */}
      {showBuilder && (
        <SaoSystemAlert
          title={isEn ? "Create Micro-Lesson Curriculum" : "新建零基础微课课程"}
          subtitle={
            isEn
              ? "Choose how to generate your progressive C1–C5 learning path"
              : "选择生成方式：按主题 AI 生成、基于课件知识点规划、或直接编排现有牌组"
          }
          onCancel={() => setShowBuilder(false)}
          onConfirm={() => void handleBuildCurriculum()}
          confirmDisabled={Boolean(busyMsg)}
          cancelLabel={isEn ? "Cancel" : "取消"}
          confirmLabel={
            busyMsg
              ? isEn
                ? "Generating..."
                : "生成中..."
              : isEn
                ? "Generate Curriculum"
                : "开始生成大纲"
          }
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2">
              <SaoActionBtn
                size="sm"
                variant={builderMode === "topic" ? "primary" : "default"}
                onClick={() => setBuilderMode("topic")}
              >
                {isEn ? "From Topic (AI)" : "按主题 AI 生成"}
              </SaoActionBtn>
              <SaoActionBtn
                size="sm"
                variant={builderMode === "courseware" ? "primary" : "default"}
                onClick={() => setBuilderMode("courseware")}
              >
                {isEn ? "From Courseware KPs" : "从课件知识点规划"}
              </SaoActionBtn>
              <SaoActionBtn
                size="sm"
                variant={builderMode === "retrofit" ? "primary" : "default"}
                onClick={() => setBuilderMode("retrofit")}
              >
                {isEn ? "Retrofit Existing Deck" : "编排现有牌组"}
              </SaoActionBtn>
            </div>

            {builderMode === "topic" ? (
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Topic Name" : "学习主题名称"}</span>
                  <SaoInput
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    placeholder={isEn ? "e.g., Operating Systems / Transformer Architecture" : "例如：操作系统内存管理 / Transformer 架构"}
                    className="w-full"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Learning Track" : "学习路线"}</span>
                    <SaoSelect value={track} onChange={(e) => setTrack(e.target.value as CurriculumTrack)} className="w-full">
                      <option value="intuition">{isEn ? "Intuition & Analogies" : "直觉类比路线"}</option>
                      <option value="engineering">{isEn ? "Engineering & Practice" : "工程实战路线"}</option>
                      <option value="math_rigor">{isEn ? "Math & Formal Proofs" : "数学严谨推导"}</option>
                    </SaoSelect>
                  </label>
                  <label className="block space-y-1">
                    <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Curriculum Scale" : "课程深度"}</span>
                    <SaoSelect value={scale} onChange={(e) => setScale(e.target.value as CurriculumScale)} className="w-full">
                      <option value="quick">{isEn ? "Quick (2 modules)" : "速成（2 模块）"}</option>
                      <option value="standard">{isEn ? "Standard (3–4 modules)" : "标准（3–4 模块）"}</option>
                      <option value="deep">{isEn ? "Deep (5–6 modules)" : "深度（5–6 模块）"}</option>
                    </SaoSelect>
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Source Deck" : "选择来源牌组"}</span>
                  <SaoSelect
                    value={sourceDeckId}
                    onChange={(e) => setSourceDeckId(e.target.value)}
                    className="w-full"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.cardCount})
                      </option>
                    ))}
                  </SaoSelect>
                </label>
                {builderMode === "courseware" && (
                  <label className="block space-y-1">
                    <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Learning Track" : "教学路线"}</span>
                    <SaoSelect value={track} onChange={(e) => setTrack(e.target.value as CurriculumTrack)} className="w-full">
                      <option value="intuition">{isEn ? "Intuition & Analogies" : "直觉类比路线"}</option>
                      <option value="engineering">{isEn ? "Engineering & Practice" : "工程实战路线"}</option>
                      <option value="math_rigor">{isEn ? "Math & Formal Proofs" : "数学严谨推导"}</option>
                    </SaoSelect>
                  </label>
                )}
              </div>
            )}

            {errorMsg && <SaoBadge tone="red">{errorMsg}</SaoBadge>}
          </div>
        </SaoSystemAlert>
      )}
    </div>
  );
}

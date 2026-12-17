import { useAttempt,useReading,practice } from "../../shared/study/activity";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  clearLearnJobError,
  flashLearnJobNotice,
  formatLearnJobError,
  getLearnJobState,
  isLearnJobAborted,
  requestLearnJobAbort,
  resetLearnJobAbort,
  subscribeLearnJob,
  updateLearnJob,
  type LearnJobState,
} from "../../shared/stores/learnJobStore";
import {
  buildInstantLocalLessonSteps,
  runBatchLessonsGenerator,
  runCoursewareCurriculumPlanner,
  runCoursewareLessonGenerator,
  runPolishLessonBilingual,
  runTopicLessonGenerator,
  runTopicSyllabusGenerator,
  type BatchLessonTarget,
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
  listDocuments,
  listKnowledgePoints,
  type DocumentRecord,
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
  SaoPaginationBar,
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

  const [jobState, setJobState] = useState<LearnJobState>(() => getLearnJobState());
  const [lessonsPerBatch, setLessonsPerBatch] = useState<number>(4);
  const busyMsg = jobState.busyMsg;
  const batchProgress = jobState.batchProgress;
  const errorMsg = jobState.errorMsg;
  const notice = jobState.notice;
  const setBusyMsg = (msg: string | null) =>
    updateLearnJob({ busyMsg: msg, running: msg !== null });
  const setBatchProgress = (progress: { done: number; total: number } | null) =>
    updateLearnJob({ batchProgress: progress });
  const setErrorMsg = (msg: string | null) => updateLearnJob({ errorMsg: msg });

  useEffect(() => subscribeLearnJob(setJobState), []);

  // New Curriculum Builder Modal
  const [showBuilder, setShowBuilder] = useState(false);
  const [builderMode, setBuilderMode] = useState<BuilderMode>("topic");
  const [topicInput, setTopicInput] = useState("");
  const [track, setTrack] = useState<CurriculumTrack>("intuition");
  const [scale, setScale] = useState<CurriculumScale>("standard");
  const [sourceDeckId, setSourceDeckId] = useState(decks[0]?.id ?? "");
  const [builderDocs, setBuilderDocs] = useState<DocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>("all");
  const [activeModIdx, setActiveModIdx] = useState(0);
  const [lessonPage, setLessonPage] = useState(1);
  const LESSONS_PER_PAGE = 6;

  useEffect(() => {
    if (!showBuilder || builderMode !== "courseware") return;
    const targetId = sourceDeckId || effectiveDeckId;
    const deckObj = decks.find((d) => d.id === targetId);
    const courseDeckIds = new Set<string>([targetId]);
    if (deckObj?.courseId) {
      for (const d of decks) {
        if (d.courseId === deckObj.courseId) courseDeckIds.add(d.id);
      }
    }
    void listDocuments()
      .then((allDocs) => {
        const matched = allDocs.filter(
          (doc) =>
            courseDeckIds.has(doc.deckId) ||
            (deckObj?.courseId && doc.courseId === deckObj.courseId),
        );
        setBuilderDocs(matched);
        setSelectedDocId((prev) =>
          prev === "all" || matched.some((d) => d.id === prev) ? prev : "all",
        );
      })
      .catch(() => setBuilderDocs([]));
  }, [showBuilder, builderMode, sourceDeckId, effectiveDeckId, decks]);

  const flash = (msg: string) => {
    flashLearnJobNotice(msg, 3800);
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
    if (!effectiveDeckId) {
      setErrorMsg(isEn ? "No active learn deck selected." : "当前未选中有效的微课牌组。");
      return [];
    }
    if (getLearnJobState().running) {
      flash(isEn ? "Another micro-lesson generation task is already running." : "已有微课生成任务正在运行，请稍候。");
      return [];
    }
    setBusyMsg(isEn ? `Generating lesson "${lesson.title}"...` : `正在生成微课「${lesson.title}」...`);
    setErrorMsg(null);
    try {
      const settings = await getAiSettings();
      const meta = parseMeta(overview);
      const effTrack: CurriculumTrack = meta.track ?? "intuition";
      const effScale: CurriculumScale = meta.scale ?? "standard";

      // Check if courseware KPs exist for this lesson's document
      let generatedSteps;
      if (lesson.documentId) {
        const [allKps, pages] = await Promise.all([
          listKnowledgePoints(lesson.documentId).catch(() => []),
          listDocumentPages(lesson.documentId).catch(() => []),
        ]);
        const lessonKps = allKps.filter(
          (kp) =>
            kp.status !== "ignored" &&
            (lesson.pageStart == null || kp.pageNumber >= lesson.pageStart) &&
            (lesson.pageEnd == null || kp.pageNumber <= lesson.pageEnd),
        );
        if (allKps.length > 0) {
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
      setErrorMsg(
        (isEn ? `Failed to generate "${lesson.title}": ` : `生成微课「${lesson.title}」失败：`) +
          formatLearnJobError(err),
      );
      return [];
    } finally {
      setBusyMsg(null);
    }
  };

  const handleBatchGenerateLessons = async (
    scope: "module" | "all",
    mode: "ai" | "instant",
    targetModuleId?: string,
  ) => {
    if (!effectiveDeckId) {
      setErrorMsg(isEn ? "No active learn deck selected." : "当前未选中有效的微课牌组。");
      return;
    }
    if (getLearnJobState().running) {
      flash(isEn ? "A generation task is already running in the background." : "已有微课生成任务正在后台运行中。");
      return;
    }
    resetLearnJobAbort();
    setErrorMsg(null);
    setBusyMsg(isEn ? "Preparing micro-lesson batch..." : "正在准备微课批量生成...");

    let doneCount = 0;
    let totalPending = 0;
    let currentBatchLabel = "";

    try {
      // Always re-read fresh SQLite overview for accurate checkpoint-resume
      const freshOv = await getCurriculumOverview(effectiveDeckId);
      if (!freshOv || freshOv.modules.length === 0) {
        setErrorMsg(isEn ? "No curriculum modules found for this deck." : "当前牌组没有可生成的微课模块。");
        return;
      }

      const selectedModules =
        scope === "module" && targetModuleId
          ? freshOv.modules.filter((m) => m.id === targetModuleId)
          : freshOv.modules;

      const pendingItems: Array<{ lesson: CurriculumLessonRecord; moduleId: string; moduleTitle: string }> = [];
      for (const mod of selectedModules) {
        for (const lesson of mod.lessons) {
          if (lesson.stepCount === 0 && lesson.status !== "completed") {
            pendingItems.push({ lesson, moduleId: mod.id, moduleTitle: mod.title });
          }
        }
      }

      if (pendingItems.length === 0) {
        flash(isEn ? "All lessons in scope are already generated!" : "范围内所有微课均已生成完毕！");
        return;
      }

      totalPending = pendingItems.length;
      setBatchProgress({ done: 0, total: pendingItems.length });

      // Preload document KPs & pages once per unique documentId
      const docIds = Array.from(
        new Set(pendingItems.map((it) => it.lesson.documentId).filter((id): id is string => Boolean(id))),
      );
      const kpCache = new Map<string, Awaited<ReturnType<typeof listKnowledgePoints>>>();
      const pageCache = new Map<string, Awaited<ReturnType<typeof listDocumentPages>>>();
      await Promise.all(
        docIds.map(async (docId) => {
          const [kps, pages] = await Promise.all([
            listKnowledgePoints(docId).catch(() => []),
            listDocumentPages(docId).catch(() => []),
          ]);
          kpCache.set(docId, kps);
          pageCache.set(docId, pages);
        }),
      );

      const meta = parseMeta(freshOv);
      const buildTarget = (item: {
        lesson: CurriculumLessonRecord;
        moduleTitle: string;
      }): BatchLessonTarget => {
        const allKps = item.lesson.documentId ? kpCache.get(item.lesson.documentId) ?? [] : [];
        const allPages = item.lesson.documentId ? pageCache.get(item.lesson.documentId) ?? [] : [];
        const mappedIds = meta.lessonKpMap?.[item.lesson.id];
        let lessonKps = allKps.filter((kp) => kp.status !== "ignored");
        if (mappedIds && mappedIds.length > 0) {
          const idSet = new Set(mappedIds);
          const byMap = lessonKps.filter((kp) => idSet.has(kp.id));
          if (byMap.length > 0) lessonKps = byMap;
        } else if (item.lesson.pageStart != null || item.lesson.pageEnd != null) {
          const byPage = lessonKps.filter(
            (kp) =>
              (item.lesson.pageStart == null || kp.pageNumber >= item.lesson.pageStart) &&
              (item.lesson.pageEnd == null || kp.pageNumber <= item.lesson.pageEnd),
          );
          if (byPage.length > 0) lessonKps = byPage;
        }
        return {
          lesson: item.lesson,
          moduleTitle: item.moduleTitle,
          points: lessonKps,
          pages: allPages,
        };
      };

      // Mode A: Instant zero-AI local build from audited KPs (< 1s)
      if (mode === "instant") {
        setBusyMsg(
          isEn
            ? `Instant-building ${pendingItems.length} lessons locally...`
            : `正在极速本地预填 ${pendingItems.length} 节微课（免 AI）...`,
        );
        let doneCount = 0;
        for (const item of pendingItems) {
          const target = buildTarget(item);
          const steps = buildInstantLocalLessonSteps({
            deckId: effectiveDeckId,
            lesson: target.lesson,
            points: target.points,
          });
          await saveLessonGeneratedContent(target.lesson.id, steps);
          doneCount += 1;
          setBatchProgress({ done: doneCount, total: pendingItems.length });
        }
        await refreshOverview(effectiveDeckId);
        onDataChanged();
        playSaoConfirm();
        flash(
          isEn
            ? `Instant-built ${doneCount} lessons!`
            : `已免 AI 秒建 ${doneCount} 节微课，可立即开始学习！`,
        );
        return;
      }

      // Mode B: Batched AI generation (packs multiple lessons into 1 AI call / 1 Manual Bridge paste)
      const settings = await getAiSettings();
      const effTrack: CurriculumTrack = meta.track ?? "intuition";
      const topicName = meta.topic || activeDeck?.name || "Course";

      // Build chunks: if lessonsPerBatch >= 99, group whole module as 1 batch; otherwise chunk by lessonsPerBatch
      const batches: Array<typeof pendingItems> = [];
      if (lessonsPerBatch >= 99) {
        const byMod = new Map<string, typeof pendingItems>();
        for (const it of pendingItems) {
          const arr = byMod.get(it.moduleId) ?? [];
          arr.push(it);
          byMod.set(it.moduleId, arr);
        }
        for (const arr of byMod.values()) batches.push(arr);
      } else {
        const stepSize = Math.max(1, lessonsPerBatch);
        for (let i = 0; i < pendingItems.length; i += stepSize) {
          batches.push(pendingItems.slice(i, i + stepSize));
        }
      }

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        if (isLearnJobAborted()) break;
        const batch = batches[bIdx];
        const targets = batch.map(buildTarget);
        currentBatchLabel = isEn
          ? `Batch ${bIdx + 1}/${batches.length}`
          : `第 ${bIdx + 1}/${batches.length} 批`;
        setBusyMsg(
          isEn
            ? `Batch ${bIdx + 1}/${batches.length} · Generating ${batch.length} lessons...`
            : `第 ${bIdx + 1}/${batches.length} 批 · 正在打包生成 ${batch.length} 节微课...`,
        );
        const generatedMap = await runBatchLessonsGenerator({
          settings,
          deckId: effectiveDeckId,
          topic: topicName,
          targets,
          track: effTrack,
          bridgeTitle: `⚡ 批量微课生成（第 ${bIdx + 1}/${batches.length} 批 · 共 ${batch.length} 节）`,
        });

        let savedInBatch = 0;
        for (const [lessonId, steps] of generatedMap.entries()) {
          if (steps.length > 0) {
            await saveLessonGeneratedContent(lessonId, steps);
            doneCount += 1;
            savedInBatch += 1;
            setBatchProgress({ done: doneCount, total: pendingItems.length });
          }
        }
        if (savedInBatch === 0) {
          throw new Error(
            isEn
              ? `${currentBatchLabel} returned 0 valid lesson steps.`
              : `${currentBatchLabel}未返回任何有效微课步骤，请检查模型输出或减小单次打包节数。`,
          );
        }
        await refreshOverview(effectiveDeckId);
        onDataChanged();
      }

      playSaoConfirm();
      flash(
        isLearnJobAborted()
          ? isEn
            ? `Stopped after generating ${doneCount} lessons (progress saved).`
            : `已停止批量生成，已保存 ${doneCount} 节微课进度（下次自动续传）。`
          : isEn
            ? `Batch generated ${doneCount} lessons!`
            : `已批量生成 ${doneCount} 节微课！`,
      );
    } catch (err) {
      const detail = formatLearnJobError(err);
      const progressPrefix =
        doneCount > 0 && totalPending > 0
          ? isEn
            ? `Saved ${doneCount}/${totalPending} lessons before ${currentBatchLabel || "batch"} failed: `
            : `已保存 ${doneCount}/${totalPending} 节，${currentBatchLabel || "批量生成"}失败：`
          : isEn
            ? `${currentBatchLabel ? `${currentBatchLabel} failed: ` : "Micro-lesson generation failed: "}`
            : `${currentBatchLabel ? `${currentBatchLabel}生成失败：` : "微课生成失败："}`;
      setErrorMsg(`${progressPrefix}${detail}`);
    } finally {
      setBusyMsg(null);
      setBatchProgress(null);
      resetLearnJobAbort();
    }
  };

  const handlePolishSingleLesson = async (
    lesson: CurriculumLessonRecord,
    existingSteps: CurriculumStepRecord[],
  ) => {
    if (!effectiveDeckId || existingSteps.length === 0) return;
    setBusyMsg(isEn ? `Polishing bilingual layout for "${lesson.title}"...` : `正在优化「${lesson.title}」中英对照排版...`);
    setErrorMsg(null);
    try {
      const settings = await getAiSettings();
      const polished = await runPolishLessonBilingual({
        settings,
        deckId: effectiveDeckId,
        lesson,
        existingSteps,
      });
      const saved = await saveLessonGeneratedContent(lesson.id, polished);
      setSteps(saved);
      await refreshOverview(effectiveDeckId);
      onDataChanged();
      playSaoConfirm();
      flash(isEn ? "Bilingual layout polished!" : "本节中英对照已优化完成！");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handlePolishModuleBilingual = async (moduleId: string) => {
    if (!effectiveDeckId || !overview) return;
    const mod = overview.modules.find((m) => m.id === moduleId);
    if (!mod) return;
    const readyLessons = mod.lessons.filter((l) => l.stepCount > 0);
    if (readyLessons.length === 0) {
      flash(isEn ? "No generated lessons to polish in this module." : "该模块暂无已生成微课可优化。");
      return;
    }
    resetLearnJobAbort();
    setErrorMsg(null);
    setBatchProgress({ done: 0, total: readyLessons.length });
    try {
      const settings = await getAiSettings();
      let doneCount = 0;
      for (const lesson of readyLessons) {
        if (isLearnJobAborted()) break;
        setBusyMsg(
          isEn
            ? `Polishing ${doneCount + 1}/${readyLessons.length}: ${lesson.title}...`
            : `正在优化中英对照 (${doneCount + 1}/${readyLessons.length})：${lesson.title}...`,
        );
        const existingSteps = await getLessonSteps(lesson.id);
        if (existingSteps.length === 0) continue;
        const polished = await runPolishLessonBilingual({
          settings,
          deckId: effectiveDeckId,
          lesson,
          existingSteps,
          bridgeTitle: `✨ 优化中英对照 (${doneCount + 1}/${readyLessons.length}) · ${lesson.title}`,
        });
        await saveLessonGeneratedContent(lesson.id, polished);
        doneCount += 1;
        setBatchProgress({ done: doneCount, total: readyLessons.length });
      }
      await refreshOverview(effectiveDeckId);
      onDataChanged();
      playSaoConfirm();
      flash(
        isEn
          ? `Polished bilingual text for ${doneCount} lessons!`
          : `已优化本模块 ${doneCount} 节微课的中英对照！`,
      );
    } catch (err) {
      setErrorMsg(formatLearnJobError(err));
    } finally {
      setBusyMsg(null);
      setBatchProgress(null);
      resetLearnJobAbort();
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

    try {
      let list = await getLessonSteps(lesson.id);
      if (list.length === 0) {
        list = await generateLessonNow(lesson, moduleTitle);
      }
      setSteps(list);
    } catch (err) {
      setErrorMsg(
        (isEn ? `Failed to open "${lesson.title}": ` : `打开微课「${lesson.title}」失败：`) +
          formatLearnJobError(err),
      );
      setActiveLesson(null);
      setSteps([]);
    }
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
        const targetId = sourceDeckId || effectiveDeckId || decks[0]?.id || "";
        if (!targetId) {
          setErrorMsg(isEn ? "Please select a source deck first." : "请先选择来源牌组后再生成大纲。");
          return;
        }
        setBusyMsg(isEn ? "Planning curriculum from audited courseware KPs..." : "正在根据课件知识点规划微课大纲...");
        const settings = await getAiSettings();
        const deckObj = decks.find((d) => d.id === targetId);
        const courseDeckIds = new Set<string>([targetId]);
        if (deckObj?.courseId) {
          for (const d of decks) {
            if (d.courseId === deckObj.courseId) courseDeckIds.add(d.id);
          }
        }
        const allDocs = await listDocuments();
        const matchedDocs = allDocs.filter(
          (doc) =>
            courseDeckIds.has(doc.deckId) ||
            (deckObj?.courseId && doc.courseId === deckObj.courseId),
        );
        const targetDocs =
          selectedDocId !== "all"
            ? matchedDocs.filter((d) => d.id === selectedDocId)
            : matchedDocs;
        const kpArrays = await Promise.all(
          targetDocs.map((doc) => listKnowledgePoints(doc.id).catch(() => [])),
        );
        const kps = kpArrays.flat().filter((kp) => kp.status !== "ignored");
        if (kps.length === 0) {
          throw new Error(
            isEn
              ? "No audited knowledge points found in the selected courseware. Please run Step 1 Inventory in Courseware Audit first."
              : "所选牌组/课件尚未盘点知识点，请先在「覆盖核对表」完成第 1 步盘点。",
          );
        }
        const primaryDoc = targetDocs[0];
        const plan = await runCoursewareCurriculumPlanner({
          settings,
          deckId: targetId,
          documentId: selectedDocId !== "all" ? primaryDoc?.id : undefined,
          sourceTitle:
            selectedDocId !== "all" && primaryDoc
              ? primaryDoc.filename
              : deckObj?.name || primaryDoc?.filename || "Courseware",
          points: kps,
          track,
        });
        const learnDeck = await ensureCourseLearnDeck(deckObj?.courseId || targetId);
        const ov = await saveCurriculumOutline(
          learnDeck.id,
          JSON.stringify({ topic: deckObj?.name || "Courseware", track, lessonKpMap: plan.lessonKpMap }),
          plan.modules,
          false,
        );
        setShowBuilder(false);
        setActiveModIdx(0);
        setLessonPage(1);
        onSelectDeckId(learnDeck.id);
        setOverview(ov);
        onDataChanged();
        playSaoConfirm();
        flash(isEn ? "Courseware curriculum generated." : "课件微课大纲已生成。");
      } else {
        const targetId = sourceDeckId || effectiveDeckId || decks[0]?.id || "";
        if (!targetId) {
          setErrorMsg(isEn ? "Please select a source deck first." : "请先选择来源牌组后再编排微课。");
          return;
        }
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
  useReading(effectiveDeckId,activeLesson&&currentStep?.bodyMarkdown?currentStep.id:null);
  const watch=useAttempt(currentStep?.id);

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

        {(busyMsg || notice) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {busyMsg && <SaoBadge tone="cyan">{busyMsg}</SaoBadge>}
              {batchProgress && (
                <SaoBadge tone="gold">
                  {batchProgress.done} / {batchProgress.total}
                </SaoBadge>
              )}
              {notice && <SaoBadge tone="green">{notice}</SaoBadge>}
            </div>
            {batchProgress && (
              <SaoActionBtn
                size="sm"
                variant="danger"
                onClick={() => {
                  requestLearnJobAbort();
                }}
              >
                {isEn ? "Stop Batch" : "停止批量生成"}
              </SaoActionBtn>
            )}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 border px-3.5 py-2.5 text-xs leading-relaxed"
            style={{
              borderColor: "var(--sao-red)",
              backgroundColor: "var(--sao-red-soft)",
              color: "var(--sao-red)",
            }}
          >
            <div className="min-w-0 flex-1 break-words font-mono">
              <span className="mr-1.5 font-bold">⚠</span>
              {errorMsg}
            </div>
            <button
              type="button"
              onClick={() => clearLearnJobError()}
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] opacity-80 transition hover:opacity-100"
              style={{ border: "1px solid currentColor" }}
            >
              {isEn ? "Dismiss" : "关闭"}
            </button>
          </div>
        )}

        {overview && (() => {
          const pendingTotal = overview.modules.reduce(
            (acc, m) => acc + m.lessons.filter((l) => l.stepCount === 0 && l.status !== "completed").length,
            0,
          );
          if (pendingTotal === 0) return null;
          return (
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs"
              style={{ borderColor: "var(--sao-border)" }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" style={{ color: "var(--sao-cyan)" }}>
                  {isEn ? `Batch Shortcuts (${pendingTotal} pending):` : `批量 / 快捷生成（剩余 ${pendingTotal} 节未生成）：`}
                </span>
                <SaoActionBtn
                  size="sm"
                  variant="primary"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void handleBatchGenerateLessons("all", "ai")}
                >
                  {isEn ? `⚡ Batch AI All (${pendingTotal})` : `⚡ AI 打包生成全部 (${pendingTotal} 节)`}
                </SaoActionBtn>
                <SaoActionBtn
                  size="sm"
                  variant="gold"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void handleBatchGenerateLessons("all", "instant")}
                  title={
                    isEn
                      ? "Build playable lessons locally from audited KPs in <1s without calling AI"
                      : "直接用已盘点的课件知识点在本地秒建微课，0 次 AI 调用，可随时再单独精讲"
                  }
                >
                  {isEn ? "⚡ Instant Local (No AI)" : "⚡ 极速本地秒建（免 AI）"}
                </SaoActionBtn>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                <span>{isEn ? "Pack per AI call:" : "每次打包:"}</span>
                {(
                  [
                    [1, isEn ? "1 (Deep)" : "1节精讲"],
                    [2, isEn ? "2" : "2节"],
                    [4, isEn ? "4 (Rec)" : "4节(推荐)"],
                    [99, isEn ? "Whole Mod" : "整模块"],
                  ] as const
                ).map(([n, lbl]) => (
                  <SaoActionBtn
                    key={n}
                    size="sm"
                    variant={lessonsPerBatch === n ? "gold" : "default"}
                    disabled={Boolean(busyMsg)}
                    onClick={() => setLessonsPerBatch(n)}
                  >
                    {lbl}
                  </SaoActionBtn>
                ))}
              </div>
            </div>
          );
        })()}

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
            <div className="flex flex-wrap items-center gap-2">
              <SaoActionBtn
                size="sm"
                variant="primary"
                disabled={Boolean(busyMsg)}
                onClick={() => void handlePolishSingleLesson(activeLesson, steps)}
              >
                {isEn ? "✨ Polish Bilingual" : "✨ 优化本节中英对照"}
              </SaoActionBtn>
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
            <div data-reading><RichText text={currentStep.bodyMarkdown || currentStep.microPrompt || currentStep.card?.question || ""} /></div>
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
                        if(revealed)return;
                        void practice({...watch.current.sample(currentStep.card?.id??"step:"+currentStep.id,"learn",corrIdx==null?undefined:isCorr),deck:effectiveDeckId,card:currentStep.card?.id});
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
              <SaoActionBtn
                variant="primary"
                size="sm"
                onClick={() => {
                  setSourceDeckId(effectiveDeckId || decks[0]?.id || "");
                  setShowBuilder(true);
                }}
              >
                <SaoPlusCrossIcon className="h-3.5 w-3.5" />
                <span>{isEn ? "Create Curriculum Now" : "立即创建微课"}</span>
              </SaoActionBtn>
            </SaoHoloPanel>
          ) : (
            (() => {
              const safeModIdx = Math.min(activeModIdx, Math.max(0, overview.modules.length - 1));
              const mod = overview.modules[safeModIdx];
              const totalLessonPages = Math.max(1, Math.ceil(mod.lessons.length / LESSONS_PER_PAGE));
              const safeLessonPage = Math.min(lessonPage, totalLessonPages);
              const pagedLessons = mod.lessons.slice(
                (safeLessonPage - 1) * LESSONS_PER_PAGE,
                safeLessonPage * LESSONS_PER_PAGE,
              );
              return (
                <div className="space-y-3">
                  {/* Module Selector Bar (prevents infinite vertical stacking) */}
                  <div className="flex flex-wrap items-center gap-2">
                    {overview.modules.map((m, idx) => {
                      const active = idx === safeModIdx;
                      const doneCnt = m.lessons.filter((l) => l.status === "completed").length;
                      return (
                        <SaoActionBtn
                          key={m.id}
                          size="sm"
                          variant={active ? "gold" : "default"}
                          onClick={() => {
                            setActiveModIdx(idx);
                            setLessonPage(1);
                          }}
                        >
                          <span className="font-mono">M{String(idx + 1).padStart(2, "0")}</span>
                          <span className="max-w-[140px] truncate">{m.title}</span>
                          <span className="font-mono text-[10px] opacity-80">
                            {doneCnt}/{m.lessons.length}
                          </span>
                        </SaoActionBtn>
                      );
                    })}
                  </div>

                  <SaoHoloPanel className="space-y-3 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SaoBadge tone="cyan">M{String(safeModIdx + 1).padStart(2, "0")}</SaoBadge>
                        <span className="text-sm font-bold" style={{ color: "var(--sao-text)" }}>
                          {mod.title}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(() => {
                          const modPending = mod.lessons.filter(
                            (l) => l.stepCount === 0 && l.status !== "completed",
                          ).length;
                          const modReady = mod.lessons.filter((l) => l.stepCount > 0).length;
                          return (
                            <>
                              {modReady > 0 && (
                                <SaoActionBtn
                                  size="sm"
                                  disabled={Boolean(busyMsg)}
                                  onClick={() => void handlePolishModuleBilingual(mod.id)}
                                  title={
                                    isEn
                                      ? "Rewrite existing lessons in this module into clean, bullet-aligned natural bilingual text"
                                      : "一键优化本模块已有微课的中英逐条对照与自然中文表述"
                                  }
                                >
                                  {isEn ? `✨ Polish Bilingual (${modReady})` : `✨ 优化中英对照 (${modReady} 节)`}
                                </SaoActionBtn>
                              )}
                              {modPending > 0 && (
                                <>
                                  <SaoActionBtn
                                    size="sm"
                                    variant="primary"
                                    disabled={Boolean(busyMsg)}
                                    onClick={() => void handleBatchGenerateLessons("module", "ai", mod.id)}
                                  >
                                    {isEn ? `⚡ Generate Module (${modPending})` : `⚡ 生成本模块 (${modPending} 节)`}
                                  </SaoActionBtn>
                                  <SaoActionBtn
                                    size="sm"
                                    variant="gold"
                                    disabled={Boolean(busyMsg)}
                                    onClick={() => void handleBatchGenerateLessons("module", "instant", mod.id)}
                                  >
                                    {isEn ? "⚡ Instant" : "⚡ 本地秒建"}
                                  </SaoActionBtn>
                                </>
                              )}
                            </>
                          );
                        })()}
                        <span className="font-mono text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                          {mod.lessons.filter((l) => l.status === "completed").length}/{mod.lessons.length}
                        </span>
                        <SaoActionBtn size="sm" variant="danger" onClick={() => void handleDeleteModule(mod.id)}>
                          <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                        </SaoActionBtn>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {pagedLessons.map((lesson) => {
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

                    <SaoPaginationBar
                      page={safeLessonPage}
                      totalPages={totalLessonPages}
                      totalItems={mod.lessons.length}
                      onPageChange={setLessonPage}
                      isEn={isEn}
                    />
                  </SaoHoloPanel>
                </div>
              );
            })()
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
                        {d.deckKind === "learn" || d.learningMode === "curriculum"
                          ? (isEn ? "[Learn] " : "[初学] ")
                          : (isEn ? "[Review] " : "[复习] ")}
                        {d.name} ({d.cardCount})
                      </option>
                    ))}
                  </SaoSelect>
                </label>
                {builderMode === "courseware" && (
                  <>
                    <label className="block space-y-1">
                      <span style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Source Courseware" : "选择已盘点课件"}
                      </span>
                      <SaoSelect
                        value={selectedDocId}
                        onChange={(e) => setSelectedDocId(e.target.value)}
                        className="w-full"
                      >
                        <option value="all">
                          {isEn
                            ? `All courseware in deck (${builderDocs.length} files)`
                            : `该课程全部已盘点课件（共 ${builderDocs.length} 份）`}
                        </option>
                        {builderDocs.map((doc) => (
                          <option key={doc.id} value={doc.id}>
                            {doc.filename} ({doc.totalPages}P)
                          </option>
                        ))}
                      </SaoSelect>
                    </label>
                    <label className="block space-y-1">
                      <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Learning Track" : "教学路线"}</span>
                      <SaoSelect value={track} onChange={(e) => setTrack(e.target.value as CurriculumTrack)} className="w-full">
                        <option value="intuition">{isEn ? "Intuition & Analogies" : "直觉类比路线"}</option>
                        <option value="engineering">{isEn ? "Engineering & Practice" : "工程实战路线"}</option>
                        <option value="math_rigor">{isEn ? "Math & Formal Proofs" : "数学严谨推导"}</option>
                      </SaoSelect>
                    </label>
                  </>
                )}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="break-words border px-3 py-2 font-mono text-[11px] leading-relaxed"
                style={{
                  borderColor: "var(--sao-red)",
                  backgroundColor: "var(--sao-red-soft)",
                  color: "var(--sao-red)",
                }}
              >
                ⚠ {errorMsg}
              </div>
            )}
          </div>
        </SaoSystemAlert>
      )}
    </div>
  );
}

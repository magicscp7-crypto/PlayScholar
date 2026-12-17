import { useReading,practice,showQuestion,answerVisible,elapsed } from "../../shared/study/activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Rating, type Grade } from "ts-fsrs";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  FileUp,
  GraduationCap,
  HelpCircle,
  LayoutGrid,
  Lightbulb,
  Loader2,
  Lock,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { loadVoiceSettings, speakText, stopAllSpeech } from "../../shared/audio/ttsEngine";
import { HelpTip } from "../../shared/components/HelpTip";
import { RichText } from "../../shared/components/RichText";
import {
  computeLearnDocCoverage,
  type LearnPageCoverageItem,
} from "../../shared/curriculum/learnCoverage";
import { scheduleCardReview } from "../../shared/fsrs/scheduler";
import {
  completeCurriculumLesson,
  completeCurriculumStep,
  deleteCurriculumCourse,
  deleteCurriculumModule,
  ensureCourseLearnDeck,
  getCurriculumOverview,
  getLessonSteps,
  insertCurriculumRescueStep,
  saveCurriculumOutline,
  saveLessonGeneratedContent,
  unlockCurriculumLesson,
} from "../../shared/ipc/curriculum";
import {
  createCourse,
  deleteCourse,
  resetStudyProgress,
  submitCardReview,
  subscribeDataChanged,
} from "../../shared/ipc/db";
import {
  getAiSettings,
  getPageImageDataUrl,
  listDocumentPages,
  listDocuments,
  listKnowledgePoints,
  createDocumentWithPages,
  type DocumentRecord,
} from "../../shared/ipc/documents";
import { resolveConfidenceGrade } from "../../shared/utils/mcq";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CourseRecord,
  type CurriculumLessonRecord,
  type CurriculumMeta,
  type CurriculumOverview,
  type CurriculumScale,
  type CurriculumStepRecord,
  type CurriculumTrack,
  type DeckRecord,
  type LessonCompletionResult,
  type OutlineModuleInput,
  type SaveStepInput,
} from "../../shared/types";
import { parseCoursewareFile } from "../pipeline/coursewareParser";
import {
  runCoursewareCurriculumPlanner,
  runCoursewareLessonGenerator,
  runInlineStepRescue,
  runSynthesizeTeachStepsForLesson,
  runTopicLessonGenerator,
  runTopicSyllabusGenerator,
  stripStepPrefix,
} from "../pipeline/curriculumPipeline";
import { prefetchNextCurriculumLesson } from "../pipeline/curriculumPrefetcher";

interface LearnPageProps {
  courses?: CourseRecord[];
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeck: (deckId: string) => void;
  onRefreshAll: () => Promise<void>;
  onOpenOverlayLearn: (deckId: string) => void;
  onNavigateTab: (tab: "audit" | "decks") => void;
}

interface ParsedCurriculumMeta extends CurriculumMeta {
  lessonKpMap?: Record<string, string[]>;
}

function parseMetaJson(raw: string | undefined): ParsedCurriculumMeta {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as ParsedCurriculumMeta;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function LearnPage({
  courses = [],
  decks,
  selectedDeckId,
  onSelectDeck,
  onRefreshAll,
  onOpenOverlayLearn,
  onNavigateTab,
}: LearnPageProps) {
  const { t } = useTranslation();

  // Only list courses that currently have a dedicated Learn Deck
  const coursesWithLearnDeck = useMemo(
    () => courses.filter((c) => Boolean(c.learnDeckId)),
    [courses],
  );

  const activeCourse = useMemo(() => {
    if (coursesWithLearnDeck.length === 0) return null;
    if (selectedDeckId) {
      const matched = coursesWithLearnDeck.find(
        (c) =>
          c.id === selectedDeckId ||
          c.learnDeckId === selectedDeckId ||
          c.reviewDeckId === selectedDeckId,
      );
      if (matched) return matched;
    }
    return coursesWithLearnDeck[0] ?? null;
  }, [coursesWithLearnDeck, selectedDeckId]);

  const activeLearnDeckId = activeCourse?.learnDeckId ?? "";
  const activeLearnDeck = useMemo(
    () => decks.find((d) => d.id === activeLearnDeckId) ?? null,
    [decks, activeLearnDeckId],
  );

  const [overview, setOverview] = useState<CurriculumOverview | null>(null);
  const [allDocuments, setAllDocuments] = useState<DocumentRecord[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [prefetchingLessonId, setPrefetchingLessonId] = useState<string | null>(null);
  const [deleteCourseModalOpen, setDeleteCourseModalOpen] = useState(false);
  const [confirmDeleteWholeDeck, setConfirmDeleteWholeDeck] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [resetProgressModalOpen, setResetProgressModalOpen] = useState(false);
  const [resettingProgress, setResettingProgress] = useState(false);

  // 3-Step Guided Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizardCourseMode, setWizardCourseMode] = useState<"new" | "existing">("new");
  const [wizardNewCourseName, setWizardNewCourseName] = useState("");
  const [wizardTargetCourseId, setWizardTargetCourseId] = useState("");
  const handledPendingSelectionRef = useRef<string>("");
  const [wizardSourceType, setWizardSourceType] = useState<"slides" | "topic">("slides");
  const [wizardDocSearch, setWizardDocSearch] = useState("");
  const [topicInput, setTopicInput] = useState("");
  const [track, setTrack] = useState<CurriculumTrack>("intuition");
  const [scale, setScale] = useState<CurriculumScale>("standard");
  const [draftModules, setDraftModules] = useState<OutlineModuleInput[] | null>(null);
  const [draftLessonKpMap, setDraftLessonKpMap] = useState<Record<string, string[]>>({});
  const [draftDocumentId, setDraftDocumentId] = useState<string | null>(null);

  // Dual-pane TOC & Lecture Sheet state
  const [tocSearch, setTocSearch] = useState("");
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [confirmDeleteModId, setConfirmDeleteModId] = useState<string | null>(null);
  const [activeLesson, setActiveLesson] = useState<CurriculumLessonRecord | null>(null);
  const [lessonSteps, setLessonSteps] = useState<CurriculumStepRecord[]>([]);

  // Lecture Sheet reading interactions
  const [revealedTeachIds, setRevealedTeachIds] = useState<Record<string, boolean>>({});
  const [microPickedByStep, setMicroPickedByStep] = useState<Record<string, number>>({});
  const [workedExpandedByStep, setWorkedExpandedByStep] = useState<Record<string, boolean>>({});
  const [activeSlidePage, setActiveSlidePage] = useState<{
    docId: string;
    pageNumber: number;
  } | null>(null);
  const [slidePreviewUrl, setSlidePreviewUrl] = useState<string | null>(null);

  // Collapsible Learn Deck Slide Coverage Strip state
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [coverageDocId, setCoverageDocId] = useState("");
  const [allLessonStepsById, setAllLessonStepsById] = useState<
    Record<string, CurriculumStepRecord[]>
  >({});
  const [coverageLoading, setCoverageLoading] = useState(false);

  // End-of-lesson check state
  const [checkIdx, setCheckIdx] = useState(0);
  const [checkQueueIds, setCheckQueueIds] = useState<string[]>([]);
  const [selectedMcqIdx, setSelectedMcqIdx] = useState<number | null>(null);
  const [cardRevealed, setCardRevealed] = useState(false);
  const [cardWasWrong, setCardWasWrong] = useState(false);
  const [confidence, setConfidence] = useState<"confident" | "guess">("confident");
  const [retriedCardIds, setRetriedCardIds] = useState<string[]>([]);
  const [completionResult, setCompletionResult] = useState<LessonCompletionResult | null>(null);

  // Inline Rescue Capsule state
  const [rescueOpen, setRescueOpen] = useState(false);
  const [rescueTargetStep, setRescueTargetStep] = useState<CurriculumStepRecord | null>(null);
  const [rescueCustomText, setRescueCustomText] = useState("");
  const [rescueLoading, setRescueLoading] = useState(false);
  const [rescuePreview, setRescuePreview] = useState<SaveStepInput | null>(null);
  const [rescuePinnedNotice, setRescuePinnedNotice] = useState(false);

  const loadCourseData = useCallback(async (silent = false) => {
    if (!silent) setLoadingOverview(true);
    try {
      const docs = await listDocuments();
      setAllDocuments(docs);
      if (activeLearnDeckId) {
        const ov = await getCurriculumOverview(activeLearnDeckId);
        setOverview(ov);
      } else {
        setOverview(null);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) setLoadingOverview(false);
    }
  }, [activeLearnDeckId]);

  useEffect(() => {
    if (!selectedDeckId) return;
    const pendingCourse = courses.find(
      (c) =>
        !c.learnDeckId &&
        (c.id === selectedDeckId || c.reviewDeckId === selectedDeckId),
    );
    if (pendingCourse && handledPendingSelectionRef.current !== selectedDeckId) {
      handledPendingSelectionRef.current = selectedDeckId;
      setWizardCourseMode("existing");
      setWizardTargetCourseId(pendingCourse.id);
      setWizardStep(2);
      setWizardOpen(true);
    }
  }, [courses, selectedDeckId]);

  useEffect(() => {
    if (courses.length > 0 && !wizardTargetCourseId) {
      setWizardTargetCourseId(activeCourse?.id || courses[0].id);
      if (coursesWithLearnDeck.length === 0 && !wizardNewCourseName.trim()) {
        setWizardCourseMode("existing");
      }
    }
  }, [
    courses,
    coursesWithLearnDeck.length,
    wizardTargetCourseId,
    activeCourse?.id,
    wizardNewCourseName,
  ]);

  useEffect(() => {
    setActiveLesson(null);
    setLessonSteps([]);
    setCompletionResult(null);
    void loadCourseData(false);
  }, [loadCourseData]);

  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  useEffect(() => {
    if (!deleteCourseModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deletingCourse) {
        setDeleteCourseModalOpen(false);
        setConfirmDeleteWholeDeck(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteCourseModalOpen, deletingCourse]);

  useEffect(() => {
    if (!resetProgressModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !resettingProgress) {
        setResetProgressModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [resetProgressModalOpen, resettingProgress]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void subscribeDataChanged(() => {
      if (!cancelled) {
        void loadCourseData(true);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadCourseData]);

  // Load slide image preview when activeSlidePage changes
  useEffect(() => {
    let cancelled = false;
    setSlidePreviewUrl(null);
    if (activeSlidePage) {
      void getPageImageDataUrl(activeSlidePage.docId, activeSlidePage.pageNumber)
        .then((url) => {
          if (!cancelled) setSlidePreviewUrl(url);
        })
        .catch(() => {
          if (!cancelled) setSlidePreviewUrl(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeSlidePage]);

  const resolveCoursewareContextForLesson = useCallback(
    async (lesson: CurriculumLessonRecord, ovMeta: ParsedCurriculumMeta) => {
      if (!lesson.documentId) return null;
      const [allPoints, allPages] = await Promise.all([
        listKnowledgePoints(lesson.documentId),
        listDocumentPages(lesson.documentId),
      ]);
      let mappedIds = ovMeta.lessonKpMap?.[lesson.id];
      if ((!mappedIds || mappedIds.length === 0) && typeof localStorage !== "undefined") {
        try {
          const rawMap = localStorage.getItem(`playscholar_cw_kpmap_${lesson.deckId}`);
          if (rawMap) {
            const parsedMap = JSON.parse(rawMap) as Record<string, string[]>;
            mappedIds = parsedMap[lesson.id];
          }
        } catch {
          // ignore
        }
      }
      let lessonPoints =
        mappedIds && mappedIds.length > 0
          ? allPoints.filter((kp) => mappedIds.includes(kp.id))
          : allPoints.filter((kp) => {
              if (kp.status === "ignored") return false;
              if (lesson.pageStart != null && lesson.pageEnd != null) {
                return kp.pageNumber >= lesson.pageStart && kp.pageNumber <= lesson.pageEnd;
              }
              return true;
            });
      if (lessonPoints.length === 0) {
        lessonPoints = allPoints.filter((kp) => kp.status !== "ignored").slice(0, 5);
      }
      return { points: lessonPoints, pages: allPages };
    },
    [],
  );

  const generateSingleLesson = useCallback(
    async (
      lesson: CurriculumLessonRecord,
      ov: CurriculumOverview,
      allowManualBridge = true,
    ): Promise<CurriculumStepRecord[]> => {
      const settings = await getAiSettings();
      const ovMeta = parseMetaJson(ov.curriculumMetaJson);
      const effTrack = ovMeta.track ?? track;
      const effScale = ovMeta.scale ?? scale;
      const parentModule = ov.modules.find((m) => m.id === lesson.moduleId);
      const siblingTitles = parentModule
        ? parentModule.lessons
            .filter((l) => l.lessonKind !== "module_synthesis")
            .map((l) => l.title)
        : [];
      const priorTitles = ov.modules
        .flatMap((m) => m.lessons)
        .filter((l) => l.orderIndex < lesson.orderIndex)
        .map((l) => l.title)
        .slice(-5);

      let steps: SaveStepInput[];
      if (lesson.documentId) {
        const ctx = await resolveCoursewareContextForLesson(lesson, ovMeta);
        if (!ctx) {
          throw new Error(t("learn.missingCoursewareCtx"));
        }
        steps = await runCoursewareLessonGenerator({
          settings,
          deckId: ov.deckId,
          lesson,
          points: ctx.points,
          pages: ctx.pages,
          track: effTrack,
          allowManualBridge,
        });
      } else {
        steps = await runTopicLessonGenerator({
          settings,
          deckId: ov.deckId,
          topic: ovMeta.topic || activeCourse?.name || lesson.title,
          moduleTitle: parentModule?.title ?? "",
          lesson,
          track: effTrack,
          scale: effScale,
          priorLessonTitles: priorTitles,
          siblingLessonTitles: siblingTitles,
          allowManualBridge,
        });
      }

      return saveLessonGeneratedContent(lesson.id, steps);
    },
    [track, scale, activeCourse?.name, resolveCoursewareContextForLesson, t],
  );

  const triggerPrefetchNext = useCallback(
    async (currentLesson: CurriculumLessonRecord, ov: CurriculumOverview) => {
      try {
        const settings = await getAiSettings();
        const ovMeta = parseMetaJson(ov.curriculumMetaJson);
        setPrefetchingLessonId(currentLesson.id);
        await prefetchNextCurriculumLesson({
          deckId: ov.deckId,
          currentLessonId: currentLesson.id,
          overview: ov,
          settings,
          meta: ovMeta,
          resolveCoursewareContext: (nextLes) =>
            resolveCoursewareContextForLesson(nextLes, ovMeta),
          onGenerated: () => {
            void loadCourseData(true);
          },
        });
      } catch {
        // silent background prefetch
      } finally {
        setPrefetchingLessonId(null);
      }
    },
    [loadCourseData, resolveCoursewareContextForLesson],
  );

  const openLessonSheet = useCallback(
    async (lesson: CurriculumLessonRecord, ovOverride?: CurriculumOverview) => {
      const activeOv = ovOverride ?? overview;
      if (!activeOv) return;
      setErrorMessage(null);
      setCompletionResult(null);
      setRetriedCardIds([]);
      setSelectedMcqIdx(null);
      setCardRevealed(false);
      setCardWasWrong(false);
      setConfidence("confident");
      setRescuePreview(null);
      setRescuePinnedNotice(false);
      stopAllSpeech();

      try {
        let steps: CurriculumStepRecord[];
        if (lesson.generationStatus === "outline_only") {
          setBusyMessage(`${t("learn.prefetching")} (${lesson.title})`);
          steps = await generateSingleLesson(lesson, activeOv, true);
          await loadCourseData(true);
          await onRefreshAll();
        } else {
          steps = await getLessonSteps(lesson.id);
        }

        setLessonSteps(steps);

        const teachList = steps.filter(
          (s) => s.stepType === "teach" || s.stepType === "rescue_teach",
        );
        const checkList = steps.filter(
          (s) => s.stepType === "check_card" || s.stepType === "boss_card",
        );

        // Pre-reveal completed teach sections so returning readers see full coherent notes
        const initialRevealed: Record<string, boolean> = {};
        for (const st of teachList) {
          if (st.completed || lesson.status === "completed") {
            initialRevealed[st.id] = true;
          }
        }
        setRevealedTeachIds(initialRevealed);
        setMicroPickedByStep({});
        setWorkedExpandedByStep({});

        const firstSlideStep = teachList.find((s) => s.documentId && s.pageNumber);
        setActiveSlidePage(
          firstSlideStep?.documentId && firstSlideStep.pageNumber
            ? { docId: firstSlideStep.documentId, pageNumber: firstSlideStep.pageNumber }
            : lesson.documentId && lesson.pageStart
              ? { docId: lesson.documentId, pageNumber: lesson.pageStart }
              : null,
        );

        const uncompletedChecks = checkList.filter((c) => !c.completed);
        const queueIds = (uncompletedChecks.length > 0 ? uncompletedChecks : checkList).map(
          (c) => c.id,
        );
        setCheckQueueIds(queueIds);
        setCheckIdx(0);
        setActiveLesson({ ...lesson, generationStatus: "ready" });
        setRescueTargetStep(teachList[0] ?? steps[0] ?? null);

        void triggerPrefetchNext(lesson, activeOv);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [overview, t, generateSingleLesson, loadCourseData, onRefreshAll, triggerPrefetchNext],
  );

  // Auto-open the current active lesson when switching to a course
  useEffect(() => {
    if (!overview || overview.totalLessons === 0 || activeLesson || wizardOpen) return;
    const all = overview.modules.flatMap((m) => m.lessons);
    const preferred =
      all.find((l) => l.status === "in_progress") ??
      all.find((l) => l.status === "available") ??
      all[0];
    if (preferred && preferred.generationStatus === "ready") {
      void openLessonSheet(preferred, overview);
    }
  }, [overview, activeLesson, wizardOpen, openLessonSheet]);

  const openWizard = (mode: "create" | "append") => {
    setErrorMessage(null);
    setDraftModules(null);
    setDraftLessonKpMap({});
    setDraftDocumentId(null);
    setWizardStep(1);
    if (mode === "append" && activeCourse) {
      setWizardCourseMode("existing");
      setWizardTargetCourseId(activeCourse.id);
      setWizardStep(2);
    } else {
      setWizardCourseMode(courses.length > 0 ? "existing" : "new");
      setWizardTargetCourseId(activeCourse?.id || courses[0]?.id || "");
    }
    setWizardOpen(true);
  };

  // Upload PDF/PPTX directly inside Wizard Step 2
  const handleWizardUploadSlides = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      let targetCourse = courses.find((c) => c.id === wizardTargetCourseId) ?? null;
      let targetUploadDeckId =
        targetCourse?.reviewDeckId || targetCourse?.learnDeckId || "";

      if (wizardCourseMode === "new" || !targetCourse) {
        const name =
          wizardNewCourseName.trim() || file.name.replace(/\.(pdf|pptx)$/i, "");
        const created = await createCourse({ name });
        targetCourse = created;
        targetUploadDeckId = created.reviewDeckId ?? "";
        if (!targetUploadDeckId) {
          const ensured = await ensureCourseLearnDeck(created.id);
          targetUploadDeckId = ensured.id;
        }
        setWizardCourseMode("existing");
        setWizardTargetCourseId(created.id);
        setWizardNewCourseName(name);
        await onRefreshAll();
      } else if (!targetUploadDeckId) {
        const ensured = await ensureCourseLearnDeck(targetCourse.id);
        targetUploadDeckId = ensured.id;
      }

      const parsed = await parseCoursewareFile(file, (cur, total) => {
        setBusyMessage(t("learn.uploadingCourseware", { filename: file.name, cur, total }));
      });
      await createDocumentWithPages({
        deckId: targetUploadDeckId,
        filename: file.name,
        fileType: parsed.fileType,
        pages: parsed.pages,
      });
      await loadCourseData(true);
      await onRefreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
      e.target.value = "";
    }
  };

  // Wizard Step 2 -> Step 3: Build Editable Syllabus from Topic or Courseware
  const handleBuildWizardOutlineFromTopic = async () => {
    const cleanTopic = topicInput.trim();
    if (!cleanTopic) return;
    setErrorMessage(null);
    setBusyMessage(`${cleanTopic}...`);
    try {
      const settings = await getAiSettings();
      const modules = await runTopicSyllabusGenerator({
        settings,
        topic: cleanTopic,
        track,
        scale,
      });
      setDraftModules(modules);
      setDraftLessonKpMap({});
      setDraftDocumentId(null);
      if (wizardCourseMode === "new" && !wizardNewCourseName.trim()) {
        setWizardNewCourseName(cleanTopic);
      }
      setWizardStep(3);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleBuildWizardOutlineFromDoc = async (doc: DocumentRecord) => {
    setErrorMessage(null);
    try {
      const settings = await getAiSettings();
      const kps = await listKnowledgePoints(doc.id);
      const activeKps = kps.filter((kp) => kp.status !== "ignored");
      if (activeKps.length === 0) {
        onNavigateTab("audit");
        return;
      }
      setBusyMessage(`${doc.filename}...`);
      const targetCourse = courses.find((c) => c.id === wizardTargetCourseId) ?? null;
      const planRes = await runCoursewareCurriculumPlanner({
        settings,
        deckId: targetCourse?.learnDeckId || targetCourse?.reviewDeckId || doc.deckId,
        documentId: doc.id,
        sourceTitle: doc.filename,
        points: activeKps,
        track,
      });
      setDraftModules(planRes.modules);
      setDraftLessonKpMap(planRes.lessonKpMap);
      setDraftDocumentId(doc.id);
      if (wizardCourseMode === "new" && !wizardNewCourseName.trim()) {
        setWizardNewCourseName(doc.filename.replace(/\.(pdf|pptx)$/i, ""));
      }
      setWizardStep(3);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  // Wizard Step 3 Confirm: Ensure Course's Learn Deck, save outline (append if needed) & open Lesson 1
  const handleConfirmWizardOutline = async () => {
    if (!draftModules || draftModules.length === 0) return;
    setErrorMessage(null);
    try {
      let targetCourseId = wizardTargetCourseId;
      let targetLearnDeckId = "";
      let isAppend = false;

      if (wizardCourseMode === "new" || !targetCourseId) {
        const name =
          wizardNewCourseName.trim() ||
          topicInput.trim() ||
          draftModules[0]?.title ||
          t("learn.wizardCreateCourse");
        const created = await createCourse({ name });
        targetCourseId = created.id;
        const learnDeck = await ensureCourseLearnDeck(created.id);
        targetLearnDeckId = learnDeck.id;
      } else {
        const learnDeck = await ensureCourseLearnDeck(targetCourseId);
        targetLearnDeckId = learnDeck.id;
        const existingOv = await getCurriculumOverview(targetLearnDeckId);
        isAppend = existingOv.totalLessons > 0;
      }

      const metaObj: ParsedCurriculumMeta = {
        source: draftDocumentId ? "courseware" : "topic",
        topic: topicInput.trim() || wizardNewCourseName.trim() || undefined,
        track,
        scale,
        ...(Object.keys(draftLessonKpMap).length > 0 ? { lessonKpMap: draftLessonKpMap } : {}),
      };

      setBusyMessage(draftModules[0]?.lessons[0]?.title ?? t("learn.prefetching"));
      const savedOv = await saveCurriculumOutline(
        targetLearnDeckId,
        JSON.stringify(metaObj),
        draftModules,
        isAppend,
      );

      if (Object.keys(draftLessonKpMap).length > 0 && typeof localStorage !== "undefined") {
        try {
          const prevRaw = localStorage.getItem(`playscholar_cw_kpmap_${targetLearnDeckId}`);
          const prevMap = prevRaw ? (JSON.parse(prevRaw) as Record<string, string[]>) : {};
          localStorage.setItem(
            `playscholar_cw_kpmap_${targetLearnDeckId}`,
            JSON.stringify({ ...prevMap, ...draftLessonKpMap }),
          );
        } catch {
          // ignore
        }
      }

      setDraftModules(null);
      setWizardOpen(false);
      onSelectDeck(targetLearnDeckId);
      setOverview(savedOv);
      await onRefreshAll();

      // Open the first newly added lesson (either first available or first lesson of last appended module)
      const allLessons = savedOv.modules.flatMap((m) => m.lessons);
      const targetLesson =
        allLessons.find((l) => l.generationStatus === "outline_only" && l.status === "available") ??
        allLessons.find((l) => l.generationStatus === "outline_only") ??
        allLessons[0];
      if (targetLesson) {
        await openLessonSheet(targetLesson, savedOv);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  // Generate All Offline
  const handleGenerateAllOffline = async () => {
    if (!overview) return;
    const pendingLessons = overview.modules
      .flatMap((m) => m.lessons)
      .filter((l) => l.generationStatus === "outline_only");
    if (pendingLessons.length === 0) return;

    setErrorMessage(null);
    try {
      for (let i = 0; i < pendingLessons.length; i += 1) {
        const les = pendingLessons[i];
        setBusyMessage(
          `${t("learn.generateAllOffline")} (${i + 1}/${pendingLessons.length}): ${les.title}`,
        );
        await generateSingleLesson(les, overview, true);
      }
      await loadCourseData(true);
      await onRefreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleDeleteModule = async (moduleId: string) => {
    setErrorMessage(null);
    try {
      const updated = await deleteCurriculumModule(moduleId);
      setConfirmDeleteModId(null);
      setOverview(updated);
      if (activeLesson && activeLesson.moduleId === moduleId) {
        setActiveLesson(null);
        setLessonSteps([]);
      }
      await onRefreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const resetAfterCourseRemoval = useCallback(
    async (removedId: string, notice: string) => {
      stopAllSpeech();
      setActiveLesson(null);
      setLessonSteps([]);
      setCompletionResult(null);
      setActiveSlidePage(null);
      setRescueOpen(false);
      setRescueTargetStep(null);
      setRescuePreview(null);
      setRescuePinnedNotice(false);
      setDraftModules(null);
      setDraftLessonKpMap({});
      setDraftDocumentId(null);
      setWizardOpen(false);
      setOverview(null);
      setDeleteCourseModalOpen(false);
      setConfirmDeleteWholeDeck(false);
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.removeItem(`playscholar_cw_kpmap_${removedId}`);
        } catch {
          // ignore
        }
      }
      await onRefreshAll();
      const nextCourse = coursesWithLearnDeck.find(
        (c) => c.id !== removedId && c.learnDeckId !== removedId,
      );
      onSelectDeck(nextCourse?.learnDeckId ?? "");
      setSuccessMessage(notice);
    },
    [coursesWithLearnDeck, onRefreshAll, onSelectDeck],
  );

  const handleDeleteCurriculumOnly = async () => {
    if (!activeCourse?.learnDeckId || deletingCourse) return;
    const targetLearnId = activeCourse.learnDeckId;
    const targetName = activeCourse.name;
    setErrorMessage(null);
    setSuccessMessage(null);
    setDeletingCourse(true);
    try {
      await deleteCurriculumCourse(targetLearnId, false);
      await resetAfterCourseRemoval(
        targetLearnId,
        t("learn.deleteCourse.deletedCourseNotice", { name: targetName }),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingCourse(false);
    }
  };

  const handleDeleteWholeCourse = async () => {
    if (!activeCourse || deletingCourse) return;
    if (!confirmDeleteWholeDeck) {
      setConfirmDeleteWholeDeck(true);
      return;
    }
    const targetCourseId = activeCourse.id;
    const targetName = activeCourse.name;
    setErrorMessage(null);
    setSuccessMessage(null);
    setDeletingCourse(true);
    try {
      await deleteCourse(targetCourseId);
      await resetAfterCourseRemoval(
        targetCourseId,
        t("learn.deleteCourse.deletedDeckNotice", { name: targetName }),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingCourse(false);
    }
  };

  const handleConfirmResetProgress = async () => {
    if (!activeCourse?.learnDeckId || resettingProgress) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setResettingProgress(true);
    try {
      await resetStudyProgress(activeCourse.learnDeckId);
      stopAllSpeech();
      setActiveLesson(null);
      setLessonSteps([]);
      setCompletionResult(null);
      setRevealedTeachIds({});
      setMicroPickedByStep({});
      setWorkedExpandedByStep({});
      await loadCourseData(true);
      await onRefreshAll();
      setResetProgressModalOpen(false);
      setSuccessMessage(t("learn.resetProgress.success"));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setResettingProgress(false);
    }
  };

  const handleSynthesizeIntroForLesson = async () => {
    if (!activeLesson || !overview) return;
    setErrorMessage(null);
    setBusyMessage(activeLesson.title);
    try {
      const settings = await getAiSettings();
      const merged = await runSynthesizeTeachStepsForLesson({
        settings,
        deckId: overview.deckId,
        lesson: activeLesson,
        existingSteps: lessonSteps,
      });
      const updated = await saveLessonGeneratedContent(activeLesson.id, merged);
      setLessonSteps(updated);
      await openLessonSheet(activeLesson, overview);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const teachSteps = useMemo(
    () => lessonSteps.filter((s) => s.stepType === "teach" || s.stepType === "rescue_teach"),
    [lessonSteps],
  );
  const checkSteps = useMemo(
    () => lessonSteps.filter((s) => s.stepType === "check_card" || s.stepType === "boss_card"),
    [lessonSteps],
  );
  const currentCheckStep = useMemo(() => {
    const id = checkQueueIds[checkIdx];
    return id ? checkSteps.find((c) => c.id === id) ?? null : null;
  }, [checkQueueIds, checkIdx, checkSteps]);

  useReading(activeLearnDeckId,activeLesson?.id);
  const handleCompleteLessonNow = useCallback(
    async (extraRetriedIds: string[] = []) => {
      if (!activeLesson) return;
      const mergedRetried = Array.from(new Set([...retriedCardIds, ...extraRetriedIds]));
      const result = await completeCurriculumLesson(activeLesson.id, mergedRetried);
      setCompletionResult(result);
      await loadCourseData(true);
      await onRefreshAll();
      if (result.unlockedLessonId && overview) {
        const updatedOv = await getCurriculumOverview(overview.deckId);
        setOverview(updatedOv);
        void triggerPrefetchNext(activeLesson, updatedOv);
      }
    },
    [activeLesson, retriedCardIds, loadCourseData, onRefreshAll, overview, triggerPrefetchNext],
  );

  const advanceCheckQueue = useCallback(
    async (completedCheckStep: CurriculumStepRecord, wasMissed: boolean) => {
      await completeCurriculumStep(completedCheckStep.id);
      if (wasMissed && completedCheckStep.card) {
        setCheckQueueIds((prev) => [...prev, completedCheckStep.id]);
      }
      const nextIdx = checkIdx + 1;
      const effectiveLen = wasMissed ? checkQueueIds.length + 1 : checkQueueIds.length;
      if (nextIdx < effectiveLen) {
        setCheckIdx(nextIdx);
        setSelectedMcqIdx(null);
        setCardRevealed(false);
        setCardWasWrong(false);
        setConfidence("confident");
      } else {
        // Also ensure teach steps are marked completed
        for (const ts of teachSteps) {
          if (!ts.completed) {
            await completeCurriculumStep(ts.id);
          }
        }
        await handleCompleteLessonNow();
      }
    },
    [checkIdx, checkQueueIds.length, teachSteps, handleCompleteLessonNow],
  );

  const handleSubmitCheckMcq = async (optIdx: number) => {
    if (!currentCheckStep?.card || cardRevealed) return;
    const card = currentCheckStep.card;
    setSelectedMcqIdx(optIdx);
    setCardRevealed(true);
    const isCorrect = optIdx === card.correctOptionIndex;
    const missedOrGuess = !isCorrect || confidence === "guess";
    setCardWasWrong(missedOrGuess);

    const trace=answerVisible(card.id+":"+checkIdx,"learn",isCorrect);
    const { grade } = resolveConfidenceGrade({ isCorrect, confidence, elapsedMs: elapsed(trace) });
    const now = new Date();
    const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
      crunchMode: activeLearnDeck?.crunchMode ?? activeCourse?.crunchMode,
      examDaysRemaining: computeExamDaysRemaining(
        activeLearnDeck?.examDate ?? activeCourse?.examDate ?? null,
      ),
    });

    await submitCardReview({
      cardId: card.id,
      rating: grade,
      fsrsState: res.card.state,
      dueAt: res.card.due.toISOString(),
      stability: res.card.stability,
      difficulty: res.card.difficulty,
      elapsedDays: res.card.elapsed_days,
      scheduledDays: res.card.scheduled_days,
      learningSteps: res.card.learning_steps,
      reps: res.card.reps,
      lapses: res.card.lapses,
      lastReview: now.toISOString(),
      elapsedMs: elapsed(trace),trace,
      mode: "visual",
      profileId: "main_learn",
      flagForReview: !isCorrect,
      burySiblings: false,
    });

    if (missedOrGuess) {
      setRetriedCardIds((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]));
    }
  };

  const handleClozeGrade = async (grade: Grade) => {
    if (!currentCheckStep?.card) return;
    const card = currentCheckStep.card;
    const trace=answerVisible(card.id+":"+checkIdx,"learn");
    const missedOrGuess = grade === Rating.Again || confidence === "guess";
    const now = new Date();
    const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
      crunchMode: activeLearnDeck?.crunchMode ?? activeCourse?.crunchMode,
      examDaysRemaining: computeExamDaysRemaining(
        activeLearnDeck?.examDate ?? activeCourse?.examDate ?? null,
      ),
    });

    await submitCardReview({
      cardId: card.id,
      rating: grade,
      fsrsState: res.card.state,
      dueAt: res.card.due.toISOString(),
      stability: res.card.stability,
      difficulty: res.card.difficulty,
      elapsedDays: res.card.elapsed_days,
      scheduledDays: res.card.scheduled_days,
      learningSteps: res.card.learning_steps,
      reps: res.card.reps,
      lapses: res.card.lapses,
      lastReview: now.toISOString(),
      elapsedMs: elapsed(trace),trace,
      mode: "visual",
      profileId: "main_learn",
      flagForReview: grade === Rating.Again,
      burySiblings: false,
    });

    if (missedOrGuess) {
      setRetriedCardIds((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]));
    }
    await advanceCheckQueue(currentCheckStep, missedOrGuess);
  };

  const handleSpeakStep = (step: CurriculumStepRecord) => {
    const settings = loadVoiceSettings();
    const script =
      step.speechScript ||
      [step.hook, step.analogy, step.bodyMarkdown, step.keyTakeaway]
        .map((part) => (part ? stripStepPrefix(part) : ""))
        .filter(Boolean)
        .join("。");
    if (script.trim()) {
      void speakText(script, settings);
    }
  };

  const handleTriggerRescue = async (mode: "simpler" | "prerequisite" | "custom") => {
    const target = rescueTargetStep ?? teachSteps[0] ?? lessonSteps[0];
    if (!target) return;
    setRescueLoading(true);
    setRescuePinnedNotice(false);
    setErrorMessage(null);
    try {
      const settings = await getAiSettings();
      const res = await runInlineStepRescue({
        settings,
        step: target,
        mode,
        customQuestion: mode === "custom" ? rescueCustomText : undefined,
      });
      setRescuePreview(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRescueLoading(false);
    }
  };

  const handlePinRescueStep = async () => {
    const target = rescueTargetStep ?? teachSteps[0] ?? lessonSteps[0];
    if (!activeLesson || !target || !rescuePreview) return;
    try {
      const updated = await insertCurriculumRescueStep(
        activeLesson.id,
        target.orderIndex,
        rescuePreview,
      );
      setLessonSteps(updated);
      setRevealedTeachIds((prev) => {
        const next = { ...prev };
        for (const s of updated) {
          if (s.stepType === "rescue_teach") next[s.id] = true;
        }
        return next;
      });
      setRescuePinnedNotice(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const hasCourses =
    coursesWithLearnDeck.length > 0 && Boolean(overview && overview.totalLessons > 0);
  const isBlockingOverviewLoad =
    loadingOverview && (!overview || overview.deckId !== activeLearnDeckId);
  const allLessonsFlat = useMemo(
    () => (overview ? overview.modules.flatMap((m) => m.lessons) : []),
    [overview],
  );
  const availableDocs = useMemo(() => {
    if (!activeCourse) return [];
    const lessonDocIds = new Set(
      allLessonsFlat
        .map((l) => l.documentId)
        .filter((id): id is string => Boolean(id)),
    );
    return allDocuments.filter(
      (doc) =>
        doc.courseId === activeCourse.id ||
        (activeCourse.reviewDeckId && doc.deckId === activeCourse.reviewDeckId) ||
        (activeCourse.learnDeckId && doc.deckId === activeCourse.learnDeckId) ||
        lessonDocIds.has(doc.id),
    );
  }, [activeCourse, allDocuments, allLessonsFlat]);

  useEffect(() => {
    setAllLessonStepsById({});
  }, [activeLearnDeckId]);

  useEffect(() => {
    if (availableDocs.length === 0) {
      if (coverageDocId !== "") setCoverageDocId("");
      return;
    }
    if (!coverageDocId || !availableDocs.some((d) => d.id === coverageDocId)) {
      setCoverageDocId(availableDocs[0].id);
    }
  }, [availableDocs, coverageDocId]);

  useEffect(() => {
    if (!coverageOpen || !overview || overview.totalLessons === 0) return;
    if (allLessonsFlat.length === 0) {
      setAllLessonStepsById({});
      return;
    }
    let cancelled = false;
    setCoverageLoading(true);
    void Promise.all(
      allLessonsFlat.map(async (les) => [les.id, await getLessonSteps(les.id)] as const),
    )
      .then((entries) => {
        if (cancelled) return;
        const nextMap: Record<string, CurriculumStepRecord[]> = {};
        for (const [id, steps] of entries) {
          nextMap[id] = steps;
        }
        setAllLessonStepsById(nextMap);
      })
      .catch(() => {
        // preserve previous map on transient error
      })
      .finally(() => {
        if (!cancelled) setCoverageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coverageOpen, overview, allLessonsFlat]);

  const activeCoverageDoc = useMemo(
    () => availableDocs.find((d) => d.id === coverageDocId) ?? availableDocs[0] ?? null,
    [availableDocs, coverageDocId],
  );

  const effectiveStepsByLessonId = useMemo(() => {
    if (!activeLesson || lessonSteps.length === 0) return allLessonStepsById;
    return { ...allLessonStepsById, [activeLesson.id]: lessonSteps };
  }, [allLessonStepsById, activeLesson, lessonSteps]);

  const learnCoverageByPage = useMemo(() => {
    if (!coverageOpen || !activeCoverageDoc || !overview) {
      return new Map<number, LearnPageCoverageItem>();
    }
    return computeLearnDocCoverage({
      docId: activeCoverageDoc.id,
      totalPages: activeCoverageDoc.totalPages,
      overview,
      stepsByLessonId: effectiveStepsByLessonId,
    });
  }, [coverageOpen, activeCoverageDoc, overview, effectiveStepsByLessonId]);

  const coverageStats = useMemo(() => {
    const total = activeCoverageDoc?.totalPages ?? 0;
    const covered = learnCoverageByPage.size;
    const pct = total > 0 ? Math.round((covered / total) * 100) : 0;
    return { covered, total, pct };
  }, [activeCoverageDoc, learnCoverageByPage]);

  const courseStats = useMemo(() => {
    if (!overview) return null;
    const allLessons = overview.modules.flatMap((m) => m.lessons);
    const completedLessons = overview.completedLessons;
    const totalLessons = overview.totalLessons;
    const lessonPct =
      totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;
    const totalCheckCards = allLessons.reduce((acc, l) => acc + (l.cardCount ?? 0), 0);
    const totalTeachSteps = allLessons.reduce(
      (acc, l) => acc + Math.max(0, (l.stepCount ?? 0) - (l.cardCount ?? 0)),
      0,
    );
    const remainingMinutes = allLessons
      .filter((l) => l.status !== "completed")
      .reduce((acc, l) => acc + (l.estimatedMinutes ?? 5), 0);
    return {
      completedLessons,
      totalLessons,
      lessonPct,
      totalCheckCards,
      totalTeachSteps,
      remainingMinutes,
    };
  }, [overview]);

  const handleSelectCoveragePage = useCallback(
    async (docId: string, pageNumber: number, cov?: LearnPageCoverageItem) => {
      if (cov && cov.lessons.length > 0) {
        const targetLesson = cov.lessons[0];
        if (targetLesson.status === "locked") {
          await unlockCurriculumLesson(targetLesson.id, false);
          await openLessonSheet({ ...targetLesson, status: "available" });
        } else if (activeLesson?.id !== targetLesson.id) {
          await openLessonSheet(targetLesson);
        }
      }
      setActiveSlidePage({ docId, pageNumber });
    },
    [activeLesson?.id, openLessonSheet],
  );
  const hasOutlineOnlyLessons = allLessonsFlat.some((l) => l.generationStatus === "outline_only");
  const nextUnlockedLesson =
    completionResult?.unlockedLessonId
      ? allLessonsFlat.find((l) => l.id === completionResult.unlockedLessonId) ?? null
      : null;

  const filteredModules = useMemo(() => {
    if (!overview) return [];
    const q = tocSearch.trim().toLowerCase();
    if (!q) return overview.modules;
    return overview.modules
      .map((m) => {
        const modMatch = m.title.toLowerCase().includes(q);
        const lessons = modMatch
          ? m.lessons
          : m.lessons.filter(
              (l) =>
                l.title.toLowerCase().includes(q) || l.subtitle.toLowerCase().includes(q),
            );
        return { ...m, lessons };
      })
      .filter((m) => m.lessons.length > 0);
  }, [overview, tocSearch]);

  const selectedWizardCourse = useMemo(
    () => courses.find((c) => c.id === wizardTargetCourseId) ?? null,
    [courses, wizardTargetCourseId],
  );

  const wizardDocsFiltered = useMemo(() => {
    const q = wizardDocSearch.trim().toLowerCase();
    const scoped =
      wizardCourseMode === "existing" && selectedWizardCourse
        ? allDocuments.filter(
            (doc) =>
              doc.courseId === selectedWizardCourse.id ||
              (selectedWizardCourse.reviewDeckId &&
                doc.deckId === selectedWizardCourse.reviewDeckId) ||
              (selectedWizardCourse.learnDeckId &&
                doc.deckId === selectedWizardCourse.learnDeckId),
          )
        : allDocuments;
    if (!q) return scoped;
    return scoped.filter((d) => d.filename.toLowerCase().includes(q));
  }, [allDocuments, wizardCourseMode, selectedWizardCourse, wizardDocSearch]);

  return (
    <div className="space-y-5">
      {/* Top Page Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("nav.learn")}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            {hasCourses && overview
              ? t("learn.courseInfoStats", {
                  done: overview.completedLessons,
                  total: overview.totalLessons,
                  unlocked: overview.unlockedCards,
                })
              : t("learn.guideHeading")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {coursesWithLearnDeck.length > 0 && (
            <select
              data-tour="learn-course-select"
              value={activeCourse?.id ?? ""}
              onChange={(e) => {
                const chosen = coursesWithLearnDeck.find((c) => c.id === e.target.value);
                setWizardOpen(false);
                if (chosen) {
                  onSelectDeck(chosen.learnDeckId || chosen.id);
                }
              }}
              className="h-8 max-w-[260px] rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
            >
              {coursesWithLearnDeck.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {t("learn.learnDeckSuffix")} ({c.completedLessonCount}/{c.lessonCount})
                </option>
              ))}
            </select>
          )}

          {activeCourse && activeCourse.reviewCardCount > 0 && (
            <span
              className="inline-flex h-8 items-center rounded-full border px-2.5 text-[11px] whitespace-nowrap"
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text-secondary)",
              }}
            >
              {t("learn.siblingReviewBadge", { count: activeCourse.reviewCardCount })}
            </span>
          )}

          {activeCourse?.learnDeckId && (
            <button
              type="button"
              onClick={() => setResetProgressModalOpen(true)}
              className="ps-btn-secondary flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium"
              title={t("learn.resetProgress.button")}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t("learn.resetProgress.button")}</span>
            </button>
          )}

          {activeCourse && (
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteWholeDeck(false);
                setDeleteCourseModalOpen(true);
              }}
              className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition hover:opacity-90"
              style={{
                borderColor: "color-mix(in srgb, var(--ps-negative) 45%, transparent)",
                backgroundColor: "var(--ps-negative-soft)",
                color: "var(--ps-negative)",
              }}
              title={t("learn.deleteCourse.button")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t("learn.deleteCourse.button")}</span>
            </button>
          )}

          <button
            type="button"
            data-tour="learn-new-course"
            onClick={() => openWizard(hasCourses ? "append" : "create")}
            className="ps-btn-primary flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{hasCourses ? t("learn.appendChapterBtn") : t("learn.newCourseBtn")}</span>
          </button>

          {hasCourses && activeLearnDeckId && (
            <button
              type="button"
              onClick={() => onOpenOverlayLearn(activeLearnDeckId)}
              className="ps-btn-secondary flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium"
            >
              <Play className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>{t("learn.openInOverlay")}</span>
            </button>
          )}

          {hasCourses && activeCourse && overview && availableDocs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!coverageOpen && wizardOpen) setWizardOpen(false);
                setCoverageOpen((v) => !v);
              }}
              aria-expanded={coverageOpen}
              className={`ps-btn-secondary flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium ${
                coverageOpen ? "ring-1 ring-[var(--ps-accent)]" : ""
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>{t("learn.coverage.toggleBtn")}</span>
            </button>
          )}

          <HelpTip
            maxWidth={560}
            placement="bottom"
            title={t("learn.guideHeading")}
            triggerLabel={t("learn.guideToggle")}
            ariaLabel={t("learn.guideToggle")}
            data-tour="learn-guide-card"
          >
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div
                  className="rounded-lg border p-3"
                  style={{
                    borderColor: "color-mix(in srgb, var(--ps-accent) 40%, transparent)",
                    backgroundColor: "var(--ps-accent-soft)",
                  }}
                >
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("learn.guideLearnTitle")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                    {t("learn.guideLearnDesc")}
                  </p>
                </div>
                <div
                  className="rounded-lg border p-3"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-raised)",
                  }}
                >
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("learn.guideReviewTitle")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                    {t("learn.guideReviewDesc")}
                  </p>
                </div>
              </div>
              <div className="text-[11px] text-[var(--ps-text-muted)]">
                {t("learn.guideFlowSummary")}
              </div>
            </div>
          </HelpTip>
        </div>
      </header>

      {busyMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-accent-soft)] px-4 py-2.5 text-xs">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-accent)]" />
          <span>{busyMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-negative-soft)] px-4 py-2.5 text-xs text-[var(--ps-negative)]">
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs"
          style={{
            borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
            backgroundColor: "var(--ps-positive-soft)",
            color: "var(--ps-positive)",
          }}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="rounded p-0.5 opacity-80 transition hover:opacity-100"
            aria-label={t("learn.cancel")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 3-Step Guided Wizard (New Course or Append Chapters) */}
      {(wizardOpen || !hasCourses) && !isBlockingOverviewLoad ? (
        <section data-tour="learn-ai-hint" className="ps-surface-card space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-hairline)] pb-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {([1, 2, 3] as const).map((stepNum) => (
                <button
                  key={stepNum}
                  type="button"
                  disabled={stepNum === 3 && !draftModules}
                  onClick={() => setWizardStep(stepNum)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    wizardStep === stepNum
                      ? "bg-[var(--ps-accent)] text-[var(--ps-accent-ink)]"
                      : "bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] disabled:opacity-40"
                  }`}
                >
                  {t(`learn.wizardStep${stepNum}Title`)}
                </button>
              ))}
              <HelpTip title={t("helpTip.learnAiTitle")} placement="bottom">
                {t("helpTip.learnAiBody")}
              </HelpTip>
            </div>
            {hasCourses && (
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                className="ps-btn-secondary h-7 rounded-md px-2.5 text-xs"
              >
                {t("learn.cancel")}
              </button>
            )}
          </div>

          {wizardStep === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={courses.length === 0}
                  onClick={() => {
                    setWizardCourseMode("existing");
                    if (!wizardTargetCourseId && courses[0]) {
                      setWizardTargetCourseId(courses[0].id);
                    }
                  }}
                  className="rounded-xl border p-4 text-left transition disabled:opacity-40"
                  style={
                    wizardCourseMode === "existing"
                      ? {
                          borderColor: "var(--ps-accent)",
                          backgroundColor: "var(--ps-accent-soft)",
                        }
                      : {
                          borderColor: "var(--ps-hairline)",
                          backgroundColor: "var(--ps-raised)",
                        }
                  }
                >
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    📚 {t("learn.wizardSelectCourse")}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setWizardCourseMode("new")}
                  className="rounded-xl border p-4 text-left transition"
                  style={
                    wizardCourseMode === "new"
                      ? {
                          borderColor: "var(--ps-accent)",
                          backgroundColor: "var(--ps-accent-soft)",
                        }
                      : {
                          borderColor: "var(--ps-hairline)",
                          backgroundColor: "var(--ps-raised)",
                        }
                  }
                >
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    ✨ {t("learn.wizardCreateCourse")}
                  </div>
                </button>
              </div>

              {wizardCourseMode === "new" ? (
                <input
                  value={wizardNewCourseName}
                  onChange={(e) => setWizardNewCourseName(e.target.value)}
                  placeholder={t("learn.wizardNewCoursePlaceholder")}
                  className="h-9 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              ) : (
                <div className="space-y-2">
                  <select
                    value={wizardTargetCourseId}
                    onChange={(e) => setWizardTargetCourseId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {t("learn.wizardCourseOption", {
                          name: c.name,
                          docs: c.documentCount,
                          cards: c.reviewCardCount,
                        })}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {t("learn.wizardAppendHint")}
                  </p>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
                  className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium"
                >
                  <span>{t("learn.wizardNext")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setWizardSourceType("slides")}
                  className="rounded-xl border p-3.5 text-left transition"
                  style={
                    wizardSourceType === "slides"
                      ? {
                          borderColor: "var(--ps-accent)",
                          backgroundColor: "var(--ps-accent-soft)",
                        }
                      : {
                          borderColor: "var(--ps-hairline)",
                          backgroundColor: "var(--ps-raised)",
                        }
                  }
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
                    <FileText className="h-4 w-4 text-[var(--ps-info)]" />
                    <span>{t("learn.wizardSourceSlides")}</span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setWizardSourceType("topic")}
                  className="rounded-xl border p-3.5 text-left transition"
                  style={
                    wizardSourceType === "topic"
                      ? {
                          borderColor: "var(--ps-accent)",
                          backgroundColor: "var(--ps-accent-soft)",
                        }
                      : {
                          borderColor: "var(--ps-hairline)",
                          backgroundColor: "var(--ps-raised)",
                        }
                  }
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
                    <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>{t("learn.wizardSourceTopic")}</span>
                  </div>
                </button>
              </div>

              {/* Learning Track selector shared by both sources */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-1">
                  {(["intuition", "engineering", "math_rigor"] as CurriculumTrack[]).map((tr) => (
                    <button
                      key={tr}
                      type="button"
                      onClick={() => setTrack(tr)}
                      className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                        track === tr
                          ? "bg-[var(--ps-card)] font-medium text-[var(--ps-text)] shadow-sm"
                          : "text-[var(--ps-text-secondary)]"
                      }`}
                    >
                      {t(`learn.${tr}`)}
                    </button>
                  ))}
                </div>
                {wizardSourceType === "topic" && (
                  <div className="flex items-center gap-1 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-1">
                    {(["quick", "standard", "deep"] as CurriculumScale[]).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => setScale(sc)}
                        className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                          scale === sc
                            ? "bg-[var(--ps-card)] font-medium text-[var(--ps-text)] shadow-sm"
                            : "text-[var(--ps-text-secondary)]"
                        }`}
                      >
                        {t(`learn.${sc}`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {wizardSourceType === "slides" ? (
                <div className="space-y-3 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[var(--ps-text-secondary)]">
                      {t("learn.selectSlidesHint")}
                    </span>
                    <label className="ps-btn-secondary flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium">
                      <FileUp className="h-3.5 w-3.5" />
                      <span>{t("learn.uploadCourseware")}</span>
                      <input
                        type="file"
                        accept=".pdf,.pptx,.docx,.md,.txt"
                        disabled={Boolean(busyMessage)}
                        onChange={(e) => void handleWizardUploadSlides(e)}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {(wizardDocsFiltered.length > 4 || Boolean(wizardDocSearch)) && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                      <input
                        value={wizardDocSearch}
                        onChange={(e) => setWizardDocSearch(e.target.value)}
                        placeholder={t("learn.searchCourseware")}
                        className="h-7 w-full rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] pr-3 pl-8 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                      />
                    </div>
                  )}

                  {wizardDocsFiltered.length > 0 ? (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {wizardDocsFiltered.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => void handleBuildWizardOutlineFromDoc(doc)}
                          className="ps-btn-secondary flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs"
                        >
                          <span className="truncate font-medium">{doc.filename}</span>
                          <span className="ml-2 shrink-0 font-mono text-[11px] text-[var(--ps-accent)]">
                            {doc.totalPages}p · {t("learn.wizardBuildOutline")} →
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="py-4 text-center text-xs text-[var(--ps-text-muted)]">
                      {t("learn.noCoursewareInCourse")}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-4">
                  <input
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleBuildWizardOutlineFromTopic();
                    }}
                    placeholder={t("learn.topicPlaceholder")}
                    className="h-9 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={Boolean(busyMessage) || !topicInput.trim()}
                      onClick={() => void handleBuildWizardOutlineFromTopic()}
                      className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium disabled:opacity-40"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>{t("learn.wizardBuildOutline")}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex justify-start">
                <button
                  type="button"
                  onClick={() => setWizardStep(1)}
                  className="ps-btn-secondary h-8 rounded-lg px-3 text-xs"
                >
                  {t("learn.wizardPrev")}
                </button>
              </div>
            </div>
          )}

          {wizardStep === 3 && draftModules && (
            <div className="space-y-4">
              <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                {draftModules.map((mod, mIdx) => (
                  <div
                    key={mIdx}
                    className="space-y-2 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-4"
                  >
                    <input
                      value={mod.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftModules((prev) =>
                          prev
                            ? prev.map((m, i) => (i === mIdx ? { ...m, title: val } : m))
                            : prev,
                        );
                      }}
                      className="w-full bg-transparent text-sm font-semibold text-[var(--ps-text)] focus-visible:outline-none"
                    />
                    <div className="space-y-1.5">
                      {mod.lessons.map((les, lIdx) => (
                        <div
                          key={lIdx}
                          className="flex items-center gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] px-3 py-1.5"
                        >
                          <span className="font-mono text-[11px] text-[var(--ps-text-muted)]">
                            {les.lessonKind === "module_synthesis" ? "🌐" : `${lIdx + 1}.`}
                          </span>
                          <input
                            value={les.title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftModules((prev) =>
                                prev
                                  ? prev.map((m, mi) =>
                                      mi === mIdx
                                        ? {
                                            ...m,
                                            lessons: m.lessons.map((l, li) =>
                                              li === lIdx ? { ...l, title: val } : l,
                                            ),
                                          }
                                        : m,
                                    )
                                  : prev,
                              );
                            }}
                            className="flex-1 bg-transparent text-xs text-[var(--ps-text)] focus-visible:outline-none"
                          />
                          {mod.lessons.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraftModules((prev) =>
                                  prev
                                    ? prev.map((m, mi) =>
                                        mi === mIdx
                                          ? {
                                              ...m,
                                              lessons: m.lessons.filter((_, li) => li !== lIdx),
                                            }
                                          : m,
                                      )
                                    : prev,
                                )
                              }
                              className="text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setDraftModules((prev) =>
                            prev
                              ? prev.map((m, mi) =>
                                  mi === mIdx
                                    ? {
                                        ...m,
                                        lessons: [
                                          ...m.lessons,
                                          {
                                            title: t("learn.addLesson"),
                                            lessonKind: "standard",
                                            estimatedMinutes: 6,
                                          },
                                        ],
                                      }
                                    : m,
                                )
                              : prev,
                          )
                        }
                        className="flex items-center gap-1 text-[11px] text-[var(--ps-accent)] hover:underline"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{t("learn.addLesson")}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
                  className="ps-btn-secondary h-9 rounded-lg px-3.5 text-xs"
                >
                  {t("learn.wizardPrev")}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handleConfirmWizardOutline()}
                  className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>{t("learn.wizardStartReading")}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      ) : isBlockingOverviewLoad ? (
        <div className="py-12 text-center text-xs text-[var(--ps-text-muted)]">
          {t("mainApp.loadingPage")}
        </div>
      ) : overview && overview.totalLessons > 0 ? (
        <div className="space-y-4">
          {hasCourses && activeCourse && overview && !wizardOpen && courseStats && (
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] tabular-nums"
                style={{
                  borderColor: "var(--ps-hairline)",
                  backgroundColor: "var(--ps-card)",
                  color: "var(--ps-text-secondary)",
                }}
              >
                <span>
                  {t("learn.stats.lessons", {
                    completed: courseStats.completedLessons,
                    total: courseStats.totalLessons,
                    pct: courseStats.lessonPct,
                  })}
                </span>
                <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--ps-raised)]">
                  <span
                    className="block h-full rounded-full bg-[var(--ps-accent)] transition-all"
                    style={{ width: `${courseStats.lessonPct}%` }}
                  />
                </span>
              </div>

              <div
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] tabular-nums"
                style={{
                  borderColor: "var(--ps-hairline)",
                  backgroundColor: "var(--ps-card)",
                  color: "var(--ps-text-secondary)",
                }}
              >
                <BookOpen className="h-3 w-3 text-[var(--ps-accent)]" />
                <span>
                  {t("learn.stats.content", {
                    teach: courseStats.totalTeachSteps,
                    checks: courseStats.totalCheckCards,
                  })}
                </span>
              </div>

              {courseStats.remainingMinutes > 0 ? (
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] tabular-nums"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-card)",
                    color: "var(--ps-text-secondary)",
                  }}
                >
                  <Clock className="h-3 w-3 text-[var(--ps-text-muted)]" />
                  <span>
                    {t("learn.stats.remainingMin", {
                      minutes: courseStats.remainingMinutes,
                    })}
                  </span>
                </div>
              ) : courseStats.totalLessons > 0 ? (
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums"
                  style={{
                    borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
                    backgroundColor: "var(--ps-positive-soft)",
                    color: "var(--ps-positive)",
                  }}
                >
                  <span>{t("learn.stats.allDone")}</span>
                </div>
              ) : null}

              {availableDocs.length > 0 &&
                coverageStats.total > 0 &&
                coverageOpen &&
                !coverageLoading && (
                  <div
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] tabular-nums"
                    style={{
                      borderColor: "var(--ps-hairline)",
                      backgroundColor: "var(--ps-card)",
                      color: "var(--ps-text-secondary)",
                    }}
                  >
                    <LayoutGrid className="h-3 w-3 text-[var(--ps-positive)]" />
                    <span>
                      {t("learn.coverage.ratio", {
                        covered: coverageStats.covered,
                        total: coverageStats.total,
                        pct: coverageStats.pct,
                      })}
                    </span>
                  </div>
                )}
            </div>
          )}

          {coverageOpen && activeCourse && availableDocs.length > 0 && (
            <section className="ps-surface-card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text)]">
                    <LayoutGrid className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>{t("learn.coverage.title")}</span>
                  </div>
                  {activeCoverageDoc && (
                    <span
                      className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums"
                      style={{
                        borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
                        backgroundColor: "var(--ps-positive-soft)",
                        color: "var(--ps-positive)",
                      }}
                    >
                      {t("learn.coverage.ratio", {
                        covered: coverageStats.covered,
                        total: coverageStats.total,
                        pct: coverageStats.pct,
                      })}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2.5 text-[11px] text-[var(--ps-text-secondary)]">
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/60" />
                      {t("learn.coverage.legendCovered")}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)]" />
                      {t("learn.coverage.legendUncovered")}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigateTab("audit")}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--ps-accent)] transition hover:bg-[var(--ps-accent-soft)]"
                  >
                    <span>{t("learn.coverage.openAuditBtn")}</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setCoverageOpen(false)}
                    className="rounded-md p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
                    aria-label={t("learn.cancel")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {availableDocs.map((doc) => {
                    const isSelected = activeCoverageDoc?.id === doc.id;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => setCoverageDocId(doc.id)}
                        title={doc.filename}
                        className={`flex max-w-[240px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                          isSelected
                            ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] font-medium text-[var(--ps-text)]"
                            : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)]"
                        }`}
                      >
                        <FileText className="h-3 w-3 shrink-0 text-[var(--ps-info)]" />
                        <span className="truncate">{doc.filename}</span>
                        <span className="shrink-0 font-mono text-[10px] opacity-75">
                          {doc.totalPages}p
                        </span>
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] text-[var(--ps-text-muted)]">
                  {t("learn.coverage.independentNote")}
                </span>
              </div>

              {coverageLoading && Object.keys(allLessonStepsById).length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--ps-text-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-accent)]" />
                  <span>{t("learn.coverage.loading")}</span>
                </div>
              ) : !activeCoverageDoc || activeCoverageDoc.totalPages <= 0 ? (
                <div className="py-4 text-center text-xs text-[var(--ps-text-muted)]">
                  {t("learn.coverage.noDocs")}
                </div>
              ) : (
                <div className="grid grid-cols-10 gap-1.5 sm:grid-cols-14">
                  {Array.from(
                    { length: activeCoverageDoc.totalPages },
                    (_, idx) => idx + 1,
                  ).map((pageNum) => {
                    const cov = learnCoverageByPage.get(pageNum);
                    const isCovered = Boolean(cov && cov.totalCount > 0);
                    const isSelectedSlide =
                      activeSlidePage?.docId === activeCoverageDoc.id &&
                      activeSlidePage?.pageNumber === pageNum;
                    const tooltip =
                      isCovered && cov
                        ? `P.${pageNum} · ${cov.lessons.map((l) => l.title).join(" / ")} (${t(
                            "learn.coverage.cellCounts",
                            {
                              teach: cov.teachSteps.length,
                              check: cov.checkSteps.length,
                            },
                          )})`
                        : `P.${pageNum}`;
                    return (
                      <button
                        key={pageNum}
                        type="button"
                        title={tooltip}
                        onClick={() =>
                          void handleSelectCoveragePage(activeCoverageDoc.id, pageNum, cov)
                        }
                        className={`flex flex-col items-center justify-center rounded-md border py-1 text-[11px] tabular-nums transition ${
                          isCovered
                            ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                            : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-muted)] hover:border-[var(--ps-hairline-strong)] hover:text-[var(--ps-text-secondary)]"
                        } ${isSelectedSlide ? "ring-2 ring-[var(--ps-accent)]" : ""}`}
                      >
                        <span className="font-mono text-[10.5px]">P.{pageNum}</span>
                        <span className="max-w-full truncate px-0.5 text-[9px] opacity-85">
                          {isCovered && cov
                            ? t("learn.coverage.cellCounts", {
                                teach: cov.teachSteps.length,
                                check: cov.checkSteps.length,
                              })
                            : "—"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Dual-Pane Workspace: Left Course Outline + Right Interactive Lecture Sheet */}
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          {/* Left Course TOC Rail */}
          <aside data-tour="learn-toc" className="ps-surface-card w-full shrink-0 space-y-3 p-4 lg:sticky lg:top-6 lg:w-[280px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text)]">
                <GraduationCap className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>{t("learn.tocTitle")}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const allCollapsed = overview.modules.every((m) => collapsedModules[m.id]);
                  const next: Record<string, boolean> = {};
                  for (const m of overview.modules) next[m.id] = !allCollapsed;
                  setCollapsedModules(next);
                }}
                className="text-[11px] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                {overview.modules.every((m) => collapsedModules[m.id])
                  ? t("learn.expandAll")
                  : t("learn.collapseAll")}
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <input
                value={tocSearch}
                onChange={(e) => setTocSearch(e.target.value)}
                placeholder={t("learn.searchLessonsPlaceholder")}
                className="h-7 w-full rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] pr-2.5 pl-8 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
              />
            </div>

            <div className="max-h-[58vh] space-y-2.5 overflow-y-auto pr-1">
              {filteredModules.length === 0 ? (
                <div className="py-4 text-center text-xs text-[var(--ps-text-muted)]">
                  {t("learn.emptyLessonsSearch")}
                </div>
              ) : (
                filteredModules.map((mod, mIdx) => {
                  const isCollapsed =
                    Boolean(collapsedModules[mod.id]) && !tocSearch.trim();
                  const modTeach = mod.lessons.reduce(
                    (s, l) => s + Math.max(0, (l.stepCount ?? 0) - (l.cardCount ?? 0)),
                    0,
                  );
                  const modChecks = mod.lessons.reduce(
                    (s, l) => s + (l.cardCount ?? 0),
                    0,
                  );
                  return (
                    <div
                      key={mod.id}
                      className="rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)]/60"
                    >
                      <div className="flex items-center justify-between gap-1 px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedModules((prev) => ({
                              ...prev,
                              [mod.id]: !prev[mod.id],
                            }))
                          }
                          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                          ) : (
                            <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-[var(--ps-text)]">
                              {mIdx + 1}. {mod.title}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] tabular-nums text-[var(--ps-text-muted)]">
                              {t("learn.stats.moduleMini", {
                                lessons: mod.lessons.length,
                                teach: modTeach,
                                checks: modChecks,
                              })}
                            </div>
                          </div>
                        </button>
                        {confirmDeleteModId === mod.id ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeleteModule(mod.id)}
                              className="rounded bg-[var(--ps-negative)] px-1.5 py-0.5 text-[10px] text-white"
                            >
                              {t("common.delete")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteModId(null)}
                              className="rounded px-1 py-0.5 text-[10px] text-[var(--ps-text-muted)]"
                            >
                              {t("learn.cancel")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteModId(mod.id)}
                            className="shrink-0 rounded p-0.5 text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                            title={t("learn.deleteModuleBtn")}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      {!isCollapsed && (
                        <div className="space-y-1 border-t border-[var(--ps-hairline)] p-1.5">
                          {mod.lessons.map((les) => {
                            const isCurrent = activeLesson?.id === les.id;
                            const isDone = les.status === "completed";
                            const isLocked = les.status === "locked";
                            return (
                              <button
                                key={les.id}
                                type="button"
                                disabled={Boolean(busyMessage)}
                                onClick={() => {
                                  if (isLocked) {
                                    void unlockCurriculumLesson(les.id, false).then(() =>
                                      openLessonSheet({ ...les, status: "available" }),
                                    );
                                  } else {
                                    void openLessonSheet(les);
                                  }
                                }}
                                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition"
                                style={
                                  isCurrent
                                    ? {
                                        backgroundColor: "var(--ps-accent-soft)",
                                        color: "var(--ps-text)",
                                        fontWeight: 600,
                                      }
                                    : { color: "var(--ps-text-secondary)" }
                                }
                              >
                                <span className="mt-0.5 shrink-0">
                                  {isDone ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ps-positive)]" />
                                  ) : isLocked ? (
                                    <Lock className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                                  ) : (
                                    <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                                  )}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">
                                    {les.lessonKind === "module_synthesis" ? "🌐 " : ""}
                                    {les.title}
                                  </span>
                                  <span className="text-[10px] text-[var(--ps-text-muted)]">
                                    {t("learn.estimatedMinShort", { min: les.estimatedMinutes })}
                                    {les.pageStart != null ? ` · P.${les.pageStart}` : ""}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom TOC Utilities */}
            {(prefetchingLessonId || hasOutlineOnlyLessons) && (
              <div className="space-y-1.5 border-t border-[var(--ps-hairline)] pt-2.5">
                {prefetchingLessonId && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--ps-info)]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{t("learn.prefetching")}</span>
                  </div>
                )}
                {hasOutlineOnlyLessons && (
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleGenerateAllOffline()}
                    className="ps-btn-secondary flex h-7 w-full items-center justify-center gap-1.5 rounded-md text-[11px]"
                  >
                    <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                    <span>{t("learn.generateAllOffline")}</span>
                  </button>
                )}
              </div>
            )}
          </aside>

          {/* Right Coherent Interactive Lecture Sheet */}
          <div data-reading data-tour="learn-lecture" className="min-w-0 flex-1 space-y-5">
            {activeLesson ? (
              <>
                {/* Lesson Sheet Header */}
                <section className="ps-surface-card space-y-3 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-accent)]">
                          {activeLesson.lessonKind === "module_synthesis"
                            ? `🌐 ${t("learn.module_synthesis")}`
                            : t("learn.lectureSectionsHeading")}
                        </span>
                        <span className="ps-kbd">{t(`learn.${activeLesson.status}`)}</span>
                        {activeLesson.pageStart != null && (
                          <span className="font-mono text-[11px] text-[var(--ps-text-muted)]">
                            P.{activeLesson.pageStart}
                            {activeLesson.pageEnd && activeLesson.pageEnd !== activeLesson.pageStart
                              ? `–${activeLesson.pageEnd}`
                              : ""}
                          </span>
                        )}
                      </div>
                      <h2 className="text-lg font-semibold text-[var(--ps-text)]">
                        {activeLesson.title}
                      </h2>
                      {activeLesson.subtitle && (
                        <p className="text-xs text-[var(--ps-text-secondary)]">
                          {activeLesson.subtitle}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {teachSteps.length === 0 && checkSteps.length > 0 && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => void handleSynthesizeIntroForLesson()}
                          className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>{t("learn.synthesizeIntroBtn")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setRescueOpen((v) => !v)}
                        className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs"
                      >
                        <HelpCircle className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        <span>
                          {t("learn.rescueSimpler")} / {t("learn.rescuePrereq")}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>

                {/* Inline Rescue Capsule Drawer */}
                {rescueOpen && (
                  <section className="ps-surface-card space-y-3 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--ps-text)]">
                        {t("learn.rescueTitle")}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={rescueLoading}
                          onClick={() => void handleTriggerRescue("simpler")}
                          className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
                        >
                          {t("learn.rescueSimpler")}
                        </button>
                        <button
                          type="button"
                          disabled={rescueLoading}
                          onClick={() => void handleTriggerRescue("prerequisite")}
                          className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
                        >
                          {t("learn.rescuePrereq")}
                        </button>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <input
                        value={rescueCustomText}
                        onChange={(e) => setRescueCustomText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && rescueCustomText.trim()) {
                            void handleTriggerRescue("custom");
                          }
                        }}
                        placeholder={t("learn.rescueCustomPlaceholder")}
                        className="h-8 flex-1 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                      />
                      <button
                        type="button"
                        disabled={rescueLoading || !rescueCustomText.trim()}
                        onClick={() => void handleTriggerRescue("custom")}
                        className="ps-btn-primary h-8 rounded-lg px-3 text-xs disabled:opacity-40"
                      >
                        {rescueLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          t("learn.aiAskBtn")
                        )}
                      </button>
                    </div>

                    {rescuePreview && (
                      <div className="space-y-2.5 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-raised)] p-4 text-xs">
                        <div className="font-semibold text-[var(--ps-accent)]">
                          🛟 {stripStepPrefix(rescuePreview.title || "")}
                        </div>
                        {rescuePreview.analogy && (
                          <div className="text-[var(--ps-text-secondary)]">
                            <RichText text={stripStepPrefix(rescuePreview.analogy)} revealCloze />
                          </div>
                        )}
                        {rescuePreview.bodyMarkdown && (
                          <div className="whitespace-pre-line text-[var(--ps-text)]">
                            <RichText text={stripStepPrefix(rescuePreview.bodyMarkdown)} revealCloze />
                          </div>
                        )}
                        {rescuePreview.workedExample && (
                          <div className="rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-2.5 text-[var(--ps-text-secondary)]">
                            <RichText text={stripStepPrefix(rescuePreview.workedExample)} revealCloze />
                          </div>
                        )}
                        {rescuePreview.keyTakeaway && (
                          <div className="font-medium text-[var(--ps-text)]">
                            🔑 <RichText text={stripStepPrefix(rescuePreview.keyTakeaway)} revealCloze />
                          </div>
                        )}

                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            disabled={rescuePinnedNotice}
                            onClick={() => void handlePinRescueStep()}
                            className="ps-btn-primary flex h-7 items-center gap-1.5 rounded-md px-3 text-[11px] disabled:opacity-60"
                          >
                            <Pin className="h-3 w-3" />
                            <span>
                              {rescuePinnedNotice
                                ? t("learn.rescuePinned")
                                : t("learn.rescuePinStep")}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* Main Coherent Lecture Body + Optional Slide Side Panel */}
                <div className={`grid gap-4 ${slidePreviewUrl ? "xl:grid-cols-5" : "grid-cols-1"}`}>
                  <div className={`space-y-4 ${slidePreviewUrl ? "xl:col-span-3" : ""}`}>
                    {/* Coherent Teaching Sections */}
                    {teachSteps.map((st, sIdx) => {
                      const isBeat2Open = Boolean(revealedTeachIds[st.id]);
                      const isCoursewareStep = st.groundingMode === "courseware_grounded";
                      const pickedMicro = microPickedByStep[st.id] ?? null;
                      const workedOpen = Boolean(workedExpandedByStep[st.id]);

                      return (
                        <article
                          key={st.id}
                          onClick={() => setRescueTargetStep(st)}
                          className="ps-surface-card space-y-3.5 p-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[var(--ps-accent)]">
                                {String(sIdx + 1).padStart(2, "0")}
                              </span>
                              <h3 className="text-sm font-semibold text-[var(--ps-text)]">
                                {stripStepPrefix(st.title || "") || t("learn.lectureSectionsHeading")}
                              </h3>
                              {st.stepType === "rescue_teach" && (
                                <span className="rounded bg-[var(--ps-info-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--ps-info)]">
                                  🛟 {t("learn.stepTypeRescue")}
                                </span>
                              )}
                              {st.documentId && st.pageNumber && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveSlidePage({
                                      docId: st.documentId!,
                                      pageNumber: st.pageNumber!,
                                    })
                                  }
                                  className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-secondary)] hover:border-[var(--ps-accent)]"
                                >
                                  P.{st.pageNumber}
                                </button>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSpeakStep(st)}
                              className="rounded p-1.5 text-[var(--ps-text-muted)] hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
                              title={t("learn.voiceReadStep")}
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Intuition Warm-up & Prediction */}
                          {(st.hook || st.analogy || st.microPrompt) && (
                            <div className="space-y-2.5 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-4">
                              <div className="text-[11px] font-medium text-[var(--ps-accent)]">
                                {t("learn.beat1Badge")}
                              </div>
                              {st.hook && (
                                <div className="text-sm leading-relaxed text-[var(--ps-text)]">
                                  <RichText text={stripStepPrefix(st.hook)} revealCloze />
                                </div>
                              )}
                              {st.analogy && (
                                <div className="text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                                  <RichText text={stripStepPrefix(st.analogy)} revealCloze />
                                </div>
                              )}

                              {st.microPrompt && (
                                <div className="space-y-2 border-t border-[var(--ps-hairline)] pt-2.5">
                                  <div className="text-xs font-medium text-[var(--ps-text)]">
                                    <RichText text={stripStepPrefix(st.microPrompt)} revealCloze />
                                  </div>
                                  {st.microOptions && st.microOptions.length > 0 && (
                                    <div ref={showQuestion("step:"+st.id)} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                      {st.microOptions.map((opt, idx) => {
                                        const picked = pickedMicro === idx;
                                        const isRight = idx === (st.microAnswerIdx ?? 0);
                                        return (
                                          <button
                                            key={idx}
                                            type="button"
                                            onClick={() => {
                                              if(pickedMicro!=null)return;
                                              void practice({...answerVisible("step:"+st.id,"learn",st.microAnswerIdx==null?undefined:isRight),deck:activeLearnDeckId});
                                              setMicroPickedByStep((p) => ({ ...p, [st.id]: idx }));
                                              setRevealedTeachIds((p) => ({ ...p, [st.id]: true }));
                                              if (!st.completed) {
                                                setLessonSteps((prev) =>
                                                  prev.map((item) =>
                                                    item.id === st.id
                                                      ? { ...item, completed: true }
                                                      : item,
                                                  ),
                                                );
                                                void completeCurriculumStep(st.id);
                                              }
                                            }}
                                            className="rounded-lg border px-3 py-2 text-left text-xs transition"
                                            style={
                                              !isBeat2Open
                                                ? {
                                                    borderColor: "var(--ps-hairline-strong)",
                                                    backgroundColor: "var(--ps-card)",
                                                  }
                                                : isRight
                                                  ? {
                                                      borderColor: "var(--ps-positive)",
                                                      backgroundColor: "var(--ps-positive-soft)",
                                                    }
                                                  : picked
                                                    ? {
                                                        borderColor: "var(--ps-warning)",
                                                        backgroundColor: "var(--ps-warning-soft)",
                                                      }
                                                    : {
                                                        borderColor: "var(--ps-hairline)",
                                                        opacity: 0.6,
                                                      }
                                            }
                                          >
                                            <span className="mr-1.5 font-mono opacity-70">
                                              {idx + 1}.
                                            </span>
                                            <RichText text={opt} revealCloze />
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Beat 2: Core Lecture Body */}
                          {!isBeat2Open && (st.hook || st.analogy || st.microPrompt) ? (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  setRevealedTeachIds((p) => ({ ...p, [st.id]: true }));
                                  if (!st.completed) {
                                    setLessonSteps((prev) =>
                                      prev.map((item) =>
                                        item.id === st.id ? { ...item, completed: true } : item,
                                      ),
                                    );
                                    void completeCurriculumStep(st.id);
                                  }
                                }}
                                className="ps-btn-primary h-8 rounded-lg px-3.5 text-xs font-medium"
                              >
                                {t("learn.revealInsight")}
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {st.microBridge && (
                                <div className="rounded-lg bg-[var(--ps-positive-soft)] px-3 py-2 text-xs text-[var(--ps-text)]">
                                  <RichText text={stripStepPrefix(st.microBridge)} revealCloze />
                                </div>
                              )}
                              {st.bodyMarkdown && (
                                <div className="space-y-1.5 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
                                  <div className="text-[11px] font-semibold text-[var(--ps-accent)]">
                                    {isCoursewareStep
                                      ? `${t("learn.beat2BadgeCourseware")}${st.pageNumber ? ` [P.${st.pageNumber}]` : ""}`
                                      : t("learn.beat2BadgeTopic")}
                                  </div>
                                  <div className="whitespace-pre-line text-sm leading-relaxed text-[var(--ps-text)]">
                                    <RichText text={stripStepPrefix(st.bodyMarkdown)} revealCloze />
                                  </div>
                                </div>
                              )}
                              {st.workedExample && (
                                <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWorkedExpandedByStep((p) => ({
                                        ...p,
                                        [st.id]: !p[st.id],
                                      }))
                                    }
                                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-[var(--ps-text)]"
                                  >
                                    <span>🧪 {t("learn.workedExampleLabel")}</span>
                                    {workedOpen ? (
                                      <ChevronUp className="h-3.5 w-3.5" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                  {workedOpen && (
                                    <div className="border-t border-[var(--ps-hairline)] px-4 py-3 whitespace-pre-line text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                                      <RichText text={stripStepPrefix(st.workedExample)} revealCloze />
                                    </div>
                                  )}
                                </div>
                              )}
                              {st.keyTakeaway && (
                                <div className="flex items-start gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)] px-4 py-3 text-xs text-[var(--ps-text)]">
                                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                                  <div className="leading-relaxed">
                                    <RichText text={stripStepPrefix(st.keyTakeaway)} revealCloze />
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}

                    {/* Section 2: End-of-Lesson Check / Graduation */}
                    {completionResult ? (
                      <section className="ps-surface-card space-y-4 p-6 text-center">
                        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]">
                          <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <div className="space-y-1">
                          <h3 className="text-base font-semibold text-[var(--ps-text)]">
                            {t("learn.lessonCompleteTitle")}
                          </h3>
                          <p className="text-xs text-[var(--ps-text-secondary)]">
                            {t("learn.graduatedSummary")} ·{" "}
                            <strong className="text-[var(--ps-positive)]">
                              +{completionResult.graduatedCount}
                            </strong>
                          </p>
                          {completionResult.retiredCount > 0 && (
                            <p className="text-xs text-[var(--ps-text-muted)]">
                              {t("learn.retiredC1Summary")} ({completionResult.retiredCount})
                            </p>
                          )}
                        </div>
                        {nextUnlockedLesson && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => void openLessonSheet(nextUnlockedLesson)}
                              className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium"
                            >
                              <span>
                                {t("learn.enterNextLesson")}: {nextUnlockedLesson.title}
                              </span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </section>
                    ) : (
                      <section data-tour="learn-check" className="ps-surface-card space-y-4 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-hairline)] pb-3">
                          <div>
                            <h3 className="text-sm font-semibold text-[var(--ps-text)]">
                              ✓ {t("learn.quizSectionHeading")}
                            </h3>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              {t("learn.quizSectionHint")}
                            </p>
                          </div>
                          {checkQueueIds.length > 0 && (
                            <span className="font-mono text-xs tabular-nums text-[var(--ps-text-muted)]">
                              {Math.min(checkIdx + 1, checkQueueIds.length)} / {checkQueueIds.length}
                            </span>
                          )}
                        </div>

                        {currentCheckStep?.card ? (
                          <div ref={showQuestion(currentCheckStep.card.id+":"+checkIdx)} className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-[var(--ps-info-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-info)]">
                                  {currentCheckStep.stepType === "boss_card"
                                    ? `🏆 ${t("learn.stepTypeBoss")}`
                                    : `✓ ${t("learn.stepTypeCheck")}`}
                                </span>
                                <span className="ps-kbd">
                                  {t(`learn.${currentCheckStep.cognitiveTier || "C2"}`, {
                                    defaultValue: currentCheckStep.cognitiveTier || "C2",
                                  })}
                                </span>
                              </div>
                              <div className="inline-flex rounded-md border border-[var(--ps-hairline)] p-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setConfidence("confident")}
                                  className={`rounded px-2 py-0.5 ${
                                    confidence === "confident"
                                      ? "bg-[var(--ps-accent-soft)] font-medium text-[var(--ps-text)]"
                                      : "text-[var(--ps-text-muted)]"
                                  }`}
                                >
                                  {t("overlay.confidenceConfident")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfidence("guess")}
                                  className={`rounded px-2 py-0.5 ${
                                    confidence === "guess"
                                      ? "bg-[var(--ps-warning-soft)] font-medium text-[var(--ps-text)]"
                                      : "text-[var(--ps-text-muted)]"
                                  }`}
                                >
                                  {t("overlay.confidenceGuess")}
                                </button>
                              </div>
                            </div>

                            <div className="text-[14.5px] leading-relaxed text-[var(--ps-text)]">
                              <RichText
                                text={currentCheckStep.card.question}
                                revealCloze={cardRevealed}
                              />
                            </div>

                            {currentCheckStep.card.cardType === "mcq" &&
                              currentCheckStep.card.options && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  {currentCheckStep.card.options.map((opt, idx) => {
                                    const isPicked = selectedMcqIdx === idx;
                                    const isRight =
                                      idx === currentCheckStep.card!.correctOptionIndex;
                                    return (
                                      <button
                                        key={idx}
                                        type="button"
                                        disabled={cardRevealed}
                                        onClick={() => void handleSubmitCheckMcq(idx)}
                                        className="rounded-xl border px-3.5 py-2.5 text-left text-xs transition"
                                        style={
                                          !cardRevealed
                                            ? {
                                                borderColor: "var(--ps-hairline-strong)",
                                                backgroundColor: "var(--ps-raised)",
                                              }
                                            : isRight
                                              ? {
                                                  borderColor: "var(--ps-positive)",
                                                  backgroundColor: "var(--ps-positive-soft)",
                                                }
                                              : isPicked
                                                ? {
                                                    borderColor: "var(--ps-negative)",
                                                    backgroundColor: "var(--ps-negative-soft)",
                                                  }
                                                : {
                                                    borderColor: "var(--ps-hairline)",
                                                    opacity: 0.6,
                                                  }
                                        }
                                      >
                                        <span className="mr-1.5 font-mono opacity-70">
                                          {idx + 1}.
                                        </span>
                                        <RichText text={opt} revealCloze />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                            {currentCheckStep.card.cardType === "cloze" && !cardRevealed && (
                              <button
                                type="button"
                                onClick={() => setCardRevealed(true)}
                                className="ps-btn-primary h-9 rounded-lg px-4 text-xs font-medium"
                              >
                                {t("overlay.revealAnswer")}
                              </button>
                            )}

                            {cardRevealed && (
                              <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-3">
                                {cardWasWrong && (
                                  <div className="rounded-lg bg-[var(--ps-warning-soft)] px-3 py-2 text-xs text-[var(--ps-warning)]">
                                    {t("learn.checkWrongReplay")}
                                  </div>
                                )}
                                {currentCheckStep.card.explanation && (
                                  <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-4 py-3 text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                                    <RichText text={currentCheckStep.card.explanation} revealCloze />
                                  </div>
                                )}

                                {currentCheckStep.card.cardType === "mcq" ? (
                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void advanceCheckQueue(currentCheckStep, cardWasWrong)
                                      }
                                      className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium"
                                    >
                                      <span>{t("learn.nextStep")}</span>
                                      <ArrowRight className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap gap-2">
                                    {(
                                      [
                                        [Rating.Again, "ratings.again"],
                                        [Rating.Hard, "ratings.hard"],
                                        [Rating.Good, "ratings.good"],
                                        [Rating.Easy, "ratings.easy"],
                                      ] as [Grade, string][]
                                    ).map(([grade, key]) => (
                                      <button
                                        key={grade}
                                        type="button"
                                        onClick={() => void handleClozeGrade(grade)}
                                        className="ps-btn-secondary h-8 rounded-lg px-3 text-xs"
                                      >
                                        {t(key)}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => void handleCompleteLessonNow()}
                              className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{t("learn.markLessonDoneBtn")}</span>
                            </button>
                          </div>
                        )}
                      </section>
                    )}
                  </div>

                  {slidePreviewUrl && activeSlidePage && (
                    <aside className="ps-surface-card space-y-2 p-4 lg:sticky lg:top-6 xl:col-span-2">
                      <div className="flex items-center justify-between text-xs font-medium text-[var(--ps-text-secondary)]">
                        <span>
                          📄 {t("learn.slidePreviewLabel", { page: activeSlidePage.pageNumber })}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveSlidePage(null)}
                          className="rounded p-0.5 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <img
                        src={slidePreviewUrl}
                        alt={t("learn.slideAlt", { page: activeSlidePage.pageNumber })}
                        className="w-full rounded-lg border border-[var(--ps-hairline)] object-contain"
                      />
                    </aside>
                  )}
                </div>
              </>
            ) : (
              <div className="ps-surface-card p-10 text-center text-xs text-[var(--ps-text-muted)]">
                {t("learn.tocTitle")}
              </div>
            )}
          </div>
          </div>
        </div>
      ) : null}

      {deleteCourseModalOpen &&
        activeCourse &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
            onClick={() => {
              if (!deletingCourse) {
                setDeleteCourseModalOpen(false);
                setConfirmDeleteWholeDeck(false);
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-course-modal-title"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md space-y-4 rounded-2xl border p-5 shadow-2xl"
              style={{
                backgroundColor: "var(--ps-card)",
                borderColor: "var(--ps-hairline-strong)",
                color: "var(--ps-text)",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: "var(--ps-negative-soft)",
                      color: "var(--ps-negative)",
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </div>
                  <h2
                    id="delete-course-modal-title"
                    className="text-sm font-semibold text-[var(--ps-text)]"
                  >
                    {t("learn.deleteCourse.title", { name: activeCourse.name })}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={deletingCourse}
                  onClick={() => {
                    setDeleteCourseModalOpen(false);
                    setConfirmDeleteWholeDeck(false);
                  }}
                  className="rounded-lg p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)] disabled:opacity-40"
                  aria-label={t("learn.cancel")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Option A: Delete Learn Deck only (preserving Course, Review Deck & PDFs) */}
              <div
                className="space-y-3 rounded-xl border p-3.5"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                <p className="text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                  {t("learn.deleteCourse.courseOnlyDesc")}
                </p>

                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {t("learn.deleteCourse.reviewUnaffectedNote")}
                </p>

                <button
                  type="button"
                  disabled={deletingCourse || !activeCourse.learnDeckId}
                  onClick={() => void handleDeleteCurriculumOnly()}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: "var(--ps-negative)" }}
                >
                  {deletingCourse && !confirmDeleteWholeDeck ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {deletingCourse && !confirmDeleteWholeDeck
                      ? t("learn.deleteCourse.deleting")
                      : t("learn.deleteCourse.confirmCourseOnly")}
                  </span>
                </button>
              </div>

              {/* Option B: Delete entire Course (Learn Deck + Review Deck + slides, two-click confirm) */}
              <div
                className="space-y-2.5 rounded-xl border p-3.5"
                style={{
                  borderColor: "color-mix(in srgb, var(--ps-negative) 30%, transparent)",
                  backgroundColor: "color-mix(in srgb, var(--ps-negative-soft) 55%, transparent)",
                }}
              >
                <p className="text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                  {t("learn.deleteCourse.wholeDeckDesc")}
                </p>
                <button
                  type="button"
                  disabled={deletingCourse}
                  onClick={() => void handleDeleteWholeCourse()}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition hover:opacity-90 disabled:opacity-50"
                  style={{
                    borderColor: "var(--ps-negative)",
                    backgroundColor: confirmDeleteWholeDeck
                      ? "var(--ps-negative-soft)"
                      : "transparent",
                    color: "var(--ps-negative)",
                  }}
                >
                  {deletingCourse && confirmDeleteWholeDeck && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {confirmDeleteWholeDeck
                      ? t("learn.deleteCourse.confirmWholeDeckSecond")
                      : t("learn.deleteCourse.confirmWholeDeckFirst")}
                  </span>
                </button>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={deletingCourse}
                  onClick={() => {
                    setDeleteCourseModalOpen(false);
                    setConfirmDeleteWholeDeck(false);
                  }}
                  className="ps-btn-secondary h-8 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50"
                >
                  {t("learn.cancel")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {resetProgressModalOpen &&
        activeCourse?.learnDeckId &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
            onClick={() => {
              if (!resettingProgress) {
                setResetProgressModalOpen(false);
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="reset-progress-modal-title"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md space-y-4 rounded-2xl border p-5 shadow-2xl"
              style={{
                backgroundColor: "var(--ps-card)",
                borderColor: "var(--ps-hairline-strong)",
                color: "var(--ps-text)",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: "var(--ps-accent-soft)",
                      color: "var(--ps-accent)",
                    }}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </div>
                  <h2
                    id="reset-progress-modal-title"
                    className="text-sm font-semibold text-[var(--ps-text)]"
                  >
                    {t("learn.resetProgress.title", { name: activeCourse.name })}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={resettingProgress}
                  onClick={() => setResetProgressModalOpen(false)}
                  className="rounded-lg p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)] disabled:opacity-40"
                  aria-label={t("learn.resetProgress.cancel")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                className="rounded-xl border p-3.5"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                <p className="text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                  {t("learn.resetProgress.desc")}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={resettingProgress}
                  onClick={() => setResetProgressModalOpen(false)}
                  className="ps-btn-secondary h-8 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50"
                >
                  {t("learn.resetProgress.cancel")}
                </button>
                <button
                  type="button"
                  disabled={resettingProgress}
                  onClick={() => void handleConfirmResetProgress()}
                  className="ps-btn-primary flex h-8 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-50"
                >
                  {resettingProgress ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {resettingProgress
                      ? t("learn.resetProgress.working")
                      : t("learn.resetProgress.confirm")}
                  </span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

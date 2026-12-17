import { useReading } from "../../shared/study/activity";
import {semanticChunks} from "../pipeline/semanticChunker";
import {QualityReview} from "../components/QualityReview";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  FileUp,
  GraduationCap,
  Loader2,
  ScanEye,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { HelpTip } from "../../shared/components/HelpTip";
import { RichText } from "../../shared/components/RichText";
import { importCardsBatch, listCards, subscribeDataChanged } from "../../shared/ipc/db";
import {
  appendMissingKnowledgePoints,
  createDocumentWithPages,
  deleteDocument,
  getAiSettings,
  getDeckExamContext,
  getPageImageDataUrl,
  listDocumentPages,
  listDocuments,
  listKnowledgePoints,
  saveChunkAuditResult,
  saveDeckExamContext,
  setKpImportance,
  toggleKnowledgePointStatus,
  updateKpPriorities,
  type DeckExamContext,
  type DocumentPageRecord,
  type DocumentRecord,
  type KnowledgePointRecord,
  type StudyDepthMode,
} from "../../shared/ipc/documents";
import type {
  CardRecord,
  CurriculumOverview,
  CurriculumStepRecord,
  DeckRecord,
} from "../../shared/types";
import {
  computeLearnDocCoverage,
  type LearnPageCoverageItem,
} from "../../shared/curriculum/learnCoverage";
import {
  runExamEvidenceRanking,
  runIndependentReverseAudit,
  runStage1ChunkAudit,
  runStage2DualCardGeneration,
} from "../pipeline/aiPipeline";
import {
  ensureCourseLearnDeck,
  getCurriculumOverview,
  getLessonSteps,
  saveCurriculumOutline,
  saveLessonGeneratedContent,
} from "../../shared/ipc/curriculum";
import {
  CARD_FORMAT_PRESETS,
  getCardFormatPresetMeta,
  loadManualBridgePrefs,
  saveManualBridgePrefs,
  selectKpsWithinCardBudget,
  type CardGenMode,
  type CardPriorityScope,
  type ManualBridgePrefs,
} from "../../shared/preferences/manualBridgePrefs";
import { parseCoursewareFile } from "../pipeline/coursewareParser";
import {
  runCoursewareCurriculumPlanner,
  runCoursewareLessonGenerator,
} from "../pipeline/curriculumPipeline";

interface AuditPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onRefreshDecks: () => Promise<void>;
  onOpenLearn?: (deckId: string) => void;
}

function stripDocExt(name: string): string {
  return name.trim().toLowerCase().replace(/\.(pdf|pptx)$/i, "");
}

function doesCardMatchDocument(
  card: CardRecord,
  doc: DocumentRecord,
  validDocIds: Set<string>,
): boolean {
  if (card.documentId && validDocIds.has(card.documentId)) {
    return card.documentId === doc.id;
  }
  const docBase = stripDocExt(doc.filename);
  const srcBase = stripDocExt(card.sourceTitle);
  if (!srcBase || !docBase || srcBase === "imported" || srcBase === "manual") {
    return false;
  }
  return srcBase === docBase || docBase.includes(srcBase) || srcBase.includes(docBase);
}

export function AuditPage({
  decks,
  selectedDeckId,
  onRefreshDecks,
  onOpenLearn,
}: AuditPageProps) {
  const { t } = useTranslation();

  const [studyMode, setStudyMode] = useState<"exam" | "learn">("exam");
  const reviewDecks = useMemo(() => decks.filter((d) => d.deckKind !== "learn"), [decks]);
  const [targetDeckId, setTargetDeckId] = useState(selectedDeckId || "starter_deck");
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [points, setPoints] = useState<KnowledgePointRecord[]>([]);
  const [deckCards, setDeckCards] = useState<CardRecord[]>([]);
  const [learnOverview, setLearnOverview] = useState<CurriculumOverview | null>(null);
  const [learnStepsByLesson, setLearnStepsByLesson] = useState<
    Record<string, CurriculumStepRecord[]>
  >({});
  const [selectedPageNum, setSelectedPageNum] = useState<number>(1);
  const [selectedPageImg, setSelectedPageImg] = useState<string | null>(null);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const cancelPipelineRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showExamContext, setShowExamContext] = useState(false);
  const [showFormatPreset, setShowFormatPreset] = useState(false);
  const [bridgePrefs, setBridgePrefs] = useState<ManualBridgePrefs>(() => loadManualBridgePrefs());
  const updateBridgePrefs = (patch: Partial<ManualBridgePrefs>) => {
    const saved = saveManualBridgePrefs({ ...bridgePrefs, ...patch });
    setBridgePrefs(saved);
  };
  const [examContext, setExamContext] = useState<DeckExamContext>({
    deckId: selectedDeckId || "starter_deck",
    teacherNotes: "",
    pastExams: "",
    studyDepth: "full",
  });

  const refreshDocuments = useCallback(async () => {
    const docs = await listDocuments();
    setDocuments(docs);
  }, []);

  // Sync targetDeckId when parent selectedDeckId changes or decks load (resolve sibling learn deck -> review deck)
  useEffect(() => {
    if (selectedDeckId && selectedDeckId !== "all") {
      if (reviewDecks.some((d) => d.id === selectedDeckId)) {
        setTargetDeckId(selectedDeckId);
        return;
      }
      const selectedAny = decks.find((d) => d.id === selectedDeckId);
      if (selectedAny?.courseId) {
        const sibling = reviewDecks.find((d) => d.courseId === selectedAny.courseId);
        if (sibling) {
          setTargetDeckId(sibling.id);
          return;
        }
      }
    }
    if (reviewDecks.length > 0 && !reviewDecks.some((d) => d.id === targetDeckId)) {
      setTargetDeckId(reviewDecks[0].id);
    }
  }, [selectedDeckId, decks, reviewDecks, targetDeckId]);

  const selectedReviewDeck = useMemo(
    () => reviewDecks.find((d) => d.id === targetDeckId) ?? reviewDecks[0] ?? null,
    [reviewDecks, targetDeckId],
  );

  const siblingLearnDeck = useMemo(
    () =>
      selectedReviewDeck?.courseId
        ? decks.find(
            (d) => d.courseId === selectedReviewDeck.courseId && d.deckKind === "learn",
          ) ?? null
        : null,
    [decks, selectedReviewDeck],
  );

  const deckDocuments = useMemo(
    () =>
      documents.filter(
        (d) =>
          d.deckId === targetDeckId ||
          (selectedReviewDeck?.courseId ? d.courseId === selectedReviewDeck.courseId : false),
      ),
    [documents, targetDeckId, selectedReviewDeck],
  );

  // Keep activeDocId aligned with the currently selected deck's documents
  useEffect(() => {
    if (deckDocuments.length === 0) {
      if (activeDocId !== null) setActiveDocId(null);
      return;
    }
    if (!activeDocId || !deckDocuments.some((d) => d.id === activeDocId)) {
      setActiveDocId(deckDocuments[0].id);
      setSelectedPageNum(1);
    }
  }, [deckDocuments, activeDocId]);

  const refreshActiveDoc = useCallback(async (docId: string) => {
    const [p, kps] = await Promise.all([
      listDocumentPages(docId),
      listKnowledgePoints(docId, selectedReviewDeck?.id || targetDeckId || undefined),
    ]);
    setPages(p);
    setPoints(kps);
  }, [selectedReviewDeck?.id, targetDeckId]);

  const refreshDeckCards = useCallback(async () => {
    if (!targetDeckId) {
      setDeckCards([]);
      return;
    }
    const cards = await listCards({ deckId: targetDeckId });
    setDeckCards(cards);
  }, [targetDeckId]);

  useEffect(() => {
    void refreshDocuments();
  }, [refreshDocuments]);

  useEffect(() => {
    void refreshDeckCards();
    let unlisten: (() => void) | undefined;
    void subscribeDataChanged(() => {
      void refreshDeckCards();
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [refreshDeckCards]);

  const learnLoadSeqRef = useRef(0);

  const refreshLearnCoverage = useCallback(async () => {
    const seq = ++learnLoadSeqRef.current;
    if (!siblingLearnDeck?.id) {
      setLearnOverview(null);
      setLearnStepsByLesson({});
      return;
    }
    try {
      const overview = await getCurriculumOverview(siblingLearnDeck.id);
      if (seq !== learnLoadSeqRef.current) return;
      const allLessons = overview.modules.flatMap((m) => m.lessons);
      const stepEntries = await Promise.all(
        allLessons.map(async (lesson) => [lesson.id, await getLessonSteps(lesson.id)] as const),
      );
      if (seq !== learnLoadSeqRef.current) return;
      setLearnOverview(overview);
      setLearnStepsByLesson(Object.fromEntries(stepEntries));
    } catch {
      if (seq !== learnLoadSeqRef.current) return;
      setLearnOverview(null);
      setLearnStepsByLesson({});
    }
  }, [siblingLearnDeck?.id]);

  useEffect(() => {
    void refreshLearnCoverage();
    let unlisten: (() => void) | undefined;
    void subscribeDataChanged(() => {
      void refreshLearnCoverage();
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      learnLoadSeqRef.current += 1;
      if (unlisten) unlisten();
    };
  }, [refreshLearnCoverage]);

  useEffect(() => {
    if (activeDocId) {
      void refreshActiveDoc(activeDocId);
    } else {
      setPages([]);
      setPoints([]);
    }
  }, [activeDocId, refreshActiveDoc]);

  useEffect(() => {
    if (!activeDocId) {
      setSelectedPageImg(null);
      return;
    }
    let cancelled = false;
    void getPageImageDataUrl(activeDocId, selectedPageNum).then((url) => {
      if (!cancelled) setSelectedPageImg(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeDocId, selectedPageNum]);

  const activeDoc = useMemo(
    () => deckDocuments.find((d) => d.id === activeDocId) ?? null,
    [deckDocuments, activeDocId],
  );

  useReading(activeDoc?.deckId,selectedPageNum);
  const handleDeleteDocument = async (doc: DocumentRecord) => {
    const confirmed = window.confirm(
      t("auditPage.confirmDeleteDoc", { name: doc.filename }),
    );
    if (!confirmed) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await deleteDocument(doc.id, false);
      if (activeDocId === doc.id) {
        setActiveDocId(null);
      }
      await refreshDocuments();
      await onRefreshDecks();
      setSuccessMessage(t("auditPage.deletedDoc", { name: doc.filename }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const effectiveDeckId = targetDeckId || activeDoc?.deckId || "starter_deck";

  useEffect(() => {
    let cancelled = false;
    void getDeckExamContext(effectiveDeckId).then((ctx) => {
      if (!cancelled) setExamContext(ctx);
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveDeckId]);

  const selectedPage = useMemo(
    () => pages.find((p) => p.pageNumber === selectedPageNum) ?? null,
    [pages, selectedPageNum],
  );

  const selectedPagePoints = useMemo(
    () => points.filter(kp=>kp.pageNumber===selectedPageNum||kp.sourcePages?.some(s=>s[0]===selectedPageNum)),
    [points, selectedPageNum],
  );

  const matchedCardsByPage = useMemo(() => {
    const map = new Map<number, CardRecord[]>();
    if (!activeDoc) return map;
    const validDocIds = new Set(deckDocuments.map((d) => d.id));
    const sources=new Map(points.map(k=>[k.id,k.sourcePages]));
    for (const card of deckCards) {
      if (!doesCardMatchDocument(card, activeDoc, validDocIds)) continue;
      const source=sources.get(card.knowledgePointId);
      for(const n of source?.length?source.map(s=>s[0]):[card.pageNumber]){
        const list=map.get(n)??[];
        list.push(card);map.set(n,list);
      }
    }
    return map;
  }, [activeDoc, deckCards, deckDocuments,points]);

  const totalMatchedCards = useMemo(() => {
    return new Set([...matchedCardsByPage.values()].flat().map(c=>c.id)).size;
  }, [matchedCardsByPage]);

  const uncoveredPagesByCards = useMemo(
    () =>
      pages.filter(
        (p) => !p.audited && (matchedCardsByPage.get(p.pageNumber)?.length ?? 0) === 0,
      ),
    [pages, matchedCardsByPage],
  );

  const selectedPageCards = useMemo(
    () => matchedCardsByPage.get(selectedPageNum) ?? [],
    [matchedCardsByPage, selectedPageNum],
  );

  const activePoints = useMemo(
    () => points.filter((kp) => kp.status === "active"),
    [points],
  );
  const activePointsCount = activePoints.length;

  const auditMetrics = useMemo(() => {
    const totalPages = pages.length;
    const auditedPages = pages.filter((p) => p.audited).length;
    const cardCoveredPages = pages.filter(
      (p) => (matchedCardsByPage.get(p.pageNumber)?.length ?? 0) > 0,
    ).length;
    const effectiveCoveredPages = pages.filter(
      (p) =>
        (p.audited && p.pageRole === "content" && p.kpCount > 0) ||
        (matchedCardsByPage.get(p.pageNumber)?.length ?? 0) > 0,
    ).length;
    const coveredKps = activePoints.filter((kp) => kp.cardCount > 0).length;
    const uncoveredKps = activePointsCount - coveredKps;
    const verifiedKps = activePoints.filter(
      (kp) => kp.groundingStatus === "verified" || kp.groundingStatus === "vision",
    ).length;
    return {
      totalPages,
      auditedPages,
      cardCoveredPages,
      effectiveCoveredPages,
      pagePct: totalPages > 0 ? Math.round((auditedPages / totalPages) * 100) : 0,
      effectivePagePct:
        totalPages > 0 ? Math.round((effectiveCoveredPages / totalPages) * 100) : 0,
      coveredKps,
      uncoveredKps,
      kpCoveragePct: activePointsCount > 0 ? Math.round((coveredKps / activePointsCount) * 100) : 0,
      verifiedKps,
      groundingPct: activePointsCount > 0 ? Math.round((verifiedKps / activePointsCount) * 100) : 0,
    };
  }, [pages, matchedCardsByPage, activePoints, activePointsCount]);

  const redAlertCount = useMemo(
    () =>
      pages.filter((p) => p.audited && p.pageRole === "content" && p.kpCount === 0).length,
    [pages],
  );

  const learnCoverageByPage = useMemo(
    () =>
      activeDoc
        ? computeLearnDocCoverage({
            docId: activeDoc.id,
            totalPages: activeDoc.totalPages || pages.length,
            overview: learnOverview,
            stepsByLessonId: learnStepsByLesson,
          })
        : new Map<number, LearnPageCoverageItem>(),
    [activeDoc, pages.length, learnOverview, learnStepsByLesson],
  );

  const learnMetrics = useMemo(() => {
    const totalPages = pages.length;
    const coveredPages = pages.filter(
      (p) => (learnCoverageByPage.get(p.pageNumber)?.totalCount ?? 0) > 0,
    ).length;
    const uniqueTeachIds = new Set<string>();
    const uniqueCheckIds = new Set<string>();
    const uniqueLessonIds = new Set<string>();
    for (const item of learnCoverageByPage.values()) {
      for (const s of item.teachSteps) uniqueTeachIds.add(s.id);
      for (const s of item.checkSteps) uniqueCheckIds.add(s.id);
      for (const l of item.lessons) uniqueLessonIds.add(l.id);
    }
    const teachCount = uniqueTeachIds.size;
    const checkCount = uniqueCheckIds.size;
    const uncoveredContentPages = pages.filter(
      (p) =>
        p.audited &&
        p.pageRole === "content" &&
        (learnCoverageByPage.get(p.pageNumber)?.totalCount ?? 0) === 0,
    ).length;
    return {
      totalPages,
      coveredPages,
      coveragePct: totalPages > 0 ? Math.round((coveredPages / totalPages) * 100) : 0,
      teachCount,
      checkCount,
      totalSteps: teachCount + checkCount,
      lessonCount: uniqueLessonIds.size,
      uncoveredContentPages,
    };
  }, [pages, learnCoverageByPage]);

  const selectedPageLearnCoverage = useMemo(
    () => learnCoverageByPage.get(selectedPageNum) ?? null,
    [learnCoverageByPage, selectedPageNum],
  );

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      setBusyMessage(t("auditPage.parsingFile", { name: file.name }));
      const aiSettings = await getAiSettings();
      const parsed = await parseCoursewareFile(
        file,
        (cur, total) => {
          setBusyMessage(t("auditPage.extractingSlides", { cur, total }));
        },
        aiSettings,
      );
      setBusyMessage(t("auditPage.savingPages"));
      const prior=deckDocuments.find(d=>d.deckId===targetDeckId&&d.filename===file.name);
      const doc = await createDocumentWithPages({
        replaceId:prior && confirm("增量更新同名课件并保留学习记录？取消将新建副本。\nUpdate existing source? Cancel to create a copy.")?prior.id:undefined,
        deckId: targetDeckId,
        filename: file.name,
        fileType: parsed.fileType,
        pages: parsed.pages,
      });
      await refreshDocuments();
      setActiveDocId(doc.id);
      setSelectedPageNum(1);
      await refreshActiveDoc(doc.id);
      setSuccessMessage(t("auditPage.parsedSuccess", { count: doc.totalPages }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
      e.target.value = "";
    }
  };

  const handleRunStage1 = async (onlyUncovered = false) => {
    if (!activeDoc) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      if (
        !settings.textApiKey.trim() &&
        !settings.textBaseUrl.includes("127.0.0.1") &&
        !settings.textBaseUrl.startsWith("manual://")
      ) {
        throw new Error(t("auditPage.missingApiKey"));
      }

      const pending = pages.filter((p) => !p.audited);
      const targets = onlyUncovered
        ? uncoveredPagesByCards
        : pending.length > 0
          ? pending
          : pages;

      if (targets.length === 0) {
        setSuccessMessage(t("auditPage.allAuditedNotice"));
        return;
      }

      const chunkSize = Math.max(5, Math.min(25, settings.chunkSize || 15));
      const batches=semanticChunks(targets,chunkSize);
      const totalBatches=batches.length;
      cancelPipelineRef.current = false;

      for(const [index,chunk] of batches.entries()){
        if (cancelPipelineRef.current) {
          setSuccessMessage(t("auditPage.auditStopped"));
          return;
        }
        const batchIndex=index+1;
        const startP = chunk[0].pageNumber;
        const endP = chunk[chunk.length - 1].pageNumber;
        const stageLabel = onlyUncovered
          ? t("auditPage.stage1UncoveredLabel")
          : t("auditPage.stage1FullLabel");
        const bridgeTitle =
          totalBatches > 1
            ? t("auditPage.stage1BatchBridge", {
                label: stageLabel,
                batch: batchIndex,
                total: totalBatches,
                start: startP,
                end: endP,
              })
            : t("auditPage.stage1SingleBridge", {
                label: stageLabel,
                start: startP,
                end: endP,
              });
        setBusyMessage(
          t("auditPage.stage1Busy", {
            batch: batchIndex,
            total: totalBatches,
            start: startP,
            end: endP,
            count: targets.length,
          }),
        );

        const result = await runStage1ChunkAudit(settings, chunk, false, bridgeTitle);
        await saveChunkAuditResult({
          deckId: activeDoc.deckId,
          documentId: activeDoc.id,
          pageUpdates: result.pageUpdates,
          knowledgePoints: result.knowledgePoints,
          replacePages: chunk.map((c) => c.pageNumber),
        });
        await refreshActiveDoc(activeDoc.id);
      }

      setSuccessMessage(t("auditPage.stage1Complete"));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleVisionRescanPage = async (page: DocumentPageRecord) => {
    if (!activeDoc) return;
    setErrorMessage(null);
    try {
      const settings = await getAiSettings();
      setBusyMessage(t("auditPage.visionRescanBusy", { page: page.pageNumber }));
      const result = await runStage1ChunkAudit(settings, [page], true);
      await saveChunkAuditResult({
        deckId: activeDoc.deckId,
        documentId: activeDoc.id,
        pageUpdates: result.pageUpdates,
        knowledgePoints: result.knowledgePoints,
        replacePages: [page.pageNumber],
      });
      await refreshActiveDoc(activeDoc.id);
      setSuccessMessage(
        t("auditPage.visionRescanDone", {
          page: page.pageNumber,
          count: result.knowledgePoints.length,
        }),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveExamContext = async () => {
    await saveDeckExamContext({ ...examContext, deckId: effectiveDeckId });
    setSuccessMessage(t("auditPage.examContextSaved"));
  };

  const handleRunReverseAudit = async () => {
    if (!activeDoc) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      const contentPages = pages.filter((p) => p.audited && p.pageRole === "content");
      if (contentPages.length === 0) {
        throw new Error(t("auditPage.reverseAuditNeedStage1"));
      }
      const chunkSize = Math.max(5, Math.min(20, settings.chunkSize || 12));
      const batches=semanticChunks(contentPages,chunkSize);
      const totalBatches=batches.length;
      let totalAdded = 0;

      for(const [index,chunk] of batches.entries()){
        const batchIndex=index+1;
        const pageSet = new Set(chunk.map((c) => c.pageNumber));
        const chunkExisting = points.filter((kp) => pageSet.has(kp.pageNumber));
        const startP = chunk[0].pageNumber;
        const endP = chunk[chunk.length - 1].pageNumber;
        const bridgeTitle =
          totalBatches > 1
            ? t("auditPage.reverseAuditBridgeBatch", {
                batch: batchIndex,
                total: totalBatches,
                start: startP,
                end: endP,
              })
            : t("auditPage.reverseAuditBridgeSingle", { start: startP, end: endP });
        setBusyMessage(
          t("auditPage.reverseAuditBusy", {
            batch: batchIndex,
            total: totalBatches,
            start: startP,
            end: endP,
          }),
        );
        const missing = await runIndependentReverseAudit(
          settings,
          chunk,
          chunkExisting,
          bridgeTitle,
        );
        if (missing.length > 0) {
          const added = await appendMissingKnowledgePoints({
            deckId: activeDoc.deckId,
            documentId: activeDoc.id,
            knowledgePoints: missing,
          });
          totalAdded += added;
        }
      }

      await refreshActiveDoc(activeDoc.id);
      setSuccessMessage(
        totalAdded > 0
          ? t("auditPage.reverseAuditAdded", { count: totalAdded })
          : t("auditPage.reverseAuditNone"),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunEvidenceRanking = async () => {
    if (!activeDoc || activePointsCount === 0) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      const savedCtx = await saveDeckExamContext({ ...examContext, deckId: effectiveDeckId });
      const batchSize = 25;
      let totalRanked = 0;

      for (let i = 0; i < activePoints.length; i += batchSize) {
        const batch = activePoints.slice(i, i + batchSize);
        setBusyMessage(
          t("auditPage.rankingBusy", {
            done: Math.min(i + batchSize, activePoints.length),
            total: activePoints.length,
          }),
        );
        const rankings = await runExamEvidenceRanking(settings, batch, savedCtx);
        if (rankings.length > 0) {
          totalRanked += await updateKpPriorities(rankings);
        }
      }

      await refreshActiveDoc(activeDoc.id);
      await onRefreshDecks();
      setSuccessMessage(t("auditPage.rankingDone", { count: totalRanked }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunStage2 = async (onlyUncovered = false) => {
    if (!activeDoc) return;
    const currentPrefs = loadManualBridgePrefs();
    const alreadyExistingCards = activePoints.reduce((acc, kp) => acc + kp.cardCount, 0);
    let pool = onlyUncovered
      ? activePoints.filter((kp) => kp.cardCount === 0)
      : activePoints;

    // Respect studyDepth mode if user narrowed it
    if (!onlyUncovered && examContext.studyDepth === "exam") {
      pool = pool.filter((kp) => ["S", "A", "B"].includes(kp.priorityTier || "B"));
    } else if (!onlyUncovered && examContext.studyDepth === "cram") {
      pool = pool.filter((kp) => ["S", "A"].includes(kp.priorityTier || "B"));
    }

    const budgetRes = selectKpsWithinCardBudget(
      pool,
      currentPrefs,
      onlyUncovered ? alreadyExistingCards : 0,
    );
    const targetKps = budgetRes.selected;
    if (targetKps.length === 0) {
      setErrorMessage(
        budgetRes.remainingBudget === 0
          ? `当前课件已达到单份制卡上限（${currentPrefs.maxCardsPerDoc} 张），请在「出题格式与题量控制」中调高上限。`
          : t("auditPage.stage2NoMatchingKps"),
      );
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      let totalInserted = 0;
      let totalMissing = 0;
      let totalFixes = 0;
      const batchSize = Math.max(4, Math.min(30, currentPrefs.kpsPerCardBatch || 12));
      const totalBatches = Math.ceil(targetKps.length / batchSize);

      for (let i = 0; i < targetKps.length; i += batchSize) {
        const batchIndex = Math.floor(i / batchSize) + 1;
        const batch = targetKps.slice(i, i + batchSize);
        const bridgeTitle =
          totalBatches > 1
            ? t("auditPage.stage2BridgeBatch", { batch: batchIndex, total: totalBatches })
            : t("auditPage.stage2BridgeSingle");
        setBusyMessage(
          t("auditPage.stage2Busy", {
            done: Math.min(i + batchSize, targetKps.length),
            total: targetKps.length,
          }),
        );
        const res = await runStage2DualCardGeneration(
          settings,
          targetDeckId || activeDoc.deckId,
          activeDoc.id,
          activeDoc.filename,
          batch,
          examContext,
          bridgeTitle,
          undefined,
          currentPrefs.cardGenMode,
          currentPrefs.cardFormatPreset,
          currentPrefs.includeAppliedCloze,
        );
        const count = await importCardsBatch(res.cards);
        totalInserted += count;
        totalMissing += res.missingKpIds.length;
        totalFixes += res.qualityFixes;
      }

      await refreshActiveDoc(activeDoc.id);
      await onRefreshDecks();
      const fixesText =
        totalFixes > 0 ? t("auditPage.stage2FixesText", { count: totalFixes }) : "";
      const missingText =
        totalMissing > 0
          ? t("auditPage.stage2MissingRemaining", { count: totalMissing })
          : t("auditPage.stage2MissingAllDone");
      setSuccessMessage(
        t("auditPage.stage2Done", {
          inserted: totalInserted,
          fixesText,
          missingText,
        }),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleGenerateCoursewareCurriculum = async () => {
    if (!activeDoc || activePointsCount === 0) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      if (
        !settings.textApiKey.trim() &&
        !settings.textBaseUrl.includes("127.0.0.1") &&
        !settings.textBaseUrl.startsWith("manual://")
      ) {
        throw new Error(t("auditPage.missingApiKey"));
      }

      const learnDeck = await ensureCourseLearnDeck(targetDeckId);

      setBusyMessage(t("audit.planCurriculumBtn"));
      const planRes = await runCoursewareCurriculumPlanner({
        settings,
        deckId: learnDeck.id,
        documentId: activeDoc.id,
        sourceTitle: activeDoc.filename,
        points: activePoints,
      });

      if (planRes.modules.length === 0) {
        return;
      }

      try {
        localStorage.setItem(
          `playscholar_cw_kpmap_${learnDeck.id}`,
          JSON.stringify(planRes.lessonKpMap),
        );
      } catch {
        // Ignore storage quota errors
      }

      const existingLearnDeck = decks.find((d) => d.id === learnDeck.id) ?? learnDeck;
      const shouldAppend =
        existingLearnDeck.learningMode === "curriculum" ||
        (existingLearnDeck.lessonCount ?? 0) > 0;

      const overview = await saveCurriculumOutline(
        learnDeck.id,
        JSON.stringify({
          source: "courseware",
          track: "intuition",
          lessonKpMap: planRes.lessonKpMap,
        }),
        planRes.modules,
        shouldAppend,
      );

      const firstLesson =
        overview.modules
          .flatMap((m) => m.lessons)
          .find((l) => Object.prototype.hasOwnProperty.call(planRes.lessonKpMap, l.id)) ??
        overview.modules[0]?.lessons[0];
      if (firstLesson) {
        const mappedIds = planRes.lessonKpMap[firstLesson.id];
        let lessonPoints: KnowledgePointRecord[];
        if (mappedIds && mappedIds.length > 0) {
          const idSet = new Set(mappedIds);
          lessonPoints = activePoints.filter((kp) => idSet.has(kp.id));
        } else if (firstLesson.pageStart != null && firstLesson.pageEnd != null) {
          lessonPoints = activePoints.filter(
            (kp) =>
              kp.pageNumber >= firstLesson.pageStart! &&
              kp.pageNumber <= firstLesson.pageEnd!,
          );
        } else {
          lessonPoints = activePoints.slice(0, 5);
        }
        if (lessonPoints.length === 0) {
          lessonPoints = activePoints.slice(0, 5);
        }

        setBusyMessage(t("audit.generateCurriculumBtn"));
        const steps = await runCoursewareLessonGenerator({
          settings,
          deckId: learnDeck.id,
          lesson: firstLesson,
          points: lessonPoints,
          pages,
          track: "intuition",
        });
        await saveLessonGeneratedContent(firstLesson.id, steps);
      }

      await onRefreshDecks();
      await refreshLearnCoverage();
      onOpenLearn?.(learnDeck.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("auditPage.title")}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">{t("auditPage.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            data-tour="audit-mode-switch"
            role="group"
            aria-label={t("audit.studyModeLabel")}
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5 text-xs"
          >
            <span className="px-2 text-[11px] text-[var(--ps-text-muted)]">
              {t("audit.studyModeLabel")}
            </span>
            {(
              [
                ["exam", t("audit.modeExamReview")],
                ["learn", t("audit.modeLearnFromScratch")],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setStudyMode(mode)}
                className={`rounded-md px-2.5 py-1 text-xs transition ${
                  studyMode === mode
                    ? "bg-[var(--ps-accent-soft)] font-medium text-[var(--ps-text)]"
                    : "text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <HelpTip title={t("helpTip.auditModeTitle")} placement="bottom">
            {t("helpTip.auditModeBody")}
          </HelpTip>

          <select
            value={targetDeckId}
            onChange={(e) => setTargetDeckId(e.target.value)}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-[var(--ps-accent)] focus-visible:outline-none"
          >
            {reviewDecks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <label data-tour="audit-upload" className="ps-btn-primary flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium">
            <FileUp className="h-3.5 w-3.5" />
            <span>{t("auditPage.uploadBtn")}</span>
            <input
              type="file"
              accept=".pdf,.pptx,.docx,.md,.txt"
              disabled={Boolean(busyMessage)}
              onChange={(e) => void handleUploadFile(e)}
              className="hidden"
            />
          </label>
        </div>
      </header>

      {activeDocId && <QualityReview cards={deckCards.filter(c=>c.documentId===activeDocId)} points={points} pages={pages} go={setSelectedPageNum}/>}
      {studyMode === "learn" && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--ps-accent)]/25 bg-[var(--ps-accent-soft)] px-3.5 py-2 text-xs text-[var(--ps-text-secondary)]">
          <GraduationCap className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
          <span>{t("auditPage.learnTargetsLearnDeck")}</span>
        </div>
      )}

      {/* Status Banners */}
      {busyMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-accent-soft)] px-4 py-3 text-xs text-[var(--ps-text)]">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-accent)]" />
            <span>{busyMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelPipelineRef.current = true;
              setBusyMessage(t("auditPage.stoppingTask"));
            }}
            className="rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-negative-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--ps-negative)]"
          >
            {t("auditPage.stopTask")}
          </button>
        </div>
      )}
      {errorMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-negative-soft)] px-4 py-3 text-xs text-[var(--ps-text)]">
          <AlertCircle className="h-4 w-4 shrink-0 text-[var(--ps-negative)]" />
          <span>{errorMessage}</span>
        </div>
      )}
      {successMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-positive-soft)] px-4 py-3 text-xs text-[var(--ps-text)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ps-positive)]" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Collapsible Card Output Format Preset, Volume Budget & Live Example */}
      <section className="rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)]">
        <button
          type="button"
          onClick={() => setShowFormatPreset((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
            <span className="font-medium text-[var(--ps-text)]">
              API / 双轨制卡出题格式与题量控制
            </span>
            <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 text-[10px] text-[var(--ps-accent)]">
              {getCardFormatPresetMeta(bridgePrefs.cardFormatPreset).labelZh}
            </span>
            <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-secondary)]">
              {bridgePrefs.maxCardsPerDoc > 0 ? `上限 ${bridgePrefs.maxCardsPerDoc} 题` : "题量不限"}
            </span>
          </div>
          <span className="text-[11px] text-[var(--ps-text-muted)]">
            {showFormatPreset ? "收起" : "展开设置与示例"}
          </span>
        </button>
        {showFormatPreset && (() => {
          const meta = getCardFormatPresetMeta(bridgePrefs.cardFormatPreset);
          const ungenAll = activePoints.filter((kp) => kp.cardCount === 0);
          const existingCards = activePoints.reduce((acc, kp) => acc + kp.cardCount, 0);
          const est = selectKpsWithinCardBudget(ungenAll, bridgePrefs, existingCards);
          return (
            <div className="space-y-4 border-t border-[var(--ps-hairline)] px-4 py-3.5 text-xs">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[var(--ps-text)]">1. 题量控制与考频筛选</span>
                  <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-accent-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--ps-accent)]">
                    预计新出约 {est.estimatedCards} 题（选 {est.selected.length} / 剩 {ungenAll.length} 项）
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-[var(--ps-text-muted)]">题型:</span>
                  {(
                    [
                      ["dual", "双轨（填空+选择）"],
                      ["mcq_only", "仅选择题"],
                      ["cloze_only", "仅填空卡"],
                      ["roman_multi_trap", "I/II/III/IV 复合排雷"],
                    ] as [CardGenMode, string][]
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateBridgePrefs({ cardGenMode: m })}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        bridgePrefs.cardGenMode === m
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-[var(--ps-text-muted)]">考频:</span>
                  {(
                    [
                      ["sa", "仅 S+A 高频冲刺"],
                      ["sab", "S+A+B 重点均衡(推荐)"],
                      ["all", "全部 S–D"],
                    ] as [CardPriorityScope, string][]
                  ).map(([scope, lbl]) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => updateBridgePrefs({ cardPriorityScope: scope })}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        bridgePrefs.cardPriorityScope === scope
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                  <span className="ml-2 text-[11px] text-[var(--ps-text-muted)]">单份上限:</span>
                  {([30, 60, 100, 0] as const).map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => updateBridgePrefs({ maxCardsPerDoc: cap })}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        bridgePrefs.maxCardsPerDoc === cap
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)]"
                      }`}
                    >
                      {cap === 0 ? "不限" : `${cap}题`}
                    </button>
                  ))}
                </div>
                {bridgePrefs.cardGenMode === "dual" && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[var(--ps-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={bridgePrefs.includeAppliedCloze}
                      onChange={(e) => updateBridgePrefs({ includeAppliedCloze: e.target.checked })}
                      className="accent-[var(--ps-accent)]"
                    />
                    <span>为 S/A 级考点额外加出 1 张「场景应用/反例挖空卡」（默认关闭，控制题量）</span>
                  </label>
                )}
              </div>

              <div className="space-y-2 border-t border-[var(--ps-hairline)] pt-3">
                <div className="font-medium text-[var(--ps-text)]">2. 出题语言格式与示例</div>
                <div className="flex flex-wrap gap-2">
                  {CARD_FORMAT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updateBridgePrefs({ cardFormatPreset: preset.id })}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        bridgePrefs.cardFormatPreset === preset.id
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                      }`}
                    >
                      {preset.labelZh}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">{meta.descZh}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-3 text-[11px]">
                    <div className="font-medium text-[var(--ps-accent)]">填空卡示例（题干 → 答案）</div>
                    <div className="whitespace-pre-line text-[var(--ps-text)]">{meta.clozeExample.question}</div>
                    <div className="border-t border-[var(--ps-hairline)] pt-1 font-mono text-[var(--ps-positive)]">
                      答案：{meta.clozeExample.answer}
                    </div>
                  </div>
                  <div className="space-y-1 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-3 text-[11px]">
                    <div className="font-medium text-[var(--ps-accent)]">选择题示例（题干 → 选项）</div>
                    <div className="whitespace-pre-line text-[var(--ps-text)]">{meta.mcqExample.question}</div>
                    <div className="grid grid-cols-2 gap-1 pt-0.5 text-[10px] text-[var(--ps-text-secondary)]">
                      {meta.mcqExample.options.map((opt, idx) => (
                        <div key={idx} className="truncate">
                          {String.fromCharCode(65 + idx)}. {opt}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      {/* Collapsible Exam Evidence Context Panel (Teacher Notes + Syllabus + Past Exams + Study Depth) */}
      <section className="rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)]">
        <button
          onClick={() => setShowExamContext((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--ps-accent)]" />
            <span className="font-medium text-[var(--ps-text)]">
              {t("auditPage.examContextTitle")}
            </span>
            <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-secondary)]">
              {examContext.studyDepth === "full"
                ? t("auditPage.depthFullShort")
                : examContext.studyDepth === "exam"
                  ? t("auditPage.depthExamShort")
                  : t("auditPage.depthCramShort")}
            </span>
            {(examContext.teacherNotes.trim() || examContext.pastExams.trim()) && (
              <span className="rounded bg-[var(--ps-positive-soft)] px-1.5 py-0.5 text-[10px] text-[var(--ps-positive)]">
                {t("auditPage.evidenceAdded")}
              </span>
            )}
          </div>
          {showExamContext ? (
            <ChevronUp className="h-4 w-4 text-zinc-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          )}
        </button>

        {showExamContext && (
          <div className="space-y-3 border-t border-[var(--ps-hairline)] px-4 py-3.5 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-300">
                  {t("auditPage.teacherNotesLabel")}
                </label>
                <textarea
                  rows={4}
                  value={examContext.teacherNotes}
                  onChange={(e) =>
                    setExamContext({ ...examContext, teacherNotes: e.target.value })
                  }
                  placeholder={t("auditPage.teacherNotesPlaceholder")}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-300">
                  {t("auditPage.pastExamsLabel")}
                </label>
                <textarea
                  rows={4}
                  value={examContext.pastExams}
                  onChange={(e) =>
                    setExamContext({ ...examContext, pastExams: e.target.value })
                  }
                  placeholder={t("auditPage.pastExamsPlaceholder")}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-400">
                  {t("auditPage.stage2DepthLabel")}
                </span>
                {(
                  [
                    ["full", t("auditPage.depthFullOption")],
                    ["exam", t("auditPage.depthExamOption")],
                    ["cram", t("auditPage.depthCramOption")],
                  ] as [StudyDepthMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => setExamContext({ ...examContext, studyDepth: mode })}
                    className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                      examContext.studyDepth === mode
                        ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] font-medium text-[var(--ps-text)]"
                        : "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => void handleSaveExamContext()}
                className="ps-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium"
              >
                {t("auditPage.saveEvidence")}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Document Tabs (scoped to selected deck) */}
      {deckDocuments.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/20 p-12 text-center text-xs text-zinc-500">
          <p>{t("auditPage.noDocs")}</p>
          <button
            type="button"
            onClick={() => {
              void ensureCourseLearnDeck(targetDeckId).then((learnDeck) => {
                onOpenLearn?.(learnDeck.id);
              });
            }}
            className="ps-btn-secondary mt-4 inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium"
          >
            <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>{t("audit.noCoursewareTopicCta")}</span>
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {deckDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className={`inline-flex items-center gap-1 rounded-lg border py-1.5 pr-1.5 pl-3 text-xs transition ${
                    doc.id === activeDocId
                      ? "border-[var(--ps-accent)] bg-[var(--ps-raised)] font-medium text-[var(--ps-text)]"
                      : "border-[var(--ps-hairline)] bg-[var(--ps-card)] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)]"
                  }`}
                >
                  <button
                    onClick={() => {
                      setActiveDocId(doc.id);
                      setSelectedPageNum(1);
                    }}
                    className="flex items-center text-left"
                  >
                    <span>{doc.filename}</span>
                    <span className="ml-2 text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                      {doc.totalPages}p
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteDocument(doc);
                    }}
                    disabled={Boolean(busyMessage)}
                    title={t("auditPage.deleteDocTitle")}
                    className="ml-1 rounded p-0.5 text-[var(--ps-text-muted)] hover:bg-[var(--ps-negative-soft)] hover:text-[var(--ps-negative)] disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div data-tour="audit-generate" className="flex flex-wrap items-center gap-2">
              <button
                disabled={Boolean(busyMessage) || !activeDoc}
                onClick={() => void handleRunStage1(false)}
                className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                <Eye className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>{t("auditPage.stage1FullLabel")}</span>
              </button>
              {uncoveredPagesByCards.length > 0 && auditMetrics.cardCoveredPages > 0 && (
                <button
                  disabled={Boolean(busyMessage) || !activeDoc}
                  onClick={() => void handleRunStage1(true)}
                  className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                  title={t("auditPage.btnAuditUncoveredTitle")}
                >
                  <Eye className="h-3.5 w-3.5 text-[var(--ps-positive)]" />
                  <span className="tabular-nums">
                    {t("auditPage.btnAuditUncovered", { count: uncoveredPagesByCards.length })}
                  </span>
                </button>
              )}
              <button
                disabled={Boolean(busyMessage) || !activeDoc || auditMetrics.auditedPages === 0}
                onClick={() => void handleRunReverseAudit()}
                className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                title={t("auditPage.btnReverseAuditTitle")}
              >
                <SearchCheck className="h-3.5 w-3.5 text-[var(--ps-warning)]" />
                <span>{t("auditPage.btnReverseAudit")}</span>
              </button>
              <button
                disabled={Boolean(busyMessage) || activePointsCount === 0}
                onClick={() => void handleRunEvidenceRanking()}
                className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                title={t("auditPage.btnRankingTitle")}
              >
                <Award className="h-3.5 w-3.5 text-[var(--ps-info)]" />
                <span>{t("auditPage.btnRanking")}</span>
              </button>
              {studyMode === "learn" ? (
                activeDoc &&
                activePointsCount > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleGenerateCoursewareCurriculum()}
                    className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>{t("audit.generateCurriculumBtn")}</span>
                  </button>
                )
              ) : (
                <>
                  {auditMetrics.uncoveredKps > 0 && auditMetrics.coveredKps > 0 && (
                    <button
                      disabled={Boolean(busyMessage)}
                      onClick={() => void handleRunStage2(true)}
                      className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--ps-info)]" />
                      <span className="tabular-nums">
                        {t("auditPage.btnBackfill", { count: auditMetrics.uncoveredKps })}
                      </span>
                    </button>
                  )}
                  <button
                    disabled={Boolean(busyMessage) || activePointsCount === 0}
                    onClick={() => void handleRunStage2(false)}
                    className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span className="tabular-nums">
                      {t("auditPage.btnGenerateCards", { count: activePointsCount })}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 3-Metric Coverage Quality Audit Dashboard */}
          {studyMode === "learn" ? (
            <section className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="text-[11px] text-zinc-400">
                  {t("auditPage.metricLearnCoveredPages")}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {learnMetrics.coveredPages}/{learnMetrics.totalPages}
                  </span>
                  <span className="text-xs text-[var(--ps-accent)] tabular-nums">
                    {learnMetrics.coveragePct}%
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="text-[11px] text-zinc-400">
                  {t("auditPage.metricLearnSteps")}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {learnMetrics.totalSteps}
                  </span>
                  <span className="text-xs text-[var(--ps-positive)] tabular-nums">
                    {t("auditPage.metricLearnStepsDetail", {
                      teach: learnMetrics.teachCount,
                      check: learnMetrics.checkCount,
                    })}
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                  <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>{t("auditPage.metricLearnLessons")}</span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {t("auditPage.metricLearnLessonsUnit", { count: learnMetrics.lessonCount })}
                  </span>
                  <span
                    className={`text-xs tabular-nums ${
                      !siblingLearnDeck
                        ? "text-[var(--ps-text-muted)]"
                        : learnMetrics.uncoveredContentPages > 0
                          ? "text-[var(--ps-warning)]"
                          : "text-[var(--ps-positive)]"
                    }`}
                  >
                    {!siblingLearnDeck
                      ? t("auditPage.noLearnDeckYet")
                      : learnMetrics.uncoveredContentPages > 0
                        ? t("auditPage.metricLearnUncoveredCount", {
                            count: learnMetrics.uncoveredContentPages,
                          })
                        : t("auditPage.metricLearnAllCovered")}
                  </span>
                </div>
              </div>
            </section>
          ) : (
            <section className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="text-[11px] text-zinc-400">
                  {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                    ? t("auditPage.metricCardCoveredPages")
                    : t("auditPage.metricPageAuditCoverage")}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                      ? `${auditMetrics.cardCoveredPages}/${auditMetrics.totalPages}`
                      : `${auditMetrics.auditedPages}/${auditMetrics.totalPages}`}
                  </span>
                  <span className="text-xs text-[var(--ps-accent)] tabular-nums">
                    {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                      ? `${auditMetrics.effectivePagePct}%`
                      : `${auditMetrics.pagePct}%`}
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="text-[11px] text-zinc-400">
                  {activePointsCount === 0 && totalMatchedCards > 0
                    ? t("auditPage.metricLinkedCards")
                    : t("auditPage.metricKpCoverage")}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {activePointsCount === 0 && totalMatchedCards > 0
                      ? t("auditPage.metricLinkedCardsUnit", { count: totalMatchedCards })
                      : `${auditMetrics.coveredKps}/${activePointsCount}`}
                  </span>
                  <span
                    className={`text-xs tabular-nums ${
                      auditMetrics.kpCoveragePct === 100 || (activePointsCount === 0 && totalMatchedCards > 0)
                        ? "text-[var(--ps-positive)]"
                        : "text-[var(--ps-warning)]"
                    }`}
                  >
                    {activePointsCount === 0 && totalMatchedCards > 0
                      ? t("auditPage.metricLinkedPagesCount", { count: auditMetrics.cardCoveredPages })
                      : `${auditMetrics.kpCoveragePct}%`}
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
                <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--ps-positive)]" />
                  <span>{t("auditPage.metricGroundingPass")}</span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-white tabular-nums">
                    {auditMetrics.verifiedKps}/{activePointsCount}
                  </span>
                  <span className="text-xs text-[var(--ps-positive)] tabular-nums">
                    {auditMetrics.groundingPct}%
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Page Coverage Heatmap Grid */}
          <section data-tour="audit-heatmap" className="space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-zinc-200">
                  {studyMode === "learn"
                    ? t("auditPage.heatmapTitleLearn")
                    : t("auditPage.heatmapTitleExam")}
                </span>
                <span className="rounded-full border border-zinc-700/80 bg-zinc-800/80 px-2.5 py-0.5 text-[11px] text-zinc-300 tabular-nums">
                  {t("auditPage.coverageComparisonPill", {
                    examCovered: auditMetrics.cardCoveredPages,
                    learnCovered: learnMetrics.coveredPages,
                    total: pages.length,
                  })}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/60" />
                  {t("auditPage.legendCovered")}
                </span>
                <span className="flex items-center gap-1 tabular-nums">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/70" />
                  {studyMode === "learn"
                    ? t("auditPage.legendUncoveredLearn", {
                        count: learnMetrics.uncoveredContentPages,
                      })
                    : t("auditPage.legendAlert", { count: redAlertCount })}
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-zinc-700" />
                  {t("auditPage.legendNonContent")}
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm border border-zinc-700 bg-zinc-900" />
                  {t("auditPage.legendPending")}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-10 gap-1.5 sm:grid-cols-12">
              {pages.map((p) => {
                const isSelected = p.pageNumber === selectedPageNum;
                const roleLabelMap: Record<string, string> = {
                  cover: t("auditPage.roleCover"),
                  toc: t("auditPage.roleToc"),
                  blank: t("auditPage.roleBlank"),
                };

                let style = "border-zinc-800 bg-zinc-950 text-zinc-400";
                let subLabel = "—";

                if (studyMode === "learn") {
                  const cov = learnCoverageByPage.get(p.pageNumber);
                  const teachCount = cov?.teachSteps.length ?? 0;
                  const checkCount = cov?.checkSteps.length ?? 0;
                  const totalCov = cov?.totalCount ?? 0;

                  if (totalCov > 0) {
                    style = "border-emerald-500/40 bg-emerald-500/15 text-emerald-200";
                    if (teachCount > 0 && checkCount > 0) {
                      subLabel = t("auditPage.cellLearnSummary", {
                        teach: teachCount,
                        check: checkCount,
                      });
                    } else if (teachCount > 0) {
                      subLabel = t("auditPage.cellLearnTeachOnly", { teach: teachCount });
                    } else {
                      subLabel = t("auditPage.cellLearnCheckOnly", { check: checkCount });
                    }
                  } else if (p.audited && p.pageRole !== "content") {
                    style = "border-zinc-700 bg-zinc-800/80 text-zinc-400";
                    subLabel = roleLabelMap[p.pageRole] ?? t("auditPage.roleContent");
                  } else if (p.audited && p.pageRole === "content") {
                    style = "border-rose-500/60 bg-rose-500/20 text-rose-200 font-semibold";
                    subLabel = t("auditPage.cellLearnUncovered");
                  } else if (p.needsVision) {
                    subLabel = t("auditPage.roleVision");
                  }
                } else {
                  const pageCardCount = matchedCardsByPage.get(p.pageNumber)?.length ?? 0;
                  if (p.audited) {
                    if (p.pageRole !== "content") {
                      style = "border-zinc-700 bg-zinc-800/80 text-zinc-400";
                    } else if (p.kpCount === 0 && pageCardCount === 0) {
                      style = "border-rose-500/60 bg-rose-500/20 text-rose-200 font-semibold";
                    } else {
                      style = "border-emerald-500/40 bg-emerald-500/15 text-emerald-200";
                    }
                  } else if (pageCardCount > 0) {
                    style = "border-emerald-500/40 bg-emerald-500/15 text-emerald-200";
                  }

                  subLabel = !p.audited
                    ? pageCardCount > 0
                      ? t("auditPage.cellCards", { count: pageCardCount })
                      : p.needsVision
                        ? t("auditPage.roleVision")
                        : "—"
                    : p.pageRole !== "content"
                      ? (roleLabelMap[p.pageRole] ?? t("auditPage.roleContent"))
                      : pageCardCount > 0
                        ? t("auditPage.cellKpsAndCards", { kps: p.kpCount, cards: pageCardCount })
                        : t("auditPage.cellKps", { kps: p.kpCount });
                }

                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPageNum(p.pageNumber)}
                    className={`flex flex-col items-center justify-center rounded-md border py-1.5 text-[11px] tabular-nums transition ${style} ${
                      isSelected ? "ring-2 ring-[var(--ps-accent)]" : "hover:brightness-125"
                    }`}
                  >
                    <span>P.{p.pageNumber}</span>
                    <span className="text-[9px] text-[var(--ps-text-secondary)]">
                      {subLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Split Inspector: Left = Real Slide Image, Right = Extracted KPs or Learn Coverage */}
          {selectedPage && (
            <div className="grid grid-cols-12 gap-5">
              <div className="col-span-6 space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-200 tabular-nums">
                    {t("auditPage.slideTitle", { page: selectedPage.pageNumber })}
                  </span>
                  <button
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleVisionRescanPage(selectedPage)}
                    className="ps-btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-40"
                  >
                    <ScanEye className="h-3.5 w-3.5 text-[var(--ps-warning)]" />
                    <span>{t("auditPage.visionRescanBtn")}</span>
                  </button>
                </div>

                {selectedPageImg ? (
                  <img
                    data-reading src={selectedPageImg}
                    alt={t("auditPage.slideAlt", { page: selectedPage.pageNumber })}
                    className="w-full rounded-lg border border-zinc-800 object-contain"
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                    {!selectedPage.rawText && t("auditPage.noCachedImage")}
                  </div>
                )}
                {selectedPage.rawText&&<div className="my-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed">
                  {highlightSource(selectedPage.rawText,selectedPagePoints.flatMap(k=>k.sourcePages?.filter(s=>s[0]===selectedPageNum).map(s=>s[1])??[k.sourceExcerpt]))}
                </div>}
              </div>

              {studyMode === "learn" ? (
                <div className="col-span-6 space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-zinc-200 tabular-nums">
                      {t("auditPage.learnInspectorTitle", { page: selectedPage.pageNumber })}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-zinc-500">
                        {t("auditPage.pageRoleLabel", { role: selectedPage.pageRole })}
                      </span>
                      {siblingLearnDeck && onOpenLearn && (
                        <button
                          type="button"
                          onClick={() => onOpenLearn(siblingLearnDeck.id)}
                          className="ps-btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px]"
                        >
                          <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>{t("auditPage.openLearnDeckBtn")}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {!selectedPageLearnCoverage || selectedPageLearnCoverage.totalCount === 0 ? (
                    <div className="space-y-2 rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-400">
                      <p className="font-medium text-zinc-300">{t("auditPage.learnPageEmpty")}</p>
                      <p className="text-[11px] text-zinc-500">{t("auditPage.learnPageEmptyHint")}</p>
                    </div>
                  ) : (
                    <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-zinc-400 tabular-nums">
                          {t("auditPage.learnLessonsCoveringTitle", {
                            count: selectedPageLearnCoverage.lessons.length,
                          })}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedPageLearnCoverage.lessons.map((lesson) => (
                            <span
                              key={lesson.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)] px-2.5 py-1 text-[11px] text-[var(--ps-text)]"
                            >
                              <GraduationCap className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                              <span>{lesson.title}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      {selectedPageLearnCoverage.teachSteps.length > 0 && (
                        <div className="space-y-1.5 border-t border-zinc-800 pt-2.5">
                          <div className="text-[11px] font-medium text-zinc-300 tabular-nums">
                            {t("auditPage.learnTeachStepsTitle", {
                              count: selectedPageLearnCoverage.teachSteps.length,
                            })}
                          </div>
                          <div className="space-y-1.5">
                            {selectedPageLearnCoverage.teachSteps.map((step) => (
                              <div
                                key={step.id}
                                className="rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] p-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-200">
                                    {step.stepType === "rescue_teach"
                                      ? t("auditPage.learnBadgeRescue")
                                      : t("auditPage.learnBadgeTeach")}
                                  </span>
                                  {step.cognitiveTier && (
                                    <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-secondary)]">
                                      {step.cognitiveTier}
                                    </span>
                                  )}
                                  <span className="font-medium text-[var(--ps-text)]">
                                    {step.title}
                                  </span>
                                </div>
                                {(step.keyTakeaway || step.bodyMarkdown) && (
                                  <div className="mt-1.5 line-clamp-2 text-[11px] text-zinc-300">
                                    <RichText
                                      text={step.keyTakeaway || step.bodyMarkdown}
                                      revealCloze
                                    />
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedPageLearnCoverage.checkSteps.length > 0 && (
                        <div className="space-y-1.5 border-t border-zinc-800 pt-2.5">
                          <div className="text-[11px] font-medium text-zinc-300 tabular-nums">
                            {t("auditPage.learnCheckStepsTitle", {
                              count: selectedPageLearnCoverage.checkSteps.length,
                            })}
                          </div>
                          <div className="space-y-1.5">
                            {selectedPageLearnCoverage.checkSteps.map((step) => (
                              <div
                                key={step.id}
                                className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-[11px]"
                              >
                                <div className="mb-1 flex items-center gap-1.5 text-[10px]">
                                  <span className="rounded border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-1.5 py-0.5 font-mono font-medium text-[var(--ps-text)]">
                                    {step.stepType === "boss_card"
                                      ? t("auditPage.learnBadgeBoss")
                                      : t("auditPage.learnBadgeCheck")}
                                  </span>
                                  {step.cognitiveTier && (
                                    <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[var(--ps-text-secondary)]">
                                      {step.cognitiveTier}
                                    </span>
                                  )}
                                  {step.title && (
                                    <span className="truncate text-zinc-400">{step.title}</span>
                                  )}
                                </div>
                                <div className="line-clamp-3 text-zinc-200">
                                  <RichText
                                    text={step.card?.question || step.microPrompt || step.title}
                                    revealCloze={false}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="col-span-6 space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200 tabular-nums">
                    {t("auditPage.extractedKpsTitle", { count: selectedPagePoints.length })}
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    {t("auditPage.pageRoleLabel", { role: selectedPage.pageRole })}
                  </span>
                </div>

                {selectedPagePoints.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                    {selectedPage.audited
                      ? t("auditPage.zeroKpHint")
                      : selectedPageCards.length > 0
                        ? t("auditPage.linkedCardsNotAudited", { count: selectedPageCards.length })
                        : t("auditPage.notAuditedYet")}
                  </div>
                ) : (
                  <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                    {selectedPagePoints.map((kp) => {
                      const active = kp.status === "active";
                      const tierColor =
                        kp.priorityTier === "S"
                          ? "text-[var(--ps-negative)]"
                          : kp.priorityTier === "A"
                            ? "text-[var(--ps-warning)]"
                            : "text-[var(--ps-text-secondary)]";
                      const groundingColor =
                        kp.groundingStatus === "verified"
                          ? "text-[var(--ps-positive)]"
                          : kp.groundingStatus === "vision"
                            ? "text-[var(--ps-info)]"
                            : kp.groundingStatus === "weak"
                              ? "text-[var(--ps-warning)]"
                              : "text-[var(--ps-text-muted)]";
                      const groundingLabel =
                        kp.groundingStatus === "verified"
                          ? t("auditPage.groundingVerified")
                          : kp.groundingStatus === "vision"
                            ? t("auditPage.groundingVision")
                            : kp.groundingStatus === "weak"
                              ? t("auditPage.groundingWeak")
                              : t("auditPage.groundingUnverified");

                      return (
                        <div
                          key={kp.id}
                          className={`rounded-lg border p-3 text-xs transition ${
                            active
                              ? "border-[var(--ps-hairline-strong)] bg-[var(--ps-card)]"
                              : "border-[var(--ps-hairline)] bg-[var(--ps-card)] opacity-50"
                          }`}
                        >
                          <div className="flex flex-wrap gap-2 mb-1">{kp.sourcePages?.map(([n,s])=><button key={n} onClick={()=>setSelectedPageNum(n)} className="underline">P{n} <mark>{s.slice(0,80)}</mark></button>)}</div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${tierColor}`}
                                >
                                  {kp.priorityTier || "B"}
                                </span>
                                <span className="font-medium text-[var(--ps-text)]">{kp.title}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                                <span className={groundingColor}>{groundingLabel}</span>
                                {kp.cardCount > 0 && (
                                  <>
                                    <span>·</span>
                                    <span className="text-[var(--ps-text-secondary)]">
                                      {t("auditPage.kpCardCount", { count: kp.cardCount })}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                title={t("auditPage.cycleImportanceTitle")}
                                onClick={async () => {
                                  const nextImp = kp.importance >= 3 ? 1 : kp.importance + 1;
                                  await setKpImportance(kp.id, nextImp);
                                  if (activeDocId) await refreshActiveDoc(activeDocId);
                                }}
                                className={`flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] transition ${
                                  kp.importance >= 2
                                    ? "border-[var(--ps-warning)] bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]"
                                    : "border-[var(--ps-hairline)] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)]"
                                }`}
                              >
                                <Star className="h-3 w-3" />
                                <span>
                                  {kp.importance === 3
                                    ? t("auditPage.impCore")
                                    : kp.importance === 2
                                      ? t("auditPage.impKey")
                                      : t("auditPage.impNormal")}
                                </span>
                              </button>
                              <button
                                onClick={async () => {
                                  await toggleKnowledgePointStatus(
                                    kp.id,
                                    active ? "ignored" : "active",
                                  );
                                  if (activeDocId) await refreshActiveDoc(activeDocId);
                                }}
                                className="rounded border border-[var(--ps-hairline)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-secondary)] hover:border-[var(--ps-accent)]"
                              >
                                {active ? t("auditPage.kpKeep") : t("auditPage.kpIgnored")}
                              </button>
                            </div>
                          </div>
                          <div className="mt-1.5 text-zinc-200">
                            <RichText text={kp.summary} revealCloze />
                          </div>
                          {kp.priorityReason && (
                            <div className="mt-1.5 text-[10px] text-zinc-400">
                              {t("auditPage.evidencePrefix")}
                              <span className="text-zinc-300">{kp.priorityReason}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedPageCards.length > 0 && (
                  <div className="space-y-1.5 border-t border-zinc-800 pt-3">
                    <div className="text-[11px] font-medium text-zinc-300 tabular-nums">
                      {t("auditPage.linkedCardsOnPage", {
                        page: selectedPage.pageNumber,
                        count: selectedPageCards.length,
                      })}
                    </div>
                    <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {selectedPageCards.map((card) => (
                        <div
                          key={card.id}
                          className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-[11px]"
                        >
                          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-zinc-400">
                            <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[var(--ps-text-secondary)]">
                              {card.cardType.toUpperCase()}
                            </span>
                            <span>{card.sourceTitle}</span>
                            {points.find(k=>k.id===card.knowledgePointId)?.sourcePages?.map(([n,s])=><button className="underline" title={s} key={n} onClick={()=>setSelectedPageNum(n)}>P{n}</button>)}
                          </div>
                          <div className="line-clamp-2 text-zinc-200">
                            <RichText text={card.question} revealCloze={false} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function highlightSource(text:string,quotes:string[]){
 const matches=quotes.filter(Boolean).map(s=>({i:text.indexOf(s),s})).filter(x=>x.i>=0).sort((a,b)=>a.i-b.i);
 const parts=[];let cursor=0;
 for(const {i,s} of matches){
  if(i<cursor)continue;
  parts.push(text.slice(cursor,i),<mark key={i}>{s}</mark>);cursor=i+s.length;
 }
 return [...parts,text.slice(cursor)];
}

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
  Grid2x2Check,
  Loader2,
  ScanEye,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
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
import type { CardRecord, DeckRecord } from "../../shared/types";
import {
  runExamEvidenceRanking,
  runIndependentReverseAudit,
  runStage1ChunkAudit,
  runStage2DualCardGeneration,
} from "../pipeline/aiPipeline";
import { parseCoursewareFile } from "../pipeline/coursewareParser";

interface AuditPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onRefreshDecks: () => Promise<void>;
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

export function AuditPage({ decks, selectedDeckId, onRefreshDecks }: AuditPageProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";

  const [targetDeckId, setTargetDeckId] = useState(selectedDeckId || "starter_deck");
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [points, setPoints] = useState<KnowledgePointRecord[]>([]);
  const [deckCards, setDeckCards] = useState<CardRecord[]>([]);
  const [selectedPageNum, setSelectedPageNum] = useState<number>(1);
  const [selectedPageImg, setSelectedPageImg] = useState<string | null>(null);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const cancelPipelineRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showExamContext, setShowExamContext] = useState(false);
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

  // Sync targetDeckId when parent selectedDeckId changes or decks load
  useEffect(() => {
    if (selectedDeckId && selectedDeckId !== "all" && decks.some((d) => d.id === selectedDeckId)) {
      setTargetDeckId(selectedDeckId);
    } else if (decks.length > 0 && !decks.some((d) => d.id === targetDeckId)) {
      setTargetDeckId(decks[0].id);
    }
  }, [selectedDeckId, decks, targetDeckId]);

  const deckDocuments = useMemo(
    () => documents.filter((d) => d.deckId === targetDeckId),
    [documents, targetDeckId],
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
      listKnowledgePoints(docId),
    ]);
    setPages(p);
    setPoints(kps);
  }, []);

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

  const handleDeleteDocument = async (doc: DocumentRecord) => {
    const confirmed = window.confirm(
      isZh
        ? `确定删除课件「${doc.filename}」？\n将清理该课件的原页图片缓存与考点清单（已生成的复习卡片仍保留在牌组中）。`
        : `Delete courseware "${doc.filename}"?\nThis removes its cached slide images and knowledge points (existing cards stay in the deck).`,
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
      setSuccessMessage(
        isZh ? `已删除课件「${doc.filename}」。` : `Deleted "${doc.filename}".`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const effectiveDeckId = activeDoc?.deckId ?? targetDeckId;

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
    () => points.filter((kp) => kp.pageNumber === selectedPageNum),
    [points, selectedPageNum],
  );

  const matchedCardsByPage = useMemo(() => {
    const map = new Map<number, CardRecord[]>();
    if (!activeDoc) return map;
    const validDocIds = new Set(deckDocuments.map((d) => d.id));
    for (const card of deckCards) {
      if (!doesCardMatchDocument(card, activeDoc, validDocIds)) continue;
      const list = map.get(card.pageNumber);
      if (list) {
        list.push(card);
      } else {
        map.set(card.pageNumber, [card]);
      }
    }
    return map;
  }, [activeDoc, deckCards, deckDocuments]);

  const totalMatchedCards = useMemo(() => {
    let sum = 0;
    for (const list of matchedCardsByPage.values()) sum += list.length;
    return sum;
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

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      setBusyMessage(isZh ? `正在本地解析 ${file.name}...` : `Parsing ${file.name}...`);
      const aiSettings = await getAiSettings();
      const parsed = await parseCoursewareFile(
        file,
        (cur, total) => {
          setBusyMessage(
            isZh
              ? `正在逐页提取与渲染原页缓存 (${cur}/${total})...`
              : `Extracting & caching slides (${cur}/${total})...`,
          );
        },
        aiSettings,
      );
      setBusyMessage(isZh ? "正在保存原页缓存到本地 SQLite..." : "Saving pages to SQLite...");
      const doc = await createDocumentWithPages({
        deckId: targetDeckId,
        filename: file.name,
        fileType: parsed.fileType,
        pages: parsed.pages,
      });
      await refreshDocuments();
      setActiveDocId(doc.id);
      setSelectedPageNum(1);
      await refreshActiveDoc(doc.id);
      setSuccessMessage(
        isZh
          ? `已解析 ${doc.totalPages} 页并缓存原页截图！接下来点击「阶段一：分片盘点考点」。`
          : `Parsed & cached ${doc.totalPages} pages! Click Stage 1 to run inventory.`,
      );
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
        throw new Error(
          isZh
            ? "请先在左侧「模型与设置」中填写 API Key（或配置本地 Ollama）。"
            : "Please configure your API Key in AI & Settings first.",
        );
      }

      const pending = pages.filter((p) => !p.audited);
      const targets = onlyUncovered
        ? uncoveredPagesByCards
        : pending.length > 0
          ? pending
          : pages;

      if (targets.length === 0) {
        setSuccessMessage(
          isZh ? "所有页面均已盘点或已有卡片覆盖！" : "All pages are already audited or card-covered!",
        );
        return;
      }

      const chunkSize = Math.max(5, Math.min(25, settings.chunkSize || 15));
      const totalBatches = Math.ceil(targets.length / chunkSize);
      cancelPipelineRef.current = false;

      for (let i = 0; i < targets.length; i += chunkSize) {
        if (cancelPipelineRef.current) {
          setSuccessMessage(
            isZh
              ? "已手动停止盘点，已完成批次进度已安全保存到 SQLite（支持断点续传）。"
              : "Audit stopped. Completed batches are saved in SQLite and can resume anytime.",
          );
          return;
        }
        const batchIndex = Math.floor(i / chunkSize) + 1;
        const chunk = targets.slice(i, i + chunkSize);
        const startP = chunk[0].pageNumber;
        const endP = chunk[chunk.length - 1].pageNumber;
        const stageLabel = onlyUncovered ? "① 仅盘点未覆盖页" : "① 全量逐页盘点";
        const bridgeTitle =
          totalBatches > 1
            ? `${stageLabel} · 第 ${batchIndex}/${totalBatches} 批（P.${startP}–P.${endP}）`
            : `${stageLabel}（P.${startP}–P.${endP}）`;
        setBusyMessage(
          isZh
            ? `阶段一分片盘点中：第 ${batchIndex}/${totalBatches} 批（P.${startP}–P.${endP}，共 ${targets.length} 页）...`
            : `Stage 1 auditing batch ${batchIndex}/${totalBatches} (P.${startP}–P.${endP})...`,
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

      setSuccessMessage(
        isZh
          ? "阶段一逐页盘点完成！请检查热力表中标红的 0 考点页（可一键视觉重扫），确认无误后点击阶段二生成双轨卡。"
          : "Stage 1 complete! Check any red 0-KP pages, then run Stage 2 to generate dual-track cards.",
      );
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
      setBusyMessage(
        isZh
          ? `正在用视觉模型重扫第 ${page.pageNumber} 页原图...`
          : `Vision rescanning slide P.${page.pageNumber}...`,
      );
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
        isZh
          ? `第 ${page.pageNumber} 页视觉重扫完成，提取到 ${result.knowledgePoints.length} 个考点。`
          : `Vision rescan of P.${page.pageNumber} extracted ${result.knowledgePoints.length} KPs.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveExamContext = async () => {
    await saveDeckExamContext({ ...examContext, deckId: effectiveDeckId });
    setSuccessMessage(
      isZh
        ? "已保存本课程的教师重点、历年真题与复习深度配置！"
        : "Saved exam evidence context & study depth!",
    );
  };

  const handleRunReverseAudit = async () => {
    if (!activeDoc) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const settings = await getAiSettings();
      const contentPages = pages.filter((p) => p.audited && p.pageRole === "content");
      if (contentPages.length === 0) {
        throw new Error(
          isZh ? "请先完成阶段一逐页盘点，再执行独立反向审计。" : "Run Stage 1 before Reverse Audit.",
        );
      }
      const chunkSize = Math.max(5, Math.min(20, settings.chunkSize || 12));
      const totalBatches = Math.ceil(contentPages.length / chunkSize);
      let totalAdded = 0;

      for (let i = 0; i < contentPages.length; i += chunkSize) {
        const batchIndex = Math.floor(i / chunkSize) + 1;
        const chunk = contentPages.slice(i, i + chunkSize);
        const pageSet = new Set(chunk.map((c) => c.pageNumber));
        const chunkExisting = points.filter((kp) => pageSet.has(kp.pageNumber));
        const bridgeTitle =
          totalBatches > 1
            ? `② 独立反向审计 · 第 ${batchIndex}/${totalBatches} 批（P.${chunk[0].pageNumber}–P.${chunk[chunk.length - 1].pageNumber}）`
            : `② 独立反向审计（P.${chunk[0].pageNumber}–P.${chunk[chunk.length - 1].pageNumber}）`;
        setBusyMessage(
          isZh
            ? `独立反向审计查漏中：第 ${batchIndex}/${totalBatches} 批（P.${chunk[0].pageNumber}–P.${chunk[chunk.length - 1].pageNumber}）...`
            : `Reverse auditing pages ${chunk[0].pageNumber}–${chunk[chunk.length - 1].pageNumber}...`,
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
        isZh
          ? totalAdded > 0
            ? `独立反向审计完成！额外补漏 ${totalAdded} 个易忽略知识点（条件/例外/细节），已无损追加至清单。`
            : "独立反向审计完成！未发现明显遗漏的实质性知识点。"
          : `Reverse audit complete! Added ${totalAdded} missed KPs.`,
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
          isZh
            ? `应试证据 S–D 分级中 (${Math.min(i + batchSize, activePoints.length)}/${activePoints.length} 考点)...`
            : `Ranking KPs (${Math.min(i + batchSize, activePoints.length)}/${activePoints.length})...`,
        );
        const rankings = await runExamEvidenceRanking(settings, batch, savedCtx);
        if (rankings.length > 0) {
          totalRanked += await updateKpPriorities(rankings);
        }
      }

      await refreshActiveDoc(activeDoc.id);
      await onRefreshDecks();
      setSuccessMessage(
        isZh
          ? `已完成 ${totalRanked} 个考点的 S/A/B/C/D 应试证据分级，并同步更新 FSRS 考试优先级权重！`
          : `Ranked ${totalRanked} KPs across S/A/B/C/D tiers and synced FSRS priority weights!`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunStage2 = async (onlyUncovered = false) => {
    if (!activeDoc) return;
    let pool = onlyUncovered
      ? activePoints.filter((kp) => kp.cardCount === 0)
      : activePoints;

    // Respect studyDepth mode (default 'full' keeps 100% of active KPs!)
    if (!onlyUncovered && examContext.studyDepth === "exam") {
      pool = pool.filter((kp) => ["S", "A", "B"].includes(kp.priorityTier || "B"));
    } else if (!onlyUncovered && examContext.studyDepth === "cram") {
      pool = pool.filter((kp) => ["S", "A"].includes(kp.priorityTier || "B"));
    }

    const targetKps = pool;
    if (targetKps.length === 0) {
      setErrorMessage(
        isZh
          ? "当前深度模式下没有匹配的考点（建议切回 Full 全量模式，或先运行「应试证据分级」）。"
          : "No KPs match the current study depth filter.",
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
      const batchSize = 8;
      const totalBatches = Math.ceil(targetKps.length / batchSize);

      for (let i = 0; i < targetKps.length; i += batchSize) {
        const batchIndex = Math.floor(i / batchSize) + 1;
        const batch = targetKps.slice(i, i + batchSize);
        const bridgeTitle =
          totalBatches > 1
            ? `④ 深度应试制卡 · 第 ${batchIndex}/${totalBatches} 批`
            : `④ 深度应试制卡`;
        setBusyMessage(
          isZh
            ? `阶段二深度应试制卡中 (${Math.min(i + batchSize, targetKps.length)}/${targetKps.length} 考点，S/A 级附带场景应用卡)...`
            : `Stage 2 generating exam cards (${Math.min(i + batchSize, targetKps.length)}/${targetKps.length} KPs)...`,
        );
        const res = await runStage2DualCardGeneration(
          settings,
          activeDoc.deckId,
          activeDoc.id,
          activeDoc.filename,
          batch,
          examContext,
          bridgeTitle,
        );
        const count = await importCardsBatch(res.cards);
        totalInserted += count;
        totalMissing += res.missingKpIds.length;
        totalFixes += res.qualityFixes;
      }

      await refreshActiveDoc(activeDoc.id);
      await onRefreshDecks();
      setSuccessMessage(
        isZh
          ? `已入库/无损更新 ${totalInserted} 张应试卡片（保留历史 FSRS 进度）${totalFixes > 0 ? `，自动修复格式 ${totalFixes} 处` : ""}${totalMissing > 0 ? `，仍有 ${totalMissing} 个考点待补齐` : "，目标考点 100% 出卡"}！`
          : `Saved/updated ${totalInserted} exam cards (FSRS history preserved).`,
      );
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
          <div className="flex items-center gap-2">
            <Grid2x2Check className="h-5 w-5 text-indigo-400" />
            <h1 className="text-xl font-semibold text-white">
              {isZh ? "100% 考点覆盖核对表与 AI 制卡" : "100% Coverage Audit & AI Card Pipeline"}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {isZh
              ? "上传 PDF / PPTX → 本地零 Python 提取与原页缓存 → 阶段一逐页盘点核对 → 阶段二双轨卡片直出入库。"
              : "Upload PDF/PPTX → Local slide cache → Stage 1 page-by-page audit → Stage 2 dual-track card generation."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={targetDeckId}
            onChange={(e) => setTargetDeckId(e.target.value)}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400">
            <FileUp className="h-3.5 w-3.5" />
            <span>{isZh ? "上传 PDF / PPTX" : "Upload PDF / PPTX"}</span>
            <input
              type="file"
              accept=".pdf,.pptx"
              disabled={Boolean(busyMessage)}
              onChange={(e) => void handleUploadFile(e)}
              className="hidden"
            />
          </label>
        </div>
      </header>

      {/* Status Banners */}
      {busyMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-200">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
            <span>{busyMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelPipelineRef.current = true;
              setBusyMessage(isZh ? "正在等待当前批次完成后停止..." : "Stopping after current batch...");
            }}
            className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25"
          >
            {isZh ? "停止任务" : "Stop"}
          </button>
        </div>
      )}
      {errorMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}
      {successMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Collapsible Exam Evidence Context Panel (Teacher Notes + Syllabus + Past Exams + Study Depth) */}
      <section className="rounded-xl border border-indigo-500/25 bg-indigo-500/5">
        <button
          onClick={() => setShowExamContext((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-indigo-400" />
            <span className="font-medium text-white">
              {isZh
                ? "应试证据上下文（老师强调重点 / 考试大纲 / 历年真题 / 复习深度）"
                : "Exam Evidence Context (Teacher Hints / Syllabus / Past Exams / Depth)"}
            </span>
            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-200">
              {examContext.studyDepth === "full"
                ? isZh
                  ? "Full 全量不删减（推荐）"
                  : "Full (Recommended)"
                : examContext.studyDepth === "exam"
                  ? isZh
                    ? "Exam 仅 S/A/B 级"
                    : "Exam (S/A/B)"
                  : isZh
                    ? "Cram 仅 S/A 突击"
                    : "Cram (S/A)"}
            </span>
            {(examContext.teacherNotes.trim() || examContext.pastExams.trim()) && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                {isZh ? "已录入应试证据" : "Evidence Added"}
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
          <div className="space-y-3 border-t border-indigo-500/20 px-4 py-3.5 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-300">
                  {isZh
                    ? "教师强调重点 / 课堂录音转写 / 官方考试大纲"
                    : "Teacher Emphasis / Lecture Transcript / Syllabus"}
                </label>
                <textarea
                  rows={4}
                  value={examContext.teacherNotes}
                  onChange={(e) =>
                    setExamContext({ ...examContext, teacherNotes: e.target.value })
                  }
                  placeholder={
                    isZh
                      ? "粘贴老师口头强调会考的章节、复习范围、课堂录音重点..."
                      : "Paste teacher emphasis, exam scope, or syllabus..."
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-300">
                  {isZh
                    ? "历年真题 / 作业题 / 课堂例题与评分标准"
                    : "Past Exams / Homework / Grading Rubric"}
                </label>
                <textarea
                  rows={4}
                  value={examContext.pastExams}
                  onChange={(e) =>
                    setExamContext({ ...examContext, pastExams: e.target.value })
                  }
                  placeholder={
                    isZh
                      ? "粘贴往年试题、平时作业题干或高频题型，供 AI 判断 A 级高频考点与贴合真题难度出题..."
                      : "Paste past exam questions or homework to rank high-frequency topics..."
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-400">
                  {isZh ? "阶段二出题深度：" : "Stage 2 Depth:"}
                </span>
                {(
                  [
                    ["full", isZh ? "Full 全量（不提前删减，强烈推荐）" : "Full (Recommended)"],
                    ["exam", isZh ? "Exam 应试（S/A/B 级）" : "Exam (S/A/B)"],
                    ["cram", isZh ? "Cram 突击（仅 S/A 级）" : "Cram (S/A only)"],
                  ] as [StudyDepthMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => setExamContext({ ...examContext, studyDepth: mode })}
                    className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                      examContext.studyDepth === mode
                        ? "border-indigo-500 bg-indigo-500/20 font-medium text-white"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => void handleSaveExamContext()}
                className="rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
              >
                {isZh ? "保存应试证据" : "Save Evidence"}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Document Tabs (scoped to selected deck) */}
      {deckDocuments.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/20 p-12 text-center text-xs text-zinc-500">
          {isZh
            ? "当前所选牌组尚未上传课件。点击右上角「上传 PDF / PPTX」即可关联到该牌组并开始 100% 考点制卡。"
            : "No courseware uploaded for this deck yet. Upload a PDF or PPTX to start."}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {deckDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className={`inline-flex items-center gap-1 rounded-lg border pl-3 pr-1.5 py-1.5 text-xs transition ${
                    doc.id === activeDocId
                      ? "border-indigo-500 bg-indigo-500/15 font-medium text-white"
                      : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700"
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
                    <span className="ml-2 text-[10px] text-zinc-400">{doc.totalPages}p</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteDocument(doc);
                    }}
                    disabled={Boolean(busyMessage)}
                    title={isZh ? "删除此课件" : "Delete courseware"}
                    className="ml-1 rounded p-0.5 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={Boolean(busyMessage) || !activeDoc}
                onClick={() => void handleRunStage1(false)}
                className="flex items-center gap-1.5 rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{isZh ? "① 全量逐页盘点" : "1. Full Page Audit"}</span>
              </button>
              {uncoveredPagesByCards.length > 0 && auditMetrics.cardCoveredPages > 0 && (
                <button
                  disabled={Boolean(busyMessage) || !activeDoc}
                  onClick={() => void handleRunStage1(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                  title={
                    isZh
                      ? "仅对尚未有导入卡片覆盖且未盘点的页码运行盘点"
                      : "Audit only pages without imported cards"
                  }
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>
                    {isZh
                      ? `① 仅盘点未覆盖页 (${uncoveredPagesByCards.length})`
                      : `1. Audit Uncovered (${uncoveredPagesByCards.length})`}
                  </span>
                </button>
              )}
              <button
                disabled={Boolean(busyMessage) || !activeDoc || auditMetrics.auditedPages === 0}
                onClick={() => void handleRunReverseAudit()}
                className="flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                title={isZh ? "拿原始课件文本反向审查已提取清单，补齐遗漏的公式条件、例外与细节" : "Cross-check raw slides to catch missed concepts"}
              >
                <SearchCheck className="h-3.5 w-3.5" />
                <span>{isZh ? "② 独立反向审计(查漏)" : "2. Reverse Audit"}</span>
              </button>
              <button
                disabled={Boolean(busyMessage) || activePointsCount === 0}
                onClick={() => void handleRunEvidenceRanking()}
                className="flex items-center gap-1.5 rounded-lg border border-fuchsia-500/50 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 disabled:opacity-40"
                title={isZh ? "结合教师重点、大纲与历年真题进行 S/A/B/C/D 分级并同步 FSRS 权重" : "Rank KPs S-D using exam evidence"}
              >
                <Award className="h-3.5 w-3.5" />
                <span>{isZh ? "③ 应试证据分级(S-D)" : "3. S-D Ranking"}</span>
              </button>
              {auditMetrics.uncoveredKps > 0 && auditMetrics.coveredKps > 0 && (
                <button
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handleRunStage2(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {isZh
                      ? `补齐未出卡 (${auditMetrics.uncoveredKps})`
                      : `Backfill Missing (${auditMetrics.uncoveredKps})`}
                  </span>
                </button>
              )}
              <button
                disabled={Boolean(busyMessage) || activePointsCount === 0}
                onClick={() => void handleRunStage2(false)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {isZh
                    ? `④ 深度应试制卡 (${activePointsCount} 考点)`
                    : `4. Generate Cards (${activePointsCount} KPs)`}
                </span>
              </button>
            </div>
          </div>

          {/* 3-Metric Coverage Quality Audit Dashboard */}
          <section className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
              <div className="text-[11px] text-zinc-400">
                {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                  ? isZh
                    ? "已关联卡片覆盖页数"
                    : "Card-Covered Pages"
                  : isZh
                    ? "页面盘点覆盖率"
                    : "Page Audit Coverage"}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-semibold text-white">
                  {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                    ? `${auditMetrics.cardCoveredPages}/${auditMetrics.totalPages}`
                    : `${auditMetrics.auditedPages}/${auditMetrics.totalPages}`}
                </span>
                <span className="text-xs text-indigo-300">
                  {auditMetrics.auditedPages === 0 && auditMetrics.cardCoveredPages > 0
                    ? `${auditMetrics.effectivePagePct}%`
                    : `${auditMetrics.pagePct}%`}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
              <div className="text-[11px] text-zinc-400">
                {activePointsCount === 0 && totalMatchedCards > 0
                  ? isZh
                    ? "已关联导入卡片"
                    : "Linked Imported Cards"
                  : isZh
                    ? "知识点出卡覆盖率"
                    : "KP Card Coverage"}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-semibold text-white">
                  {activePointsCount === 0 && totalMatchedCards > 0
                    ? isZh
                      ? `${totalMatchedCards} 张`
                      : `${totalMatchedCards} cards`
                    : `${auditMetrics.coveredKps}/${activePointsCount}`}
                </span>
                <span
                  className={`text-xs ${
                    auditMetrics.kpCoveragePct === 100 || (activePointsCount === 0 && totalMatchedCards > 0)
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  {activePointsCount === 0 && totalMatchedCards > 0
                    ? isZh
                      ? `覆盖 ${auditMetrics.cardCoveredPages} 页`
                      : `${auditMetrics.cardCoveredPages} pages`
                    : `${auditMetrics.kpCoveragePct}%`}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5">
              <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>{isZh ? "原文证据核验通过率" : "Evidence Grounding Pass"}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-semibold text-white">
                  {auditMetrics.verifiedKps}/{activePointsCount}
                </span>
                <span className="text-xs text-emerald-300">{auditMetrics.groundingPct}%</span>
              </div>
            </div>
          </section>

          {/* Page Coverage Heatmap Grid */}
          <section className="space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-200">
                {isZh ? "逐页覆盖热力表（点击任意页查看原图与考点）" : "Page Coverage Heatmap"}
              </span>
              <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/60" />
                  {isZh ? "已覆盖" : "Covered"}
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/70" />
                  {isZh ? `0 考点告警 (${redAlertCount})` : `0-KP Alert (${redAlertCount})`}
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-zinc-700" />
                  {isZh ? "封面/目录/空白" : "Cover/TOC"}
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm border border-zinc-700 bg-zinc-900" />
                  {isZh ? "待盘点" : "Pending"}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-10 gap-1.5 sm:grid-cols-12">
              {pages.map((p) => {
                const isSelected = p.pageNumber === selectedPageNum;
                const pageCardCount = matchedCardsByPage.get(p.pageNumber)?.length ?? 0;
                let style = "border-zinc-800 bg-zinc-950 text-zinc-400";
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
                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPageNum(p.pageNumber)}
                    className={`flex flex-col items-center justify-center rounded-md border py-1.5 text-[11px] transition ${style} ${
                      isSelected ? "ring-2 ring-indigo-400" : "hover:brightness-125"
                    }`}
                  >
                    <span>P.{p.pageNumber}</span>
                    <span className="text-[9px] opacity-80">
                      {!p.audited
                        ? pageCardCount > 0
                          ? isZh
                            ? `${pageCardCount}卡`
                            : `${pageCardCount}c`
                          : p.needsVision
                            ? "VL"
                            : "—"
                        : p.pageRole !== "content"
                          ? p.pageRole
                          : pageCardCount > 0
                            ? `${p.kpCount}点·${pageCardCount}卡`
                            : `${p.kpCount}点`}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Split Inspector: Left = Real Slide Image, Right = Extracted KPs */}
          {selectedPage && (
            <div className="grid grid-cols-12 gap-5">
              <div className="col-span-6 space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-200">
                    {isZh ? `第 ${selectedPage.pageNumber} 页原件` : `Slide P.${selectedPage.pageNumber}`}
                  </span>
                  <button
                    disabled={Boolean(busyMessage)}
                    onClick={() => void handleVisionRescanPage(selectedPage)}
                    className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                  >
                    <ScanEye className="h-3.5 w-3.5" />
                    <span>{isZh ? "视觉模型重扫此页" : "Vision Rescan Page"}</span>
                  </button>
                </div>

                {selectedPageImg ? (
                  <img
                    src={selectedPageImg}
                    alt={`Slide ${selectedPage.pageNumber}`}
                    className="w-full rounded-lg border border-zinc-800 object-contain"
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                    No cached preview image
                  </div>
                )}
              </div>

              <div className="col-span-6 space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200">
                    {isZh
                      ? `本页提取考点 (${selectedPagePoints.length})`
                      : `Extracted KPs (${selectedPagePoints.length})`}
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Role: {selectedPage.pageRole}
                  </span>
                </div>

                {selectedPagePoints.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                    {selectedPage.audited
                      ? isZh
                        ? "本页当前 0 考点。如果画面含图表/公式，请点左侧「视觉模型重扫此页」。"
                        : "0 KPs on this slide. Click Vision Rescan if it has diagrams or formulas."
                      : selectedPageCards.length > 0
                        ? isZh
                          ? `本页尚未跑 AI 盘点，但已关联 ${selectedPageCards.length} 张导入卡片（见下方）。`
                          : `Not AI-audited yet, but ${selectedPageCards.length} imported card(s) cover this page.`
                        : isZh
                          ? "尚未盘点，请点击上方「① 全量逐页盘点」。"
                          : "Not audited yet. Run Stage 1 above."}
                  </div>
                ) : (
                  <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                    {selectedPagePoints.map((kp) => {
                      const active = kp.status === "active";
                      return (
                        <div
                          key={kp.id}
                          className={`rounded-lg border p-3 text-xs transition ${
                            active
                              ? "border-zinc-700 bg-zinc-950/70"
                              : "border-zinc-800/60 bg-zinc-950/30 opacity-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  kp.priorityTier === "S"
                                    ? "bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/40"
                                    : kp.priorityTier === "A"
                                      ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/40"
                                      : kp.priorityTier === "B"
                                        ? "bg-indigo-500/20 text-indigo-200"
                                        : kp.priorityTier === "C"
                                          ? "bg-sky-500/15 text-sky-200"
                                          : "bg-zinc-800 text-zinc-400"
                                }`}
                              >
                                {kp.priorityTier || "B"}
                              </span>
                              <span className="font-medium text-indigo-300">{kp.title}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] ${
                                  kp.groundingStatus === "verified"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : kp.groundingStatus === "vision"
                                      ? "bg-sky-500/15 text-sky-300"
                                      : kp.groundingStatus === "weak"
                                        ? "bg-amber-500/15 text-amber-300"
                                        : "bg-zinc-800 text-zinc-400"
                                }`}
                              >
                                {kp.groundingStatus === "verified"
                                  ? isZh
                                    ? "原文已核验"
                                    : "Verified"
                                  : kp.groundingStatus === "vision"
                                    ? isZh
                                      ? "视觉提取"
                                      : "Vision"
                                    : kp.groundingStatus === "weak"
                                      ? isZh
                                        ? "弱匹配"
                                        : "Weak"
                                      : isZh
                                        ? "待复核"
                                        : "Unverified"}
                              </span>
                              {kp.cardCount > 0 && (
                                <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                  {isZh ? `已出 ${kp.cardCount} 卡` : `${kp.cardCount} cards`}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                title={isZh ? "切换考点重要度（影响考试优先级队列）" : "Cycle exam importance"}
                                onClick={async () => {
                                  const nextImp = kp.importance >= 3 ? 1 : kp.importance + 1;
                                  await setKpImportance(kp.id, nextImp);
                                  if (activeDocId) await refreshActiveDoc(activeDocId);
                                }}
                                className={`flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] transition ${
                                  kp.importance >= 2
                                    ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                                    : "border-zinc-700 text-zinc-400 hover:border-amber-500/40"
                                }`}
                              >
                                <Star className="h-3 w-3" />
                                <span>{kp.importance === 3 ? "核心" : kp.importance === 2 ? "重点" : "普通"}</span>
                              </button>
                              <button
                                onClick={async () => {
                                  await toggleKnowledgePointStatus(
                                    kp.id,
                                    active ? "ignored" : "active",
                                  );
                                  if (activeDocId) await refreshActiveDoc(activeDocId);
                                }}
                                className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-indigo-500"
                              >
                                {active ? (isZh ? "保留" : "Keep") : isZh ? "已忽略" : "Ignored"}
                              </button>
                            </div>
                          </div>
                          <div className="mt-1 text-zinc-200">
                            <RichText text={kp.summary} revealCloze />
                          </div>
                          {kp.priorityReason && (
                            <div className="mt-1.5 text-[10px] text-zinc-400">
                              {isZh ? "分级依据：" : "Evidence: "}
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
                    <div className="text-[11px] font-medium text-zinc-300">
                      {isZh
                        ? `本页已关联卡片 (${selectedPageCards.length})`
                        : `Linked Cards on P.${selectedPage.pageNumber} (${selectedPageCards.length})`}
                    </div>
                    <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {selectedPageCards.map((card) => (
                        <div
                          key={card.id}
                          className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-[11px]"
                        >
                          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-zinc-400">
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-300">
                              {card.cardType.toUpperCase()}
                            </span>
                            <span>{card.sourceTitle}</span>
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
            </div>
          )}
        </>
      )}
    </div>
  );
}

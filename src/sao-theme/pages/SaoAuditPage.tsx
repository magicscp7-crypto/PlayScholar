import { useReading } from "../../shared/study/activity";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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
  toggleKnowledgePointStatus,
  updateKpPriorities,
  type DeckExamContext,
  type DocumentPageRecord,
  type DocumentRecord,
  type KnowledgePointRecord,
} from "../../shared/ipc/documents";
import { importCardsBatch } from "../../shared/ipc/db";
import { parseCoursewareFile } from "../../main-window/pipeline/coursewareParser";
import {
  runExamEvidenceRanking,
  runExpressOneShotPipeline,
  runIndependentReverseAudit,
  runStage1ChunkAudit,
  runStage2DualCardGeneration,
} from "../../main-window/pipeline/aiPipeline";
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
import type { DeckRecord } from "../../shared/types";
import { SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoConfirm } from "../sound";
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

interface SaoAuditPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenAiSettings: () => void;
  onOpenLearn?: (deckId: string) => void;
  onDataChanged?: () => void;
}

export function SaoAuditPage({
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenAiSettings,
  onOpenLearn,
  onDataChanged,
}: SaoAuditPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const activeDeckId = useMemo(() => {
    if (decks.some((d) => d.id === selectedDeckId)) return selectedDeckId;
    return decks[0]?.id ?? "";
  }, [decks, selectedDeckId]);
  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) ?? null,
    [decks, activeDeckId],
  );
  const isLearnDeck = activeDeck?.deckKind === "learn";

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [kps, setKps] = useState<KnowledgePointRecord[]>([]);
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [pageFilter, setPageFilter] = useState<number | null>(null);
  const [docPage, setDocPage] = useState(1);
  const [kpPage, setKpPage] = useState(1);
  const DOCS_PER_PAGE = 6;
  const KPS_PER_PAGE = 10;
  const [showBatchOpts, setShowBatchOpts] = useState(false);
  const [bridgePrefs, setBridgePrefs] = useState<ManualBridgePrefs>(() => loadManualBridgePrefs());

  const updateBridgePrefs = (patch: Partial<ManualBridgePrefs>) => {
    const saved = saveManualBridgePrefs({ ...bridgePrefs, ...patch });
    setBridgePrefs(saved);
  };
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [busyPct, setBusyPct] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [showExamCtx, setShowExamCtx] = useState(false);
  const [examCtx, setExamCtx] = useState<DeckExamContext>({
    deckId: activeDeckId,
    teacherNotes: "",
    pastExams: "",
    studyDepth: "exam",
  });
  const [previewImg, setPreviewImg] = useState<{ page: number; url: string } | null>(null);
  useReading(activeDeckId,previewImg?.page);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3500);
  };

  const reloadDocs = async (deckId: string) => {
    const deckObj = decks.find((d) => d.id === deckId);
    // Share courseware across sibling Review & Learn decks of the same course while keeping card decks isolated
    const list = deckObj?.courseId
      ? await listDocuments(undefined, deckObj.courseId)
      : await listDocuments(deckId || undefined);
    setDocs(list);
    if (list.length > 0 && !list.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(list[0].id);
    } else if (list.length === 0) {
      setSelectedDocId("");
      setPages([]);
      setKps([]);
    }
  };

  useEffect(() => {
    void reloadDocs(activeDeckId);
    if (activeDeckId) {
      void getDeckExamContext(activeDeckId).then(setExamCtx).catch(() => {});
    }
  }, [activeDeckId, activeDeck?.courseId]);

  const reloadSelectedDocDetails = async (docId: string) => {
    if (!docId) {
      setPages([]);
      setKps([]);
      return;
    }
    const [p, k] = await Promise.all([
      listDocumentPages(docId).catch(() => []),
      listKnowledgePoints(docId, activeDeckId || undefined).catch(() => []),
    ]);
    setPages(p);
    setKps(k);
  };

  useEffect(() => {
    void reloadSelectedDocDetails(selectedDocId);
  }, [selectedDocId, activeDeckId]);

  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? null;
  const activeCount = kps.filter((k) => k.status === "active").length;
  const coveragePct = kps.length > 0 ? Math.round((activeCount / kps.length) * 100) : 0;

  const filteredKps = useMemo(() => {
    return kps.filter((k) => {
      if (tierFilter !== "all" && (k.priorityTier || "B").toUpperCase() !== tierFilter) return false;
      if (pageFilter !== null && k.pageNumber !== pageFilter) return false;
      return true;
    });
  }, [kps, tierFilter, pageFilter]);

  const pageCardCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const kp of kps) {
      if (kp.cardCount > 0) {
        map.set(kp.pageNumber, (map.get(kp.pageNumber) ?? 0) + kp.cardCount);
      }
    }
    return map;
  }, [kps]);

  const handleUploadCourseware = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeDeckId) return;
    setBusyLabel(isEn ? `Parsing ${file.name}...` : `正在解析课件 ${file.name}...`);
    setBusyPct(10);
    try {
      const aiSettings = await getAiSettings();
      const parsed = await parseCoursewareFile(
        file,
        (cur, tot) => setBusyPct(Math.round((cur / Math.max(1, tot)) * 90)),
        aiSettings,
      );
      const created = await createDocumentWithPages({
        deckId: activeDeckId,
        filename: file.name,
        fileType: parsed.fileType,
        pages: parsed.pages,
      });
      await reloadDocs(activeDeckId);
      setSelectedDocId(created.id);
      playSaoConfirm();
      flash(isEn ? `Imported ${file.name} (${parsed.pages.length} pages)` : `已导入「${file.name}」（共 ${parsed.pages.length} 页）`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const handleStage1Inventory = async (forceRestart = false) => {
    if (!selectedDoc) return;
    // Always re-read fresh SQLite page cache so changing batch size resumes from exact saved progress
    const freshPages = await listDocumentPages(selectedDoc.id).catch(() => pages);
    setPages(freshPages);
    if (freshPages.length === 0) return;

    const pendingPages = freshPages.filter((p) => !p.audited);
    const isResume = !forceRestart && pendingPages.length > 0 && pendingPages.length < freshPages.length;
    const targetPages = !forceRestart && pendingPages.length > 0 ? pendingPages : freshPages;
    const alreadyDoneCount = freshPages.length - targetPages.length;

    setBusyLabel(
      isResume
        ? isEn
          ? `Step 1 · Resuming (${targetPages.length} pages left)...`
          : `① 继续逐页盘点（跳过已完成 ${alreadyDoneCount} 页，剩余 ${targetPages.length} 页）...`
        : isEn
          ? "Step 1 · Running page-by-page inventory..."
          : "① 正在执行全量逐页知识点盘点...",
    );
    setBusyPct(Math.max(5, Math.round((alreadyDoneCount / freshPages.length) * 100)));
    try {
      const settings = await getAiSettings();
      const currentPrefs = loadManualBridgePrefs();
      const chunkSize = Math.max(4, Math.min(60, currentPrefs.pagesPerBatch || settings.chunkSize || 15));
      const remainingBatches = Math.max(1, Math.ceil(targetPages.length / chunkSize));

      for (let i = 0; i < targetPages.length; i += chunkSize) {
        const chunk = targetPages.slice(i, i + chunkSize);
        const batchNum = Math.floor(i / chunkSize) + 1;
        const pStart = chunk[0]?.pageNumber ?? 1;
        const pEnd = chunk[chunk.length - 1]?.pageNumber ?? pStart;
        setBusyPct(Math.round(((alreadyDoneCount + i + 1) / freshPages.length) * 95));
        const res = await runStage1ChunkAudit(
          settings,
          chunk,
          false,
          `① 逐页盘点 · ${selectedDoc.filename}（剩余第 ${batchNum}/${remainingBatches} 批 · 第 ${pStart}–${pEnd} 页 / 共 ${freshPages.length} 页）`,
          selectedDoc.filename,
        );
        await saveChunkAuditResult({
          deckId: selectedDoc.deckId,
          documentId: selectedDoc.id,
          pageUpdates: res.pageUpdates,
          knowledgePoints: res.knowledgePoints,
          replacePages: chunk.map((p) => p.pageNumber),
        });
      }
      playSaoConfirm();
      flash(isEn ? "Step 1 inventory completed!" : "① 全量逐页盘点已完成！");
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      await reloadSelectedDocDetails(selectedDoc.id);
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const handleReverseAudit = async () => {
    if (!selectedDoc || pages.length === 0) return;
    setBusyLabel(isEn ? "Step 2 · Running reverse omission audit..." : "② 正在执行反向遗漏审计...");
    setBusyPct(40);
    try {
      const settings = await getAiSettings();
      const missing = await runIndependentReverseAudit(
        settings,
        pages,
        kps,
        `② 反向审计补漏 · ${selectedDoc.filename}（第 1–${pages.length} 页）`,
        selectedDoc.filename,
      );
      if (missing.length > 0) {
        await appendMissingKnowledgePoints({
          deckId: selectedDoc.deckId,
          documentId: selectedDoc.id,
          knowledgePoints: missing,
        });
      }
      await reloadSelectedDocDetails(selectedDoc.id);
      playSaoConfirm();
      flash(
        missing.length > 0
          ? isEn
            ? `Reverse audit appended ${missing.length} missed points!`
            : `② 反向审计补漏成功，新增 ${missing.length} 个遗漏知识点！`
          : isEn
            ? "Reverse audit found 0 omissions!"
            : "② 反向审计通过，未发现遗漏知识点！",
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const handleExamRanking = async () => {
    if (!selectedDoc || kps.length === 0) return;
    setBusyLabel(isEn ? "Step 3 · Ranking S–D exam priority..." : "③ 正在执行 S–D 考频分级...");
    setBusyPct(45);
    try {
      const settings = await getAiSettings();
      const updates = await runExamEvidenceRanking(
        settings,
        kps,
        examCtx,
        `③ S–D 考频分级 · ${selectedDoc.filename}`,
        selectedDoc.filename,
      );
      await updateKpPriorities(updates);
      await reloadSelectedDocDetails(selectedDoc.id);
      playSaoConfirm();
      flash(isEn ? `Ranked ${updates.length} knowledge points.` : `③ 已完成 ${updates.length} 个知识点的 S–D 分级。`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const handleGenerateCards = async (forceRestart = false) => {
    if (!selectedDoc) return;
    if (isLearnDeck) {
      flash(
        isEn
          ? "Learn decks build cards through Micro-Lessons, not direct review card generation."
          : "初学牌组通过「零基础微课」按课时制卡，不能与复习牌组共用直接制卡。",
      );
      return;
    }
    // Always re-read fresh SQLite KP cache scoped strictly to the active Review deck
    const freshKps = await listKnowledgePoints(selectedDoc.id, activeDeckId || undefined).catch(() => kps);
    setKps(freshKps);
    const activePoints = freshKps.filter((k) => k.status === "active");
    if (activePoints.length === 0) {
      flash(isEn ? "No active knowledge points to generate cards." : "暂无已纳入考纲的知识点可制卡。");
      return;
    }
    const currentPrefs = loadManualBridgePrefs();
    const alreadyExistingCards = activePoints.reduce((acc, k) => acc + k.cardCount, 0);
    const ungenerated = activePoints.filter((k) => k.cardCount === 0);
    const candidatePoints = !forceRestart && ungenerated.length > 0 ? ungenerated : activePoints;
    const budgetRes = selectKpsWithinCardBudget(
      candidatePoints,
      currentPrefs,
      forceRestart ? 0 : alreadyExistingCards,
    );
    const targetPoints = budgetRes.selected;
    if (targetPoints.length === 0) {
      flash(
        budgetRes.remainingBudget === 0
          ? isEn
            ? `Document already reached your cap (${currentPrefs.maxCardsPerDoc} cards). Increase cap in options to generate more.`
            : `当前课件已达到设定的单份上限（${currentPrefs.maxCardsPerDoc} 张卡）。如需继续出题，请在「出题格式与批次选项」中调高上限。`
          : isEn
            ? "No knowledge points match your priority tier filter."
            : "当前考频范围筛选下没有符合条件的未制卡知识点。",
      );
      return;
    }
    const alreadyDoneCount = activePoints.length - ungenerated.length;
    const batchSize = Math.max(4, Math.min(30, currentPrefs.kpsPerCardBatch || 12));
    const remainingBatches = Math.max(1, Math.ceil(targetPoints.length / batchSize));
    const modeLabel =
      currentPrefs.cardGenMode === "roman_multi_trap"
        ? isEn
          ? "I/II/III/IV Trap MCQ"
          : "I/II/III/IV 复合排雷题"
        : currentPrefs.cardGenMode === "mcq_only"
        ? "仅选择题"
        : currentPrefs.cardGenMode === "cloze_only"
          ? "仅填空卡"
          : "双轨制卡";

    setBusyLabel(
      alreadyDoneCount > 0 && !forceRestart
        ? isEn
          ? `Step 4 · Resuming card gen (${targetPoints.length} KPs left)...`
          : `④ 继续${modeLabel}（已完成 ${alreadyDoneCount} 项，剩余 ${targetPoints.length} 项）...`
        : isEn
          ? "Step 4 · Generating cards..."
          : `④ 正在执行${modeLabel}...`,
    );
    setBusyPct(Math.max(5, Math.round((alreadyDoneCount / activePoints.length) * 100)));
    let totalImported = 0;
    try {
      const settings = await getAiSettings();
      for (let i = 0; i < targetPoints.length; i += batchSize) {
        const batch = targetPoints.slice(i, i + batchSize);
        const batchNum = Math.floor(i / batchSize) + 1;
        const pageNums = batch.map((k) => k.pageNumber).filter((n) => n > 0);
        const pRange =
          pageNums.length > 0
            ? Math.min(...pageNums) === Math.max(...pageNums)
              ? `第 ${Math.min(...pageNums)} 页`
              : `第 ${Math.min(...pageNums)}–${Math.max(...pageNums)} 页`
            : "";
        setBusyPct(Math.round(((alreadyDoneCount + i + 1) / activePoints.length) * 95));
        const stage2 = await runStage2DualCardGeneration(
          settings,
          activeDeckId || selectedDoc.deckId,
          selectedDoc.id,
          selectedDoc.filename,
          batch,
          examCtx,
          `④ ${modeLabel} · ${selectedDoc.filename}（剩余第 ${batchNum}/${remainingBatches} 批${pRange ? ` · ${pRange}` : ""}）`,
          undefined,
          currentPrefs.cardGenMode,
          currentPrefs.cardFormatPreset,
          currentPrefs.includeAppliedCloze,
        );
        if (stage2.cards.length > 0) {
          const imported = await importCardsBatch(stage2.cards);
          totalImported += imported;
        }
      }
      playSaoConfirm();
      flash(
        isEn
          ? `Generated & imported ${totalImported} cards!`
          : `④ 成功生成并入库 ${totalImported} 张复习卡片！`,
      );
    } catch (err) {
      flash(
        totalImported > 0
          ? isEn
            ? `Saved ${totalImported} cards before pause. Click ④ again to resume!`
            : `中断前已保存 ${totalImported} 张卡片，下次点击「④ 继续制卡」将自动从断点续传！`
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      await reloadSelectedDocDetails(selectedDoc.id);
      onDataChanged?.();
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const handleExpressOneShot = async () => {
    if (!selectedDoc) return;
    const freshPages = await listDocumentPages(selectedDoc.id).catch(() => pages);
    setPages(freshPages);
    if (freshPages.length === 0) return;

    const pendingPages = freshPages.filter((p) => !p.audited);
    const targetPages = pendingPages.length > 0 ? pendingPages : freshPages;
    const alreadyDoneCount = freshPages.length - targetPages.length;
    const currentPrefs = loadManualBridgePrefs();
    const chunkSize = Math.max(4, Math.min(60, currentPrefs.pagesPerBatch || 25));
    const remainingBatches = Math.max(1, Math.ceil(targetPages.length / chunkSize));

    setBusyLabel(
      isEn
        ? `Express 1-Step (${targetPages.length} pages)...`
        : `⚡ 应急极速一步制卡（跳过已完成 ${alreadyDoneCount} 页，剩余 ${targetPages.length} 页）...`,
    );
    setBusyPct(Math.max(5, Math.round((alreadyDoneCount / freshPages.length) * 100)));
    let totalCards = 0;
    try {
      const settings = await getAiSettings();
      for (let i = 0; i < targetPages.length; i += chunkSize) {
        const chunk = targetPages.slice(i, i + chunkSize);
        const batchNum = Math.floor(i / chunkSize) + 1;
        const pStart = chunk[0]?.pageNumber ?? 1;
        const pEnd = chunk[chunk.length - 1]?.pageNumber ?? pStart;
        setBusyPct(Math.round(((alreadyDoneCount + i + 1) / freshPages.length) * 95));
        const res = await runExpressOneShotPipeline({
          settings,
          deckId: activeDeckId || selectedDoc.deckId,
          documentId: selectedDoc.id,
          sourceTitle: selectedDoc.filename,
          pages: chunk,
          examContext: examCtx,
          cardGenMode: currentPrefs.cardGenMode,
          cardFormatPreset: currentPrefs.cardFormatPreset,
          bridgeTitle: `⚡ 应急极速制卡 · ${selectedDoc.filename}（剩余第 ${batchNum}/${remainingBatches} 批 · 第 ${pStart}–${pEnd} 页 / 共 ${freshPages.length} 页）`,
        });
        await saveChunkAuditResult({
          deckId: selectedDoc.deckId,
          documentId: selectedDoc.id,
          pageUpdates: res.pageUpdates,
          knowledgePoints: res.knowledgePoints,
          replacePages: chunk.map((p) => p.pageNumber),
        });
        if (res.cards.length > 0) {
          totalCards += await importCardsBatch(res.cards);
        }
      }
      playSaoConfirm();
      flash(
        isEn
          ? `Express mode finished: ${totalCards} cards imported!`
          : `⚡ 应急极速制卡完成，共入库 ${totalCards} 张卡片！`,
      );
    } catch (err) {
      flash(
        totalCards > 0
          ? isEn
            ? `Saved ${totalCards} cards before pause. Click Express again to resume!`
            : `中断前已保存 ${totalCards} 张卡片，下次点击将自动从断点页继续！`
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      await reloadSelectedDocDetails(selectedDoc.id);
      onDataChanged?.();
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1200px] space-y-5">
      {/* Top Control Panel */}
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Courseware Zero-Omission Audit" : "课件零遗漏全息核对表"}
          subtitle={isEn ? "Upload PDF/PPTX slides, run the 4-step AI audit & card pipeline" : "上传 PDF / PPTX 课件，执行 4 步 AI 盘点、反向审计、S–D 分级与双轨制卡"}
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect
                value={activeDeckId}
                onChange={(e) => onSelectDeckId(e.target.value)}
                className="min-w-[180px]"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.deckKind === "learn" ? (isEn ? "Learn" : "初学") : isEn ? "Review" : "复习"}] {d.name}
                  </option>
                ))}
              </SaoSelect>
              <label className="sao-action-btn sao-action-btn--primary h-8 cursor-pointer px-3 text-xs">
                <span>{isEn ? "Upload PDF / PPTX" : "导入 PDF / PPTX"}</span>
                <input
                  type="file"
                  accept=".pdf,.pptx"
                  className="hidden"
                  disabled={Boolean(busyLabel)}
                  onChange={(e) => void handleUploadCourseware(e)}
                />
              </label>
              <SaoActionBtn size="sm" onClick={() => setShowExamCtx((v) => !v)}>
                {isEn ? "Exam Context" : "考纲/真题重点"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" variant={showBatchOpts ? "primary" : "default"} onClick={() => setShowBatchOpts((v) => !v)}>
                {isEn ? "Format & Batch Options" : "出题格式与批次选项"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" onClick={onOpenAiSettings}>
                {isEn ? "AI Settings" : "配置 AI"}
              </SaoActionBtn>
            </div>
          }
        />

        {/* 4-Step AI Pipeline Bar */}
        {(() => {
          const pendingPageCount = pages.filter((p) => !p.audited).length;
          const isStage1Partial = pendingPageCount > 0 && pendingPageCount < pages.length;
          const ungeneratedKpCount = kps.filter((k) => k.status === "active" && k.cardCount === 0).length;
          const isStage4Partial = ungeneratedKpCount > 0 && ungeneratedKpCount < activeCount;
          return (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
              <SaoActionBtn size="sm" variant="primary" disabled={!selectedDoc || Boolean(busyLabel)} onClick={() => void handleStage1Inventory(false)}>
                {isStage1Partial
                  ? isEn
                    ? `① Resume Inventory (${pendingPageCount}p left)`
                    : `① 继续盘点（剩 ${pendingPageCount} 页）`
                  : isEn
                    ? "① Page Inventory"
                    : "① 全量逐页盘点"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" disabled={!selectedDoc || Boolean(busyLabel)} onClick={() => void handleReverseAudit()}>
                {isEn ? "② Reverse Audit" : "② 反向遗漏审计"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" disabled={!selectedDoc || kps.length === 0 || Boolean(busyLabel)} onClick={() => void handleExamRanking()}>
                {isEn ? "③ S–D Priority" : "③ S–D 考频分级"}
              </SaoActionBtn>
              {isLearnDeck ? (
                <>
                  <SaoActionBtn
                    size="sm"
                    variant="gold"
                    disabled={Boolean(busyLabel) || !onOpenLearn}
                    onClick={() => onOpenLearn?.(activeDeckId)}
                  >
                    {isEn ? "④ Build Micro-Lessons (Learn Mode)" : "④ 前往零基础微课编排/生成课时"}
                  </SaoActionBtn>
                  <SaoBadge tone="cyan">
                    {isEn
                      ? "Learn deck uses curriculum lessons (review card-gen disabled)"
                      : "初学牌组独立走微课路径（已禁用复习直接制卡）"}
                  </SaoBadge>
                </>
              ) : (
                <>
                  <SaoActionBtn size="sm" variant="gold" disabled={!selectedDoc || activeCount === 0 || Boolean(busyLabel)} onClick={() => void handleGenerateCards(false)}>
                    {isStage4Partial
                      ? isEn
                        ? `④ Resume Cards (${ungeneratedKpCount} left)`
                        : `④ 继续制卡（剩 ${ungeneratedKpCount} 项）`
                      : isEn
                        ? "④ Generate Cards"
                        : "④ 双轨深度制卡"}
                  </SaoActionBtn>
                  {bridgePrefs.expressOneShotEnabled && (
                    <SaoActionBtn size="sm" variant="gold" disabled={!selectedDoc || Boolean(busyLabel)} onClick={() => void handleExpressOneShot()}>
                      {isStage1Partial
                        ? isEn
                          ? `⚡ Express Resume (${pendingPageCount}p)`
                          : `⚡ 应急一步续传（剩 ${pendingPageCount} 页）`
                        : isEn
                          ? "⚡ Express 1-Step Cards"
                          : "⚡ 应急极速一步制卡"}
                    </SaoActionBtn>
                  )}
                </>
              )}
              {notice && <SaoBadge tone="green">{notice}</SaoBadge>}
            </div>
          );
        })()}

        {/* Collapsible Batch & Manual Bridge Options */}
        {showBatchOpts && (
          <div className="sao-glass-tile space-y-3 p-4 text-xs">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {/* Pages per batch */}
              <div className="space-y-1.5">
                <label className="block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Pages per Batch (Step 1 & Express, 4–60)" : "每批盘点页数（① 与应急模式，4–60）"}
                </label>
                <div className="flex items-center gap-1.5">
                  <SaoInput
                    type="number"
                    min={4}
                    max={60}
                    value={bridgePrefs.pagesPerBatch}
                    onChange={(e) =>
                      updateBridgePrefs({ pagesPerBatch: Math.max(4, Math.min(60, Number(e.target.value) || 15)) })
                    }
                    className="w-20 font-mono"
                  />
                  {[10, 20, 35, 50].map((n) => (
                    <SaoActionBtn
                      key={n}
                      size="sm"
                      variant={bridgePrefs.pagesPerBatch === n ? "primary" : "default"}
                      onClick={() => updateBridgePrefs({ pagesPerBatch: n })}
                    >
                      {n}页
                    </SaoActionBtn>
                  ))}
                </div>
              </div>

              {/* KPs per card batch */}
              <div className="space-y-1.5">
                <label className="block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "KPs per Card Batch (Step 4, 4–30)" : "每批制卡知识点数（④ 制卡，4–30）"}
                </label>
                <div className="flex items-center gap-1.5">
                  <SaoInput
                    type="number"
                    min={4}
                    max={30}
                    value={bridgePrefs.kpsPerCardBatch}
                    onChange={(e) =>
                      updateBridgePrefs({ kpsPerCardBatch: Math.max(4, Math.min(30, Number(e.target.value) || 12)) })
                    }
                    className="w-20 font-mono"
                  />
                  {[6, 12, 20, 25].map((n) => (
                    <SaoActionBtn
                      key={n}
                      size="sm"
                      variant={bridgePrefs.kpsPerCardBatch === n ? "primary" : "default"}
                      onClick={() => updateBridgePrefs({ kpsPerCardBatch: n })}
                    >
                      {n}项
                    </SaoActionBtn>
                  ))}
                </div>
              </div>

              {/* Card Type Mode */}
              <div className="space-y-1.5">
                <label className="block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Card Type Mode" : "制卡题型策略"}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["dual", isEn ? "Dual (Cloze+MCQ)" : "双轨（填空+选择）"],
                      ["mcq_only", isEn ? "MCQ Only" : "仅选择题 MCQ"],
                      ["cloze_only", isEn ? "Cloze Only" : "仅填空卡"],
                      ["roman_multi_trap", isEn ? "I-IV Multi-Trap" : "I/II/III/IV 复合排雷"],
                    ] as [CardGenMode, string][]
                  ).map(([m, lbl]) => (
                    <SaoActionBtn
                      key={m}
                      size="sm"
                      variant={bridgePrefs.cardGenMode === m ? "gold" : "default"}
                      onClick={() => updateBridgePrefs({ cardGenMode: m })}
                    >
                      {lbl}
                    </SaoActionBtn>
                  ))}
                </div>
              </div>
            </div>

            {/* Card Volume & Priority Budget Controls (prevents card bloat) */}
            {(() => {
              const activeAll = kps.filter((k) => k.status === "active");
              const existingCards = activeAll.reduce((acc, k) => acc + k.cardCount, 0);
              const ungenAll = activeAll.filter((k) => k.cardCount === 0);
              const est = selectKpsWithinCardBudget(ungenAll, bridgePrefs, existingCards);
              return (
                <div className="space-y-2.5 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold" style={{ color: "var(--sao-gold-bright)" }}>
                      {isEn ? "Card Volume & Priority Budget" : "题量控制与考频筛选（防止出题过多复习不完）"}
                    </span>
                    <SaoBadge tone="cyan">
                      {isEn
                        ? `Est. +${est.estimatedCards} cards (${est.selected.length}/${ungenAll.length} pending KPs)`
                        : `预计新出约 ${est.estimatedCards} 题（选 ${est.selected.length} / 剩 ${ungenAll.length} 项）`}
                    </SaoBadge>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Priority Tier Scope" : "出题考频范围"}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ["sa", isEn ? "S+A High-Yield" : "仅 S+A 高频冲刺"],
                            ["sab", isEn ? "S+A+B Balanced (Rec)" : "S+A+B 重点均衡(推荐)"],
                            ["all", isEn ? "All S–D" : "全部 S–D 全覆盖"],
                          ] as [CardPriorityScope, string][]
                        ).map(([scope, lbl]) => (
                          <SaoActionBtn
                            key={scope}
                            size="sm"
                            variant={bridgePrefs.cardPriorityScope === scope ? "gold" : "default"}
                            onClick={() => updateBridgePrefs({ cardPriorityScope: scope })}
                          >
                            {lbl}
                          </SaoActionBtn>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Max Cards per Document (0 = Unlimited)" : "单份课件制卡上限（0 = 不限）"}
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SaoInput
                          type="number"
                          min={0}
                          max={500}
                          value={bridgePrefs.maxCardsPerDoc}
                          onChange={(e) =>
                            updateBridgePrefs({
                              maxCardsPerDoc: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-16 font-mono"
                        />
                        {(
                          [
                            [30, isEn ? "30" : "30题精简"],
                            [60, isEn ? "60 (Rec)" : "60题(推荐)"],
                            [100, isEn ? "100" : "100题"],
                            [0, isEn ? "Unlimited" : "不限"],
                          ] as const
                        ).map(([cap, lbl]) => (
                          <SaoActionBtn
                            key={cap}
                            size="sm"
                            variant={bridgePrefs.maxCardsPerDoc === cap ? "primary" : "default"}
                            onClick={() => updateBridgePrefs({ maxCardsPerDoc: cap })}
                          >
                            {lbl}
                          </SaoActionBtn>
                        ))}
                      </div>
                    </div>
                  </div>

                  {bridgePrefs.cardGenMode === "dual" && (
                    <label className="flex cursor-pointer items-center gap-2 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      <input
                        type="checkbox"
                        checked={bridgePrefs.includeAppliedCloze}
                        onChange={(e) => updateBridgePrefs({ includeAppliedCloze: e.target.checked })}
                      />
                      <span>
                        {isEn
                          ? "Add extra applied/counterexample Cloze card for S/A-tier KPs (+1 card per S/A KP)"
                          : "为 S/A 级考点额外加出 1 张「场景应用/反例挖空卡」（默认关闭，减少总题量）"}
                      </span>
                    </label>
                  )}
                </div>
              );
            })()}

            {/* Card Output Language & Order Format Preset + Live Example Preview */}
            <div className="space-y-2.5 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold" style={{ color: "var(--sao-cyan)" }}>
                  {isEn ? "Card Output Format & Live Example" : "API / 双轨制卡出题格式预设与实时示例"}
                </span>
                <span className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn
                    ? getCardFormatPresetMeta(bridgePrefs.cardFormatPreset).descEn
                    : getCardFormatPresetMeta(bridgePrefs.cardFormatPreset).descZh}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CARD_FORMAT_PRESETS.map((preset) => (
                  <SaoActionBtn
                    key={preset.id}
                    size="sm"
                    variant={bridgePrefs.cardFormatPreset === preset.id ? "gold" : "default"}
                    onClick={() => updateBridgePrefs({ cardFormatPreset: preset.id })}
                  >
                    {isEn ? preset.labelEn : preset.labelZh}
                  </SaoActionBtn>
                ))}
              </div>
              {(() => {
                const meta = getCardFormatPresetMeta(bridgePrefs.cardFormatPreset);
                return (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div
                      className="space-y-1 border p-2.5 text-[11px]"
                      style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
                    >
                      <div className="font-semibold" style={{ color: "var(--sao-cyan)" }}>
                        {isEn ? "Cloze Example" : "填空卡示例（题干 → 答案）"}
                      </div>
                      <div className="whitespace-pre-line" style={{ color: "var(--sao-text)" }}>
                        {meta.clozeExample.question}
                      </div>
                      <div className="border-t pt-1 font-mono" style={{ borderColor: "var(--sao-border)", color: "var(--sao-green)" }}>
                        {isEn ? "Answer: " : "答案："}
                        {meta.clozeExample.answer}
                      </div>
                    </div>
                    <div
                      className="space-y-1 border p-2.5 text-[11px]"
                      style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
                    >
                      <div className="font-semibold" style={{ color: "var(--sao-gold-bright)" }}>
                        {isEn ? "MCQ Example" : "选择题示例（题干 → 选项）"}
                      </div>
                      <div className="whitespace-pre-line" style={{ color: "var(--sao-text)" }}>
                        {meta.mcqExample.question}
                      </div>
                      <div className="grid grid-cols-2 gap-1 pt-0.5 text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                        {meta.mcqExample.options.map((opt, idx) => (
                          <div key={idx} className="truncate">
                            {String.fromCharCode(65 + idx)}. {opt}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-4 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={bridgePrefs.expressOneShotEnabled}
                  onChange={(e) => updateBridgePrefs({ expressOneShotEnabled: e.target.checked })}
                />
                <span>{isEn ? "Enable Emergency Express 1-Step Button" : "开启「⚡ 应急极速一步制卡」（合并盘点与制卡，应急提速）"}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={bridgePrefs.autoCopyPrompt}
                  onChange={(e) => updateBridgePrefs({ autoCopyPrompt: e.target.checked })}
                />
                <span>{isEn ? "Auto-copy prompt on each batch" : "每进入新批次自动复制提示词"}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={bridgePrefs.autoReadClipboardJson}
                  onChange={(e) => updateBridgePrefs({ autoReadClipboardJson: e.target.checked })}
                />
                <span>{isEn ? "Auto-read clipboard JSON on focus" : "切回窗口自动填入剪贴板 JSON"}</span>
              </label>
            </div>
          </div>
        )}

        {busyLabel && (
          <div className="space-y-1.5">
            <div className="flex justify-between font-mono text-[11px]" style={{ color: "var(--sao-cyan)" }}>
              <span>{busyLabel}</span>
              <span>{busyPct}%</span>
            </div>
            <SaoHealthBar percent={busyPct} tone="cyan" />
          </div>
        )}

        {/* Collapsible Exam Context Editor */}
        {showExamCtx && (
          <div className="sao-glass-tile space-y-3 p-4 text-xs">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Teacher Emphasis / Syllabus Notes" : "老师划重点 / 考纲范围"}
                </label>
                <textarea
                  rows={3}
                  value={examCtx.teacherNotes}
                  onChange={(e) => setExamCtx({ ...examCtx, teacherNotes: e.target.value })}
                  className="sao-field w-full p-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Past Exam Questions / Patterns" : "往年真题 / 高频考点记录"}
                </label>
                <textarea
                  rows={3}
                  value={examCtx.pastExams}
                  onChange={(e) => setExamCtx({ ...examCtx, pastExams: e.target.value })}
                  className="sao-field w-full p-2 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <SaoSelect
                value={examCtx.studyDepth}
                onChange={(e) => setExamCtx({ ...examCtx, studyDepth: e.target.value })}
              >
                <option value="full">{isEn ? "Full Coverage" : "全量精学"}</option>
                <option value="exam">{isEn ? "Exam-Oriented" : "考试导向"}</option>
                <option value="cram">{isEn ? "Pre-Exam Cram" : "考前冲刺"}</option>
              </SaoSelect>
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={async () => {
                  const saved = await saveDeckExamContext({ ...examCtx, deckId: activeDeckId });
                  setExamCtx(saved);
                  flash(isEn ? "Exam context saved." : "考纲重点上下文已保存。");
                }}
              >
                {isEn ? "Save Context" : "保存考纲重点"}
              </SaoActionBtn>
            </div>
          </div>
        )}

        {/* Metrics */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sao-glass-tile p-3">
            <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Imported Courseware" : "已导入课件"}
            </div>
            <div className="mt-1 font-mono text-xl font-bold">{docs.length}</div>
          </div>
          <div className="sao-glass-tile p-3">
            <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Audited Knowledge Points" : "盘点知识点"}
            </div>
            <div className="mt-1 font-mono text-xl font-bold">{kps.length}</div>
          </div>
          <div className="sao-glass-tile p-3">
            <div className="mb-1.5 flex justify-between text-[11px]">
              <span style={{ color: "var(--sao-text-muted)" }}>{isEn ? "Active Coverage" : "纳入考纲率"}</span>
              <span className="font-mono" style={{ color: "var(--sao-cyan)" }}>{coveragePct}%</span>
            </div>
            <SaoHealthBar percent={coveragePct} tone="cyan" />
          </div>
        </div>
      </SaoHoloPanel>

      {/* Main Split: Documents + Knowledge Matrix */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SaoHoloPanel className="space-y-2.5 p-4 lg:col-span-4">
          <div className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
            {isEn ? "Documents" : "课件文档列表"}
          </div>
          {docs.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Upload a PDF or PPTX file above to start." : "点击上方「导入 PDF / PPTX」开始盘点。"}
            </div>
          ) : (
            (() => {
              const totalDocPages = Math.max(1, Math.ceil(docs.length / DOCS_PER_PAGE));
              const safeDocPage = Math.min(docPage, totalDocPages);
              const pagedDocs = docs.slice(
                (safeDocPage - 1) * DOCS_PER_PAGE,
                safeDocPage * DOCS_PER_PAGE,
              );
              return (
                <>
                  <div className="space-y-2">
                    {pagedDocs.map((doc) => {
                      const active = doc.id === selectedDocId;
                      return (
                        <div
                          key={doc.id}
                          className="sao-glass-tile flex items-center justify-between gap-2 p-2.5"
                          style={{
                            borderColor: active ? "var(--sao-cyan)" : "var(--sao-border)",
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDocId(doc.id);
                              setPageFilter(null);
                              setKpPage(1);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold">{doc.filename}</div>
                            <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                              {doc.totalPages}P · {doc.fileType.toUpperCase()}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteDocument(doc.id);
                              await reloadDocs(activeDeckId);
                            }}
                            className="p-1"
                            style={{ color: "var(--sao-red)" }}
                            aria-label="Delete document"
                          >
                            <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <SaoPaginationBar
                    page={safeDocPage}
                    totalPages={totalDocPages}
                    totalItems={docs.length}
                    onPageChange={setDocPage}
                    isEn={isEn}
                    compact
                  />
                </>
              );
            })()
          )}
        </SaoHoloPanel>

        <SaoHoloPanel className="space-y-4 p-4 lg:col-span-8">
          {/* Page-by-Page Coverage Heatmap Grid */}
          {pages.length > 0 && (
            <div className="space-y-2 border-b pb-3.5" style={{ borderColor: "var(--sao-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold" style={{ color: "var(--sao-text)" }}>
                  {isEn
                    ? `Page Coverage Heatmap (${pages.filter((p) => p.audited).length}/${pages.length} audited)`
                    : `逐页覆盖热力表（已盘点 ${pages.filter((p) => p.audited).length} / ${pages.length} 页）`}
                </span>
                <div className="flex flex-wrap items-center gap-2 text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 border" style={{ borderColor: "var(--sao-green)", backgroundColor: "var(--sao-green-soft)" }} />
                    {isEn ? "Cards" : "已制卡"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 border" style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)" }} />
                    {isEn ? "Audited" : "已盘点"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 border" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }} />
                    {isEn ? "Non-content" : "封面/过渡"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 border border-dashed" style={{ borderColor: "var(--sao-text-muted)" }} />
                    {isEn ? "Pending" : "待盘点"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-9 md:grid-cols-11">
                {pages.map((p) => {
                  const cardsOnPage = pageCardCountMap.get(p.pageNumber) ?? 0;
                  const isSelected = pageFilter === p.pageNumber;
                  let borderColor = "var(--sao-border)";
                  let bg = "transparent";
                  let textColor = "var(--sao-text-muted)";
                  let dashed = !p.audited;

                  if (cardsOnPage > 0) {
                    borderColor = "var(--sao-green)";
                    bg = "var(--sao-green-soft)";
                    textColor = "var(--sao-green)";
                    dashed = false;
                  } else if (p.audited && p.kpCount > 0) {
                    borderColor = "var(--sao-cyan)";
                    bg = "var(--sao-cyan-soft)";
                    textColor = "var(--sao-cyan)";
                    dashed = false;
                  } else if (p.audited) {
                    borderColor = "var(--sao-border)";
                    bg = "var(--sao-panel-elevated)";
                    textColor = "var(--sao-text-sub)";
                    dashed = false;
                  }

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPageFilter(isSelected ? null : p.pageNumber)}
                      title={`P.${p.pageNumber} · ${p.kpCount} KPs · ${cardsOnPage} cards`}
                      className={`flex flex-col items-center justify-center border py-1 font-mono text-[10px] leading-tight transition ${
                        dashed ? "border-dashed" : ""
                      }`}
                      style={{
                        borderColor: isSelected ? "var(--sao-gold-bright)" : borderColor,
                        backgroundColor: isSelected ? "var(--sao-gold-soft)" : bg,
                        color: isSelected ? "var(--sao-text)" : textColor,
                        boxShadow: isSelected ? "0 0 0 1px var(--sao-gold-bright)" : "none",
                      }}
                    >
                      <span className="font-bold">P.{p.pageNumber}</span>
                      <span className="text-[9px] opacity-85">
                        {cardsOnPage > 0 ? `${cardsOnPage}卡` : p.kpCount > 0 ? `${p.kpCount}点` : p.audited ? "—" : "·"}
                      </span>
                    </button>
                  );
                })}
              </div>

              {pageFilter !== null && (
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                  <SaoBadge tone="gold">
                    {isEn ? `Filtered: P.${pageFilter}` : `已筛选：第 P.${pageFilter} 页`}
                  </SaoBadge>
                  <div className="flex items-center gap-1.5">
                    {selectedDoc && (
                      <SaoActionBtn
                        size="sm"
                        variant="primary"
                        onClick={async () => {
                          const url = await getPageImageDataUrl(selectedDoc.id, pageFilter).catch(() => null);
                          if (url) setPreviewImg({ page: pageFilter, url });
                        }}
                      >
                        {isEn ? `Preview P.${pageFilter}` : `查看第 P.${pageFilter} 页原图`}
                      </SaoActionBtn>
                    )}
                    <SaoActionBtn size="sm" onClick={() => setPageFilter(null)}>
                      {isEn ? "Show All Pages" : "显示全部页"}
                    </SaoActionBtn>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
              {isEn ? `Knowledge Matrix (${filteredKps.length})` : `知识点核对矩阵 (${filteredKps.length})`}
            </span>
            <div className="flex flex-wrap gap-1">
              {["all", "S", "A", "B", "C", "D"].map((tier) => (
                <SaoActionBtn
                  key={tier}
                  size="sm"
                  variant={tierFilter === tier ? "gold" : "default"}
                  onClick={() => {
                    setTierFilter(tier);
                    setKpPage(1);
                  }}
                >
                  {tier === "all" ? (isEn ? "All" : "全部") : tier}
                </SaoActionBtn>
              ))}
            </div>
          </div>

          {filteredKps.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Run Step 1 Page Inventory to extract knowledge points." : "选择课件后点击「① 全量逐页盘点」提取知识点。"}
            </div>
          ) : (
            (() => {
              const totalKpPages = Math.max(1, Math.ceil(filteredKps.length / KPS_PER_PAGE));
              const safeKpPage = Math.min(kpPage, totalKpPages);
              const pagedKps = filteredKps.slice(
                (safeKpPage - 1) * KPS_PER_PAGE,
                safeKpPage * KPS_PER_PAGE,
              );
              return (
                <div className="space-y-3">
                  <div className="space-y-2">
                    {pagedKps.map((kp) => {
                      const isActive = kp.status === "active";
                      return (
                        <div
                          key={kp.id}
                          className="sao-glass-tile flex items-start justify-between gap-3 p-3"
                          style={{
                            borderColor: isActive ? "rgba(46, 230, 166, 0.38)" : "var(--sao-border)",
                          }}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  const url = await getPageImageDataUrl(kp.documentId, kp.pageNumber).catch(() => null);
                                  if (url) setPreviewImg({ page: kp.pageNumber, url });
                                }}
                                title={isEn ? "Preview slide page" : "点击预览原课件页"}
                              >
                                <SaoBadge tone="cyan">P.{kp.pageNumber}</SaoBadge>
                              </button>
                              {kp.priorityTier && <SaoBadge tone="gold">{kp.priorityTier}</SaoBadge>}
                              <span className="text-xs font-semibold">{kp.title}</span>
                            </div>
                            {kp.summary && (
                              <p className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                                {kp.summary}
                              </p>
                            )}
                          </div>
                          <SaoActionBtn
                            size="sm"
                            variant={isActive ? "primary" : "default"}
                            onClick={async () => {
                              await toggleKnowledgePointStatus(kp.id, isActive ? "ignored" : "active");
                              await reloadSelectedDocDetails(selectedDocId);
                            }}
                          >
                            {isActive ? (isEn ? "Active" : "纳入考纲") : isEn ? "Ignored" : "已忽略"}
                          </SaoActionBtn>
                        </div>
                      );
                    })}
                  </div>
                  <SaoPaginationBar
                    page={safeKpPage}
                    totalPages={totalKpPages}
                    totalItems={filteredKps.length}
                    onPageChange={setKpPage}
                    isEn={isEn}
                  />
                </div>
              );
            })()
          )}
        </SaoHoloPanel>
      </div>

      {/* Slide Image Preview Modal */}
      {previewImg && (
        <SaoSystemAlert
          title={isEn ? `Slide Page P.${previewImg.page}` : `原课件第 P.${previewImg.page} 页`}
          hideConfirm
          cancelLabel={isEn ? "Close" : "关闭"}
          onCancel={() => setPreviewImg(null)}
        >
          <img data-reading src={previewImg.url} alt={`Page ${previewImg.page}`} className="max-h-[60vh] w-full object-contain" />
        </SaoSystemAlert>
      )}
    </div>
  );
}

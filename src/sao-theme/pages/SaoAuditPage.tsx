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
  runIndependentReverseAudit,
  runStage1ChunkAudit,
  runStage2DualCardGeneration,
} from "../../main-window/pipeline/aiPipeline";
import type { DeckRecord } from "../../shared/types";
import { SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";
import { SaoSystemAlert } from "../components/SaoSystemAlert";

interface SaoAuditPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenAiSettings: () => void;
  onDataChanged?: () => void;
}

export function SaoAuditPage({
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenAiSettings,
  onDataChanged,
}: SaoAuditPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const activeDeckId = decks.some((d) => d.id === selectedDeckId)
    ? selectedDeckId
    : decks[0]?.id ?? "";

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [kps, setKps] = useState<KnowledgePointRecord[]>([]);
  const [tierFilter, setTierFilter] = useState<string>("all");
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

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3500);
  };

  const reloadDocs = async (deckId: string) => {
    const list = await listDocuments(deckId || undefined);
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
  }, [activeDeckId]);

  const reloadSelectedDocDetails = async (docId: string) => {
    if (!docId) {
      setPages([]);
      setKps([]);
      return;
    }
    const [p, k] = await Promise.all([
      listDocumentPages(docId).catch(() => []),
      listKnowledgePoints(docId).catch(() => []),
    ]);
    setPages(p);
    setKps(k);
  };

  useEffect(() => {
    void reloadSelectedDocDetails(selectedDocId);
  }, [selectedDocId]);

  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? null;
  const activeCount = kps.filter((k) => k.status === "active").length;
  const coveragePct = kps.length > 0 ? Math.round((activeCount / kps.length) * 100) : 0;

  const filteredKps = useMemo(() => {
    if (tierFilter === "all") return kps;
    return kps.filter((k) => (k.priorityTier || "B").toUpperCase() === tierFilter);
  }, [kps, tierFilter]);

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

  const handleStage1Inventory = async () => {
    if (!selectedDoc || pages.length === 0) return;
    setBusyLabel(isEn ? "Step 1 · Running page-by-page inventory..." : "① 正在执行全量逐页知识点盘点...");
    setBusyPct(10);
    try {
      const settings = await getAiSettings();
      const chunkSize = Math.max(2, settings.chunkSize || 6);
      for (let i = 0; i < pages.length; i += chunkSize) {
        const chunk = pages.slice(i, i + chunkSize);
        setBusyPct(Math.round(((i + 1) / pages.length) * 90));
        const res = await runStage1ChunkAudit(settings, chunk, false);
        await saveChunkAuditResult({
          deckId: selectedDoc.deckId,
          documentId: selectedDoc.id,
          pageUpdates: res.pageUpdates,
          knowledgePoints: res.knowledgePoints,
          replacePages: chunk.map((p) => p.pageNumber),
        });
      }
      await reloadSelectedDocDetails(selectedDoc.id);
      playSaoConfirm();
      flash(isEn ? "Step 1 inventory completed!" : "① 全量逐页盘点已完成！");
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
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
      const missing = await runIndependentReverseAudit(settings, pages, kps);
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
      const updates = await runExamEvidenceRanking(settings, kps, examCtx);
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

  const handleGenerateCards = async () => {
    if (!selectedDoc) return;
    const activePoints = kps.filter((k) => k.status === "active");
    if (activePoints.length === 0) {
      flash(isEn ? "No active knowledge points to generate cards." : "暂无已纳入考纲的知识点可制卡。");
      return;
    }
    setBusyLabel(isEn ? "Step 4 · Generating dual-track cards..." : "④ 正在双轨深度制卡...");
    setBusyPct(25);
    try {
      const settings = await getAiSettings();
      const stage2 = await runStage2DualCardGeneration(
        settings,
        selectedDoc.deckId,
        selectedDoc.id,
        selectedDoc.filename,
        activePoints,
      );
      const count = await importCardsBatch(stage2.cards);
      await reloadSelectedDocDetails(selectedDoc.id);
      onDataChanged?.();
      playSaoConfirm();
      flash(isEn ? `Generated & imported ${count} cards!` : `④ 成功生成并入库 ${count} 张复习卡片！`);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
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
              <SaoActionBtn size="sm" onClick={onOpenAiSettings}>
                {isEn ? "AI Settings" : "配置 AI"}
              </SaoActionBtn>
            </div>
          }
        />

        {/* 4-Step AI Pipeline Bar */}
        <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
          <SaoActionBtn size="sm" variant="primary" disabled={!selectedDoc || Boolean(busyLabel)} onClick={() => void handleStage1Inventory()}>
            {isEn ? "① Page Inventory" : "① 全量逐页盘点"}
          </SaoActionBtn>
          <SaoActionBtn size="sm" disabled={!selectedDoc || Boolean(busyLabel)} onClick={() => void handleReverseAudit()}>
            {isEn ? "② Reverse Audit" : "② 反向遗漏审计"}
          </SaoActionBtn>
          <SaoActionBtn size="sm" disabled={!selectedDoc || kps.length === 0 || Boolean(busyLabel)} onClick={() => void handleExamRanking()}>
            {isEn ? "③ S–D Priority" : "③ S–D 考频分级"}
          </SaoActionBtn>
          <SaoActionBtn size="sm" variant="gold" disabled={!selectedDoc || activeCount === 0 || Boolean(busyLabel)} onClick={() => void handleGenerateCards()}>
            {isEn ? "④ Generate Cards" : "④ 双轨深度制卡"}
          </SaoActionBtn>
          {notice && <SaoBadge tone="green">{notice}</SaoBadge>}
        </div>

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
            docs.map((doc) => {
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
                    onClick={() => setSelectedDocId(doc.id)}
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
            })
          )}
        </SaoHoloPanel>

        <SaoHoloPanel className="space-y-3 p-4 lg:col-span-8">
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
                  onClick={() => setTierFilter(tier)}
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
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {filteredKps.map((kp) => {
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
          <img src={previewImg.url} alt={`Page ${previewImg.page}`} className="max-h-[60vh] w-full object-contain" />
        </SaoSystemAlert>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  deleteDocument,
  listDocuments,
  listKnowledgePoints,
  toggleKnowledgePointStatus,
  type DocumentRecord,
  type KnowledgePointRecord,
} from "../../shared/ipc/documents";
import type { DeckRecord } from "../../shared/types";
import { SaoTrashSlashIcon } from "../icons/SaoIcons";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";

interface SaoAuditPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onOpenAiSettings: () => void;
}

export function SaoAuditPage({
  decks,
  selectedDeckId,
  onSelectDeckId,
  onOpenAiSettings,
}: SaoAuditPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const activeDeckId = decks.some((d) => d.id === selectedDeckId)
    ? selectedDeckId
    : decks[0]?.id ?? "";

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [kps, setKps] = useState<KnowledgePointRecord[]>([]);

  const reloadDocs = async (deckId: string) => {
    const list = await listDocuments(deckId || undefined);
    setDocs(list);
    if (list.length > 0 && !list.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(list[0].id);
    } else if (list.length === 0) {
      setSelectedDocId("");
      setKps([]);
    }
  };

  useEffect(() => {
    void reloadDocs(activeDeckId);
  }, [activeDeckId]);

  useEffect(() => {
    if (!selectedDocId) {
      setKps([]);
      return;
    }
    void listKnowledgePoints(selectedDocId).then(setKps).catch(() => setKps([]));
  }, [selectedDocId]);

  const activeCount = kps.filter((k) => k.status === "active").length;
  const coveragePct = kps.length > 0 ? Math.round((activeCount / kps.length) * 100) : 0;

  return (
    <div className="sao-animate-enter mx-auto max-w-[1180px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Courseware Holographic Audit Radar" : "课件零遗漏全息核对表"}
          subtitle={isEn ? "Track slide-by-slide knowledge point coverage & S-D exam priority" : "逐页追踪课件知识点覆盖率与 S-D 考频分级"}
          right={
            <div className="flex flex-wrap items-center gap-2">
              <SaoSelect
                value={activeDeckId}
                onChange={(e) => onSelectDeckId(e.target.value)}
                className="min-w-[180px]"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SaoSelect>
              <SaoActionBtn size="sm" variant="primary" onClick={onOpenAiSettings}>
                {isEn ? "AI Pipeline Config" : "配置 AI 模型"}
              </SaoActionBtn>
            </div>
          }
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
            <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "COURSEWARE FILES" : "已导入课件"}
            </div>
            <div className="mt-1 font-mono text-xl font-bold">{docs.length}</div>
          </div>
          <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
            <div className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "KNOWLEDGE POINTS" : "盘点知识点"}
            </div>
            <div className="mt-1 font-mono text-xl font-bold">{kps.length}</div>
          </div>
          <div className="border p-3" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
            <div className="mb-1.5 flex justify-between font-mono text-[10px]">
              <span style={{ color: "var(--sao-text-muted)" }}>{isEn ? "COVERAGE" : "掌握覆盖率"}</span>
              <span style={{ color: "var(--sao-cyan)" }}>{coveragePct}%</span>
            </div>
            <SaoHealthBar percent={coveragePct} tone="cyan" />
          </div>
        </div>
      </SaoHoloPanel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SaoHoloPanel className="space-y-2.5 p-4 lg:col-span-4">
          <div className="font-mono text-[10px] font-bold tracking-wider" style={{ color: "var(--sao-cyan)" }}>
            {isEn ? "DOCUMENTS" : "课件文档列表"}
          </div>
          {docs.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "No documents in this deck yet." : "该牌组暂无已导入课件。"}
            </div>
          ) : (
            docs.map((doc) => {
              const active = doc.id === selectedDocId;
              return (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-2 border p-2.5"
                  style={{
                    borderColor: active ? "var(--sao-gold-bright)" : "var(--sao-border)",
                    backgroundColor: active ? "var(--sao-gold-soft)" : "var(--sao-panel-elevated)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedDocId(doc.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-xs font-bold">{doc.filename}</div>
                    <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                      {doc.totalPages}P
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
          <div className="font-mono text-[10px] font-bold tracking-wider" style={{ color: "var(--sao-cyan)" }}>
            {isEn ? `KNOWLEDGE MATRIX (${kps.length})` : `知识点核对矩阵 (${kps.length})`}
          </div>
          {kps.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Select a document to inspect audited knowledge points." : "选择左侧课件查看逐页盘点结果。"}
            </div>
          ) : (
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {kps.map((kp) => {
                const isActive = kp.status === "active";
                return (
                  <div
                    key={kp.id}
                    className="flex items-start justify-between gap-3 border p-3"
                    style={{
                      borderColor: isActive ? "var(--sao-green)" : "var(--sao-border)",
                      backgroundColor: isActive ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
                    }}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SaoBadge tone="cyan">P.{kp.pageNumber}</SaoBadge>
                        {kp.priorityTier && <SaoBadge tone="gold">{kp.priorityTier}</SaoBadge>}
                        <span className="text-xs font-bold">{kp.title}</span>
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
                        const refreshed = await listKnowledgePoints(selectedDocId);
                        setKps(refreshed);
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
    </div>
  );
}

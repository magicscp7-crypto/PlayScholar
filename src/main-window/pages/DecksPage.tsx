import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  Download,
  FileUp,
  Flame,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { RichText } from "../../shared/components/RichText";
import {
  exportDeckToAnkiTsv,
  exportDeckToCsv,
  exportDeckToJson,
  exportDeckToMarkdown,
  triggerTextDownload,
  type DeckExportFormat,
} from "../../shared/exporters/deckExporter";
import { parseImportedDeck, type ImportFormat } from "../../shared/importers/deckImporter";
import {
  createDeck,
  deleteCard,
  deleteDeck,
  importApkgDeck,
  importCardsBatch,
  renameDeck,
  resetStudyProgress,
  toggleCardSuspended,
  updateDeckExam,
  upsertCard,
} from "../../shared/ipc/db";
import {
  createDocumentWithPages,
  listDocuments,
  reassignDocumentDeck,
  type DocumentRecord,
} from "../../shared/ipc/documents";
import { parseCoursewareFile } from "../pipeline/coursewareParser";
import {
  computeExamDaysRemaining,
  type CardRecord,
  type CardType,
  type DeckRecord,
} from "../../shared/types";

interface DecksPageProps {
  decks: DeckRecord[];
  cards: CardRecord[];
  selectedDeckId: string;
  onSelectDeck: (deckId: string) => void;
  onRefresh: () => Promise<void>;
}

export function DecksPage({
  decks,
  cards,
  selectedDeckId,
  onSelectDeck,
  onRefresh,
}: DecksPageProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";
  const [search, setSearch] = useState("");
  const [cardStatusFilter, setCardStatusFilter] = useState<
    "all" | "unreviewed" | "reviewed" | "due" | "lapsed" | "mcq" | "cloze" | "flagged" | "suspended"
  >("all");
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);
  const [newDeckName, setNewDeckName] = useState("");
  const [showNewDeckBar, setShowNewDeckBar] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showImporter, setShowImporter] = useState(false);
  const [confirmResetDeck, setConfirmResetDeck] = useState(false);
  const [confirmDeleteDeck, setConfirmDeleteDeck] = useState(false);
  const [renamingDeck, setRenamingDeck] = useState(false);
  const [renameDeckName, setRenameDeckName] = useState("");
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  // Editor state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [cardType, setCardType] = useState<CardType>("cloze");
  const [question, setQuestion] = useState("");
  const [clozeAnswer, setClozeAnswer] = useState("");
  const [options, setOptions] = useState<[string, string, string, string]>(["", "", "", ""]);
  const [correctOptionIndex, setCorrectOptionIndex] = useState(0);
  const [explanation, setExplanation] = useState("");
  const [sourceTitle, setSourceTitle] = useState("Lecture Notes.pdf");
  const [pageNumber, setPageNumber] = useState(1);

  // Importer state
  const [importText, setImportText] = useState("");
  const [importFormat, setImportFormat] = useState<ImportFormat>("auto");
  const [importSource, setImportSource] = useState("Imported.txt");
  const [importTargetMode, setImportTargetMode] = useState<"new" | "existing">("new");
  const [importNewDeckName, setImportNewDeckName] = useState("");
  const [importExistingDeckId, setImportExistingDeckId] = useState<string>("");
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [linkedDocumentIds, setLinkedDocumentIds] = useState<string[]>([]);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [uploadingSourceMsg, setUploadingSourceMsg] = useState<string | null>(null);

  useEffect(() => {
    void listDocuments().then(setDocuments);
  }, [showImporter]);

  useEffect(() => {
    if (!importExistingDeckId && decks.length > 0) {
      setImportExistingDeckId(selectedDeckId || decks[0].id);
    }
  }, [decks, selectedDeckId, importExistingDeckId]);

  const activeDeck = decks.find((d) => d.id === selectedDeckId) ?? decks[0];
  const activeDeckId = activeDeck?.id ?? "starter_deck";

  const activeDeckCards = useMemo(
    () => cards.filter((c) => !activeDeck || c.deckId === activeDeck.id),
    [cards, activeDeck],
  );

  const filterCounts = useMemo(() => {
    const nowMs = Date.now();
    let unreviewed = 0;
    let reviewed = 0;
    let due = 0;
    let lapsed = 0;
    let mcq = 0;
    let cloze = 0;
    let flagged = 0;
    let suspended = 0;
    for (const c of activeDeckCards) {
      if (c.reps === 0) unreviewed++;
      else reviewed++;
      if (!c.suspended && new Date(c.dueAt).getTime() <= nowMs) due++;
      if (c.lapses > 0) lapsed++;
      if (c.cardType === "mcq") mcq++;
      if (c.cardType === "cloze") cloze++;
      if (c.flaggedForReview) flagged++;
      if (c.suspended) suspended++;
    }
    return {
      all: activeDeckCards.length,
      unreviewed,
      reviewed,
      due,
      lapsed,
      mcq,
      cloze,
      flagged,
      suspended,
    };
  }, [activeDeckCards]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    return activeDeckCards.filter((c) => {
      if (cardStatusFilter === "unreviewed" && c.reps > 0) return false;
      if (cardStatusFilter === "reviewed" && c.reps === 0) return false;
      if (cardStatusFilter === "due" && (c.suspended || new Date(c.dueAt).getTime() > nowMs))
        return false;
      if (cardStatusFilter === "lapsed" && c.lapses <= 0) return false;
      if (cardStatusFilter === "mcq" && c.cardType !== "mcq") return false;
      if (cardStatusFilter === "cloze" && c.cardType !== "cloze") return false;
      if (cardStatusFilter === "flagged" && !c.flaggedForReview) return false;
      if (cardStatusFilter === "suspended" && !c.suspended) return false;
      if (!q) return true;
      return (
        c.question.toLowerCase().includes(q) ||
        c.explanation.toLowerCase().includes(q) ||
        c.sourceTitle.toLowerCase().includes(q)
      );
    });
  }, [activeDeckCards, search, cardStatusFilter]);

  const handleExportDeck = (format: DeckExportFormat) => {
    const deckCards = cards.filter((c) => !activeDeck || c.deckId === activeDeck.id);
    const safeName = (activeDeck?.name || "PlayScholar").replace(/[\\/:*?"<>|]/g, "_");
    if (format === "markdown") {
      triggerTextDownload(
        `${safeName}.md`,
        exportDeckToMarkdown(activeDeck, deckCards),
        "text/markdown;charset=utf-8",
      );
    } else if (format === "anki_tsv") {
      triggerTextDownload(
        `${safeName}_anki.tsv`,
        exportDeckToAnkiTsv(deckCards),
        "text/tab-separated-values;charset=utf-8",
      );
    } else if (format === "csv") {
      triggerTextDownload(
        `${safeName}.csv`,
        exportDeckToCsv(deckCards),
        "text/csv;charset=utf-8",
      );
    } else {
      triggerTextDownload(
        `${safeName}.json`,
        exportDeckToJson(activeDeck, deckCards),
        "application/json;charset=utf-8",
      );
    }
  };

  const linkedDocs = useMemo(
    () =>
      linkedDocumentIds
        .map((id) => documents.find((d) => d.id === id))
        .filter((d): d is DocumentRecord => Boolean(d)),
    [linkedDocumentIds, documents],
  );

  const toggleLinkedDoc = (docId: string) => {
    setLinkedDocumentIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const handleCopyExternalPrompt = () => {
    const docNames = linkedDocs.map((d) => d.filename);
    const bindingRule =
      docNames.length > 1
        ? `当前牌组关联了多份课件：\n${docNames.map((n) => `- ${n}`).join("\n")}\n要求：\n1) 每切换一份课件必须先输出一行二级标题：\`## <课件文件名>\`（例如 \`## ${docNames[0]}\`）；\n2) 每道题干开头必须强制带 \`[<课件文件名> P.页码]\`（例如 \`[${docNames[0]} P.5]\`），**第一份课件也不能省略文件名**。`
        : docNames.length === 1
          ? `当前牌组关联课件：\`${docNames[0]}\`\n要求：每道题干开头必须带 \`[${docNames[0]} P.页码]\`（或 \`[P.页码]\`），确保每张卡精确绑定到原课件页码。`
          : `要求：每道题干开头必须带 \`[课件文件名 P.页码]\`（例如 \`[Lecture 10.pdf P.5]\`），并在切换课件时加一行 \`## 课件文件名\`。`;

    const prompt = `请根据我提供的课件内容，生成可直接导入 PlayScholar 的 Markdown 复习卡片（零遗漏覆盖所有核心概念、公式、条件、例外与对比）。

【课件绑定规则（务必严格遵守）】
${bindingRule}

【输出格式要求（输出在单个 markdown 代码块内，用 --- 分隔每张卡片）】
1. 4选1情景选择题（Bloom C3–C5 应用/辨析题）：
Q: [课件文件名 P.页码] <题干（支持 $KaTeX$ 公式）>
- [ ] 错误选项 A
- [x] 正确选项 B
- [ ] 错误选项 C
- [ ] 错误选项 D
解析: <一句话点破考点、条件与常见陷阱>

2. 概念挖空卡：
[课件文件名 P.页码] <包含 {{c1::关键结论}} 的完整陈述句>
解析: <补充说明或对比辨析>

请逐页检查，不要跳过任何含图表/公式的实质性内容页，直接输出最终 Markdown。`;

    void navigator.clipboard?.writeText(prompt).then(() => {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    });
  };

  const parsedPreview = useMemo(
    () =>
      parseImportedDeck(
        importText,
        activeDeckId,
        importFormat,
        linkedDocs[0] ? linkedDocs[0].filename : importSource,
        linkedDocs.map((d) => ({ id: d.id, filename: d.filename })),
      ),
    [importText, activeDeckId, importFormat, importSource, linkedDocs],
  );

  const matchedCountByDocId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of parsedPreview) {
      if (card.documentId) {
        counts.set(card.documentId, (counts.get(card.documentId) ?? 0) + 1);
      }
    }
    return counts;
  }, [parsedPreview]);

  const handleCreateDeck = async () => {
    const name = newDeckName.trim();
    if (!name) return;
    const created = await createDeck({ name });
    setNewDeckName("");
    setShowNewDeckBar(false);
    await onRefresh();
    onSelectDeck(created.id);
  };

  const openNewCard = () => {
    setEditingId(undefined);
    setCardType("cloze");
    setQuestion("");
    setClozeAnswer("");
    setOptions(["", "", "", ""]);
    setCorrectOptionIndex(0);
    setExplanation("");
    setSourceTitle("Lecture Notes.pdf");
    setPageNumber(1);
    setShowEditor(true);
    setShowImporter(false);
  };

  const openEditCard = (card: CardRecord) => {
    setEditingId(card.id);
    setCardType(card.cardType);
    setQuestion(card.question);
    setClozeAnswer(card.clozeAnswer ?? "");
    setOptions([
      card.options?.[0] ?? "",
      card.options?.[1] ?? "",
      card.options?.[2] ?? "",
      card.options?.[3] ?? "",
    ]);
    setCorrectOptionIndex(card.correctOptionIndex ?? 0);
    setExplanation(card.explanation);
    setSourceTitle(card.sourceTitle);
    setPageNumber(card.pageNumber);
    setShowEditor(true);
    setShowImporter(false);
  };

  const handleSaveCard = async () => {
    if (!question.trim()) return;
    const existing = editingId ? cards.find((c) => c.id === editingId) : undefined;
    await upsertCard({
      id: editingId,
      deckId: activeDeckId,
      knowledgePointId: existing?.knowledgePointId,
      documentId: existing?.documentId ?? null,
      cardType,
      question: question.trim(),
      clozeAnswer: cardType === "cloze" ? clozeAnswer.trim() || null : null,
      options: cardType === "mcq" ? options.map((o) => o.trim() || "-") : null,
      correctOptionIndex: cardType === "mcq" ? correctOptionIndex : null,
      explanation: explanation.trim(),
      speechQuestion: existing?.speechQuestion,
      speechAnswer: existing?.speechAnswer,
      importance: existing?.importance,
      sourceTitle: sourceTitle.trim() || "Manual",
      pageNumber: Math.max(1, pageNumber),
    });
    setShowEditor(false);
    await onRefresh();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    // Handle binary Anki .apkg files directly via Rust native importer
    const apkgFiles = files.filter((f) => f.name.toLowerCase().endsWith(".apkg"));
    if (apkgFiles.length > 0) {
      let totalImported = 0;
      for (const file of apkgFiles) {
        let targetId = importTargetMode === "existing" ? importExistingDeckId || activeDeckId : activeDeckId;
        if (importTargetMode === "new") {
          const deckName =
            importNewDeckName.trim() || file.name.replace(/\.apkg$/i, "").trim() || "Anki Deck";
          const created = await createDeck({ name: deckName, description: `Anki .apkg: ${file.name}` });
          targetId = created.id;
          onSelectDeck(created.id);
        }
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Failed reading .apkg"));
          reader.readAsDataURL(file);
        });
        const res = await importApkgDeck(targetId, file.name, b64);
        totalImported += res.importedCount;
      }
      setResetNotice(
        isZh
          ? `已从 Anki .apkg 直接导入 ${totalImported} 张卡片！`
          : `Imported ${totalImported} cards directly from Anki .apkg!`,
      );
      setShowImporter(false);
      await onRefresh();
      e.target.value = "";
      return;
    }

    const chunks = await Promise.all(
      files.map(async (f) => {
        const text = (await f.text()).trim();
        if (!text) return "";
        return files.length > 1 ? `<!-- source: ${f.name} -->\n\n${text}` : text;
      }),
    );
    const merged = chunks.filter(Boolean).join("\n---\n");
    setImportSource(files.length === 1 ? files[0].name : `${files[0].name} (+${files.length - 1})`);
    // Auto-fill new deck name from first filename if empty
    if (!importNewDeckName.trim()) {
      const stem = files[0].name.replace(/\.(md|csv|tsv|txt)$/i, "").trim();
      if (stem) setImportNewDeckName(stem);
    }
    setImportText((prev) => (prev.trim() ? `${prev.trim()}\n---\n${merged}` : merged));
    e.target.value = "";
  };

  const handleAppendClipboard = async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) return;
      setImportText((prev) => (prev.trim() ? `${prev.trim()}\n---\n${clip}` : clip));
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleUploadSourceCourseware = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const newlyCreatedIds: string[] = [];
    try {
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const prefix = files.length > 1 ? `[${idx + 1}/${files.length}] ` : "";
        setUploadingSourceMsg(`${prefix}正在本地切图缓存 ${file.name}...`);
        const parsed = await parseCoursewareFile(file, (cur, total) => {
          setUploadingSourceMsg(`${prefix}正在缓存 ${file.name} (${cur}/${total})...`);
        });
        const doc = await createDocumentWithPages({
          deckId: activeDeckId,
          filename: file.name,
          fileType: parsed.fileType,
          pages: parsed.pages,
        });
        newlyCreatedIds.push(doc.id);
      }
      const latest = await listDocuments();
      setDocuments(latest);
      setLinkedDocumentIds((prev) => [...prev, ...newlyCreatedIds.filter((id) => !prev.includes(id))]);
      setResetNotice(
        newlyCreatedIds.length === 1
          ? `已缓存并自动关联原件「${files[0].name}」`
          : `已缓存并自动关联 ${newlyCreatedIds.length} 份原课件`,
      );
      window.setTimeout(() => setResetNotice(null), 4000);
    } catch (err) {
      setResetNotice(`原件解析失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadingSourceMsg(null);
      e.target.value = "";
    }
  };

  const handleConfirmImport = async () => {
    if (parsedPreview.length === 0) return;
    let targetId = importExistingDeckId || activeDeckId;
    if (importTargetMode === "new") {
      const name =
        importNewDeckName.trim() ||
        (linkedDocs[0] ? linkedDocs[0].filename.replace(/\.(pdf|pptx)$/i, "") : "") ||
        importSource.replace(/\.(md|csv|tsv|txt)$/i, "") ||
        "新导入卡组";
      const created = await createDeck({ name });
      targetId = created.id;
    }

    // Ensure any linked PDF/PPTX courseware uploaded during New Deck import is moved to targetId
    for (const doc of linkedDocs) {
      if (doc.deckId !== targetId) {
        await reassignDocumentDeck(doc.id, targetId);
      }
    }

    const cardsForTarget = parsedPreview.map((c) => ({ ...c, deckId: targetId }));
    const count = await importCardsBatch(cardsForTarget);
    setImportText("");
    setImportNewDeckName("");
    setShowImporter(false);
    await onRefresh();
    onSelectDeck(targetId);
    setResetNotice(`已成功导入 ${count} 张卡片`);
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const daysLeft = activeDeck ? computeExamDaysRemaining(activeDeck.examDate) : null;
  const deckMasteryPct =
    activeDeck && activeDeck.cardCount > 0
      ? Math.round((activeDeck.masteredCount / activeDeck.cardCount) * 100)
      : 0;

  const handleResetActiveDeck = async () => {
    if (!activeDeck) return;
    const affected = await resetStudyProgress(activeDeck.id);
    setConfirmResetDeck(false);
    await onRefresh();
    setResetNotice(`已重置「${activeDeck.name}」的 ${affected} 张卡片学习进度`);
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const startRenameDeck = (deck?: DeckRecord) => {
    const target = deck ?? activeDeck;
    if (!target) return;
    setRenameDeckName(target.name);
    setRenamingDeck(true);
    setConfirmResetDeck(false);
    setConfirmDeleteDeck(false);
  };

  const handleRenameActiveDeck = async () => {
    if (!activeDeck) return;
    const trimmed = renameDeckName.trim();
    if (!trimmed) return;
    if (trimmed === activeDeck.name) {
      setRenamingDeck(false);
      return;
    }
    await renameDeck(activeDeck.id, trimmed);
    setRenamingDeck(false);
    await onRefresh();
    setResetNotice(`已将卡组重命名为「${trimmed}」`);
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const handleDeleteActiveDeck = async () => {
    if (!activeDeck) return;
    const deletedName = activeDeck.name;
    const nextDeck = decks.find((d) => d.id !== activeDeck.id);
    await deleteDeck(activeDeck.id);
    setConfirmDeleteDeck(false);
    await onRefresh();
    onSelectDeck(nextDeck ? nextDeck.id : "");
    setResetNotice(`已删除卡组「${deletedName}」`);
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-medium tracking-tight">{t("decks.title")}</h1>
          <p className="mt-0.5 text-xs" style={{ color: "var(--ps-text-muted)" }}>
            {activeDeck?.description}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setShowImporter((v) => !v);
              setShowNewDeckBar(false);
              setShowEditor(false);
            }}
            className="ps-btn-secondary flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
          >
            <FileUp className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{t("decks.importCards")}</span>
          </button>
          <button
            onClick={() => {
              setShowNewDeckBar((v) => !v);
              setShowImporter(false);
              setShowEditor(false);
            }}
            className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{t("decks.newDeck")}</span>
          </button>
        </div>
      </header>

      {/* Create New Deck Modal (triggered from top-right "+ 新建卡组") */}
      {showNewDeckBar && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
          onClick={() => setShowNewDeckBar(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ps-surface-card w-full max-w-md space-y-4 p-6 shadow-2xl"
            style={{ backgroundColor: "var(--ps-card)", borderColor: "var(--ps-hairline-strong)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium">{t("decks.newDeck")}</h2>
              <button
                onClick={() => setShowNewDeckBar(false)}
                className="ps-btn-secondary flex h-7 w-7 items-center justify-center rounded-md"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs" style={{ color: "var(--ps-text-muted)" }}>
                卡组名称
              </label>
              <input
                autoFocus
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateDeck();
                  if (e.key === "Escape") setShowNewDeckBar(false);
                }}
                placeholder={t("decks.deckNamePlaceholder")}
                className="h-9 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#e0a243] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setShowNewDeckBar(false)}
                className="ps-btn-secondary h-9 rounded-lg px-3.5 text-xs"
              >
                {t("decks.cancel")}
              </button>
              <button
                disabled={!newDeckName.trim()}
                onClick={() => void handleCreateDeck()}
                className="ps-btn-primary h-9 rounded-lg px-4 text-xs font-medium disabled:opacity-40"
              >
                {t("decks.create")}
              </button>
            </div>
          </div>
        </div>
      )}

      {resetNotice && (
        <div
          className="ps-surface-card px-4 py-2.5 text-xs"
          style={{ color: "var(--ps-text-secondary)" }}
        >
          {resetNotice}
        </div>
      )}

      {/* Deck Tabs + Create Deck */}
      <div className="flex flex-wrap items-center gap-2">
        {decks.map((deck) => (
          <button
            key={deck.id}
            onClick={() => {
              onSelectDeck(deck.id);
              setConfirmResetDeck(false);
              setConfirmDeleteDeck(false);
              setRenamingDeck(false);
            }}
            onDoubleClick={() => {
              onSelectDeck(deck.id);
              startRenameDeck(deck);
            }}
            title="双击可重命名卡组"
            className="flex h-9 items-center gap-2 rounded-lg border px-3 text-xs transition-colors duration-150"
            style={{
              borderColor: deck.id === activeDeckId ? "var(--ps-accent)" : "var(--ps-hairline)",
              backgroundColor: deck.id === activeDeckId ? "var(--ps-raised)" : "var(--ps-card)",
              color: deck.id === activeDeckId ? "var(--ps-text)" : "var(--ps-text-secondary)",
              fontWeight: deck.id === activeDeckId ? 500 : 400,
            }}
          >
            <span>{deck.name}</span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
              {deck.dueCount}/{deck.cardCount}
            </span>
          </button>
        ))}

        <div className="relative ml-auto">
          <Search
            className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5"
            strokeWidth={1.5}
            style={{ color: "var(--ps-text-muted)" }}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("decks.searchPlaceholder")}
            className="h-9 w-56 rounded-lg border border-zinc-800 bg-zinc-900 pr-3 pl-8 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-[#e0a243] focus:outline-none"
          />
        </div>
      </div>

      {/* Per-Deck Study Progress & Reset Strip */}
      {activeDeck && (
        <div className="ps-surface-card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-medium">本牌组学习进度</div>
              <div className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                已精通 {activeDeck.masteredCount}/{activeDeck.cardCount} ({deckMasteryPct}%) · 当前待复习 {activeDeck.dueCount} 张
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!confirmResetDeck && !confirmDeleteDeck && !renamingDeck && (
                <>
                  <button
                    onClick={openNewCard}
                    className="ps-btn-primary flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{t("decks.addCard")}</span>
                  </button>
                  <button
                    onClick={() => startRenameDeck()}
                    className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs"
                    style={{ color: "var(--ps-text-secondary)" }}
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>重命名</span>
                  </button>
                  <button
                    onClick={() => setConfirmResetDeck(true)}
                    className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs"
                    style={{ color: "var(--ps-text-secondary)" }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>清除本牌组进度</span>
                  </button>
                  <button
                    onClick={() => setConfirmDeleteDeck(true)}
                    className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs"
                    style={{ color: "var(--ps-negative)" }}
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>删除本卡组</span>
                  </button>
                </>
              )}
              {renamingDeck && (
                <div className="flex items-center gap-2">
                  <input
                    autoFocus
                    value={renameDeckName}
                    onChange={(e) => setRenameDeckName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRenameActiveDeck();
                      if (e.key === "Escape") setRenamingDeck(false);
                    }}
                    placeholder="输入新卡组名称"
                    className="h-8 w-52 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#e0a243] focus:outline-none"
                  />
                  <button
                    disabled={!renameDeckName.trim()}
                    onClick={() => void handleRenameActiveDeck()}
                    className="ps-btn-primary h-8 rounded-lg px-2.5 text-xs font-medium disabled:opacity-40"
                  >
                    保存
                  </button>
                  <button
                    onClick={() => setRenamingDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    取消
                  </button>
                </div>
              )}
              {confirmResetDeck && (
                <div className="flex items-center gap-2">
                  <span className="text-xs" style={{ color: "var(--ps-negative)" }}>
                    确认重置本牌组 FSRS 进度？
                  </span>
                  <button
                    onClick={() => void handleResetActiveDeck()}
                    className="h-8 rounded-lg px-2.5 text-xs font-medium text-white"
                    style={{ backgroundColor: "var(--ps-negative)" }}
                  >
                    确认清除
                  </button>
                  <button
                    onClick={() => setConfirmResetDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    取消
                  </button>
                </div>
              )}
              {confirmDeleteDeck && (
                <div className="flex items-center gap-2">
                  <span className="text-xs" style={{ color: "var(--ps-negative)" }}>
                    确认删除「{activeDeck.name}」及全部卡片？
                  </span>
                  <button
                    onClick={() => void handleDeleteActiveDeck()}
                    className="h-8 rounded-lg px-2.5 text-xs font-medium text-white"
                    style={{ backgroundColor: "var(--ps-negative)" }}
                  >
                    确认删除
                  </button>
                  <button
                    onClick={() => setConfirmDeleteDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    取消
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--ps-raised)" }}>
            <div
              className="h-full rounded-full"
              style={{
                width: `${deckMasteryPct}%`,
                backgroundColor: deckMasteryPct === 100 ? "var(--ps-positive)" : "var(--ps-accent)",
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", isZh ? "全部" : "All"],
                  ["unreviewed", isZh ? "未复习" : "Unreviewed"],
                  ["reviewed", isZh ? "已复习" : "Reviewed"],
                  ["due", isZh ? "待复习" : "Due"],
                  ["lapsed", isZh ? "易错题" : "Lapsed"],
                  ["mcq", isZh ? "选择题" : "MCQ"],
                  ["cloze", isZh ? "挖空卡" : "Cloze"],
                  ["flagged", isZh ? "已标复盘" : "Flagged"],
                  ["suspended", isZh ? "已挂起" : "Suspended"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setCardStatusFilter(key)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition ${
                    cardStatusFilter === key
                      ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
                      : "bg-zinc-900/60 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[10px] opacity-70">{filterCounts[key]}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <Download className="h-3.5 w-3.5 text-zinc-500" />
              <span className="text-zinc-500">{isZh ? "导出:" : "Export:"}</span>
              {(
                [
                  ["markdown", "MD"],
                  ["anki_tsv", "Anki TSV"],
                  ["csv", "CSV"],
                  ["json", "JSON"],
                ] as [DeckExportFormat, string][]
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  onClick={() => handleExportDeck(fmt)}
                  className="ps-btn-secondary rounded px-2 py-0.5 text-[11px]"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Exam Countdown & Crunch Mode Strip */}
      {activeDeck && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
          <div className="flex items-center gap-3">
            <CalendarClock className="h-4 w-4 text-amber-400" />
            <div className="text-xs">
              <div className="font-medium text-zinc-200">
                {t("decks.crunchMode")}
                {daysLeft !== null && (
                  <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">
                    {t("decks.daysLeft", { days: daysLeft })}
                  </span>
                )}
              </div>
              <div className="text-zinc-500">{t("decks.crunchDesc")}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="date"
              value={activeDeck.examDate?.slice(0, 10) ?? ""}
              onChange={(e) => {
                const val = e.target.value ? `${e.target.value}T09:00:00Z` : null;
                void updateDeckExam(activeDeck.id, val, activeDeck.crunchMode).then(onRefresh);
              }}
              className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200"
            />
            <button
              onClick={() =>
                void updateDeckExam(
                  activeDeck.id,
                  activeDeck.examDate,
                  !activeDeck.crunchMode,
                ).then(onRefresh)
              }
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeDeck.crunchMode
                  ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                  : "border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span>{activeDeck.crunchMode ? "ON" : "OFF"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Batch Importer Modal */}
      {showImporter && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
          onClick={() => setShowImporter(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ps-surface-card max-h-[85vh] w-full max-w-3xl space-y-4 overflow-y-auto p-6 shadow-2xl"
            style={{ backgroundColor: "var(--ps-card)", borderColor: "var(--ps-hairline-strong)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium">{t("decks.importTitle")}</h2>
              <button
                onClick={() => setShowImporter(false)}
                className="ps-btn-secondary flex h-7 w-7 items-center justify-center rounded-md"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
              {t("decks.importHint")}
            </p>

            {/* Target Deck Selection: Default to New Deck */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5 text-xs">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setImportTargetMode("new")}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                    importTargetMode === "new"
                      ? "ps-btn-primary font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  新建卡组并导入
                </button>
                <button
                  disabled={decks.length === 0}
                  onClick={() => setImportTargetMode("existing")}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors disabled:opacity-40 ${
                    importTargetMode === "existing"
                      ? "ps-btn-primary font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  追加到已有卡组
                </button>
              </div>

              {importTargetMode === "new" ? (
                <input
                  value={importNewDeckName}
                  onChange={(e) => setImportNewDeckName(e.target.value)}
                  placeholder="输入新卡组名称（选 .md 文件会自动预填）"
                  className="min-w-60 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#e0a243] focus:outline-none"
                />
              ) : (
                <select
                  value={importExistingDeckId || activeDeckId}
                  onChange={(e) => setImportExistingDeckId(e.target.value)}
                  className="min-w-52 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                >
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.cardCount} 张)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="ps-btn-secondary cursor-pointer rounded-lg px-3 py-1.5 text-xs">
                {t("decks.uploadFile")}（可多选）
                <input
                  type="file"
                  multiple
                  accept=".csv,.tsv,.txt,.md,.apkg"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>
              <button
                onClick={() => void handleAppendClipboard()}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
                title="从剪贴板追加下一批卡片（自动补 --- 分隔线）"
              >
                + 追加剪贴板
              </button>
              <select
                value={importFormat}
                onChange={(e) => setImportFormat(e.target.value as ImportFormat)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <option value="auto">Auto Detect</option>
                <option value="csv_tsv">CSV / Anki TSV</option>
                <option value="markdown">Markdown</option>
              </select>
              <label className="ps-btn-secondary cursor-pointer rounded-lg px-2.5 py-1.5 text-xs">
                {uploadingSourceMsg ? uploadingSourceMsg : "+ 上传原课件 PDF/PPTX（可多选）"}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.pptx"
                  disabled={Boolean(uploadingSourceMsg)}
                  onChange={(e) => void handleUploadSourceCourseware(e)}
                  className="hidden"
                />
              </label>
              <span className="ml-auto font-mono text-xs tabular-nums" style={{ color: "var(--ps-positive)" }}>
                {t("decks.parsedCount", { count: parsedPreview.length })}
              </span>
            </div>

            {/* Multi-Document Source Linking Panel */}
            <div className="space-y-2 rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span style={{ color: "var(--ps-text-secondary)" }}>
                  关联原课件（可多选，按 <code className="rounded bg-zinc-800 px-1 py-0.5">[课件名 P.页码]</code> 自动匹配；未标前缀默认归属首份）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyExternalPrompt}
                    className="ps-btn-secondary rounded-md px-2 py-0.5 text-[11px]"
                    title="复制已自动填入所选课件文件名的制卡提示词，粘贴给外部 AI 生成可直导的 MD"
                  >
                    {copiedPrompt
                      ? "✓ 已复制绑定提示词"
                      : linkedDocumentIds.length > 0
                        ? `复制制卡提示词（已绑定 ${linkedDocumentIds.length} 份课件）`
                        : "复制制卡提示词"}
                  </button>
                  {linkedDocumentIds.length > 0 && (
                    <button
                      onClick={() => setLinkedDocumentIds([])}
                      className="text-[11px] text-zinc-400 hover:text-zinc-200"
                    >
                      清空选择
                    </button>
                  )}
                </div>
              </div>
              {documents.length === 0 ? (
                <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                  暂未缓存原课件，可点上方「+ 上传原课件 PDF/PPTX（可多选）」本地切图缓存，或不关联直接纯文字导入。
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {documents.map((doc) => {
                    const selectedIdx = linkedDocumentIds.indexOf(doc.id);
                    const isSelected = selectedIdx !== -1;
                    const matchedCount = matchedCountByDocId.get(doc.id) ?? 0;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => toggleLinkedDoc(doc.id)}
                        className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors"
                        style={{
                          borderColor: isSelected ? "var(--ps-accent)" : "var(--ps-hairline)",
                          backgroundColor: isSelected ? "var(--ps-raised)" : "var(--ps-card)",
                          color: isSelected ? "var(--ps-text)" : "var(--ps-text-muted)",
                        }}
                      >
                        <span>{isSelected ? "✓" : "+"}</span>
                        <span className="max-w-48 truncate">{doc.filename}</span>
                        <span className="font-mono text-[10px] opacity-70">{doc.totalPages}p</span>
                        {isSelected && selectedIdx === 0 && linkedDocumentIds.length > 1 && (
                          <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                            默认
                          </span>
                        )}
                        {isSelected && parsedPreview.length > 0 && (
                          <span
                            className="font-mono text-[10px] tabular-nums"
                            style={{ color: matchedCount > 0 ? "var(--ps-positive)" : "var(--ps-text-muted)" }}
                          >
                            匹配 {matchedCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={8}
              placeholder={"Q: 什么是时间复杂度？\nA: 算法执行时间随输入规模增长的渐近上界 $O(f(n))$\n---\n操作系统中进程与线程的本质区别在于 {{c1::进程是资源分配的基本单位，线程是调度的基本单位}}。"}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-200 focus:border-[#e0a243] focus:outline-none"
            />

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowImporter(false)}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
              >
                {t("decks.cancel")}
              </button>
              <button
                disabled={parsedPreview.length === 0}
                onClick={() => void handleConfirmImport()}
                className="ps-btn-primary rounded-lg px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                {importTargetMode === "new"
                  ? `新建卡组并导入 (${parsedPreview.length} 张)`
                  : `追加导入到所选卡组 (${parsedPreview.length} 张)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Card Editor Panel */}
      {showEditor && (
        <div className="space-y-3 rounded-xl border border-indigo-500/30 bg-zinc-900/70 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCardType("cloze")}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  cardType === "cloze"
                    ? "bg-indigo-500 text-white"
                    : "bg-zinc-950 text-zinc-400"
                }`}
              >
                {t("decks.cloze")}
              </button>
              <button
                onClick={() => setCardType("mcq")}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  cardType === "mcq" ? "bg-indigo-500 text-white" : "bg-zinc-950 text-zinc-400"
                }`}
              >
                {t("decks.mcq")}
              </button>
            </div>
            <button onClick={() => setShowEditor(false)} className="text-zinc-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {t("decks.questionLabel")}
                </label>
                <textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {cardType === "cloze" ? (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    {t("decks.clozeAnswerLabel")}
                  </label>
                  <input
                    value={clozeAnswer}
                    onChange={(e) => setClozeAnswer(e.target.value)}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  {options.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="radio"
                        checked={correctOptionIndex === idx}
                        onChange={() => setCorrectOptionIndex(idx)}
                      />
                      <input
                        value={opt}
                        onChange={(e) => {
                          const next = [...options] as [string, string, string, string];
                          next[idx] = e.target.value;
                          setOptions(next);
                        }}
                        placeholder={`Option ${idx + 1}`}
                        className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {t("decks.explanationLabel")}
                </label>
                <input
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <input
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder="Source PDF"
                  className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
                <input
                  type="number"
                  min={1}
                  value={pageNumber}
                  onChange={(e) => setPageNumber(Number(e.target.value) || 1)}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>
            </div>

            {/* Live KaTeX Preview */}
            <div className="flex flex-col justify-between rounded-lg border border-zinc-800 bg-zinc-950/80 p-3">
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-indigo-300">
                  {t("decks.livePreview")}
                </div>
                <div className="text-xs leading-relaxed text-zinc-100">
                  <RichText text={question || "Preview..."} revealCloze={false} />
                </div>
                {explanation && (
                  <div className="border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">
                    <RichText text={explanation} revealCloze />
                  </div>
                )}
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  onClick={() => setShowEditor(false)}
                  className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400"
                >
                  {t("decks.cancel")}
                </button>
                <button
                  onClick={() => void handleSaveCard()}
                  className="rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
                >
                  {t("decks.saveCard")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card List */}
      {decks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
          当前没有卡组，请点击右上角「+ 新建卡组」或「导入 CSV / MD / Anki」开始创建。
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
          {t("decks.noCards")}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredCards.map((card) => (
            <div
              key={card.id}
              className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5 transition hover:border-zinc-700"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-indigo-300">
                    {card.cardType === "mcq"
                      ? isZh
                        ? "选择题"
                        : "MCQ"
                      : isZh
                        ? "挖空卡"
                        : "Cloze"}
                  </span>
                  <span>{card.sourceTitle}</span>
                  <span>· {t("common.sourcePage", { page: card.pageNumber })}</span>
                  <span className="text-zinc-500">
                    {isZh
                      ? `已复习 ${card.reps} 次 · 遗忘 ${card.lapses} 次`
                      : `Reps: ${card.reps} · Lapses: ${card.lapses}`}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() =>
                      void toggleCardSuspended(card.id, !card.suspended).then(onRefresh)
                    }
                    className={`rounded p-1 ${
                      card.suspended
                        ? "text-amber-300 hover:bg-amber-500/15"
                        : "text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    }`}
                    title={
                      card.suspended
                        ? isZh
                          ? "取消挂起（恢复复习）"
                          : "Unsuspend card"
                        : isZh
                          ? "挂起卡片（暂停推送）"
                          : "Suspend card"
                    }
                  >
                    {card.suspended ? (
                      <PlayCircle className="h-3.5 w-3.5" />
                    ) : (
                      <PauseCircle className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => openEditCard(card)}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    title={t("common.edit")}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {confirmDeleteCardId === card.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setConfirmDeleteCardId(null);
                          void deleteCard(card.id).then(onRefresh);
                        }}
                        className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                      >
                        {isZh ? "确认删" : "Del"}
                      </button>
                      <button
                        onClick={() => setConfirmDeleteCardId(null)}
                        className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400"
                      >
                        {isZh ? "取消" : "No"}
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteCardId(card.id)}
                      className="rounded p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                      title={t("common.delete")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-2 whitespace-pre-line text-sm text-zinc-100">
                <RichText
                  text={
                    card.cardType === "cloze" && card.question.includes("\n中文：") && card.explanation
                      ? card.question.slice(0, card.question.indexOf("\n中文："))
                      : card.question
                  }
                  revealCloze
                />
              </div>
              {card.cardType === "mcq" && card.options && card.options.length > 0 && (
                <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {card.options.map((opt, idx) => {
                    const isCorrect = idx === card.correctOptionIndex;
                    return (
                      <div
                        key={idx}
                        className="flex items-start gap-1.5 rounded-md border px-2 py-1 text-xs"
                        style={{
                          borderColor: isCorrect ? "var(--ps-positive)" : "var(--ps-hairline)",
                          backgroundColor: isCorrect ? "rgba(16, 185, 129, 0.08)" : "transparent",
                          color: isCorrect ? "var(--ps-text)" : "var(--ps-text-secondary)",
                        }}
                      >
                        <span className="font-mono text-[11px] opacity-70">
                          {String.fromCharCode(65 + idx)}.
                        </span>
                        <span className="flex-1">
                          <RichText text={opt} revealCloze />
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              {card.explanation &&
                (card.cardType === "cloze" ? (
                  <div
                    className="mt-2 rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{
                      borderColor: "rgba(16, 185, 129, 0.28)",
                      backgroundColor: "rgba(16, 185, 129, 0.07)",
                      color: "var(--ps-text-secondary)",
                    }}
                  >
                    <span className="mr-1.5 font-medium" style={{ color: "var(--ps-positive)" }}>
                      {isZh ? "解析 / 答案：" : "Explanation: "}
                    </span>
                    <RichText text={card.explanation} revealCloze />
                  </div>
                ) : (
                  <div className="mt-1.5 whitespace-pre-line text-xs text-zinc-400">
                    <RichText text={card.explanation} revealCloze />
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

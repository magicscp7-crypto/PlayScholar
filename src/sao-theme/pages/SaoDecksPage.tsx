import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import {
  exportDeckToAnkiTsv,
  exportDeckToCsv,
  exportDeckToJson,
  exportDeckToMarkdown,
  triggerTextDownload,
} from "../../shared/exporters/deckExporter";
import { parseImportedDeck } from "../../shared/importers/deckImporter";
import {
  batchDeleteCards,
  batchMoveCards,
  createDeck,
  createVocabDeck,
  deleteCard,
  deleteDeck,
  importApkgDeck,
  importCardsBatch,
  renameDeck,
  saveCardBlitzBatch,
  toggleCardFlag,
  toggleCardSuspended,
  updateDeckExam,
  upsertCard,
} from "../../shared/ipc/db";
import { getAiSettings } from "../../shared/ipc/documents";
import {
  parseCardBlitzJson,
  runBlitzBatchDistillation,
} from "../../main-window/pipeline/blitzDistiller";
import type { CardRecord, CardType, DeckRecord } from "../../shared/types";
import { VocabDeckPanel } from "../../main-window/components/VocabDeckPanel";
import { VocabImportModal } from "../../main-window/components/VocabImportModal";
import { DEFAULT_VOCAB_DECK_CONFIG } from "../../shared/vocab/vocabMeta";
import { SaoPlusCrossIcon, SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  computeCardFilterCounts,
  filterDeckCards,
  type CardStatusFilter,
  type CardTypeFilter,
} from "../../shared/utils/cardFilters";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoPaginationBar,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";
import { SaoSystemAlert } from "../components/SaoSystemAlert";

interface SaoDecksPageProps {
  decks: DeckRecord[];
  cards: CardRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onDataChanged: () => void;
}

const DEFAULT_PAGE_SIZE = 30;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function SaoDecksPage({
  decks,
  cards,
  selectedDeckId,
  onSelectDeckId,
  onDataChanged,
}: SaoDecksPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<CardTypeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);

  const [newDeckName, setNewDeckName] = useState("");
  const [deckCategoryFilter, setDeckCategoryFilter] = useState<"all" | "review" | "learn" | "vocab">("all");
  const [showOnlineWordbookStore, setShowOnlineWordbookStore] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [blitzBusy, setBlitzBusy] = useState<string | null>(null);

  // Quick Forge Card form (Cloze & MCQ)
  const [newCardType, setNewCardType] = useState<CardType>("cloze");
  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newExplanation, setNewExplanation] = useState("");
  const [newOptions, setNewOptions] = useState<[string, string, string, string]>(["", "", "", ""]);
  const [newCorrectIdx, setNewCorrectIdx] = useState(0);
  const [newImportance, setNewImportance] = useState(2);

  // Batch selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [moveTargetDeckId, setMoveTargetDeckId] = useState("");

  // Edit Card Modal
  const [editingCard, setEditingCard] = useState<CardRecord | null>(null);
  const [editType, setEditType] = useState<CardType>("cloze");
  const [editQuestion, setEditQuestion] = useState("");
  const [editClozeAnswer, setEditClozeAnswer] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [editOptions, setEditOptions] = useState<[string, string, string, string]>(["", "", "", ""]);
  const [editCorrectIdx, setEditCorrectIdx] = useState(0);
  const [editImportance, setEditImportance] = useState(2);

  const activeDeckId =
    selectedDeckId === "all" || decks.some((d) => d.id === selectedDeckId)
      ? selectedDeckId
      : decks[0]?.id ?? "all";

  const deckCategoryCounts = useMemo(() => {
    let review = 0;
    let learn = 0;
    let vocab = 0;
    for (const d of decks) {
      if (d.learningMode === "vocab") vocab++;
      else if (d.deckKind === "learn") learn++;
      else review++;
    }
    return { all: decks.length, review, learn, vocab };
  }, [decks]);

  const filteredDecks = useMemo(() => {
    if (deckCategoryFilter === "all") return decks;
    return decks.filter((d) => {
      if (deckCategoryFilter === "vocab") return d.learningMode === "vocab";
      if (deckCategoryFilter === "learn") return d.deckKind === "learn";
      return d.deckKind !== "learn" && d.learningMode !== "vocab";
    });
  }, [decks, deckCategoryFilter]);

  const handleSelectCategoryFilter = (next: "all" | "review" | "learn" | "vocab") => {
    setDeckCategoryFilter(next);
    if (next === "all") return;
    const matches = decks.filter((d) => {
      if (next === "vocab") return d.learningMode === "vocab";
      if (next === "learn") return d.deckKind === "learn";
      return d.deckKind !== "learn" && d.learningMode !== "vocab";
    });
    if (matches.length > 0 && !matches.some((d) => d.id === activeDeckId)) {
      onSelectDeckId(matches[0].id);
      setPage(1);
      setSelectedIds(new Set());
    }
  };

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId),
    [decks, activeDeckId],
  );

  const activeDeckCards = useMemo(
    () => (activeDeckId === "all" ? cards : cards.filter((c) => c.deckId === activeDeckId)),
    [cards, activeDeckId],
  );

  const filterCounts = useMemo(
    () => computeCardFilterCounts(activeDeckCards),
    [activeDeckCards],
  );

  const effectiveSourceFilter = useMemo(() => {
    if (sourceFilter === "all") return "all";
    return filterCounts.sources.some((s) => s.name === sourceFilter) ? sourceFilter : "all";
  }, [sourceFilter, filterCounts.sources]);

  const visibleCards = useMemo(
    () =>
      filterDeckCards(activeDeckCards, {
        query: search,
        typeFilter,
        statusFilter,
        sourceFilter: effectiveSourceFilter,
      }),
    [activeDeckCards, search, typeFilter, statusFilter, effectiveSourceFilter],
  );

  const totalPages = Math.max(1, Math.ceil(visibleCards.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedCards = useMemo(
    () => visibleCards.slice((safePage - 1) * pageSize, safePage * pageSize),
    [visibleCards, safePage, pageSize],
  );

  const blitzDistilledCount = useMemo(
    () => activeDeckCards.filter((c) => Boolean(parseCardBlitzJson(c.blitzJson))).length,
    [activeDeckCards],
  );

  const handleDistillBlitz = async () => {
    if (!activeDeck || blitzBusy) return;
    const pending = activeDeckCards.filter((c) => !c.suspended && !parseCardBlitzJson(c.blitzJson));
    if (pending.length === 0) {
      flash(
        isEn
          ? "All cards in this deck already have Blitz micro-probes!"
          : "当前牌组所有卡片均已完成极速微题蒸馏！",
      );
      return;
    }
    const BATCH_SIZE = 25;
    const totalBatches = Math.ceil(pending.length / BATCH_SIZE);
    let savedTotal = 0;
    try {
      const settings = await getAiSettings();
      for (let b = 0; b < totalBatches; b += 1) {
        const slice = pending.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
        setBlitzBusy(
          isEn
            ? `Distilling ${b + 1}/${totalBatches} (${savedTotal}/${pending.length})...`
            : `蒸馏中 ${b + 1}/${totalBatches}（已保存 ${savedTotal}/${pending.length}）...`,
        );
        const res = await runBlitzBatchDistillation({
          settings,
          deckName: activeDeck.name,
          cards: slice,
          batchLabel: `⚡ 蒸馏极速微题 · ${activeDeck.name} (${b + 1}/${totalBatches})`,
        });
        if (res.length > 0) {
          const patches = res.map((r) => ({
            cardId: r.cardId,
            blitzJson: JSON.stringify(r.blitz),
          }));
          savedTotal += await saveCardBlitzBatch(patches);
          onDataChanged();
        }
      }
      playSaoConfirm();
      flash(
        isEn
          ? `Distilled ${savedTotal} Blitz micro-probes!`
          : `已完成 ${savedTotal} 张卡片的局内极速微题蒸馏！`,
      );
    } catch (err) {
      flash(
        savedTotal > 0
          ? isEn
            ? `Saved ${savedTotal} before interruption (click again to resume): ${err instanceof Error ? err.message : String(err)}`
            : `中断前已保存 ${savedTotal} 张（再次点击自动断点续传）：${err instanceof Error ? err.message : String(err)}`
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setBlitzBusy(null);
    }
  };

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3000);
  };

  const handleCreateDeck = async () => {
    const name = newDeckName.trim();
    if (!name) return;
    const created = await createDeck({ name, description: "" });
    setNewDeckName("");
    onSelectDeckId(created.id);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? `Created deck "${name}"` : `已新建牌组「${name}」`);
  };

  const handleCreateVocabDeck = async () => {
    const name = newDeckName.trim();
    if (!name) return;
    const created = await createVocabDeck({
      name,
      description: "",
      vocabConfigJson: JSON.stringify(DEFAULT_VOCAB_DECK_CONFIG),
    });
    setNewDeckName("");
    onSelectDeckId(created.id);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? `Created vocab deck "${name}"` : `已新建词书「${name}」`);
  };

  const handleRenameDeck = async () => {
    if (!activeDeck || !renameDraft.trim()) return;
    await renameDeck(activeDeck.id, renameDraft.trim());
    setRenaming(false);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? "Deck renamed." : "牌组已重命名。");
  };

  const handleExamChange = async (examDate: string | null, crunchMode: boolean) => {
    if (!activeDeck) return;
    await updateDeckExam(activeDeck.id, examDate, crunchMode);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? "Exam settings updated." : "考试日期与冲刺设置已更新。");
  };

  const handleAddCard = async () => {
    const targetDeckId = activeDeckId === "all" ? decks[0]?.id : activeDeckId;
    if (!targetDeckId || !newFront.trim()) return;
    if (newCardType === "mcq") {
      const cleaned = newOptions.map((o) => o.trim());
      if (cleaned.filter(Boolean).length < 2) {
        flash(isEn ? "Please fill at least 2 options." : "选择题请至少填写 2 个选项。");
        return;
      }
      await upsertCard({
        deckId: targetDeckId,
        question: newFront.trim(),
        cardType: "mcq",
        options: cleaned,
        correctOptionIndex: newCorrectIdx,
        explanation: newExplanation.trim(),
        importance: newImportance,
      });
      setNewOptions(["", "", "", ""]);
      setNewCorrectIdx(0);
    } else {
      if (!newBack.trim()) return;
      await upsertCard({
        deckId: targetDeckId,
        question: newFront.trim(),
        clozeAnswer: newBack.trim(),
        explanation: newExplanation.trim() || newBack.trim(),
        cardType: "cloze",
        importance: newImportance,
      });
      setNewBack("");
    }
    setNewFront("");
    setNewExplanation("");
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? "Card added to deck." : "卡片已录入牌组。");
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const targetDeckId = activeDeckId === "all" ? decks[0]?.id : activeDeckId;
    if (!targetDeckId) return;
    const text = await file.text();
    const parsedCards = parseImportedDeck(text, targetDeckId, "auto");
    if (parsedCards.length === 0) {
      flash(isEn ? "No valid cards found in file." : "未解析到有效卡片。");
      return;
    }
    const importedCount = await importCardsBatch(parsedCards);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? `Imported ${importedCount} cards.` : `成功导入 ${importedCount} 张卡片。`);
  };

  const handleImportApkg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const targetDeckId = activeDeckId === "all" ? decks[0]?.id : activeDeckId;
    if (!targetDeckId) return;
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const res = await importApkgDeck(targetDeckId, file.name, b64);
      onDataChanged();
      playSaoConfirm();
      flash(
        isEn
          ? `Anki .apkg imported: ${res.importedCount} cards (skipped ${res.skippedCount})`
          : `Anki .apkg 导入完成：新增 ${res.importedCount} 张（跳过 ${res.skippedCount} 张）`,
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = (fmt: "md" | "csv" | "json" | "tsv") => {
    const targetCards = visibleCards;
    if (targetCards.length === 0) {
      flash(isEn ? "No cards to export." : "当前筛选下无可导出卡片。");
      return;
    }
    const baseName = (activeDeck?.name || "PlayScholar-All").replace(/[\\/:*?"<>|]+/g, "_");
    playSaoConfirm();
    if (fmt === "md") {
      triggerTextDownload(`${baseName}.md`, exportDeckToMarkdown(activeDeck, targetCards), "text/markdown;charset=utf-8");
    } else if (fmt === "csv") {
      triggerTextDownload(`${baseName}.csv`, exportDeckToCsv(targetCards), "text/csv;charset=utf-8");
    } else if (fmt === "json") {
      triggerTextDownload(`${baseName}.json`, exportDeckToJson(activeDeck, targetCards), "application/json;charset=utf-8");
    } else {
      triggerTextDownload(`${baseName}-anki.tsv`, exportDeckToAnkiTsv(targetCards), "text/tab-separated-values;charset=utf-8");
    }
    flash(isEn ? `Exported ${targetCards.length} cards (${fmt.toUpperCase()}).` : `已导出 ${targetCards.length} 张卡片（${fmt.toUpperCase()}）。`);
  };

  const openEditModal = (card: CardRecord) => {
    playSaoClick();
    setEditingCard(card);
    setEditType(card.cardType);
    setEditQuestion(card.question);
    setEditClozeAnswer(card.clozeAnswer ?? "");
    setEditExplanation(card.explanation ?? "");
    setEditOptions([
      card.options?.[0] ?? "",
      card.options?.[1] ?? "",
      card.options?.[2] ?? "",
      card.options?.[3] ?? "",
    ]);
    setEditCorrectIdx(card.correctOptionIndex ?? 0);
    setEditImportance(card.importance ?? 2);
  };

  const handleSaveEdit = async () => {
    if (!editingCard || !editQuestion.trim()) return;
    await upsertCard({
      id: editingCard.id,
      deckId: editingCard.deckId,
      cardType: editType,
      question: editQuestion.trim(),
      clozeAnswer: editType === "cloze" ? editClozeAnswer.trim() : null,
      options: editType === "mcq" ? editOptions.map((o) => o.trim()) : null,
      correctOptionIndex: editType === "mcq" ? editCorrectIdx : null,
      explanation: editExplanation.trim(),
      importance: editImportance,
      sourceTitle: editingCard.sourceTitle,
      pageNumber: editingCard.pageNumber,
    });
    setEditingCard(null);
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? "Card updated." : "卡片已更新。");
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const count = await batchDeleteCards(ids);
    setSelectedIds(new Set());
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? `Deleted ${count} cards.` : `已批量删除 ${count} 张卡片。`);
  };

  const handleBatchMove = async () => {
    const ids = Array.from(selectedIds);
    const target = moveTargetDeckId || decks.find((d) => d.id !== activeDeckId)?.id;
    if (ids.length === 0 || !target) return;
    const count = await batchMoveCards(ids, target);
    setSelectedIds(new Set());
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? `Moved ${count} cards.` : `已批量移动 ${count} 张卡片。`);
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1220px] space-y-5">
      {/* Deck Header & Import/Export */}
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Decks & Card Manager" : "牌组库与卡片管理"}
          subtitle={
            isEn
              ? "Import Markdown/JSON/Anki .apkg, export decks, configure exam countdown, and batch-manage cards"
              : "支持 Markdown / JSON / Anki .apkg 导入导出、考前冲刺配置与卡片批量管理"
          }
          right={notice && <SaoBadge tone="green">{notice}</SaoBadge>}
        />

        {/* Quick Deck Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", isEn ? `All (${deckCategoryCounts.all})` : `全部 (${deckCategoryCounts.all})`],
              ["review", isEn ? `Review (${deckCategoryCounts.review})` : `复习 (${deckCategoryCounts.review})`],
              ["learn", isEn ? `Learn (${deckCategoryCounts.learn})` : `初学 (${deckCategoryCounts.learn})`],
              ["vocab", isEn ? `Wordbooks (${deckCategoryCounts.vocab})` : `词书 (${deckCategoryCounts.vocab})`],
            ] as const
          ).map(([id, label]) => (
            <SaoActionBtn
              key={id}
              size="sm"
              variant={deckCategoryFilter === id ? (id === "vocab" ? "gold" : "primary") : "default"}
              onClick={() => handleSelectCategoryFilter(id)}
            >
              {label}
            </SaoActionBtn>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SaoSelect
            value={activeDeckId}
            onChange={(e) => {
              onSelectDeckId(e.target.value);
              setPage(1);
              setSelectedIds(new Set());
            }}
            className="min-w-[220px]"
          >
            <option value="all">
              {isEn ? `All Decks (${cards.length})` : `全部牌组 (${cards.length} 卡)`}
            </option>
            {filteredDecks.map((d) => (
              <option key={d.id} value={d.id}>
                [
                {d.learningMode === "vocab"
                  ? isEn
                    ? "Vocab"
                    : "词书"
                  : d.deckKind === "learn"
                    ? isEn
                      ? "Learn"
                      : "初学"
                    : isEn
                      ? "Review"
                      : "复习"}
                ] {d.name} ({d.cardCount})
              </option>
            ))}
          </SaoSelect>

          <SaoInput
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={isEn ? "Search question / answer / options..." : "检索题干、选项或答案..."}
            className="min-w-[180px] flex-1"
          />

          <SaoSelect
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as CardTypeFilter);
              setPage(1);
            }}
            className="min-w-[132px]"
          >
            <option value="all">
              {isEn ? `All Types (${filterCounts.all})` : `全部题型 (${filterCounts.all})`}
            </option>
            <option value="mcq">
              {isEn ? `MCQ (${filterCounts.mcq})` : `选择题 MCQ (${filterCounts.mcq})`}
            </option>
            <option value="cloze">
              {isEn ? `Cloze (${filterCounts.cloze})` : `填空卡 Cloze (${filterCounts.cloze})`}
            </option>
            <option value="roman_mcq">
              {isEn
                ? `I/II/III/IV Trap (${filterCounts.romanMcq})`
                : `I/II/III/IV 排雷 (${filterCounts.romanMcq})`}
            </option>
          </SaoSelect>

          <SaoSelect
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as CardStatusFilter);
              setPage(1);
            }}
            className="min-w-[122px]"
          >
            <option value="all">{isEn ? "All Status" : "全部状态"}</option>
            <option value="due">
              {isEn ? `Due (${filterCounts.due})` : `待复习 (${filterCounts.due})`}
            </option>
            <option value="learning">
              {isEn ? `Learning (${filterCounts.learning})` : `学习中 (${filterCounts.learning})`}
            </option>
            <option value="mastered">
              {isEn ? `Mastered (${filterCounts.mastered})` : `已掌握 (${filterCounts.mastered})`}
            </option>
            <option value="flagged">
              {isEn ? `Flagged (${filterCounts.flagged})` : `已标红 (${filterCounts.flagged})`}
            </option>
            <option value="suspended">
              {isEn ? `Suspended (${filterCounts.suspended})` : `已暂停 (${filterCounts.suspended})`}
            </option>
          </SaoSelect>

          {filterCounts.sources.length > 1 && (
            <SaoSelect
              value={effectiveSourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value);
                setPage(1);
              }}
              className="max-w-[190px]"
            >
              <option value="all">
                {isEn
                  ? `All Sources (${filterCounts.sources.length})`
                  : `全部课件 (${filterCounts.sources.length})`}
              </option>
              {filterCounts.sources.map((src) => (
                <option key={src.name} value={src.name}>
                  {src.name} ({src.count})
                </option>
              ))}
            </SaoSelect>
          )}

          <label className="sao-action-btn sao-action-btn--primary h-8 cursor-pointer px-3 text-xs">
            <span>{isEn ? "Import .md/.json" : "导入 .md/.json"}</span>
            <input type="file" accept=".md,.txt,.json" className="hidden" onChange={(e) => void handleImportFile(e)} />
          </label>

          <label className="sao-action-btn h-8 cursor-pointer px-3 text-xs">
            <span>{isEn ? "Import .apkg" : "导入 Anki .apkg"}</span>
            <input type="file" accept=".apkg" className="hidden" onChange={(e) => void handleImportApkg(e)} />
          </label>
        </div>

        {/* Deck Actions + Export + Exam Countdown */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: "var(--sao-border)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <SaoInput
              value={newDeckName}
              onChange={(e) => setNewDeckName(e.target.value)}
              placeholder={isEn ? "New deck name..." : "输入新牌组名称..."}
              className="w-48"
            />
            <SaoActionBtn size="sm" onClick={() => void handleCreateDeck()}>
              <SaoPlusCrossIcon className="h-3.5 w-3.5" />
              <span>{isEn ? "Create" : "新建"}</span>
            </SaoActionBtn>
            <SaoActionBtn size="sm" variant="gold" onClick={() => void handleCreateVocabDeck()}>
              <SaoPlusCrossIcon className="h-3.5 w-3.5" />
              <span>{isEn ? "New Vocab" : "新建词书"}</span>
            </SaoActionBtn>
            <SaoActionBtn size="sm" variant="primary" onClick={() => setShowOnlineWordbookStore(true)}>
              <span>{isEn ? "Online Wordbooks" : "在线词书库"}</span>
            </SaoActionBtn>

            {activeDeck && activeDeck.learningMode !== "vocab" && (
              <SaoActionBtn
                size="sm"
                variant="gold"
                disabled={Boolean(blitzBusy) || activeDeckCards.length === 0}
                onClick={() => void handleDistillBlitz()}
                title={
                  isEn
                    ? "AI pre-distill <=10-word 2-choice Blitz micro-probes for real-time gaming (resumable)"
                    : "用 AI 离线预蒸馏 ≤10 词 2 选 1 局内极速微题（支持断点续传，答对计 ½ 进度）"
                }
              >
                <span>
                  {blitzBusy
                    ? blitzBusy
                    : isEn
                      ? `⚡ Distill Blitz (${blitzDistilledCount}/${activeDeckCards.length})`
                      : `⚡ AI 蒸馏极速微题 (${blitzDistilledCount}/${activeDeckCards.length})`}
                </span>
              </SaoActionBtn>
            )}

            {activeDeck && !renaming && (
              <SaoActionBtn
                size="sm"
                onClick={() => {
                  setRenameDraft(activeDeck.name);
                  setRenaming(true);
                }}
              >
                {isEn ? "Rename" : "重命名"}
              </SaoActionBtn>
            )}
            {activeDeck && renaming && (
              <div className="flex items-center gap-1.5">
                <SaoInput
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="w-40"
                />
                <SaoActionBtn size="sm" variant="gold" onClick={() => void handleRenameDeck()}>
                  {isEn ? "OK" : "确定"}
                </SaoActionBtn>
                <SaoActionBtn size="sm" onClick={() => setRenaming(false)}>
                  {isEn ? "Cancel" : "取消"}
                </SaoActionBtn>
              </div>
            )}
            {activeDeck && (
              <SaoActionBtn
                size="sm"
                variant="danger"
                onClick={async () => {
                  await deleteDeck(activeDeck.id);
                  onSelectDeckId("all");
                  onDataChanged();
                }}
              >
                <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                <span>{isEn ? "Delete Deck" : "删除牌组"}</span>
              </SaoActionBtn>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
              {isEn ? "Export:" : "导出:"}
            </span>
            <SaoActionBtn size="sm" onClick={() => handleExport("md")}>MD</SaoActionBtn>
            <SaoActionBtn size="sm" onClick={() => handleExport("csv")}>CSV</SaoActionBtn>
            <SaoActionBtn size="sm" onClick={() => handleExport("json")}>JSON</SaoActionBtn>
            <SaoActionBtn size="sm" onClick={() => handleExport("tsv")}>Anki TSV</SaoActionBtn>
          </div>
        </div>

        {/* Exam Date & Crunch Mode Bar (hidden for vocab wordbooks) */}
        {activeDeck && activeDeck.learningMode !== "vocab" && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs"
            style={{ borderColor: "var(--sao-border)" }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Exam Date:" : "考试日期:"}</span>
                <input
                  type="date"
                  value={activeDeck.examDate ?? ""}
                  onChange={(e) =>
                    void handleExamChange(e.target.value || null, activeDeck.crunchMode)
                  }
                  className="sao-field h-8 px-2 font-mono text-xs"
                />
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={activeDeck.crunchMode}
                  onChange={(e) => void handleExamChange(activeDeck.examDate ?? null, e.target.checked)}
                />
                <span style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Exam Crunch Mode (compress intervals before exam)" : "考前冲刺模式（压缩间隔、高频加固）"}
                </span>
              </label>
            </div>
            {activeDeck.examDate && (
              <SaoBadge tone={activeDeck.crunchMode ? "gold" : "cyan"}>
                {isEn ? `Target: ${activeDeck.examDate}` : `目标考期: ${activeDeck.examDate}`}
              </SaoBadge>
            )}
          </div>
        )}
      </SaoHoloPanel>

      {/* Vocab Wordbook Panel replaces generic Cloze/MCQ forge & list when a vocab deck is active */}
      {activeDeck?.learningMode === "vocab" ? (
        <VocabDeckPanel
          deck={activeDeck}
          cards={cards.filter((c) => c.deckId === activeDeck.id)}
          themeVariant="sao"
          onRefresh={() => onDataChanged()}
        />
      ) : (
        <>
      {/* Quick Forge Card (Cloze & MCQ) */}
      <SaoHoloPanel className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold" style={{ color: "var(--sao-cyan)" }}>
            {isEn ? "Quick Add Card" : "快速录入新卡片"}
          </div>
          <div className="flex items-center gap-2">
            <SaoActionBtn
              size="sm"
              variant={newCardType === "cloze" ? "primary" : "default"}
              onClick={() => setNewCardType("cloze")}
            >
              {isEn ? "Cloze Card" : "填空卡"}
            </SaoActionBtn>
            <SaoActionBtn
              size="sm"
              variant={newCardType === "mcq" ? "primary" : "default"}
              onClick={() => setNewCardType("mcq")}
            >
              {isEn ? "MCQ Card" : "选择题"}
            </SaoActionBtn>
            <SaoSelect
              value={String(newImportance)}
              onChange={(e) => setNewImportance(Number(e.target.value))}
              className="w-24"
            >
              <option value="1">★ {isEn ? "Normal" : "普通"}</option>
              <option value="2">★★ {isEn ? "Key" : "重点"}</option>
              <option value="3">★★★ {isEn ? "Core" : "核心"}</option>
            </SaoSelect>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <textarea
            rows={2}
            value={newFront}
            onChange={(e) => setNewFront(e.target.value)}
            placeholder={
              isEn
                ? "Question / Front (Markdown & LaTeX supported)"
                : "题干 / 正面（支持 Markdown 与 LaTeX 公式）"
            }
            className="sao-field p-2.5 text-xs"
          />
          {newCardType === "cloze" ? (
            <textarea
              rows={2}
              value={newBack}
              onChange={(e) => setNewBack(e.target.value)}
              placeholder={isEn ? "Cloze Answer" : "填空标准答案"}
              className="sao-field p-2.5 text-xs"
            />
          ) : (
            <textarea
              rows={2}
              value={newExplanation}
              onChange={(e) => setNewExplanation(e.target.value)}
              placeholder={isEn ? "Explanation (optional)" : "题目解析（选填）"}
              className="sao-field p-2.5 text-xs"
            />
          )}
        </div>

        {newCardType === "mcq" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {newOptions.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewCorrectIdx(idx)}
                  className="h-8 w-8 shrink-0 border font-mono text-xs font-bold"
                  style={{
                    borderColor: newCorrectIdx === idx ? "var(--sao-green)" : "var(--sao-border)",
                    backgroundColor: newCorrectIdx === idx ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
                    color: newCorrectIdx === idx ? "var(--sao-green)" : "var(--sao-text-sub)",
                  }}
                  title={isEn ? "Set as correct option" : "设为正确选项"}
                >
                  {String.fromCharCode(65 + idx)}
                </button>
                <SaoInput
                  value={opt}
                  onChange={(e) => {
                    const next: [string, string, string, string] = [...newOptions] as [string, string, string, string];
                    next[idx] = e.target.value;
                    setNewOptions(next);
                  }}
                  placeholder={isEn ? `Option ${String.fromCharCode(65 + idx)}` : `选项 ${String.fromCharCode(65 + idx)}`}
                  className="flex-1"
                />
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-end">
          <SaoActionBtn size="sm" variant="gold" onClick={() => void handleAddCard()}>
            <SaoPlusCrossIcon className="h-3.5 w-3.5" />
            <span>{isEn ? "Add Card" : "录入卡片"}</span>
          </SaoActionBtn>
        </div>
      </SaoHoloPanel>

      {/* Cards List + Batch Actions + Pagination */}
      <SaoHoloPanel className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold" style={{ color: "var(--sao-text)" }}>
              {isEn ? `Cards (${visibleCards.length})` : `卡片列表（共 ${visibleCards.length} 张）`}
            </span>
            <SaoActionBtn
              size="sm"
              onClick={() => {
                const allSelected = pagedCards.length > 0 && pagedCards.every((c) => selectedIds.has(c.id));
                if (allSelected) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(pagedCards.map((c) => c.id)));
                }
              }}
            >
              {pagedCards.length > 0 && pagedCards.every((c) => selectedIds.has(c.id))
                ? isEn
                  ? "Unselect Page"
                  : "取消本页全选"
                : isEn
                  ? "Select Page"
                  : "全选本页"}
            </SaoActionBtn>
          </div>

          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <SaoBadge tone="gold">
                {isEn ? `${selectedIds.size} selected` : `已选 ${selectedIds.size} 张`}
              </SaoBadge>
              <SaoSelect
                value={moveTargetDeckId}
                onChange={(e) => setMoveTargetDeckId(e.target.value)}
                className="w-40"
              >
                <option value="">{isEn ? "Move to deck..." : "移动到牌组..."}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SaoSelect>
              <SaoActionBtn size="sm" onClick={() => void handleBatchMove()} disabled={!moveTargetDeckId}>
                {isEn ? "Move" : "移动"}
              </SaoActionBtn>
              <SaoActionBtn size="sm" variant="danger" onClick={() => void handleBatchDelete()}>
                {isEn ? "Batch Delete" : "批量删除"}
              </SaoActionBtn>
            </div>
          )}
        </div>

        <div className="space-y-2">
          {pagedCards.map((card) => (
            <div
              key={card.id}
              className="flex flex-col justify-between gap-2 border p-3 sm:flex-row sm:items-start"
              style={{
                borderColor: selectedIds.has(card.id)
                  ? "var(--sao-cyan)"
                  : card.flaggedForReview
                    ? "var(--sao-red)"
                    : "var(--sao-border)",
                backgroundColor: "var(--sao-panel-elevated)",
              }}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={selectedIds.has(card.id)}
                  onChange={() => toggleSelect(card.id)}
                  className="mt-1 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SaoBadge tone={card.cardType === "mcq" ? "cyan" : "gold"}>
                      {card.cardType === "mcq" ? "MCQ" : "CLOZE"}
                    </SaoBadge>
                    {card.pageNumber > 0 && <SaoBadge tone="muted">P.{card.pageNumber}</SaoBadge>}
                    {Boolean(parseCardBlitzJson(card.blitzJson)) && (
                      <SaoBadge tone="cyan">{isEn ? "⚡ Blitz" : "⚡ 极速"}</SaoBadge>
                    )}
                    {card.blitzHalfCleared && (
                      <SaoBadge tone="gold">{isEn ? "½ Half" : "½ 半进度"}</SaoBadge>
                    )}
                    {card.suspended && <SaoBadge tone="muted">{isEn ? "Suspended" : "已暂停"}</SaoBadge>}
                  </div>
                  <div className="font-semibold" style={{ color: "var(--sao-text)" }}>
                    <RichText text={card.question} />
                  </div>
                  <div style={{ color: "var(--sao-text-sub)" }}>
                    <RichText
                      text={
                        card.cardType === "mcq" && card.options?.length
                          ? `${String.fromCharCode(65 + (card.correctOptionIndex ?? 0))}. ${card.options[card.correctOptionIndex ?? 0] ?? ""}`
                          : card.clozeAnswer || card.explanation || ""
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <SaoActionBtn size="sm" onClick={() => openEditModal(card)}>
                  {isEn ? "Edit" : "编辑"}
                </SaoActionBtn>
                <SaoActionBtn
                  size="sm"
                  variant={card.flaggedForReview ? "danger" : "default"}
                  onClick={async () => {
                    await toggleCardFlag(card.id, !card.flaggedForReview);
                    onDataChanged();
                  }}
                >
                  {card.flaggedForReview ? (isEn ? "Flagged" : "已标红") : isEn ? "Flag" : "标红"}
                </SaoActionBtn>
                <SaoActionBtn
                  size="sm"
                  onClick={async () => {
                    await toggleCardSuspended(card.id, !card.suspended);
                    onDataChanged();
                  }}
                >
                  {card.suspended ? (isEn ? "Resume" : "恢复") : isEn ? "Suspend" : "暂停"}
                </SaoActionBtn>
                <SaoActionBtn
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await deleteCard(card.id);
                    onDataChanged();
                  }}
                >
                  <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                </SaoActionBtn>
              </div>
            </div>
          ))}
        </div>

        {/* Pagination with Direct Page Jump & Page Size */}
        <SaoPaginationBar
          page={safePage}
          totalPages={totalPages}
          totalItems={visibleCards.length}
          onPageChange={setPage}
          pageSize={pageSize}
          pageSizeOptions={[15, 30, 50]}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          isEn={isEn}
        />
      </SaoHoloPanel>
        </>
      )}

      {/* Online Wordbook Store Modal */}
      {showOnlineWordbookStore && (
        <VocabImportModal
          deck={null}
          themeVariant="sao"
          initialTab="online"
          onClose={() => setShowOnlineWordbookStore(false)}
          onImported={(_count, createdDeckId) => {
            onDataChanged();
            if (createdDeckId) onSelectDeckId(createdDeckId);
            playSaoConfirm();
          }}
        />
      )}

      {/* Inline Card Editor Modal */}
      {editingCard && (
        <SaoSystemAlert
          title={isEn ? "Edit Card" : "编辑卡片"}
          onCancel={() => setEditingCard(null)}
          onConfirm={() => void handleSaveEdit()}
          cancelLabel={isEn ? "Cancel" : "取消"}
          confirmLabel={isEn ? "Save Changes" : "保存修改"}
        >
          <div className="space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <SaoActionBtn
                size="sm"
                variant={editType === "cloze" ? "primary" : "default"}
                onClick={() => setEditType("cloze")}
              >
                {isEn ? "Cloze" : "填空卡"}
              </SaoActionBtn>
              <SaoActionBtn
                size="sm"
                variant={editType === "mcq" ? "primary" : "default"}
                onClick={() => setEditType("mcq")}
              >
                {isEn ? "MCQ" : "选择题"}
              </SaoActionBtn>
              <SaoSelect
                value={String(editImportance)}
                onChange={(e) => setEditImportance(Number(e.target.value))}
                className="w-28"
              >
                <option value="1">★ {isEn ? "Normal" : "普通"}</option>
                <option value="2">★★ {isEn ? "Key" : "重点"}</option>
                <option value="3">★★★ {isEn ? "Core" : "核心"}</option>
              </SaoSelect>
            </div>

            <label className="block space-y-1">
              <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Question" : "题干"}</span>
              <textarea
                rows={3}
                value={editQuestion}
                onChange={(e) => setEditQuestion(e.target.value)}
                className="sao-field w-full p-2.5 text-xs"
              />
            </label>

            {editType === "cloze" ? (
              <label className="block space-y-1">
                <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Answer" : "答案"}</span>
                <textarea
                  rows={2}
                  value={editClozeAnswer}
                  onChange={(e) => setEditClozeAnswer(e.target.value)}
                  className="sao-field w-full p-2.5 text-xs"
                />
              </label>
            ) : (
              <div className="space-y-2">
                <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Options (click letter for correct answer)" : "选项（点击字母设为正确答案）"}</span>
                {editOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditCorrectIdx(idx)}
                      className="h-8 w-8 shrink-0 border font-mono text-xs font-bold"
                      style={{
                        borderColor: editCorrectIdx === idx ? "var(--sao-green)" : "var(--sao-border)",
                        backgroundColor: editCorrectIdx === idx ? "var(--sao-green-soft)" : "var(--sao-panel-elevated)",
                        color: editCorrectIdx === idx ? "var(--sao-green)" : "var(--sao-text-sub)",
                      }}
                    >
                      {String.fromCharCode(65 + idx)}
                    </button>
                    <SaoInput
                      value={opt}
                      onChange={(e) => {
                        const next: [string, string, string, string] = [...editOptions] as [string, string, string, string];
                        next[idx] = e.target.value;
                        setEditOptions(next);
                      }}
                      className="flex-1"
                    />
                  </div>
                ))}
              </div>
            )}

            <label className="block space-y-1">
              <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Explanation" : "解析"}</span>
              <textarea
                rows={2}
                value={editExplanation}
                onChange={(e) => setEditExplanation(e.target.value)}
                className="sao-field w-full p-2.5 text-xs"
              />
            </label>
          </div>
        </SaoSystemAlert>
      )}
    </div>
  );
}

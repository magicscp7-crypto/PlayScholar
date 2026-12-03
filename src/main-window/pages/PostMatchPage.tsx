import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, CheckCheck, CheckCircle2, Flag, Pencil, Save, X } from "lucide-react";
import { RichText } from "../../shared/components/RichText";
import { toggleCardFlag, upsertCard } from "../../shared/ipc/db";
import { getPageImageDataUrl } from "../../shared/ipc/documents";
import type { CardRecord } from "../../shared/types";

interface PostMatchPageProps {
  flaggedCards: CardRecord[];
  onRefresh: () => Promise<void>;
}

export function PostMatchPage({ flaggedCards, onRefresh }: PostMatchPageProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";
  const [selectedId, setSelectedId] = useState<string | null>(flaggedCards[0]?.id ?? null);
  const [slideImg, setSlideImg] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [clearingAll, setClearingAll] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editQuestion, setEditQuestion] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const uniqueSources = useMemo(
    () => Array.from(new Set(flaggedCards.map((c) => c.sourceTitle).filter(Boolean))),
    [flaggedCards],
  );

  const visibleCards = useMemo(
    () =>
      sourceFilter === "all"
        ? flaggedCards
        : flaggedCards.filter((c) => c.sourceTitle === sourceFilter),
    [flaggedCards, sourceFilter],
  );

  const selectedCard =
    visibleCards.find((c) => c.id === selectedId) ?? visibleCards[0] ?? null;

  useEffect(() => {
    if (!selectedCard?.documentId) {
      setSlideImg(null);
      return;
    }
    let cancelled = false;
    void getPageImageDataUrl(selectedCard.documentId, selectedCard.pageNumber).then((url) => {
      if (!cancelled) setSlideImg(url);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCard?.documentId, selectedCard?.pageNumber]);

  const handleClearAll = async () => {
    if (visibleCards.length === 0) return;
    setClearingAll(true);
    try {
      for (const c of visibleCards) {
        await toggleCardFlag(c.id, false);
      }
      await onRefresh();
    } finally {
      setClearingAll(false);
    }
  };

  const handleStartEdit = (card: CardRecord) => {
    setEditingCardId(card.id);
    setEditQuestion(card.question);
    setEditExplanation(card.explanation);
  };

  const handleSaveEdit = async (card: CardRecord) => {
    if (!editQuestion.trim()) return;
    setSavingEdit(true);
    try {
      await upsertCard({
        id: card.id,
        deckId: card.deckId,
        knowledgePointId: card.knowledgePointId,
        documentId: card.documentId,
        cardType: card.cardType,
        pageNumber: card.pageNumber,
        sourceTitle: card.sourceTitle,
        question: editQuestion.trim(),
        clozeAnswer: card.clozeAnswer,
        options: card.options,
        correctOptionIndex: card.correctOptionIndex,
        explanation: editExplanation.trim(),
        speechQuestion: card.speechQuestion,
        speechAnswer: card.speechAnswer,
        importance: card.importance,
      });
      setEditingCardId(null);
      await onRefresh();
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Flag className="h-5 w-5 text-amber-400" />
            <h1 className="text-xl font-semibold text-white">{t("postMatch.title")}</h1>
          </div>
          <p className="text-xs text-zinc-400">{t("postMatch.subtitle")}</p>
        </div>

        {flaggedCards.length > 0 && (
          <div className="flex items-center gap-2">
            {uniqueSources.length > 1 && (
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <option value="all">
                  {isZh ? `全部来源 (${flaggedCards.length})` : `All sources (${flaggedCards.length})`}
                </option>
                {uniqueSources.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => void handleClearAll()}
              disabled={clearingAll}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span>{isZh ? "全部标为已消化" : "Clear All"}</span>
            </button>
          </div>
        )}
      </header>

      {visibleCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/20 p-12 text-center text-sm text-zinc-500">
          {t("postMatch.empty")}
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-5">
          {/* Left: High-Res Original Slide Preview */}
          <div className="col-span-6 space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span className="flex items-center gap-1.5 font-medium">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                <span>
                  {selectedCard
                    ? `${selectedCard.sourceTitle} · P.${selectedCard.pageNumber}`
                    : ""}
                </span>
              </span>
            </div>
            {slideImg ? (
              <img
                src={slideImg}
                alt="Original Slide"
                className="w-full rounded-lg border border-zinc-800 object-contain"
              />
            ) : (
              <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                {isZh
                  ? "该卡片为手动/文本导入卡，无原课件图片；通过「覆盖核对表」上传 PDF/PPTX 生成的卡片将在此自动对照展示高清原页。"
                  : "Manual/text card has no slide image. Cards generated from PDF/PPTX in Coverage Audit display the original slide here."}
              </div>
            )}
          </div>

          {/* Right: Flagged Mistake Cards */}
          <div className="col-span-6 space-y-3">
            {visibleCards.map((card) => {
              const active = card.id === selectedCard?.id;
              const isEditing = editingCardId === card.id;
              return (
                <div
                  key={card.id}
                  onClick={() => setSelectedId(card.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    active
                      ? "border-amber-400/60 bg-zinc-900/80"
                      : "border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-300">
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
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isEditing) setEditingCardId(null);
                          else handleStartEdit(card);
                        }}
                        className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:border-indigo-500"
                        title={isZh ? "快速修正题干/解析" : "Quick Edit"}
                      >
                        {isEditing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleCardFlag(card.id, false).then(onRefresh);
                        }}
                        className="flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{t("postMatch.markCleared")}</span>
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-3 space-y-2" onClick={(e) => e.stopPropagation()}>
                      <textarea
                        value={editQuestion}
                        onChange={(e) => setEditQuestion(e.target.value)}
                        rows={3}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-xs text-zinc-100"
                      />
                      <textarea
                        value={editExplanation}
                        onChange={(e) => setEditExplanation(e.target.value)}
                        rows={2}
                        placeholder={isZh ? "解析..." : "Explanation..."}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-xs text-zinc-200"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => setEditingCardId(null)}
                          className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-400"
                        >
                          {t("common.cancel")}
                        </button>
                        <button
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(card)}
                          className="flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>{t("common.save")}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mt-2.5 text-sm leading-relaxed text-zinc-100">
                        <RichText text={card.question} revealCloze />
                      </div>

                      {card.cardType === "mcq" && card.options && (
                        <div className="mt-2.5 grid grid-cols-1 gap-1.5">
                          {card.options.map((opt, idx) => (
                            <div
                              key={idx}
                              className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                                idx === card.correctOptionIndex
                                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                  : "border-zinc-800 bg-zinc-950/60 text-zinc-400"
                              }`}
                            >
                              <span className="mr-1.5 font-mono">{idx + 1}.</span>
                              <RichText text={opt} revealCloze />
                            </div>
                          ))}
                        </div>
                      )}

                      {card.explanation && (
                        <div className="mt-2.5 rounded-lg bg-zinc-950/70 p-2.5 text-xs text-zinc-300">
                          <RichText text={card.explanation} revealCloze />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

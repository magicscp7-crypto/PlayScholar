import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FileUp,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Trash2,
  Volume2,
} from "lucide-react";
import {
  deleteCard,
  getVocabDailyNewCounts,
  toggleCardSuspended,
  updateVocabDeckConfig,
  upsertCard,
} from "../../shared/ipc/db";
import { STUDY_LANG_OPTIONS } from "../../shared/preferences/studyLanguage";
import { PaginationBar, usePagination } from "../../shared/components/PaginationBar";
import type {
  CardRecord,
  DeckRecord,
  VocabDeckConfig,
  VocabDrillMode,
  VocabQueueOrder,
} from "../../shared/types";
import {
  addDailyNewBonus,
  buildVocabUpsertInput,
  getEffectiveDailyNewLimit,
  parseVocabCardMeta,
  parseVocabDeckConfig,
} from "../../shared/vocab/vocabMeta";
import { speakVocabHeadword } from "../../shared/vocab/vocabAudio";
import { VocabImportModal } from "./VocabImportModal";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoPaginationBar,
} from "../../sao-theme/components/SaoPrimitives";

interface VocabDeckPanelProps {
  deck: DeckRecord;
  cards: CardRecord[];
  themeVariant?: "editorial" | "sao";
  onRefresh: () => Promise<void> | void;
}

type StatusFilter = "all" | "learning" | "mastered" | "cut";

export function VocabDeckPanel({
  deck,
  cards,
  themeVariant = "editorial",
  onRefresh,
}: VocabDeckPanelProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const isSao = themeVariant === "sao";

  const [config, setConfig] = useState<VocabDeckConfig>(() =>
    parseVocabDeckConfig(deck.vocabConfigJson),
  );
  const [learnedNewToday, setLearnedNewToday] = useState(0);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [showImportModal, setShowImportModal] = useState(false);

  // Quick-add single word state
  const [qWord, setQWord] = useState("");
  const [qReading, setQReading] = useState("");
  const [qPos, setQPos] = useState("");
  const [qMeaning, setQMeaning] = useState("");
  const [qExample, setQExample] = useState("");
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    setConfig(parseVocabDeckConfig(deck.vocabConfigJson));
  }, [deck.id, deck.vocabConfigJson]);

  useEffect(() => {
    void getVocabDailyNewCounts().then((map) => {
      setLearnedNewToday(map[deck.id] ?? 0);
    });
  }, [deck.id, cards.length]);

  const saveConfig = async (next: VocabDeckConfig) => {
    setConfig(next);
    try {
      await updateVocabDeckConfig(deck.id, JSON.stringify(next));
      await onRefresh();
    } catch {
      // ignore
    }
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qWord.trim() || !qMeaning.trim()) return;
    setAdding(true);
    try {
      const isJa = config.targetLang === "ja";
      const input = buildVocabUpsertInput(deck.id, {
        word: qWord.trim(),
        reading: isJa ? qReading.trim() || undefined : undefined,
        phonetic: !isJa ? qReading.trim() || undefined : undefined,
        pos: qPos.trim() || undefined,
        meaning: qMeaning.trim(),
        example: qExample.trim() || undefined,
      });
      await upsertCard(input);
      setQWord("");
      setQReading("");
      setQPos("");
      setQMeaning("");
      setQExample("");
      await onRefresh();
    } finally {
      setAdding(false);
    }
  };

  const parsedEntries = useMemo(
    () =>
      cards.map((card) => ({
        card,
        meta: parseVocabCardMeta(card),
        isMastered: !card.suspended && card.fsrsState === 2 && card.stability >= 7,
      })),
    [cards],
  );

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parsedEntries.filter(({ card, meta, isMastered }) => {
      if (statusFilter === "cut" && !card.suspended) return false;
      if (statusFilter === "mastered" && !isMastered) return false;
      if (statusFilter === "learning" && (card.suspended || isMastered)) return false;
      if (!q) return true;
      return (
        meta.word.toLowerCase().includes(q) ||
        meta.meaning.toLowerCase().includes(q) ||
        (meta.reading ?? "").toLowerCase().includes(q) ||
        (meta.example ?? "").toLowerCase().includes(q)
      );
    });
  }, [parsedEntries, search, statusFilter]);

  const pagination = usePagination(filteredEntries, 20);

  const effectiveDailyCap = getEffectiveDailyNewLimit(config);
  const cutCount = parsedEntries.filter((e) => e.card.suspended).length;
  const masteredCount = parsedEntries.filter((e) => e.isMastered).length;

  // Theme-aligned styling
  const borderColor = isSao ? "var(--sao-border)" : "var(--ps-hairline)";
  const textPrimary = isSao ? "var(--sao-text)" : "var(--ps-text)";
  const textMuted = isSao ? "var(--sao-text-sub)" : "var(--ps-text-muted)";
  const headerBg = isSao ? "var(--sao-glass-elevated)" : "var(--ps-raised)";
  const fieldClass = isSao
    ? "sao-field px-2.5 py-1.5 text-xs"
    : "rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]";

  const wrapCard = (children: React.ReactNode, className = "p-4") =>
    isSao ? (
      <SaoHoloPanel className={className}>{children}</SaoHoloPanel>
    ) : (
      <div className={`ps-surface-card ${className}`}>{children}</div>
    );

  return (
    <div className="space-y-4">
      {/* Vocab Deck Config Bar */}
      {wrapCard(
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: textPrimary }}>
                <span>{isEn ? `Wordbook Settings · ${deck.name}` : `词书学习设置 · ${deck.name}`}</span>
                {isSao ? (
                  <SaoBadge tone="cyan">{config.targetLang.toUpperCase()}</SaoBadge>
                ) : (
                  <span className="rounded border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-accent)]">
                    {config.targetLang.toUpperCase()}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: textMuted }}>
                {isEn
                  ? `New today ${learnedNewToday}/${effectiveDailyCap} · ${cards.length} total (${masteredCount} mastered · ${cutCount} cut)`
                  : `今日已学新词 ${learnedNewToday} / ${effectiveDailyCap} · 共 ${cards.length} 词（已掌握 ${masteredCount} · 已斩熟词 ${cutCount}）`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isSao ? (
                <>
                  <SaoActionBtn
                    size="sm"
                    onClick={() => void saveConfig(addDailyNewBonus(config, 10))}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isEn ? "+10 New Today" : "今日 +10 新词"}</span>
                  </SaoActionBtn>
                  <SaoActionBtn
                    size="sm"
                    variant="primary"
                    onClick={() => setShowImportModal(true)}
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>{isEn ? "Import / Online Store" : "导入 / 在线词书库"}</span>
                  </SaoActionBtn>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void saveConfig(addDailyNewBonus(config, 10))}
                    className="ps-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {isEn ? "+10 New Today" : "今日 +10 新词"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowImportModal(true)}
                    className="ps-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    {isEn ? "Import / Online Store" : "导入 / 在线词书库"}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: textMuted }}>{isEn ? "Target Language" : "目标语种"}</span>
              <select
                value={config.targetLang}
                onChange={(e) => void saveConfig({ ...config, targetLang: e.target.value })}
                className={fieldClass}
              >
                {STUDY_LANG_OPTIONS.filter((o) => o.code !== "other").map((o) => (
                  <option key={o.code} value={o.code}>
                    {isEn ? o.nameEn : o.nameZh}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: textMuted }}>{isEn ? "Daily New Cap" : "每日新词上限"}</span>
              <input
                type="number"
                min={0}
                max={500}
                value={config.dailyNewLimit}
                onChange={(e) =>
                  void saveConfig({
                    ...config,
                    dailyNewLimit: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                  })
                }
                className={fieldClass}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: textMuted }}>{isEn ? "Queue Order" : "队列混排"}</span>
              <select
                value={config.queueOrder}
                onChange={(e) =>
                  void saveConfig({
                    ...config,
                    queueOrder: e.target.value as VocabQueueOrder,
                  })
                }
                className={fieldClass}
              >
                <option value="interleaved">{isEn ? "Interleave Review + New" : "复习与新词穿插"}</option>
                <option value="review_first">{isEn ? "Reviews First" : "优先清完到期复习"}</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: textMuted }}>{isEn ? "Default HUD Mode" : "悬浮窗默认形态"}</span>
              <select
                value={config.defaultDrillMode}
                onChange={(e) =>
                  void saveConfig({
                    ...config,
                    defaultDrillMode: e.target.value as VocabDrillMode,
                  })
                }
                className={fieldClass}
              >
                <option value="mcq">{isEn ? "Instant 4-Choice" : "即时 4 选 1 选义"}</option>
                <option value="flashcard">{isEn ? "Rapid Flashcard" : "极简闪卡"}</option>
                <option value="listen">{isEn ? "Blind Listen" : "纯听辨模式"}</option>
                <option value="context_cloze">{isEn ? "Context Cloze" : "语境挖空"}</option>
              </select>
            </label>

            <label className="flex items-center gap-2 self-end pb-1.5 text-xs" style={{ color: textPrimary }}>
              <input
                type="checkbox"
                checked={config.autoSpeakExampleOnReveal}
                onChange={(e) =>
                  void saveConfig({
                    ...config,
                    autoSpeakExampleOnReveal: e.target.checked,
                  })
                }
                className="rounded accent-[var(--ps-accent)]"
              />
              {isEn ? "Speak example on reveal" : "翻面自动读例句"}
            </label>
          </div>
        </>,
      )}

      {/* Quick-Add Single Word */}
      {wrapCard(
        <form
          onSubmit={(e) => void handleQuickAdd(e)}
          className="grid grid-cols-1 gap-2 sm:grid-cols-12"
        >
          <input
            type="text"
            value={qWord}
            onChange={(e) => setQWord(e.target.value)}
            placeholder={isEn ? "Word *" : "单词 / 词头 *"}
            className={`${fieldClass} sm:col-span-2`}
          />
          <input
            type="text"
            value={qReading}
            onChange={(e) => setQReading(e.target.value)}
            placeholder={
              config.targetLang === "ja"
                ? isEn
                  ? "Kana reading"
                  : "假名读音"
                : isEn
                  ? "IPA /.../"
                  : "音标 /.../"
            }
            className={`${fieldClass} sm:col-span-2`}
          />
          <input
            type="text"
            value={qPos}
            onChange={(e) => setQPos(e.target.value)}
            placeholder={isEn ? "POS" : "词性"}
            className={`${fieldClass} sm:col-span-1`}
          />
          <input
            type="text"
            value={qMeaning}
            onChange={(e) => setQMeaning(e.target.value)}
            placeholder={isEn ? "Core meaning *" : "核心释义 *"}
            className={`${fieldClass} sm:col-span-3`}
          />
          <input
            type="text"
            value={qExample}
            onChange={(e) => setQExample(e.target.value)}
            placeholder={isEn ? "Example sentence (optional)" : "例句（可选）"}
            className={`${fieldClass} sm:col-span-3`}
          />
          {isSao ? (
            <SaoActionBtn
              size="sm"
              variant="primary"
              disabled={adding || !qWord.trim() || !qMeaning.trim()}
              onClick={() => void handleQuickAdd({ preventDefault: () => {} } as React.FormEvent)}
              className="justify-center sm:col-span-1"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isEn ? "Add" : "加词"}</span>
            </SaoActionBtn>
          ) : (
            <button
              type="submit"
              disabled={adding || !qWord.trim() || !qMeaning.trim()}
              className="ps-btn-primary inline-flex items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 sm:col-span-1"
            >
              <Plus className="h-3.5 w-3.5" />
              {isEn ? "Add" : "加词"}
            </button>
          )}
        </form>,
        "p-3",
      )}

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: textMuted }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              pagination.setPage(1);
            }}
            placeholder={isEn ? "Search word, reading, meaning, or example..." : "搜索单词、读音、释义或例句..."}
            className={`w-full py-1.5 pr-3 pl-8 ${fieldClass}`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["all", isEn ? `All (${cards.length})` : `全部 (${cards.length})`],
              [
                "learning",
                isEn
                  ? `Learning (${cards.length - masteredCount - cutCount})`
                  : `学习中 (${cards.length - masteredCount - cutCount})`,
              ],
              ["mastered", isEn ? `Mastered (${masteredCount})` : `已掌握 (${masteredCount})`],
              ["cut", isEn ? `Cut (${cutCount})` : `已斩词 (${cutCount})`],
            ] as const
          ).map(([id, label]) =>
            isSao ? (
              <SaoActionBtn
                key={id}
                size="sm"
                variant={statusFilter === id ? "primary" : "default"}
                onClick={() => {
                  setStatusFilter(id);
                  pagination.setPage(1);
                }}
              >
                {label}
              </SaoActionBtn>
            ) : (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setStatusFilter(id);
                  pagination.setPage(1);
                }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  statusFilter === id
                    ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                    : "border-[var(--ps-hairline)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                }`}
              >
                {label}
              </button>
            ),
          )}
        </div>
      </div>

      {/* Structured Word Table */}
      {wrapCard(
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead style={{ backgroundColor: headerBg, color: textMuted }}>
              <tr className="border-b" style={{ borderColor }}>
                <th className="px-3 py-2.5 font-medium">{isEn ? "Word" : "词头"}</th>
                <th className="px-3 py-2.5 font-medium">{isEn ? "Reading / IPA" : "读音 / 音标"}</th>
                <th className="px-3 py-2.5 font-medium">{isEn ? "POS" : "词性"}</th>
                <th className="px-3 py-2.5 font-medium">{isEn ? "Meaning" : "核心释义"}</th>
                <th className="px-3 py-2.5 font-medium">{isEn ? "Example" : "例句"}</th>
                <th className="px-3 py-2.5 font-medium">{isEn ? "Status" : "状态"}</th>
                <th className="px-3 py-2.5 text-right font-medium">{isEn ? "Actions" : "操作"}</th>
              </tr>
            </thead>
            <tbody>
              {pagination.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center" style={{ color: textMuted }}>
                    {isEn
                      ? 'No words match your filter. Click "Import / Online Store" or use Quick Add above.'
                      : "暂无符合条件的词条。点击上方「导入 / 在线词书库」一键下载词书，或在上方快捷加词。"}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map(({ card, meta, isMastered }) => (
                  <tr
                    key={card.id}
                    className={`border-b last:border-b-0 ${card.suspended ? "opacity-55" : ""}`}
                    style={{ borderColor }}
                  >
                    <td className="px-3 py-2 font-semibold" style={{ color: textPrimary }}>
                      {meta.word}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]" style={{ color: textMuted }}>
                      {[meta.reading, meta.phonetic].filter(Boolean).join(" ")}
                    </td>
                    <td className="px-3 py-2" style={{ color: textMuted }}>
                      {meta.pos ?? ""}
                    </td>
                    <td
                      className="max-w-[200px] truncate px-3 py-2"
                      style={{ color: textPrimary }}
                      title={meta.meaning}
                    >
                      {meta.meaning}
                    </td>
                    <td
                      className="max-w-[240px] truncate px-3 py-2"
                      style={{ color: textMuted }}
                      title={meta.example ?? ""}
                    >
                      {meta.example ?? ""}
                    </td>
                    <td className="px-3 py-2">
                      {card.suspended ? (
                        <span className="rounded-full bg-zinc-500/15 px-2 py-0.5 text-[10px] text-zinc-400">
                          {isEn ? "Cut" : "已斩词"}
                        </span>
                      ) : isMastered ? (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-500">
                          {isEn ? "Mastered" : "已掌握"}
                        </span>
                      ) : card.reps === 0 ? (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-400">
                          {isEn ? "New" : "新词"}
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-400">
                          {isEn ? `Learning (${card.reps})` : `学习中 (${card.reps})`}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void speakVocabHeadword(card, config)}
                          title={isEn ? "Pronounce" : "朗读单词"}
                          className="rounded-md p-1 transition hover:bg-white/10"
                          style={{ color: textMuted }}
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void toggleCardSuspended(card.id, !card.suspended).then(() => onRefresh())
                          }
                          title={
                            card.suspended
                              ? isEn
                                ? "Restore"
                                : "恢复学习"
                              : isEn
                                ? "Cut / Mark Known"
                                : "斩词 / 标熟"
                          }
                          className="rounded-md p-1 transition hover:bg-white/10"
                          style={{ color: textMuted }}
                        >
                          {card.suspended ? (
                            <RotateCcw className="h-3.5 w-3.5" />
                          ) : (
                            <Scissors className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteCard(card.id).then(() => onRefresh())}
                          title={isEn ? "Delete" : "删除词条"}
                          className="rounded-md p-1 text-rose-400/80 transition hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>,
        "overflow-hidden p-0",
      )}

      {/* Unified Pagination */}
      {filteredEntries.length > pagination.pageSize &&
        (isSao ? (
          <SaoPaginationBar
            totalItems={pagination.totalItems}
            page={pagination.page}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            isEn={isEn}
          />
        ) : (
          <PaginationBar
            totalItems={pagination.totalItems}
            page={pagination.page}
            pageSize={pagination.pageSize}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
          />
        ))}

      {showImportModal && (
        <VocabImportModal
          deck={deck}
          themeVariant={themeVariant}
          onClose={() => setShowImportModal(false)}
          onImported={() => void onRefresh()}
        />
      )}
    </div>
  );
}

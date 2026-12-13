import { useEffect, useMemo, useState } from "react";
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

interface VocabDeckPanelProps {
  deck: DeckRecord;
  cards: CardRecord[];
  onRefresh: () => Promise<void> | void;
}

type StatusFilter = "all" | "learning" | "mastered" | "cut";

export function VocabDeckPanel({ deck, cards, onRefresh }: VocabDeckPanelProps) {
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

  const effectiveDailyCap = getEffectiveDailyNewLimit(config);
  const cutCount = parsedEntries.filter((e) => e.card.suspended).length;
  const masteredCount = parsedEntries.filter((e) => e.isMastered).length;

  return (
    <div className="space-y-4">
      {/* Vocab Deck Config Bar */}
      <div className="rounded-2xl border border-border bg-surface-1/70 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-ink">词书学习设置 · {deck.name}</div>
            <div className="text-xs text-ink-muted">
              今日已学新词 {learnedNewToday} / {effectiveDailyCap} · 共 {cards.length} 词（已掌握{" "}
              {masteredCount} · 已斩熟词 {cutCount}）
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveConfig(addDailyNewBonus(config, 10))}
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-0 px-3 py-1.5 text-xs font-medium text-ink hover:border-accent hover:text-accent"
            >
              <Plus className="h-3.5 w-3.5" />
              今日 +10 新词
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <FileUp className="h-3.5 w-3.5" />
              智能导入 / AI 词汇工坊
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-muted">目标语种</span>
            <select
              value={config.targetLang}
              onChange={(e) => void saveConfig({ ...config, targetLang: e.target.value })}
              className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink"
            >
              {STUDY_LANG_OPTIONS.filter((o) => o.code !== "other").map((o) => (
                <option key={o.code} value={o.code}>
                  {o.nameZh}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-muted">每日新词上限</span>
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
              className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-muted">队列混排</span>
            <select
              value={config.queueOrder}
              onChange={(e) =>
                void saveConfig({
                  ...config,
                  queueOrder: e.target.value as VocabQueueOrder,
                })
              }
              className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="interleaved">复习与新词穿插</option>
              <option value="review_first">优先清完到期复习</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-muted">悬浮窗默认形态</span>
            <select
              value={config.defaultDrillMode}
              onChange={(e) =>
                void saveConfig({
                  ...config,
                  defaultDrillMode: e.target.value as VocabDrillMode,
                })
              }
              className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="mcq">即时 4 选 1 选义</option>
              <option value="flashcard">极简闪卡</option>
              <option value="listen">纯听辨模式</option>
              <option value="context_cloze">语境挖空</option>
            </select>
          </label>

          <label className="flex items-center gap-2 self-end pb-1.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={config.autoSpeakExampleOnReveal}
              onChange={(e) =>
                void saveConfig({
                  ...config,
                  autoSpeakExampleOnReveal: e.target.checked,
                })
              }
              className="rounded border-border accent-accent"
            />
            翻面自动读例句
          </label>
        </div>
      </div>

      {/* Quick-Add Single Word */}
      <form
        onSubmit={(e) => void handleQuickAdd(e)}
        className="grid grid-cols-1 gap-2 rounded-2xl border border-border bg-surface-1/50 p-3 sm:grid-cols-12"
      >
        <input
          type="text"
          value={qWord}
          onChange={(e) => setQWord(e.target.value)}
          placeholder="单词 / 词头 *"
          className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink sm:col-span-2"
        />
        <input
          type="text"
          value={qReading}
          onChange={(e) => setQReading(e.target.value)}
          placeholder={config.targetLang === "ja" ? "假名读音" : "音标 /.../"}
          className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink sm:col-span-2"
        />
        <input
          type="text"
          value={qPos}
          onChange={(e) => setQPos(e.target.value)}
          placeholder="词性"
          className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink sm:col-span-1"
        />
        <input
          type="text"
          value={qMeaning}
          onChange={(e) => setQMeaning(e.target.value)}
          placeholder="核心释义 *"
          className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink sm:col-span-3"
        />
        <input
          type="text"
          value={qExample}
          onChange={(e) => setQExample(e.target.value)}
          placeholder="例句（可选）"
          className="rounded-lg border border-border bg-surface-0 px-2.5 py-1.5 text-xs text-ink sm:col-span-3"
        />
        <button
          type="submit"
          disabled={adding || !qWord.trim() || !qMeaning.trim()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 sm:col-span-1"
        >
          <Plus className="h-3.5 w-3.5" />
          加词
        </button>
      </form>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索单词、读音、释义或例句..."
            className="w-full rounded-xl border border-border bg-surface-0 py-1.5 pr-3 pl-8 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
        <div className="flex items-center gap-1">
          {(
            [
              ["all", `全部 (${cards.length})`],
              ["learning", `学习中 (${cards.length - masteredCount - cutCount})`],
              ["mastered", `已掌握 (${masteredCount})`],
              ["cut", `已斩词 (${cutCount})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                statusFilter === id
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-border text-ink-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Structured Word Table */}
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface-0">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-surface-1/70 text-ink-muted">
            <tr>
              <th className="px-3 py-2 font-medium">词头</th>
              <th className="px-3 py-2 font-medium">读音 / 音标</th>
              <th className="px-3 py-2 font-medium">词性</th>
              <th className="px-3 py-2 font-medium">核心释义</th>
              <th className="px-3 py-2 font-medium">例句</th>
              <th className="px-3 py-2 font-medium">状态</th>
              <th className="px-3 py-2 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-ink-muted">
                  暂无符合条件的词条。你可以点击上方「智能导入 / AI 词汇工坊」或直接在上方快捷加词。
                </td>
              </tr>
            ) : (
              filteredEntries.slice(0, 200).map(({ card, meta, isMastered }) => (
                <tr
                  key={card.id}
                  className={`border-b border-border/60 last:border-b-0 ${
                    card.suspended ? "opacity-60" : ""
                  }`}
                >
                  <td className="px-3 py-2 font-semibold text-ink">{meta.word}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-ink-muted">
                    {[meta.reading, meta.phonetic].filter(Boolean).join(" ")}
                  </td>
                  <td className="px-3 py-2 text-ink-muted">{meta.pos ?? ""}</td>
                  <td className="max-w-[200px] truncate px-3 py-2 text-ink" title={meta.meaning}>
                    {meta.meaning}
                  </td>
                  <td
                    className="max-w-[240px] truncate px-3 py-2 text-ink-muted"
                    title={meta.example ?? ""}
                  >
                    {meta.example ?? ""}
                  </td>
                  <td className="px-3 py-2">
                    {card.suspended ? (
                      <span className="rounded-full bg-zinc-500/15 px-2 py-0.5 text-[10px] text-zinc-500">
                        已斩词
                      </span>
                    ) : isMastered ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-300">
                        已掌握
                      </span>
                    ) : card.reps === 0 ? (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-600 dark:text-sky-300">
                        新词
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-600 dark:text-amber-300">
                        学习中 ({card.reps})
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void speakVocabHeadword(card, config)}
                        title="朗读单词"
                        className="rounded-md p-1 text-ink-muted hover:bg-surface-2 hover:text-ink"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void toggleCardSuspended(card.id, !card.suspended).then(() => onRefresh())
                        }
                        title={card.suspended ? "恢复学习" : "斩词 / 标熟"}
                        className="rounded-md p-1 text-ink-muted hover:bg-surface-2 hover:text-ink"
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
                        title="删除词条"
                        className="rounded-md p-1 text-ink-muted hover:bg-rose-500/15 hover:text-rose-500"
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
      </div>

      {showImportModal && (
        <VocabImportModal
          deck={deck}
          onClose={() => setShowImportModal(false)}
          onImported={() => void onRefresh()}
        />
      )}
    </div>
  );
}

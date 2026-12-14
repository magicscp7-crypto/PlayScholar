import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, FileUp, Globe, Loader2, Sparkles, Upload, Volume2, X } from "lucide-react";
import {
  downloadOnlineWordbook,
  importApkgVocabDeck,
  importCardsBatch,
  listOnlineWordbooks,
  previewApkgFields,
  type ApkgPreviewResult,
  type OnlineWordbookInfo,
  type VocabFieldMapping,
} from "../../shared/ipc/db";
import { getAiSettings } from "../../shared/ipc/documents";
import type { DeckRecord, VocabCardMeta } from "../../shared/types";
import { buildVocabUpsertInput, parseVocabDeckConfig } from "../../shared/vocab/vocabMeta";
import { generateVocabCardsFromText } from "../pipeline/vocabAiPipeline";
import { SaoActionBtn, SaoBadge, SaoOrbButton } from "../../sao-theme/components/SaoPrimitives";
import { SaoCrossCancelIcon } from "../../sao-theme/icons/SaoIcons";

interface VocabImportModalProps {
  /** Pass null/undefined to open in standalone Online Wordbook Store mode (auto-creates a new vocab deck). */
  deck?: DeckRecord | null;
  themeVariant?: "editorial" | "sao";
  initialTab?: "online" | "file" | "ai";
  onClose: () => void;
  onImported: (count: number, deckId?: string) => void;
}

function parseDelimitedText(raw: string): { headers: string[]; rows: string[][] } {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length === 0) return { headers: [], rows: [] };
  const delimiter = lines[0].includes("\t") ? "\t" : ",";

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const parsed = lines.map(splitLine);
  const first = parsed[0];
  const looksLikeHeader = first.some((c) =>
    /^(word|term|front|expression|kanji|vocab|meaning|back|definition|reading|kana|phonetic|ipa|pos|example|sentence|单词|词头|释义|音标|假名|例句)$/i.test(
      c.trim(),
    ),
  );
  if (looksLikeHeader && parsed.length > 1) {
    return { headers: first, rows: parsed.slice(1) };
  }
  const maxCols = Math.max(...parsed.map((r) => r.length));
  return {
    headers: Array.from({ length: maxCols }, (_, i) => `Column ${i + 1}`),
    rows: parsed,
  };
}

function guessFieldMapping(headers: string[]): VocabFieldMapping {
  const findCol = (re: RegExp): number | null => {
    const idx = headers.findIndex((h) => re.test(h.trim()));
    return idx >= 0 ? idx : null;
  };
  const wordCol =
    findCol(/^(word|term|front|expression|vocab|kanji|headword|单词|词头|词汇)/i) ?? 0;
  const meaningCol =
    findCol(/^(meaning|definition|back|translation|gloss|chinese|释义|中文|翻译)/i) ??
    (headers.length > 1 ? 1 : 0);
  return {
    wordCol,
    meaningCol,
    readingCol: findCol(/(reading|kana|furigana|hiragana|pinyin|假名|读音|注音)/i),
    phoneticCol: findCol(/(phonetic|ipa|pronunciation|accent|pitch|音标|声调)/i),
    posCol: findCol(/^(pos|part|word_type|词性)/i),
    exampleCol: findCol(/(example|sentence|context|例句)/i),
    exampleTranslationCol: findCol(/(example.?trans|sentence.?trans|例句译文|例句翻译)/i),
    confusablesCol: findCol(/(confusable|note|mnemonic|etymology|辨析|助记|词根)/i),
  };
}

export function VocabImportModal({
  deck = null,
  themeVariant = "editorial",
  initialTab = "online",
  onClose,
  onImported,
}: VocabImportModalProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const isSao = themeVariant === "sao";
  const hasTargetDeck = Boolean(deck);

  const config = useMemo(
    () => parseVocabDeckConfig(deck?.vocabConfigJson),
    [deck?.vocabConfigJson],
  );
  const [tab, setTab] = useState<"online" | "file" | "ai">(
    hasTargetDeck ? initialTab : "online",
  );
  const [onlineBooks, setOnlineBooks] = useState<OnlineWordbookInfo[]>([]);
  const [onlineLangFilter, setOnlineLangFilter] = useState<"all" | "en" | "ja">("all");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadIntoCurrent, setDownloadIntoCurrent] = useState(hasTargetDeck);

  // File import state
  const [fileKind, setFileKind] = useState<"apkg" | "csv" | null>(null);
  const [fileName, setFileName] = useState("");
  const [apkgBase64, setApkgBase64] = useState("");
  const [apkgPreview, setApkgPreview] = useState<ApkgPreviewResult | null>(null);
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<VocabFieldMapping>({
    wordCol: 0,
    meaningCol: 1,
  });

  // AI Workshop state
  const [aiInputMode, setAiInputMode] = useState<"wordlist" | "passage">("wordlist");
  const [aiRawText, setAiRawText] = useState("");
  const [aiGenerated, setAiGenerated] = useState<VocabCardMeta[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listOnlineWordbooks().then(setOnlineBooks);
  }, []);

  const activeHeaders = fileKind === "apkg" ? apkgPreview?.fieldNames ?? [] : csvHeaders;
  const sampleRows = fileKind === "apkg" ? apkgPreview?.sampleRows ?? [] : csvRows.slice(0, 5);
  const totalCount = fileKind === "apkg" ? apkgPreview?.totalNotes ?? 0 : csvRows.length;

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    setFileName(file.name);
    try {
      if (file.name.toLowerCase().endsWith(".apkg")) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error(isEn ? "Failed to read .apkg" : "读取 .apkg 文件失败"));
          reader.readAsDataURL(file);
        });
        const preview = await previewApkgFields(base64);
        setFileKind("apkg");
        setApkgBase64(base64);
        setApkgPreview(preview);
        setMapping(guessFieldMapping(preview.fieldNames));
      } else {
        const text = await file.text();
        const { headers, rows } = parseDelimitedText(text);
        if (rows.length === 0) {
          throw new Error(isEn ? "No valid entries found in file" : "未在文件中解析到有效词条");
        }
        setFileKind("csv");
        setCsvHeaders(headers);
        setCsvRows(rows);
        setMapping(guessFieldMapping(headers));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const handleConfirmFileImport = async () => {
    if (!deck) return;
    setBusy(true);
    setError(null);
    try {
      if (fileKind === "apkg") {
        const res = await importApkgVocabDeck(
          deck.id,
          fileName || "Anki Vocab",
          apkgBase64,
          mapping,
        );
        onImported(res.importedCount, deck.id);
        onClose();
        return;
      }

      if (fileKind === "csv") {
        const inputs = csvRows
          .map((row, idx) => {
            const word = (row[mapping.wordCol] ?? "").trim();
            const meaning = (row[mapping.meaningCol] ?? "").trim();
            if (!word || !meaning) return null;
            const meta: VocabCardMeta = {
              word,
              meaning,
              reading:
                mapping.readingCol != null ? row[mapping.readingCol]?.trim() || undefined : undefined,
              phonetic:
                mapping.phoneticCol != null
                  ? row[mapping.phoneticCol]?.trim() || undefined
                  : undefined,
              pos: mapping.posCol != null ? row[mapping.posCol]?.trim() || undefined : undefined,
              example:
                mapping.exampleCol != null ? row[mapping.exampleCol]?.trim() || undefined : undefined,
              exampleTranslation:
                mapping.exampleTranslationCol != null
                  ? row[mapping.exampleTranslationCol]?.trim() || undefined
                  : undefined,
              confusables:
                mapping.confusablesCol != null
                  ? row[mapping.confusablesCol]?.trim() || undefined
                  : undefined,
              frequencyRank: idx + 1,
            };
            return buildVocabUpsertInput(deck.id, meta, {
              sourceTitle: fileName || "CSV Vocab",
              pageNumber: idx + 1,
            });
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (inputs.length === 0) {
          throw new Error(
            isEn
              ? "No valid rows matched the selected Word/Meaning columns"
              : "当前列映射下没有有效词条，请检查「单词列」和「释义列」选择",
          );
        }
        const count = await importCardsBatch(inputs);
        onImported(count, deck.id);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAiGenerate = async () => {
    if (!aiRawText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const aiSettings = await getAiSettings();
      const items = await generateVocabCardsFromText({
        rawInput: aiRawText,
        inputMode: aiInputMode,
        targetLang: config.targetLang,
        supportLang: config.supportLang,
        aiSettings,
      });
      if (items.length === 0) {
        throw new Error(isEn ? "AI returned no vocab entries" : "AI 未返回有效词条，请检查输入或模型配置");
      }
      setAiGenerated(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadOnline = async (book: OnlineWordbookInfo) => {
    setDownloadingId(book.id);
    setError(null);
    try {
      const targetId = hasTargetDeck && downloadIntoCurrent && deck ? deck.id : null;
      const res = await downloadOnlineWordbook(book.id, targetId);
      onImported(res.importedCount, res.deckId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmAiImport = async () => {
    if (!deck || aiGenerated.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const inputs = aiGenerated.map((meta, idx) =>
        buildVocabUpsertInput(deck.id, meta, {
          sourceTitle: "AI Vocab Workshop",
          pageNumber: idx + 1,
        }),
      );
      const count = await importCardsBatch(inputs);
      onImported(count, deck.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Theme-aware tokens
  const borderColor = isSao ? "var(--sao-border)" : "var(--ps-hairline)";
  const textPrimary = isSao ? "var(--sao-text)" : "var(--ps-text)";
  const textMuted = isSao ? "var(--sao-text-sub)" : "var(--ps-text-muted)";
  const subSurfaceBg = isSao ? "var(--sao-glass-elevated)" : "var(--ps-raised)";
  const accentColor = isSao ? "var(--sao-cyan)" : "var(--ps-accent)";

  const inputClass = isSao
    ? "sao-field px-2.5 py-1.5 text-xs"
    : "rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]";

  const renderColSelect = (
    label: string,
    value: number | null | undefined,
    onChange: (val: number | null) => void,
    required = false,
  ) => (
    <label className="flex flex-col gap-1 text-xs">
      <span className="font-medium" style={{ color: textMuted }}>
        {label} {required && <span className="text-rose-500">*</span>}
      </span>
      <select
        value={value == null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number.parseInt(e.target.value, 10))
        }
        className={inputClass}
      >
        {!required && <option value="">{isEn ? "(Skip)" : "（不映射）"}</option>}
        {activeHeaders.map((h, idx) => (
          <option key={`${idx}-${h}`} value={idx}>
            #{idx + 1} {h}
          </option>
        ))}
      </select>
    </label>
  );

  const modalTitle = deck
    ? isEn
      ? `Wordbook Import & Online Library · ${deck.name}`
      : `词书导入与在线词书库 · ${deck.name}`
    : isEn
      ? "Online Open-Source Wordbook Library"
      : "在线开源词书库（零捆绑按需下载）";

  const modalSubtitle = isEn
    ? "Zero-bundle wordbooks (CET-4/6, IELTS, TOEFL, GRE, JLPT), smart .apkg/CSV mapping, or AI enrichment"
    : "安装包 0 MB 增量：按需下载四六级/考研/雅思/托福/JLPT，或导入本地 .apkg / CSV 与 AI 制卡";

  const innerContent = (
    <div className="flex max-h-[86vh] flex-col">
      {/* Header */}
      <div
        className="flex items-start justify-between gap-3 border-b px-5 py-4"
        style={{ borderColor }}
      >
        <div>
          <h3 className="text-base font-semibold tracking-tight" style={{ color: textPrimary }}>
            {modalTitle}
          </h3>
          <p className="mt-0.5 text-xs" style={{ color: textMuted }}>
            {modalSubtitle}
          </p>
        </div>
        {isSao ? (
          <SaoOrbButton size={30} tone="cancel" onClick={onClose} aria-label="Close">
            <SaoCrossCancelIcon className="h-3.5 w-3.5" />
          </SaoOrbButton>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Tabs (show all 3 when inside a deck; online-only when opened standalone) */}
      {hasTargetDeck && (
        <div
          className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5"
          style={{ borderColor, backgroundColor: subSurfaceBg }}
        >
          {(
            [
              ["online", Globe, isEn ? "Online Wordbooks" : "在线词书库（按需下载）"],
              ["file", FileUp, isEn ? "File Mapping (.apkg / CSV)" : "本地文件映射（.apkg / CSV）"],
              ["ai", Sparkles, isEn ? "AI Vocab Workshop" : "AI 词汇工坊（生词/段落）"],
            ] as const
          ).map(([id, Icon, label]) => {
            const active = tab === id;
            if (isSao) {
              return (
                <SaoActionBtn
                  key={id}
                  size="sm"
                  variant={active ? "primary" : "default"}
                  onClick={() => {
                    setTab(id);
                    setError(null);
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </SaoActionBtn>
              );
            }
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "ps-btn-primary"
                    : "text-[var(--ps-text-secondary)] hover:bg-[var(--ps-raised-hover)] hover:text-[var(--ps-text)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-400">
            {error}
          </div>
        )}

        {tab === "online" ? (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ["all", isEn ? "All" : "全部语种"],
                    ["en", isEn ? "English" : "英语词书"],
                    ["ja", isEn ? "Japanese JLPT" : "日语 JLPT"],
                  ] as const
                ).map(([id, label]) =>
                  isSao ? (
                    <SaoActionBtn
                      key={id}
                      size="sm"
                      variant={onlineLangFilter === id ? "gold" : "default"}
                      onClick={() => setOnlineLangFilter(id)}
                    >
                      {label}
                    </SaoActionBtn>
                  ) : (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setOnlineLangFilter(id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        onlineLangFilter === id
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                      }`}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>

              {hasTargetDeck && (
                <label className="flex items-center gap-1.5 text-xs" style={{ color: textMuted }}>
                  <input
                    type="checkbox"
                    checked={downloadIntoCurrent}
                    onChange={(e) => setDownloadIntoCurrent(e.target.checked)}
                    className="rounded accent-[var(--ps-accent)]"
                  />
                  {isEn
                    ? "Import into current deck (uncheck to create new)"
                    : "导入到当前词书（取消则自动新建独立词书）"}
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {onlineBooks
                .filter((b) => onlineLangFilter === "all" || b.targetLang === onlineLangFilter)
                .map((book) => {
                  const isBusy = downloadingId === book.id;
                  return (
                    <div
                      key={book.id}
                      className="flex flex-col justify-between gap-2 rounded-xl border p-3.5 transition"
                      style={{ borderColor, backgroundColor: subSurfaceBg }}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold" style={{ color: textPrimary }}>
                            {book.name}
                          </span>
                          {isSao ? (
                            <SaoBadge tone={book.targetLang === "ja" ? "gold" : "cyan"}>
                              {book.wordCount} {isEn ? "words" : "词"}
                            </SaoBadge>
                          ) : (
                            <span
                              className="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px]"
                              style={{
                                borderColor,
                                color: textMuted,
                                backgroundColor: "var(--ps-card)",
                              }}
                            >
                              {book.wordCount} {isEn ? "words" : "词"}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed" style={{ color: textMuted }}>
                          {book.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[10px]" style={{ color: textMuted }}>
                          {book.license}
                        </span>
                        {isSao ? (
                          <SaoActionBtn
                            size="sm"
                            variant="primary"
                            disabled={Boolean(downloadingId)}
                            onClick={() => void handleDownloadOnline(book)}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            <span>{isBusy ? (isEn ? "Downloading..." : "下载中...") : isEn ? "Download" : "按需下载"}</span>
                          </SaoActionBtn>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(downloadingId)}
                            onClick={() => void handleDownloadOnline(book)}
                            className="ps-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            {isBusy ? (isEn ? "Downloading..." : "下载中...") : isEn ? "Download" : "按需下载"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>

            <p className="text-[11px]" style={{ color: textMuted }}>
              {isEn
                ? "Zero-bundle: wordbooks are never packaged in the installer. Downloads fetch directly from jsDelivr / GitHub into local SQLite."
                : "所有词书均不随安装包分发（0 MB 安装包增量），点击后实时从开源 CDN（jsDelivr / GitHub）拉取并导入本地 SQLite。"}
            </p>
          </div>
        ) : tab === "file" ? (
          <>
            <label
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition hover:opacity-90"
              style={{ borderColor, backgroundColor: subSurfaceBg }}
            >
              <Upload className="h-6 w-6" style={{ color: accentColor }} />
              <div className="text-sm font-medium" style={{ color: textPrimary }}>
                {fileName
                  ? `${isEn ? "Selected: " : "已选择："}${fileName}`
                  : isEn
                    ? "Select .apkg / .csv / .tsv wordbook file"
                    : "点击选择 .apkg / .csv / .tsv 词书文件"}
              </div>
              <div className="text-xs" style={{ color: textMuted }}>
                {isEn
                  ? "Anki .apkg reads real field names and extracts [sound:...] audio locally"
                  : "Anki .apkg 将自动读取真实字段名，并提取 [sound:...] 原声音频到本地缓存"}
              </div>
              <input
                type="file"
                accept=".apkg,.csv,.tsv,.txt"
                onChange={(e) => void handleFilePick(e)}
                className="hidden"
              />
            </label>

            {activeHeaders.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: textMuted }}>
                  <span>
                    {isEn ? "Detected " : "共检测到 "}
                    <strong style={{ color: textPrimary }}>{totalCount}</strong>
                    {isEn ? ` entries, ${activeHeaders.length} columns` : ` 条词条，${activeHeaders.length} 个字段`}
                  </span>
                  {fileKind === "apkg" && apkgPreview?.hasMedia && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-500">
                      <Volume2 className="h-3 w-3" />
                      {isEn ? "Embedded audio detected" : "检测到内嵌音频，导入时将自动提取"}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {renderColSelect(
                    isEn ? "Word / Term" : "单词 / 词头",
                    mapping.wordCol,
                    (v) => setMapping((m) => ({ ...m, wordCol: v ?? 0 })),
                    true,
                  )}
                  {renderColSelect(
                    isEn ? "Core Meaning" : "核心释义",
                    mapping.meaningCol,
                    (v) => setMapping((m) => ({ ...m, meaningCol: v ?? 0 })),
                    true,
                  )}
                  {renderColSelect(isEn ? "Reading / Kana" : "假名 / 读音", mapping.readingCol, (v) =>
                    setMapping((m) => ({ ...m, readingCol: v })),
                  )}
                  {renderColSelect(isEn ? "IPA / Pitch" : "音标 / 声调", mapping.phoneticCol, (v) =>
                    setMapping((m) => ({ ...m, phoneticCol: v })),
                  )}
                  {renderColSelect(isEn ? "Part of Speech" : "词性 (POS)", mapping.posCol, (v) =>
                    setMapping((m) => ({ ...m, posCol: v })),
                  )}
                  {renderColSelect(isEn ? "Example" : "目标语例句", mapping.exampleCol, (v) =>
                    setMapping((m) => ({ ...m, exampleCol: v })),
                  )}
                  {renderColSelect(
                    isEn ? "Example Trans" : "例句译文",
                    mapping.exampleTranslationCol,
                    (v) => setMapping((m) => ({ ...m, exampleTranslationCol: v })),
                  )}
                  {renderColSelect(
                    isEn ? "Confusables / Note" : "易混辨析 / 助记",
                    mapping.confusablesCol,
                    (v) => setMapping((m) => ({ ...m, confusablesCol: v })),
                  )}
                </div>

                <div className="overflow-x-auto rounded-xl border" style={{ borderColor }}>
                  <table className="w-full text-left text-xs">
                    <thead style={{ backgroundColor: subSurfaceBg, color: textMuted }}>
                      <tr>
                        {activeHeaders.map((h, i) => (
                          <th
                            key={`${i}-${h}`}
                            className="border-b px-2.5 py-1.5 font-medium"
                            style={{ borderColor }}
                          >
                            #{i + 1} {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sampleRows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b last:border-b-0" style={{ borderColor }}>
                          {activeHeaders.map((_, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-[180px] truncate px-2.5 py-1.5"
                              style={{ color: textPrimary }}
                              title={row[cIdx] ?? ""}
                            >
                              {row[cIdx] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              {(
                [
                  ["wordlist", isEn ? "Word List (1 per line)" : "生词列表模式（每行一个词）"],
                  ["passage", isEn ? "Extract from Passage" : "文章 / 游戏台词提取模式"],
                ] as const
              ).map(([modeId, label]) =>
                isSao ? (
                  <SaoActionBtn
                    key={modeId}
                    size="sm"
                    variant={aiInputMode === modeId ? "gold" : "default"}
                    onClick={() => setAiInputMode(modeId)}
                  >
                    {label}
                  </SaoActionBtn>
                ) : (
                  <button
                    key={modeId}
                    type="button"
                    onClick={() => setAiInputMode(modeId)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      aiInputMode === modeId
                        ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                        : "border-[var(--ps-hairline)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                    }`}
                  >
                    {label}
                  </button>
                ),
              )}
            </div>

            <textarea
              rows={6}
              value={aiRawText}
              onChange={(e) => setAiRawText(e.target.value)}
              placeholder={
                aiInputMode === "wordlist"
                  ? "ubiquitous\nephemeral\nmitigate\n曖昧"
                  : isEn
                    ? "Paste a passage or game dialogue; AI will extract 8-20 core words with IPA/kana, POS, meaning, and examples..."
                    : "粘贴外文段落、新闻或游戏台词，AI 将自动提取 8~20 个核心生词并补全音标、假名、词性、释义与例句..."
              }
              className={`w-full p-3 ${inputClass}`}
            />

            <div className="flex justify-end">
              {isSao ? (
                <SaoActionBtn
                  size="sm"
                  variant="primary"
                  disabled={busy || !aiRawText.trim()}
                  onClick={() => void handleAiGenerate()}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{isEn ? "Generate Cards with AI" : "AI 生成结构化词卡"}</span>
                </SaoActionBtn>
              ) : (
                <button
                  type="button"
                  disabled={busy || !aiRawText.trim()}
                  onClick={() => void handleAiGenerate()}
                  className="ps-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {isEn ? "Generate Cards with AI" : "AI 生成结构化词卡"}
                </button>
              )}
            </div>

            {aiGenerated.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium" style={{ color: textPrimary }}>
                  {isEn
                    ? `Preview (${aiGenerated.length} cards):`
                    : `已生成 ${aiGenerated.length} 张预览词卡：`}
                </div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {aiGenerated.map((item, idx) => (
                    <div
                      key={`${idx}-${item.word}`}
                      className="rounded-xl border p-2.5 text-xs"
                      style={{ borderColor, backgroundColor: subSurfaceBg }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm" style={{ color: textPrimary }}>
                          {item.word}
                        </strong>
                        {item.reading && <span style={{ color: accentColor }}>{item.reading}</span>}
                        {item.phonetic && (
                          <span className="font-mono" style={{ color: textMuted }}>
                            {item.phonetic}
                          </span>
                        )}
                        {item.pos && (
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px]"
                            style={{ borderColor, color: textMuted }}
                          >
                            {item.pos}
                          </span>
                        )}
                        <span className="font-medium" style={{ color: textPrimary }}>
                          {item.meaning}
                        </span>
                      </div>
                      {item.example && (
                        <div className="mt-1 text-[11px]" style={{ color: textMuted }}>
                          {item.example}
                          {item.exampleTranslation ? ` — ${item.exampleTranslation}` : ""}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div
        className="flex items-center justify-end gap-2 border-t px-5 py-3"
        style={{ borderColor, backgroundColor: subSurfaceBg }}
      >
        {isSao ? (
          <SaoActionBtn size="sm" onClick={onClose}>
            {isEn ? "Close" : "关闭"}
          </SaoActionBtn>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="ps-btn-secondary rounded-xl px-4 py-1.5 text-xs font-medium"
          >
            {isEn ? "Close" : "关闭"}
          </button>
        )}

        {tab === "file" &&
          (isSao ? (
            <SaoActionBtn
              size="sm"
              variant="primary"
              disabled={busy || !fileKind}
              onClick={() => void handleConfirmFileImport()}
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEn ? "Confirm Import" : "确认导入词书"}</span>
            </SaoActionBtn>
          ) : (
            <button
              type="button"
              disabled={busy || !fileKind}
              onClick={() => void handleConfirmFileImport()}
              className="ps-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isEn ? "Confirm Import" : "确认导入词书"}
            </button>
          ))}

        {tab === "ai" &&
          (isSao ? (
            <SaoActionBtn
              size="sm"
              variant="primary"
              disabled={busy || aiGenerated.length === 0}
              onClick={() => void handleConfirmAiImport()}
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {isEn
                  ? `Save to Wordbook (${aiGenerated.length})`
                  : `写入词书（${aiGenerated.length} 词）`}
              </span>
            </SaoActionBtn>
          ) : (
            <button
              type="button"
              disabled={busy || aiGenerated.length === 0}
              onClick={() => void handleConfirmAiImport()}
              className="ps-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isEn
                ? `Save to Wordbook (${aiGenerated.length})`
                : `写入词书（${aiGenerated.length} 词）`}
            </button>
          ))}
      </div>
    </div>
  );

  if (isSao) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md">
        <div className="sao-holo-panel sao-holo-panel--gold sao-animate-enter w-full max-w-3xl">
          <span className="sao-corner sao-corner--tl" aria-hidden="true" />
          <span className="sao-corner sao-corner--tr" aria-hidden="true" />
          <span className="sao-corner sao-corner--bl" aria-hidden="true" />
          <span className="sao-corner sao-corner--br" aria-hidden="true" />
          <div className="sao-holo-surface">{innerContent}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="ps-surface-card w-full max-w-3xl overflow-hidden shadow-2xl">
        {innerContent}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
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

interface VocabImportModalProps {
  deck: DeckRecord;
  onClose: () => void;
  onImported: (count: number) => void;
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

export function VocabImportModal({ deck, onClose, onImported }: VocabImportModalProps) {
  const config = useMemo(() => parseVocabDeckConfig(deck.vocabConfigJson), [deck.vocabConfigJson]);
  const [tab, setTab] = useState<"online" | "file" | "ai">("online");
  const [onlineBooks, setOnlineBooks] = useState<OnlineWordbookInfo[]>([]);
  const [onlineLangFilter, setOnlineLangFilter] = useState<"all" | "en" | "ja">("all");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadIntoCurrent, setDownloadIntoCurrent] = useState(true);

  useEffect(() => {
    void listOnlineWordbooks().then(setOnlineBooks);
  }, []);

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
          reader.onerror = () => reject(new Error("读取 .apkg 文件失败"));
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
          throw new Error("未在文件中解析到有效词条");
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
        onImported(res.importedCount);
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
          throw new Error("当前列映射下没有有效词条，请检查「单词列」和「释义列」选择");
        }
        const count = await importCardsBatch(inputs);
        onImported(count);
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
        throw new Error("AI 未返回有效词条，请检查输入或模型配置");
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
      const res = await downloadOnlineWordbook(
        book.id,
        downloadIntoCurrent ? deck.id : null,
      );
      onImported(res.importedCount);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmAiImport = async () => {
    if (aiGenerated.length === 0) return;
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
      onImported(count);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const renderColSelect = (
    label: string,
    value: number | null | undefined,
    onChange: (val: number | null) => void,
    required = false,
  ) => (
    <label className="flex flex-col gap-1 text-xs">
      <span className="font-medium text-ink-muted">
        {label} {required && <span className="text-rose-500">*</span>}
      </span>
      <select
        value={value == null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number.parseInt(e.target.value, 10))
        }
        className="rounded-lg border border-border bg-surface-1 px-2.5 py-1.5 text-xs text-ink"
      >
        {!required && <option value="">（不映射）</option>}
        {activeHeaders.map((h, idx) => (
          <option key={`${idx}-${h}`} value={idx}>
            #{idx + 1} {h}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface-0 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-ink">
              词书导入与 AI 词汇工坊 · {deck.name}
            </h3>
            <p className="text-xs text-ink-muted">
              支持 .apkg（自动提取内嵌原声与字段名）、CSV/TSV 智能列映射，或粘贴生词由 AI 一键补全
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-2 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-1/60 px-5 py-2">
          <button
            type="button"
            onClick={() => {
              setTab("online");
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === "online"
                ? "bg-accent text-white shadow-xs"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            在线词书库（零捆绑按需下载）
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("file");
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === "file"
                ? "bg-accent text-white shadow-xs"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink"
            }`}
          >
            <FileUp className="h-3.5 w-3.5" />
            本地文件映射（.apkg / CSV / TSV）
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("ai");
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === "ai"
                ? "bg-accent text-white shadow-xs"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI 词汇工坊（生词 / 段落补全）
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
              {error}
            </div>
          )}

          {tab === "online" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["all", "全部语种"],
                      ["en", "英语词书"],
                      ["ja", "日语 JLPT"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setOnlineLangFilter(id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                        onlineLangFilter === id
                          ? "border-accent bg-accent/15 text-accent"
                          : "border-border text-ink-muted hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <input
                    type="checkbox"
                    checked={downloadIntoCurrent}
                    onChange={(e) => setDownloadIntoCurrent(e.target.checked)}
                    className="rounded border-border accent-accent"
                  />
                  导入到当前词书（取消则自动新建独立词书）
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {onlineBooks
                  .filter(
                    (b) => onlineLangFilter === "all" || b.targetLang === onlineLangFilter,
                  )
                  .map((book) => {
                    const isBusy = downloadingId === book.id;
                    return (
                      <div
                        key={book.id}
                        className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-surface-1/70 p-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ink">{book.name}</span>
                            <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-ink-muted">
                              {book.wordCount} 词
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-ink-muted">{book.description}</p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] text-ink-muted">{book.license}</span>
                          <button
                            type="button"
                            disabled={Boolean(downloadingId)}
                            onClick={() => void handleDownloadOnline(book)}
                            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            {isBusy ? "下载中..." : "按需下载"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>

              <p className="text-[11px] text-ink-muted">
                所有词书均不随安装包分发（0 MB 安装包增量），点击后实时从开源 CDN（jsDelivr / GitHub）拉取并导入本地 SQLite。
              </p>
            </div>
          ) : tab === "file" ? (
            <>
              <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-surface-1/50 px-4 py-6 text-center transition hover:border-accent/60 hover:bg-surface-1">
                <Upload className="h-6 w-6 text-accent" />
                <div className="text-sm font-medium text-ink">
                  {fileName ? `已选择：${fileName}` : "点击选择 .apkg / .csv / .tsv 词书文件"}
                </div>
                <div className="text-xs text-ink-muted">
                  Anki .apkg 将自动读取真实字段名，并提取 [sound:...] 原声音频到本地缓存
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                    <span>
                      共检测到 <strong className="text-ink">{totalCount}</strong> 条词条，
                      {activeHeaders.length} 个字段
                    </span>
                    {fileKind === "apkg" && apkgPreview?.hasMedia && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-300">
                        <Volume2 className="h-3 w-3" />
                        检测到内嵌媒体音频，导入时将自动提取
                      </span>
                    )}
                  </div>

                  {/* Field mapping grid */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {renderColSelect(
                      "单词 / 词头",
                      mapping.wordCol,
                      (v) => setMapping((m) => ({ ...m, wordCol: v ?? 0 })),
                      true,
                    )}
                    {renderColSelect(
                      "核心释义",
                      mapping.meaningCol,
                      (v) => setMapping((m) => ({ ...m, meaningCol: v ?? 0 })),
                      true,
                    )}
                    {renderColSelect("假名 / 读音", mapping.readingCol, (v) =>
                      setMapping((m) => ({ ...m, readingCol: v })),
                    )}
                    {renderColSelect("音标 / 声调", mapping.phoneticCol, (v) =>
                      setMapping((m) => ({ ...m, phoneticCol: v })),
                    )}
                    {renderColSelect("词性 (POS)", mapping.posCol, (v) =>
                      setMapping((m) => ({ ...m, posCol: v })),
                    )}
                    {renderColSelect("目标语例句", mapping.exampleCol, (v) =>
                      setMapping((m) => ({ ...m, exampleCol: v })),
                    )}
                    {renderColSelect("例句译文", mapping.exampleTranslationCol, (v) =>
                      setMapping((m) => ({ ...m, exampleTranslationCol: v })),
                    )}
                    {renderColSelect("易混辨析 / 助记", mapping.confusablesCol, (v) =>
                      setMapping((m) => ({ ...m, confusablesCol: v })),
                    )}
                  </div>

                  {/* Sample preview table */}
                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-1 text-ink-muted">
                        <tr>
                          {activeHeaders.map((h, i) => (
                            <th key={`${i}-${h}`} className="border-b border-border px-2.5 py-1.5 font-medium">
                              #{i + 1} {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sampleRows.map((row, rIdx) => (
                          <tr key={rIdx} className="border-b border-border/60 last:border-b-0">
                            {activeHeaders.map((_, cIdx) => (
                              <td
                                key={cIdx}
                                className="max-w-[180px] truncate px-2.5 py-1.5 text-ink"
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
                <button
                  type="button"
                  onClick={() => setAiInputMode("wordlist")}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    aiInputMode === "wordlist"
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border text-ink-muted hover:text-ink"
                  }`}
                >
                  生词列表模式（每行一个词）
                </button>
                <button
                  type="button"
                  onClick={() => setAiInputMode("passage")}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    aiInputMode === "passage"
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border text-ink-muted hover:text-ink"
                  }`}
                >
                  文章 / 游戏台词提取模式
                </button>
              </div>

              <textarea
                rows={6}
                value={aiRawText}
                onChange={(e) => setAiRawText(e.target.value)}
                placeholder={
                  aiInputMode === "wordlist"
                    ? "粘贴生词，每行一个，例如：\nubiquitous\nephemeral\nmitigate\n曖昧"
                    : "粘贴外文段落、新闻或游戏台词，AI 将自动提取 8~20 个核心生词并补全音标、假名、词性、释义与例句..."
                }
                className="w-full rounded-xl border border-border bg-surface-1 p-3 text-xs text-ink outline-none focus:border-accent"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || !aiRawText.trim()}
                  onClick={() => void handleAiGenerate()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  AI 生成结构化词卡
                </button>
              </div>

              {aiGenerated.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-ink">
                    已生成 {aiGenerated.length} 张预览词卡：
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {aiGenerated.map((item, idx) => (
                      <div
                        key={`${idx}-${item.word}`}
                        className="rounded-xl border border-border bg-surface-1/70 p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm text-ink">{item.word}</strong>
                          {item.reading && <span className="text-accent">{item.reading}</span>}
                          {item.phonetic && (
                            <span className="font-mono text-ink-muted">{item.phonetic}</span>
                          )}
                          {item.pos && (
                            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-muted">
                              {item.pos}
                            </span>
                          )}
                          <span className="font-medium text-ink">{item.meaning}</span>
                        </div>
                        {item.example && (
                          <div className="mt-1 text-[11px] text-ink-muted">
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
        <div className="flex items-center justify-end gap-2 border-t border-border bg-surface-1/60 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-border px-4 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-2 hover:text-ink"
          >
            关闭
          </button>
          {tab === "online" ? null : tab === "file" ? (
            <button
              type="button"
              disabled={busy || !fileKind}
              onClick={() => void handleConfirmFileImport()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认导入词书
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || aiGenerated.length === 0}
              onClick={() => void handleConfirmAiImport()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              写入词书（{aiGenerated.length} 词）
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

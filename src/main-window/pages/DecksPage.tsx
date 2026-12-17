import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  CalendarClock,
  Download,
  FileUp,
  Flame,
  GraduationCap,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { HelpTip } from "../../shared/components/HelpTip";
import { RichText } from "../../shared/components/RichText";
import {
  computeCardFilterCounts,
  isRomanMultiTrapCard,
  type CardTypeFilter,
} from "../../shared/utils/cardFilters";
import { PaginationBar, usePagination } from "../../shared/components/PaginationBar";
import { VocabDeckPanel } from "../components/VocabDeckPanel";
import { VocabImportModal } from "../components/VocabImportModal";
import { DEFAULT_VOCAB_DECK_CONFIG } from "../../shared/vocab/vocabMeta";
import {
  exportDeckToAnkiTsv,
  exportDeckToCsv,
  exportDeckToJson,
  exportDeckToMarkdown,
  triggerTextDownload,
  type DeckExportFormat,
} from "../../shared/exporters/deckExporter";
import {
  hasCurriculumMarkup,
  parseImportedCurriculum,
  parseImportedDeck,
  type ImportFormat,
} from "../../shared/importers/deckImporter";
import {
  ensureCourseLearnDeck,
  importCurriculumTree,
  retrofitDeckIntoCurriculum,
  setDeckLearningMode,
} from "../../shared/ipc/curriculum";
import {
  createDeck,
  createVocabDeck,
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

function matchesDeckOrCourse(doc: DocumentRecord, deck?: DeckRecord): boolean {
  if (!deck) return false;
  return doc.deckId === deck.id || (deck.courseId ? doc.courseId === deck.courseId : false);
}

interface DecksPageProps {
  decks: DeckRecord[];
  cards: CardRecord[];
  selectedDeckId: string;
  onSelectDeck: (deckId: string) => void;
  onRefresh: () => Promise<void>;
  onOpenLearn?: (deckId: string) => void;
}

export function DecksPage({
  decks,
  cards,
  selectedDeckId,
  onSelectDeck,
  onRefresh,
  onOpenLearn,
}: DecksPageProps) {
  const { t, i18n } = useTranslation();
  const isEnUi = i18n.language.toLowerCase().startsWith("en");
  const [deckTypeFilter, setDeckTypeFilter] = useState<"all" | "curriculum" | "review" | "vocab">("all");
  const [showOnlineWordbookStore, setShowOnlineWordbookStore] = useState(false);
  const [deckSearch, setDeckSearch] = useState("");
  const [search, setSearch] = useState("");
  const [cardTypeFilter, setCardTypeFilter] = useState<CardTypeFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [cardStatusFilter, setCardStatusFilter] = useState<
    | "all"
    | "unreviewed"
    | "reviewed"
    | "due"
    | "lapsed"
    | "mcq"
    | "cloze"
    | "flagged"
    | "suspended"
    | "locked"
    | "retired"
  >("all");
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);
  const [newDeckName, setNewDeckName] = useState("");
  const [newDeckKind, setNewDeckKind] = useState<"review" | "vocab">("review");
  const [newVocabLang, setNewVocabLang] = useState("en");
  const [showNewDeckBar, setShowNewDeckBar] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showImporter, setShowImporter] = useState(false);
  const [confirmResetDeck, setConfirmResetDeck] = useState(false);
  const [confirmDeleteDeck, setConfirmDeleteDeck] = useState(false);
  const [renamingDeck, setRenamingDeck] = useState(false);
  const [renameDeckName, setRenameDeckName] = useState("");
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const deckMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!deckMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (deckMenuRef.current && !deckMenuRef.current.contains(e.target as Node)) {
        setDeckMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDeckMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [deckMenuOpen]);

  // Editor state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [cardType, setCardType] = useState<CardType>("cloze");
  const [question, setQuestion] = useState("");
  const [clozeAnswer, setClozeAnswer] = useState("");
  const [options, setOptions] = useState<[string, string, string, string]>(["", "", "", ""]);
  const [correctOptionIndex, setCorrectOptionIndex] = useState(0);
  const [explanation, setExplanation] = useState("");
  const [sourceTitle, setSourceTitle] = useState(() => t("decks.defaultLectureNotes"));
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

  const reviewDecks = useMemo(() => decks.filter((d) => d.deckKind !== "learn"), [decks]);

  useEffect(() => {
    void listDocuments().then(setDocuments);
  }, [showImporter]);

  const activeDeck = useMemo(() => {
    const direct = reviewDecks.find((d) => d.id === selectedDeckId);
    if (direct) return direct;
    const selectedAny = decks.find((d) => d.id === selectedDeckId);
    if (selectedAny?.courseId) {
      const sibling = reviewDecks.find((d) => d.courseId === selectedAny.courseId);
      if (sibling) return sibling;
    }
    return reviewDecks[0];
  }, [reviewDecks, decks, selectedDeckId]);
  const activeDeckId = activeDeck?.id ?? "starter_deck";

  const siblingLearnDeck = useMemo(
    () =>
      activeDeck
        ? decks.find(
            (d) => d.courseId && d.courseId === activeDeck.courseId && d.deckKind === "learn",
          ) ?? null
        : null,
    [decks, activeDeck],
  );

  useEffect(() => {
    if (
      (!importExistingDeckId || !reviewDecks.some((d) => d.id === importExistingDeckId)) &&
      reviewDecks.length > 0
    ) {
      setImportExistingDeckId(activeDeck?.id || reviewDecks[0].id);
    }
  }, [reviewDecks, activeDeck, importExistingDeckId]);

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
    let locked = 0;
    let retired = 0;
    for (const c of activeDeckCards) {
      if (c.reps === 0) unreviewed++;
      else reviewed++;
      if (!c.suspended && new Date(c.dueAt).getTime() <= nowMs) due++;
      if (c.lapses > 0) lapsed++;
      if (c.cardType === "mcq") mcq++;
      if (c.cardType === "cloze") cloze++;
      if (c.flaggedForReview) flagged++;
      if (c.suspended) suspended++;
      if (c.curriculumLocked) locked++;
      if (c.curriculumRetired) retired++;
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
      locked,
      retired,
    };
  }, [activeDeckCards]);

  const filteredDecks = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    return reviewDecks.filter((deck) => {
      const isCurriculum =
        deck.learningMode === "curriculum" || (deck.lessonCount ?? 0) > 0;
      const isVocab = deck.learningMode === "vocab";
      if (deckTypeFilter === "vocab" && !isVocab) return false;
      if (deckTypeFilter === "curriculum" && !isCurriculum) return false;
      if (deckTypeFilter === "review" && (isCurriculum || isVocab)) return false;
      if (!q) return true;
      return (
        deck.name.toLowerCase().includes(q) ||
        (deck.description || "").toLowerCase().includes(q)
      );
    });
  }, [reviewDecks, deckTypeFilter, deckSearch]);

  const facetCounts = useMemo(
    () => computeCardFilterCounts(activeDeckCards),
    [activeDeckCards],
  );

  const effectiveSourceFilter = useMemo(() => {
    if (sourceFilter === "all") return "all";
    return facetCounts.sources.some((s) => s.name === sourceFilter) ? sourceFilter : "all";
  }, [sourceFilter, facetCounts.sources]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    return activeDeckCards.filter((c) => {
      if (cardTypeFilter === "mcq" && c.cardType !== "mcq") return false;
      if (cardTypeFilter === "cloze" && c.cardType !== "cloze") return false;
      if (cardTypeFilter === "roman_mcq" && !isRomanMultiTrapCard(c)) return false;
      if (effectiveSourceFilter !== "all" && (c.sourceTitle || "").trim() !== effectiveSourceFilter)
        return false;
      if (cardStatusFilter === "unreviewed" && c.reps > 0) return false;
      if (cardStatusFilter === "reviewed" && c.reps === 0) return false;
      if (cardStatusFilter === "due" && (c.suspended || new Date(c.dueAt).getTime() > nowMs))
        return false;
      if (cardStatusFilter === "lapsed" && c.lapses <= 0) return false;
      if (cardStatusFilter === "mcq" && c.cardType !== "mcq") return false;
      if (cardStatusFilter === "cloze" && c.cardType !== "cloze") return false;
      if (cardStatusFilter === "flagged" && !c.flaggedForReview) return false;
      if (cardStatusFilter === "suspended" && !c.suspended) return false;
      if (cardStatusFilter === "locked" && !c.curriculumLocked) return false;
      if (cardStatusFilter === "retired" && !c.curriculumRetired) return false;
      if (!q) return true;
      return (
        c.question.toLowerCase().includes(q) ||
        c.explanation.toLowerCase().includes(q) ||
        c.sourceTitle.toLowerCase().includes(q)
      );
    });
  }, [activeDeckCards, search, cardStatusFilter, cardTypeFilter, effectiveSourceFilter]);

  const paginatedCards = usePagination(filteredCards, 12);
  const { setPage: setCardPage } = paginatedCards;
  useEffect(() => {
    setCardPage(1);
  }, [activeDeckId, search, cardStatusFilter, cardTypeFilter, effectiveSourceFilter, setCardPage]);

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

  const importerTargetDeck = useMemo(
    () =>
      importTargetMode === "existing"
        ? reviewDecks.find((d) => d.id === (importExistingDeckId || activeDeckId)) ?? activeDeck
        : activeDeck,
    [importTargetMode, reviewDecks, importExistingDeckId, activeDeckId, activeDeck],
  );

  const importerDocuments = useMemo(() => {
    if (!importerTargetDeck) return documents;
    const matching: DocumentRecord[] = [];
    const others: DocumentRecord[] = [];
    for (const doc of documents) {
      if (matchesDeckOrCourse(doc, importerTargetDeck)) {
        matching.push(doc);
      } else {
        others.push(doc);
      }
    }
    return [...matching, ...others];
  }, [documents, importerTargetDeck]);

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
        ? t("decksPage.promptBindingMulti", {
            list: docNames.map((n) => `- ${n}`).join("\n"),
            first: docNames[0],
          })
        : docNames.length === 1
          ? t("decksPage.promptBindingSingle", { first: docNames[0] })
          : t("decksPage.promptBindingNone");

    const prompt = t("decksPage.promptBody", { bindingRule });

    void navigator.clipboard?.writeText(prompt).then(() => {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    });
  };

  const isCurriculumImport = useMemo(
    () => importFormat !== "csv_tsv" && hasCurriculumMarkup(importText),
    [importFormat, importText],
  );

  const parsedCurriculumPreview = useMemo(() => {
    if (!isCurriculumImport) return null;
    return parseImportedCurriculum(
      importText,
      activeDeckId,
      importSource || "Curriculum",
      linkedDocs,
    );
  }, [isCurriculumImport, importText, activeDeckId, importSource, linkedDocs]);

  const curriculumPreviewStepCount = useMemo(() => {
    if (!parsedCurriculumPreview) return 0;
    let count = 0;
    for (const mod of parsedCurriculumPreview.modules) {
      for (const les of mod.lessons) {
        count += les.steps.length;
      }
    }
    return count;
  }, [parsedCurriculumPreview]);

  const parsedPreview = useMemo(
    () =>
      isCurriculumImport
        ? []
        : parseImportedDeck(
            importText,
            activeDeckId,
            importFormat,
            linkedDocs[0] ? linkedDocs[0].filename : importSource,
            linkedDocs.map((d) => ({ id: d.id, filename: d.filename })),
          ),
    [isCurriculumImport, importText, activeDeckId, importFormat, importSource, linkedDocs],
  );

  const effectiveImportCount = isCurriculumImport
    ? curriculumPreviewStepCount
    : parsedPreview.length;

  const matchedCountByDocId = useMemo(() => {
    const counts = new Map<string, number>();
    if (parsedCurriculumPreview) {
      for (const mod of parsedCurriculumPreview.modules) {
        for (const les of mod.lessons) {
          for (const step of les.steps) {
            const docId = step.documentId ?? step.card?.documentId;
            if (docId) {
              counts.set(docId, (counts.get(docId) ?? 0) + 1);
            }
          }
        }
      }
      return counts;
    }
    for (const card of parsedPreview) {
      if (card.documentId) {
        counts.set(card.documentId, (counts.get(card.documentId) ?? 0) + 1);
      }
    }
    return counts;
  }, [parsedPreview, parsedCurriculumPreview]);

  const handleCreateDeck = async () => {
    const name = newDeckName.trim();
    if (!name) return;
    const created =
      newDeckKind === "vocab"
        ? await createVocabDeck({
            name,
            vocabConfigJson: JSON.stringify({
              ...DEFAULT_VOCAB_DECK_CONFIG,
              targetLang: newVocabLang,
            }),
          })
        : await createDeck({ name });
    setNewDeckName("");
    setNewDeckKind("review");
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
    setSourceTitle(t("decks.defaultLectureNotes"));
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
            importNewDeckName.trim() ||
            file.name.replace(/\.apkg$/i, "").trim() ||
            t("decks.defaultAnkiDeck");
          const created = await createDeck({ name: deckName, description: `Anki .apkg: ${file.name}` });
          targetId = created.id;
          onSelectDeck(created.id);
        }
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error(t("decks.apkgReadFailed")));
          reader.readAsDataURL(file);
        });
        const res = await importApkgDeck(targetId, file.name, b64);
        totalImported += res.importedCount;
      }
      setResetNotice(t("decksPage.importedApkgNotice", { count: totalImported }));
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
        setUploadingSourceMsg(t("decksPage.cachingCourseware", { prefix, name: file.name }));
        const parsed = await parseCoursewareFile(file, (cur, total) => {
          setUploadingSourceMsg(
            t("decksPage.cachingCoursewareProgress", { prefix, name: file.name, cur, total }),
          );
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
          ? t("decksPage.cachedCoursewareSingle", { name: files[0].name })
          : t("decksPage.cachedCoursewareMultiple", { count: newlyCreatedIds.length }),
      );
      window.setTimeout(() => setResetNotice(null), 4000);
    } catch (err) {
      setResetNotice(
        t("decksPage.coursewareParseFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setUploadingSourceMsg(null);
      e.target.value = "";
    }
  };

  const handleConfirmImport = async () => {
    if (effectiveImportCount === 0) return;
    let targetId = importExistingDeckId || activeDeckId;
    let targetDeckObj = reviewDecks.find((d) => d.id === targetId);
    if (importTargetMode === "new") {
      const name =
        importNewDeckName.trim() ||
        (linkedDocs[0] ? linkedDocs[0].filename.replace(/\.(pdf|pptx)$/i, "") : "") ||
        importSource.replace(/\.(md|csv|tsv|txt)$/i, "") ||
        t("decksPage.defaultImportedDeckName");
      const created = await createDeck({ name });
      targetId = created.id;
      targetDeckObj = created;
    }

    // Ensure any linked PDF/PPTX courseware uploaded during New Deck import is moved to targetId
    for (const doc of linkedDocs) {
      if (!matchesDeckOrCourse(doc, targetDeckObj)) {
        await reassignDocumentDeck(doc.id, targetId);
      }
    }

    let count = 0;
    if (isCurriculumImport) {
      const learnDeck = await ensureCourseLearnDeck(targetId);
      const tree = parseImportedCurriculum(
        importText,
        learnDeck.id,
        importSource || "Curriculum",
        linkedDocs,
      );
      const overview = await importCurriculumTree(learnDeck.id, tree);
      count = overview.totalCurriculumCards || curriculumPreviewStepCount;
    } else {
      const cardsForTarget = parsedPreview.map((c) => ({ ...c, deckId: targetId }));
      count = await importCardsBatch(cardsForTarget);
    }
    setImportText("");
    setImportNewDeckName("");
    setShowImporter(false);
    await onRefresh();
    onSelectDeck(targetId);
    setResetNotice(t("decksPage.importSuccess", { count }));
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
    setResetNotice(t("decksPage.resetNotice", { name: activeDeck.name, count: affected }));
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
    setResetNotice(t("decksPage.renameNotice", { name: trimmed }));
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const handleDeleteActiveDeck = async () => {
    if (!activeDeck) return;
    const deletedName = activeDeck.name;
    const nextDeck = reviewDecks.find((d) => d.id !== activeDeck.id);
    await deleteDeck(activeDeck.id);
    setConfirmDeleteDeck(false);
    await onRefresh();
    onSelectDeck(nextDeck ? nextDeck.id : "");
    setResetNotice(t("decksPage.deleteNotice", { name: deletedName }));
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  return (
    <div className="mx-auto max-w-[1160px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("decks.title")}
          </h1>
          <p className="mt-0.5 text-xs" style={{ color: "var(--ps-text-muted)" }}>
            {activeDeck?.description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOnlineWordbookStore(true)}
            className="ps-btn-secondary flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{isEnUi ? "Online Wordbooks" : "在线词书库"}</span>
          </button>
          <button
            data-tour="decks-import"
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
          <HelpTip title={t("helpTip.decksImportTitle")} placement="bottom">
            {t("helpTip.decksImportBody")}
          </HelpTip>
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
                {t("decksPage.deckNameLabel")}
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
                className="h-9 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[var(--ps-accent)] focus-visible:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewDeckKind("review")}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  newDeckKind === "review"
                    ? "border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]"
                    : "border-zinc-800 text-zinc-400"
                }`}
              >
                普通复习卡组
              </button>
              <button
                type="button"
                onClick={() => setNewDeckKind("vocab")}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  newDeckKind === "vocab"
                    ? "border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]"
                    : "border-zinc-800 text-zinc-400"
                }`}
              >
                背单词词书 (Vocab)
              </button>
              {newDeckKind === "vocab" && (
                <select
                  value={newVocabLang}
                  onChange={(e) => setNewVocabLang(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                >
                  <option value="en">英语 (EN)</option>
                  <option value="ja">日语 (JA)</option>
                  <option value="ko">韩语 (KO)</option>
                  <option value="de">德语 (DE)</option>
                  <option value="fr">法语 (FR)</option>
                  <option value="es">西语 (ES)</option>
                  <option value="ru">俄语 (RU)</option>
                </select>
              )}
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

      {/* Deck Tabs + Search */}
      <div data-tour="decks-strip" className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {reviewDecks.length > 0 && (
            <div className="flex items-center gap-1 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-0.5">
              {(
                [
                  ["all", t("decks.filterAllTypes")],
                  ["curriculum", t("decks.filterCurriculumTypes")],
                  ["review", t("decks.filterReviewTypes")],
                  ["vocab", isEnUi ? "Wordbooks" : "词书"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDeckTypeFilter(key)}
                  className="rounded-md px-2.5 py-1 text-xs transition-colors"
                  style={
                    deckTypeFilter === key
                      ? {
                          backgroundColor: "var(--ps-raised)",
                          color: "var(--ps-text)",
                          fontWeight: 500,
                        }
                      : {
                          color: "var(--ps-text-muted)",
                        }
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {reviewDecks.length > 5 && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5"
                strokeWidth={1.5}
                style={{ color: "var(--ps-text-muted)" }}
              />
              <input
                value={deckSearch}
                onChange={(e) => setDeckSearch(e.target.value)}
                placeholder={t("decks.searchDecksPlaceholder")}
                className="h-9 w-48 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] pr-3 pl-8 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
              />
            </div>
          )}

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
              className="h-9 w-56 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] pr-3 pl-8 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
            />
          </div>
        </div>

        {reviewDecks.length > 0 && (
          <div className="flex max-h-28 flex-wrap items-center gap-2 overflow-y-auto pr-1">
            {filteredDecks.map((deck) => (
              <button
                key={deck.id}
                onClick={() => {
                  onSelectDeck(deck.id);
                  setConfirmResetDeck(false);
                  setConfirmDeleteDeck(false);
                  setRenamingDeck(false);
                  setDeckMenuOpen(false);
                }}
                onDoubleClick={() => {
                  onSelectDeck(deck.id);
                  startRenameDeck(deck);
                }}
                title={t("decksPage.doubleClickRenameHint")}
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
          </div>
        )}
      </div>

      {/* Selected Deck Header & Filter Rail */}
      {activeDeck && (
        <div className="ps-surface-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-semibold tracking-tight text-[var(--ps-text)]">
                  {activeDeck.name}
                </h2>
                <span className="inline-flex items-center rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-text-secondary)]">
                  {t("decksPage.reviewDeckBadge")}
                </span>
                {(activeDeck.learningMode === "curriculum" || (activeDeck.lessonCount ?? 0) > 0) && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ps-accent)] tabular-nums">
                    <GraduationCap className="h-3 w-3" strokeWidth={1.5} />
                    <span>{t("decks.curriculumProgressBadge")}</span>
                    <span>
                      {activeDeck.completedLessonCount ?? 0}/{activeDeck.lessonCount ?? 0}
                    </span>
                  </span>
                )}
              </div>
              <div className="font-mono text-xs tabular-nums text-[var(--ps-text-secondary)]">
                {t("decksPage.deckProgressStats", {
                  mastered: activeDeck.masteredCount,
                  total: activeDeck.cardCount,
                  pct: deckMasteryPct,
                  due: activeDeck.dueCount,
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!confirmResetDeck && !confirmDeleteDeck && !renamingDeck && (
                <>
                  {siblingLearnDeck && onOpenLearn ? (
                    <button
                      type="button"
                      onClick={() => onOpenLearn(siblingLearnDeck.id)}
                      className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
                    >
                      <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" strokeWidth={1.5} />
                      <span>{t("decksPage.goToCourseLearn")}</span>
                    </button>
                  ) : (
                    (activeDeck.learningMode === "curriculum" ||
                      (activeDeck.lessonCount ?? 0) > 0) && (
                      <button
                        type="button"
                        onClick={() => onOpenLearn?.(activeDeck.id)}
                        className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
                      >
                        <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" strokeWidth={1.5} />
                        <span>{t("decks.openLearnPage")}</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={openNewCard}
                    className="ps-btn-primary flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{t("decks.addCard")}</span>
                  </button>

                  <div ref={deckMenuRef} className="relative">
                    <button
                      type="button"
                      aria-label={t("decksPage.moreActions")}
                      aria-expanded={deckMenuOpen}
                      onClick={() => setDeckMenuOpen((v) => !v)}
                      className="ps-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg"
                      style={{ color: "var(--ps-text-secondary)" }}
                    >
                      <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                    </button>

                    {deckMenuOpen && (
                      <div
                        role="menu"
                        className="absolute top-full right-0 z-30 mt-1.5 w-56 rounded-xl border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] p-1.5 shadow-2xl"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDeckMenuOpen(false);
                            startRenameDeck();
                          }}
                          className="ps-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ps-text)]"
                        >
                          <Pencil className="h-3.5 w-3.5 text-[var(--ps-text-secondary)]" strokeWidth={1.5} />
                          <span>{t("decksPage.rename")}</span>
                        </button>

                        {activeDeck.learningMode !== "curriculum" ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDeckMenuOpen(false);
                              void retrofitDeckIntoCurriculum(activeDeck.id, 4).then(onRefresh);
                            }}
                            className="ps-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ps-text)]"
                          >
                            <GraduationCap className="h-3.5 w-3.5 text-[var(--ps-accent)]" strokeWidth={1.5} />
                            <span>{t("decks.switchToCurriculum")}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDeckMenuOpen(false);
                              void setDeckLearningMode(activeDeck.id, "review", true).then(onRefresh);
                            }}
                            className="ps-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ps-text)]"
                          >
                            <Unlock className="h-3.5 w-3.5 text-[var(--ps-text-secondary)]" strokeWidth={1.5} />
                            <span>{t("decks.unlockAllToReview")}</span>
                          </button>
                        )}

                        <div className="my-1 border-t border-[var(--ps-hairline)]" />

                        <div className="px-2.5 py-1 text-[10px] font-medium tracking-wider text-[var(--ps-text-muted)] uppercase">
                          {t("decksPage.exportSectionTitle")}
                        </div>
                        {(
                          [
                            ["markdown", t("decksPage.exportMarkdown")],
                            ["anki_tsv", t("decksPage.exportAnkiTsv")],
                            ["csv", t("decksPage.exportCsv")],
                            ["json", t("decksPage.exportJson")],
                          ] as [DeckExportFormat, string][]
                        ).map(([fmt, label]) => (
                          <button
                            key={fmt}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDeckMenuOpen(false);
                              handleExportDeck(fmt);
                            }}
                            className="ps-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                          >
                            <Download className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" strokeWidth={1.5} />
                            <span>{label}</span>
                          </button>
                        ))}

                        <div className="my-1 border-t border-[var(--ps-hairline)]" />

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDeckMenuOpen(false);
                            setConfirmResetDeck(true);
                          }}
                          className="ps-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" strokeWidth={1.5} />
                          <span>{t("decksPage.resetProgress")}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDeckMenuOpen(false);
                            setConfirmDeleteDeck(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ps-negative)] transition-colors hover:bg-[var(--ps-negative-soft)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>{t("decksPage.deleteDeck")}</span>
                        </button>
                      </div>
                    )}
                  </div>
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
                    placeholder={t("decksPage.renamePlaceholder")}
                    className="h-8 w-52 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                  />
                  <button
                    disabled={!renameDeckName.trim()}
                    onClick={() => void handleRenameActiveDeck()}
                    className="ps-btn-primary h-8 rounded-lg px-2.5 text-xs font-medium disabled:opacity-40"
                  >
                    {t("decksPage.save")}
                  </button>
                  <button
                    onClick={() => setRenamingDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    {t("decksPage.cancel")}
                  </button>
                </div>
              )}
              {confirmResetDeck && (
                <div className="flex items-center gap-2">
                  <span className="text-xs" style={{ color: "var(--ps-negative)" }}>
                    {t("decksPage.confirmResetPrompt")}
                  </span>
                  <button
                    onClick={() => void handleResetActiveDeck()}
                    className="h-8 rounded-lg px-2.5 text-xs font-medium text-white"
                    style={{ backgroundColor: "var(--ps-negative)" }}
                  >
                    {t("decksPage.confirmResetBtn")}
                  </button>
                  <button
                    onClick={() => setConfirmResetDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    {t("decksPage.cancel")}
                  </button>
                </div>
              )}
              {confirmDeleteDeck && (
                <div className="flex items-center gap-2">
                  <span className="text-xs" style={{ color: "var(--ps-negative)" }}>
                    {t("decksPage.confirmDeleteDeckPrompt", { name: activeDeck.name })}
                  </span>
                  <button
                    onClick={() => void handleDeleteActiveDeck()}
                    className="h-8 rounded-lg px-2.5 text-xs font-medium text-white"
                    style={{ backgroundColor: "var(--ps-negative)" }}
                  >
                    {t("decksPage.confirmDeleteDeckBtn")}
                  </button>
                  <button
                    onClick={() => setConfirmDeleteDeck(false)}
                    className="ps-btn-secondary h-8 rounded-lg px-2 text-xs"
                  >
                    {t("decksPage.cancel")}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="h-1 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--ps-raised)" }}>
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${deckMasteryPct}%`,
                backgroundColor: deckMasteryPct === 100 ? "var(--ps-positive)" : "var(--ps-accent)",
              }}
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--ps-hairline)]">
            {(
              [
                ["all", t("decksPage.filterAll")],
                ["unreviewed", t("decksPage.filterUnreviewed")],
                ["reviewed", t("decksPage.filterReviewed")],
                ["due", t("decksPage.filterDue")],
                ["lapsed", t("decksPage.filterLapsed")],
                ["mcq", t("decksPage.filterMcq")],
                ["cloze", t("decksPage.filterCloze")],
                ["flagged", t("decksPage.filterFlagged")],
                ["suspended", t("decksPage.filterSuspended")],
                ["locked", t("decks.filterLocked")],
                ["retired", t("decks.filterRetired")],
              ] as const
            ).map(([key, label]) => {
              const isActive = cardStatusFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCardStatusFilter(key)}
                  className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs transition-colors ${
                    isActive
                      ? "border-[var(--ps-accent)] font-medium text-[var(--ps-text)]"
                      : "border-transparent text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className="font-mono text-[11px] tabular-nums"
                    style={{
                      color: isActive ? "var(--ps-accent)" : "var(--ps-text-muted)",
                    }}
                  >
                    {filterCounts[key]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <select
              value={cardTypeFilter}
              onChange={(e) => setCardTypeFilter(e.target.value as CardTypeFilter)}
              className="h-7 rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
            >
              <option value="all">
                {i18n.language.toLowerCase().startsWith("en")
                  ? `All Card Types (${facetCounts.all})`
                  : `全部题型 (${facetCounts.all})`}
              </option>
              <option value="mcq">
                {i18n.language.toLowerCase().startsWith("en")
                  ? `MCQ (${facetCounts.mcq})`
                  : `选择题 MCQ (${facetCounts.mcq})`}
              </option>
              <option value="cloze">
                {i18n.language.toLowerCase().startsWith("en")
                  ? `Cloze (${facetCounts.cloze})`
                  : `填空卡 Cloze (${facetCounts.cloze})`}
              </option>
              <option value="roman_mcq">
                {i18n.language.toLowerCase().startsWith("en")
                  ? `I/II/III/IV Trap (${facetCounts.romanMcq})`
                  : `I/II/III/IV 排雷 (${facetCounts.romanMcq})`}
              </option>
            </select>

            {facetCounts.sources.length > 1 && (
              <select
                value={effectiveSourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="h-7 max-w-[220px] rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
              >
                <option value="all">
                  {i18n.language.toLowerCase().startsWith("en")
                    ? `All Sources (${facetCounts.sources.length})`
                    : `全部课件 (${facetCounts.sources.length})`}
                </option>
                {facetCounts.sources.map((src) => (
                  <option key={src.name} value={src.name}>
                    {src.name} ({src.count})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Exam Countdown & Crunch Mode Strip */}
      {activeDeck && (
        <div data-tour="decks-crunch" className="ps-surface-card flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-center gap-3">
            <CalendarClock className="h-4 w-4 text-[var(--ps-warning)]" strokeWidth={1.5} />
            <div className="text-xs">
              <div className="flex items-center gap-1.5 font-medium text-[var(--ps-text)]">
                <span>{t("decks.crunchMode")}</span>
                <HelpTip title={t("helpTip.crunchModeTitle")} placement="top">
                  {t("helpTip.crunchModeBody")}
                </HelpTip>
                {daysLeft !== null && (
                  <span
                    className="ml-2 rounded px-1.5 py-0.5 text-[11px] tabular-nums"
                    style={{
                      backgroundColor: "var(--ps-warning-soft)",
                      color: "var(--ps-warning)",
                    }}
                  >
                    {t("decks.daysLeft", { days: daysLeft })}
                  </span>
                )}
              </div>
              <div className="text-[var(--ps-text-muted)]">{t("decks.crunchDesc")}</div>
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
              className="rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2.5 py-1 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
            />
            <button
              onClick={() =>
                void updateDeckExam(
                  activeDeck.id,
                  activeDeck.examDate,
                  !activeDeck.crunchMode,
                ).then(onRefresh)
              }
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors"
              style={
                activeDeck.crunchMode
                  ? {
                      borderColor: "var(--ps-warning)",
                      backgroundColor: "var(--ps-warning-soft)",
                      color: "var(--ps-warning)",
                    }
                  : {
                      borderColor: "var(--ps-hairline)",
                      backgroundColor: "var(--ps-raised)",
                      color: "var(--ps-text-secondary)",
                    }
              }
            >
              <Flame className="h-3.5 w-3.5" />
              <span>{activeDeck.crunchMode ? t("decks.crunchOn") : t("decks.crunchOff")}</span>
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
                  {t("decksPage.importToNewDeck")}
                </button>
                <button
                  disabled={reviewDecks.length === 0}
                  onClick={() => setImportTargetMode("existing")}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors disabled:opacity-40 ${
                    importTargetMode === "existing"
                      ? "ps-btn-primary font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t("decksPage.importToExistingDeck")}
                </button>
              </div>

              {importTargetMode === "new" ? (
                <input
                  value={importNewDeckName}
                  onChange={(e) => setImportNewDeckName(e.target.value)}
                  placeholder={t("decksPage.importNewDeckPlaceholder")}
                  className="min-w-60 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              ) : (
                <select
                  value={importExistingDeckId || activeDeckId}
                  onChange={(e) => setImportExistingDeckId(e.target.value)}
                  className="min-w-52 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                >
                  {reviewDecks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {t("decksPage.deckCardCountOption", { name: d.name, count: d.cardCount })}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="ps-btn-secondary cursor-pointer rounded-lg px-3 py-1.5 text-xs">
                {t("decks.uploadFile")}
                {t("decksPage.uploadFileMulti")}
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
                title={t("decksPage.appendClipboardTitle")}
              >
                {t("decksPage.appendClipboard")}
              </button>
              <select
                value={importFormat}
                onChange={(e) => setImportFormat(e.target.value as ImportFormat)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-[var(--ps-accent)] focus-visible:outline-none"
              >
                <option value="auto">{t("decksPage.formatAuto")}</option>
                <option value="csv_tsv">{t("decks.formatCsvTsv")}</option>
                <option value="markdown">{t("decks.formatMarkdown")}</option>
              </select>
              <label className="ps-btn-secondary cursor-pointer rounded-lg px-2.5 py-1.5 text-xs">
                {uploadingSourceMsg ? uploadingSourceMsg : t("decksPage.uploadSourceCourseware")}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.pptx,.docx,.md,.txt"
                  disabled={Boolean(uploadingSourceMsg)}
                  onChange={(e) => void handleUploadSourceCourseware(e)}
                  className="hidden"
                />
              </label>
              <span className="ml-auto font-mono text-xs tabular-nums" style={{ color: "var(--ps-positive)" }}>
                {t("decks.parsedCount", { count: effectiveImportCount })}
              </span>
            </div>

            {isCurriculumImport && (
              <div className="flex items-center gap-2 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)] px-3 py-2 text-xs text-[var(--ps-text)]">
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" strokeWidth={1.5} />
                <span>{t("decks.curriculumImportDetected")}</span>
              </div>
            )}

            {/* Multi-Document Source Linking Panel */}
            <div className="space-y-2 rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span style={{ color: "var(--ps-text-secondary)" }}>
                  {t("decksPage.linkSourcePrefix")}
                  <code className="rounded bg-zinc-800 px-1 py-0.5">{t("decksPage.linkSourceCode")}</code>
                  {t("decksPage.linkSourceSuffix")}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyExternalPrompt}
                    className="ps-btn-secondary rounded-md px-2 py-0.5 text-[11px]"
                    title={t("decksPage.copyPromptTitle")}
                  >
                    {copiedPrompt
                      ? t("decksPage.copiedPrompt")
                      : linkedDocumentIds.length > 0
                        ? t("decksPage.copyPromptWithCount", { count: linkedDocumentIds.length })
                        : t("decksPage.copyPrompt")}
                  </button>
                  {linkedDocumentIds.length > 0 && (
                    <button
                      onClick={() => setLinkedDocumentIds([])}
                      className="text-[11px] text-zinc-400 hover:text-zinc-200"
                    >
                      {t("decksPage.clearSelection")}
                    </button>
                  )}
                </div>
              </div>
              {importerDocuments.length === 0 ? (
                <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                  {t("decksPage.noCachedDocs")}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {importerDocuments.map((doc) => {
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
                        <span className="font-mono text-[10px] text-[var(--ps-text-secondary)] tabular-nums">
                          {doc.totalPages}p
                        </span>
                        {isSelected && selectedIdx === 0 && linkedDocumentIds.length > 1 && (
                          <span
                            className="rounded px-1 text-[10px]"
                            style={{
                              backgroundColor: "var(--ps-warning-soft)",
                              color: "var(--ps-warning)",
                            }}
                          >
                            {t("decksPage.defaultTag")}
                          </span>
                        )}
                        {isSelected && effectiveImportCount > 0 && (
                          <span
                            className="font-mono text-[10px] tabular-nums"
                            style={{ color: matchedCount > 0 ? "var(--ps-positive)" : "var(--ps-text-muted)" }}
                          >
                            {t("decksPage.matchedCount", { count: matchedCount })}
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
              placeholder={t("decksPage.importTextareaPlaceholder")}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-200 focus:border-[var(--ps-accent)] focus-visible:outline-none"
            />

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowImporter(false)}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
              >
                {t("decks.cancel")}
              </button>
              <button
                disabled={effectiveImportCount === 0}
                onClick={() => void handleConfirmImport()}
                className="ps-btn-primary rounded-lg px-3.5 py-1.5 text-xs font-medium tabular-nums disabled:opacity-40"
              >
                {importTargetMode === "new"
                  ? t("decksPage.confirmCreateAndImport", { count: effectiveImportCount })
                  : t("decksPage.confirmAppendImport", { count: effectiveImportCount })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Card Editor Panel */}
      {showEditor && (
        <div className="ps-surface-card space-y-3 border-[var(--ps-hairline-strong)] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCardType("cloze")}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  cardType === "cloze"
                    ? "ps-btn-primary font-medium"
                    : "border border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                }`}
              >
                {t("decks.cloze")}
              </button>
              <button
                onClick={() => setCardType("mcq")}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  cardType === "mcq"
                    ? "ps-btn-primary font-medium"
                    : "border border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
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
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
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
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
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
                        placeholder={t("decksPage.optionPlaceholder", { num: idx + 1 })}
                        className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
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
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <input
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder={t("decksPage.sourcePdfPlaceholder")}
                  className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
                <input
                  type="number"
                  min={1}
                  value={pageNumber}
                  onChange={(e) => setPageNumber(Number(e.target.value) || 1)}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 tabular-nums focus:border-[var(--ps-accent)] focus-visible:outline-none"
                />
              </div>
            </div>

            {/* Live KaTeX Preview */}
            <div className="flex flex-col justify-between rounded-lg border border-zinc-800 bg-zinc-950/80 p-3">
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[var(--ps-accent)]">
                  {t("decks.livePreview")}
                </div>
                <div className="text-xs leading-relaxed text-zinc-100">
                  <RichText text={question || t("decksPage.previewPlaceholder")} revealCloze={false} />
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
                  className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
                >
                  {t("decks.cancel")}
                </button>
                <button
                  onClick={() => void handleSaveCard()}
                  className="ps-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  {t("decks.saveCard")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card List */}
      <div data-tour="decks-card-list">
      {activeDeck?.learningMode === "vocab" ? (
        <VocabDeckPanel
          deck={activeDeck}
          cards={cards.filter((c) => c.deckId === activeDeck.id)}
          themeVariant="editorial"
          onRefresh={onRefresh}
        />
      ) : reviewDecks.length === 0 ? (
        <div className="ps-surface-card border-dashed p-8 text-center text-xs text-[var(--ps-text-muted)]">
          {t("decksPage.noDecksHint")}
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="ps-surface-card border-dashed p-8 text-center text-xs text-[var(--ps-text-muted)]">
          {t("decks.noCards")}
        </div>
      ) : (
        <div className="space-y-3">
          {paginatedCards.pageItems.map((card) => (
            <div
              key={card.id}
              className="ps-surface-card p-4 transition-colors hover:border-[var(--ps-hairline-strong)]"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ps-text-secondary)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[var(--ps-text-secondary)]">
                    {card.cardType === "mcq"
                      ? t("decksPage.typeMcq")
                      : t("decksPage.typeCloze")}
                  </span>
                  {card.cognitiveTier && (card.lessonId || card.cognitiveTier !== "C3") && (
                    <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-secondary)]">
                      [{card.cognitiveTier}]
                    </span>
                  )}
                  {card.curriculumLocked && (
                    <span className="rounded border border-[var(--ps-warning)]/30 bg-[var(--ps-warning-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ps-warning)]">
                      🔒 {t("decks.filterLocked")}
                    </span>
                  )}
                  {card.curriculumRetired && (
                    <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-muted)]">
                      {t("decks.filterRetired")}
                    </span>
                  )}
                  <span>{card.sourceTitle}</span>
                  <span className="tabular-nums">· {t("common.sourcePage", { page: card.pageNumber })}</span>
                  <span className="text-[var(--ps-text-muted)] tabular-nums">
                    · {t("decksPage.cardStats", { reps: card.reps, lapses: card.lapses })}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() =>
                      void toggleCardSuspended(card.id, !card.suspended).then(onRefresh)
                    }
                    className={`rounded p-1 transition-colors ${
                      card.suspended
                        ? "text-[var(--ps-warning)] hover:bg-[var(--ps-warning-soft)]"
                        : "text-[var(--ps-text-muted)] hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
                    }`}
                    title={
                      card.suspended
                        ? t("decksPage.unsuspendCard")
                        : t("decksPage.suspendCard")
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
                    className="rounded p-1 text-[var(--ps-text-muted)] transition-colors hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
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
                        className="rounded bg-[var(--ps-negative)] px-1.5 py-0.5 text-[10px] font-medium text-white"
                      >
                        {t("decksPage.confirmDeleteCard")}
                      </button>
                      <button
                        onClick={() => setConfirmDeleteCardId(null)}
                        className="rounded border border-[var(--ps-hairline-strong)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-secondary)]"
                      >
                        {t("decksPage.cancelDeleteCard")}
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteCardId(card.id)}
                      className="rounded p-1 text-[var(--ps-text-muted)] transition-colors hover:bg-[var(--ps-negative-soft)] hover:text-[var(--ps-negative)]"
                      title={t("common.delete")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-[var(--ps-text)]">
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
                <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {card.options.map((opt, idx) => {
                    const isCorrect = idx === card.correctOptionIndex;
                    return (
                      <div
                        key={idx}
                        className="flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                        style={{
                          borderColor: isCorrect ? "var(--ps-positive)" : "var(--ps-hairline)",
                          backgroundColor: isCorrect ? "var(--ps-positive-soft)" : "transparent",
                          color: isCorrect ? "var(--ps-text)" : "var(--ps-text-secondary)",
                        }}
                      >
                        <span className="font-mono text-[11px] text-[var(--ps-text-muted)] tabular-nums">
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
                  <div className="mt-2.5 border-l-2 border-[var(--ps-positive)] pl-3 text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                    <span className="mr-1.5 font-medium text-[var(--ps-positive)]">
                      {t("decksPage.explanationPrefix")}
                    </span>
                    <RichText text={card.explanation} revealCloze />
                  </div>
                ) : (
                  <div className="mt-2.5 border-t border-[var(--ps-hairline)] pt-2 whitespace-pre-line text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                    <RichText text={card.explanation} revealCloze />
                  </div>
                ))}
            </div>
          ))}
          <PaginationBar
            totalItems={paginatedCards.totalItems}
            page={paginatedCards.page}
            pageSize={paginatedCards.pageSize}
            pageSizeOptions={[12, 24, 50]}
            onPageChange={paginatedCards.setPage}
            onPageSizeChange={paginatedCards.setPageSize}
          />
        </div>
      )}
      </div>
      {showOnlineWordbookStore && (
        <VocabImportModal
          deck={null}
          themeVariant="editorial"
          initialTab="online"
          onClose={() => setShowOnlineWordbookStore(false)}
          onImported={async (_count, createdDeckId) => {
            await onRefresh();
            if (createdDeckId) onSelectDeck(createdDeckId);
          }}
        />
      )}
    </div>
  );
}

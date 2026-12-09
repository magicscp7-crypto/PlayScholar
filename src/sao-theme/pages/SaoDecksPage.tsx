import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import {
  createDeck,
  deleteCard,
  deleteDeck,
  importCardsBatch,
  toggleCardFlag,
  toggleCardSuspended,
  upsertCard,
} from "../../shared/ipc/db";
import { parseImportedDeck } from "../../shared/importers/deckImporter";
import type { CardRecord, DeckRecord } from "../../shared/types";
import { SaoPlusCrossIcon, SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
  SaoSelect,
} from "../components/SaoPrimitives";

interface SaoDecksPageProps {
  decks: DeckRecord[];
  cards: CardRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  onDataChanged: () => void;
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
  const [newDeckName, setNewDeckName] = useState("");
  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const activeDeckId =
    selectedDeckId === "all" || decks.some((d) => d.id === selectedDeckId)
      ? selectedDeckId
      : decks[0]?.id ?? "all";

  const visibleCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((c) => {
      if (activeDeckId !== "all" && c.deckId !== activeDeckId) return false;
      if (!q) return true;
      return (
        c.question.toLowerCase().includes(q) ||
        (c.clozeAnswer || "").toLowerCase().includes(q) ||
        (c.explanation || "").toLowerCase().includes(q)
      );
    });
  }, [cards, activeDeckId, search]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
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

  const handleAddCard = async () => {
    const targetDeckId = activeDeckId === "all" ? decks[0]?.id : activeDeckId;
    if (!targetDeckId || !newFront.trim() || !newBack.trim()) return;
    await upsertCard({
      deckId: targetDeckId,
      question: newFront.trim(),
      clozeAnswer: newBack.trim(),
      explanation: newBack.trim(),
      cardType: "cloze",
    });
    setNewFront("");
    setNewBack("");
    onDataChanged();
    playSaoConfirm();
    flash(isEn ? "Card forged into crystal deck." : "卡片已录入晶库。");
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

  return (
    <div className="sao-animate-enter mx-auto max-w-[1200px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Crystal Deck Armory" : "牌组晶库与卡片管理"}
          subtitle={isEn ? "Manage decks, import Markdown/JSON decks, and forge new cards" : "管理所有牌组、导入 Markdown/JSON 题库或手动创建卡片"}
          right={notice && <SaoBadge tone="green">{notice}</SaoBadge>}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <SaoSelect
            value={activeDeckId}
            onChange={(e) => onSelectDeckId(e.target.value)}
            className="min-w-[210px]"
          >
            <option value="all">{isEn ? `All Decks (${cards.length})` : `全部牌组 (${cards.length} 卡)`}</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.cardCount})
              </option>
            ))}
          </SaoSelect>

          <SaoInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isEn ? "Search front / back..." : "检索题干或答案..."}
            className="min-w-[180px] flex-1"
          />

          <label className="sao-action-btn sao-action-btn--primary h-8 cursor-pointer px-3 text-xs">
            <span>{isEn ? "Import .md/.json" : "导入 .md/.json"}</span>
            <input type="file" accept=".md,.txt,.json" className="hidden" onChange={(e) => void handleImportFile(e)} />
          </label>

          {activeDeckId !== "all" && (
            <SaoActionBtn
              size="sm"
              variant="danger"
              onClick={async () => {
                await deleteDeck(activeDeckId);
                onSelectDeckId("all");
                onDataChanged();
              }}
            >
              <SaoTrashSlashIcon className="h-3.5 w-3.5" />
              <span>{isEn ? "Delete Deck" : "删除牌组"}</span>
            </SaoActionBtn>
          )}
        </div>

        {/* Create Deck Inline */}
        <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
          <SaoInput
            value={newDeckName}
            onChange={(e) => setNewDeckName(e.target.value)}
            placeholder={isEn ? "New deck name..." : "输入新牌组名称..."}
            className="w-60"
          />
          <SaoActionBtn size="sm" onClick={() => void handleCreateDeck()}>
            <SaoPlusCrossIcon className="h-3.5 w-3.5" />
            <span>{isEn ? "Create Deck" : "新建牌组"}</span>
          </SaoActionBtn>
        </div>
      </SaoHoloPanel>

      {/* Quick Forge Card */}
      <SaoHoloPanel className="space-y-3 p-5">
        <div className="font-mono text-[10px] font-bold tracking-wider" style={{ color: "var(--sao-cyan)" }}>
          {isEn ? "QUICK FORGE CARD" : "快速录入新卡片"}
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <textarea
            rows={2}
            value={newFront}
            onChange={(e) => setNewFront(e.target.value)}
            placeholder={isEn ? "Question / Front (Markdown & LaTeX supported)" : "题干 / 正面（支持 Markdown 与 LaTeX 公式）"}
            className="sao-field p-2.5 text-xs"
          />
          <textarea
            rows={2}
            value={newBack}
            onChange={(e) => setNewBack(e.target.value)}
            placeholder={isEn ? "Answer / Back" : "答案 / 背面解析"}
            className="sao-field p-2.5 text-xs"
          />
        </div>
        <div className="flex justify-end">
          <SaoActionBtn size="sm" variant="gold" onClick={() => void handleAddCard()}>
            <SaoPlusCrossIcon className="h-3.5 w-3.5" />
            <span>{isEn ? "Forge Card" : "录入卡片"}</span>
          </SaoActionBtn>
        </div>
      </SaoHoloPanel>

      {/* Cards List */}
      <SaoHoloPanel className="space-y-3 p-5">
        <div className="flex items-center justify-between">
          <span className="font-mono text-xs font-bold" style={{ color: "var(--sao-text)" }}>
            {isEn ? `CARDS (${visibleCards.length})` : `卡片列表（共 ${visibleCards.length} 张）`}
          </span>
        </div>

        <div className="space-y-2">
          {visibleCards.slice(0, 60).map((card) => (
            <div
              key={card.id}
              className="flex flex-col justify-between gap-2 border p-3 sm:flex-row sm:items-start"
              style={{
                borderColor: card.flaggedForReview ? "var(--sao-red)" : "var(--sao-border)",
                backgroundColor: "var(--sao-panel-elevated)",
              }}
            >
              <div className="min-w-0 flex-1 space-y-1 text-xs">
                <div className="font-semibold" style={{ color: "var(--sao-text)" }}>
                  <RichText text={card.question} />
                </div>
                <div style={{ color: "var(--sao-text-sub)" }}>
                  <RichText text={card.clozeAnswer || card.explanation || ""} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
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
      </SaoHoloPanel>
    </div>
  );
}

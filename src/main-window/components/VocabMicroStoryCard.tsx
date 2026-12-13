import { useMemo, useState } from "react";
import { BookOpen, Eye, EyeOff, Loader2, Sparkles, Volume2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { RichText } from "../../shared/components/RichText";
import { getAiSettings } from "../../shared/ipc/documents";
import { isTauriRuntime } from "../../shared/ipc/overlay";
import { loadVoiceSettings, speakText, stopAllSpeech } from "../../shared/audio/ttsEngine";
import type { CardRecord } from "../../shared/types";
import { parseVocabCardMeta } from "../../shared/vocab/vocabMeta";
import { resolveVocabEdgeVoice } from "../../shared/vocab/vocabAudio";
import {
  generateMissedWordsMicroStory,
  type VocabMicroStoryResult,
} from "../pipeline/vocabAiPipeline";

interface VocabMicroStoryCardProps {
  flaggedCards: CardRecord[];
}

export function VocabMicroStoryCard({ flaggedCards }: VocabMicroStoryCardProps) {
  const missedVocab = useMemo(
    () =>
      flaggedCards
        .filter((c) => Boolean(c.vocabMetaJson && c.vocabMetaJson.trim()))
        .map((c) => parseVocabCardMeta(c)),
    [flaggedCards],
  );

  const [targetLang, setTargetLang] = useState("en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [story, setStory] = useState<VocabMicroStoryResult | null>(null);
  const [showTranslation, setShowTranslation] = useState(true);
  const [readingAloud, setReadingAloud] = useState(false);

  if (missedVocab.length === 0) return null;

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    try {
      const aiSettings = await getAiSettings();
      const firstWord = missedVocab[0]?.word ?? "";
      const autoLang = /[\u3040-\u30ff]/.test(firstWord)
        ? "ja"
        : /[\uac00-\ud7af]/.test(firstWord)
          ? "ko"
          : targetLang;
      setTargetLang(autoLang);
      const res = await generateMissedWordsMicroStory({
        words: missedVocab.slice(0, 15),
        targetLang: autoLang,
        supportLang: "zh",
        aiSettings,
      });
      setStory(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReadAloud = async () => {
    if (!story) return;
    if (readingAloud) {
      stopAllSpeech();
      setReadingAloud(false);
      return;
    }
    setReadingAloud(true);
    try {
      const cleanStory = story.story.replace(/\*\*/g, "");
      const voice = resolveVocabEdgeVoice(targetLang);
      if (isTauriRuntime()) {
        const base64Audio = await invoke<string>("synthesize_edge_tts", {
          text: cleanStory,
          voice,
          ratePercent: loadVoiceSettings().ratePercent,
        });
        const audio = new Audio(`data:audio/mpeg;base64,${base64Audio}`);
        audio.onended = () => setReadingAloud(false);
        audio.onerror = () => setReadingAloud(false);
        await audio.play();
      } else {
        await speakText(cleanStory, { ...loadVoiceSettings(), engine: "edge", edgeVoice: voice });
        setReadingAloud(false);
      }
    } catch {
      setReadingAloud(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[var(--ps-accent)]" />
          <div>
            <div className="text-sm font-semibold text-[var(--ps-text)]">
              赛后 AI 错词串烧短文（检测到 {missedVocab.length} 个错词）
            </div>
            <div className="text-xs text-[var(--ps-text-muted)]">
              将本局答错的生词自然串联成一篇语境微短文，一次性强化记忆并支持整段朗读
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGenerate()}
          className="ps-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {story ? "重新生成串词短文" : "一键生成错词串烧短文"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
          {error}
        </div>
      )}

      {story && (
        <div className="space-y-2.5 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-[var(--ps-text)]">{story.title}</h4>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleReadAloud()}
                className="ps-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                <Volume2 className="h-3.5 w-3.5" />
                {readingAloud ? "停止朗读" : "朗读短文"}
              </button>
              <button
                type="button"
                onClick={() => setShowTranslation((v) => !v)}
                className="ps-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                {showTranslation ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showTranslation ? "隐藏译文" : "显示译文"}
              </button>
            </div>
          </div>

          <div className="text-sm leading-relaxed text-[var(--ps-text)]">
            <RichText text={story.story} />
          </div>

          {showTranslation && story.translation && (
            <div className="border-t border-[var(--ps-hairline)] pt-2.5 text-xs leading-relaxed text-[var(--ps-text-secondary)]">
              {story.translation}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

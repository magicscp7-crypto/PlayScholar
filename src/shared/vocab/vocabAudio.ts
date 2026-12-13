import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../ipc/overlay";
import { loadVoiceSettings, speakText, stopAllSpeech } from "../audio/ttsEngine";
import { readVocabAudioBase64 } from "../ipc/db";
import type { CardRecord, VocabDeckConfig } from "../types";
import { parseVocabCardMeta } from "./vocabMeta";

const DEFAULT_EDGE_VOICE_BY_LANG: Record<string, string> = {
  en: "en-US-AvaMultilingualNeural",
  ja: "ja-JP-NanamiNeural",
  ko: "ko-KR-SunHiNeural",
  de: "de-DE-KatjaNeural",
  fr: "fr-FR-DeniseNeural",
  es: "es-ES-ElviraNeural",
  ru: "ru-RU-SvetlanaNeural",
  zh: "zh-CN-XiaoxiaoMultilingualNeural",
};

export function resolveVocabEdgeVoice(targetLang: string, preferredVoice?: string): string {
  if (preferredVoice && preferredVoice.trim()) return preferredVoice.trim();
  return DEFAULT_EDGE_VOICE_BY_LANG[targetLang.toLowerCase()] ?? "en-US-AvaMultilingualNeural";
}

const vocabAudioCache = new Map<string, string>();
let activeVocabAudio: HTMLAudioElement | null = null;

export function stopVocabAudio(): void {
  if (activeVocabAudio) {
    try {
      activeVocabAudio.pause();
      activeVocabAudio.src = "";
    } catch {
      // ignore
    }
    activeVocabAudio = null;
  }
  stopAllSpeech();
}

async function playLocalAudioFile(deckId: string, filename: string): Promise<boolean> {
  if (!isTauriRuntime() || !filename.trim()) return false;
  const key = `${deckId}::${filename}`;
  try {
    let dataUrl = vocabAudioCache.get(key);
    if (!dataUrl) {
      dataUrl = await readVocabAudioBase64(deckId, filename);
      if (vocabAudioCache.size > 200) {
        const oldest = vocabAudioCache.keys().next().value;
        if (oldest) vocabAudioCache.delete(oldest);
      }
      vocabAudioCache.set(key, dataUrl);
    }
    stopVocabAudio();
    const audio = new Audio(dataUrl);
    activeVocabAudio = audio;
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

async function speakWithTargetVoice(
  text: string,
  targetLang: string,
  preferredVoice?: string,
  ratePercent?: number,
): Promise<void> {
  const clean = text.trim();
  if (!clean) return;
  const edgeVoice = resolveVocabEdgeVoice(targetLang, preferredVoice);
  const settings = loadVoiceSettings();
  const rate = ratePercent ?? settings.ratePercent;

  if (isTauriRuntime()) {
    try {
      stopVocabAudio();
      const base64Audio = await invoke<string>("synthesize_edge_tts", {
        text: clean,
        voice: edgeVoice,
        ratePercent: rate,
      });
      const audio = new Audio(`data:audio/mpeg;base64,${base64Audio}`);
      activeVocabAudio = audio;
      await audio.play();
      return;
    } catch {
      // Fall back to general ttsEngine
    }
  }

  await speakText(clean, {
    ...settings,
    engine: "edge",
    edgeVoice,
    speechLangMode: targetLang === "zh" ? "zh" : "en",
    ratePercent: rate,
  });
}

/**
 * Pronounces the vocab headword: prefers local extracted .apkg audio, falls back to Edge-TTS
 * automatically matched to the deck's target language.
 */
export async function speakVocabHeadword(
  card: CardRecord,
  config: VocabDeckConfig,
): Promise<void> {
  const meta = parseVocabCardMeta(card);
  if (meta.audioFile) {
    const played = await playLocalAudioFile(card.deckId, meta.audioFile);
    if (played) return;
  }
  const textToSpeak = meta.word || card.speechQuestion || card.question;
  await speakWithTargetVoice(textToSpeak, config.targetLang, config.preferredVoice);
}

/**
 * Pronounces the vocab example sentence (prefers local example audio if present, else Edge-TTS).
 */
export async function speakVocabExample(
  card: CardRecord,
  config: VocabDeckConfig,
): Promise<void> {
  const meta = parseVocabCardMeta(card);
  if (meta.exampleAudioFile) {
    const played = await playLocalAudioFile(card.deckId, meta.exampleAudioFile);
    if (played) return;
  }
  if (!meta.example) return;
  await speakWithTargetVoice(meta.example, config.targetLang, config.preferredVoice);
}

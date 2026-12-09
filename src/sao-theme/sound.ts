import { loadThemeSettings } from "../shared/preferences/theme";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function isSfxEnabled(): boolean {
  try {
    const s = loadThemeSettings();
    return s.uiStyle === "sao" && s.saoSoundEnabled;
  } catch {
    return false;
  }
}

function playTone(freqStart: number, freqEnd: number, durationSec: number, gainPeak = 0.05, delaySec = 0): void {
  if (!isSfxEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freqStart, now);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, now + durationSec);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

/** Crisp SAO menu tap ("ding") */
export function playSaoClick(): void {
  playTone(1320, 1760, 0.065, 0.038);
}

/** SAO confirm chime (ascending twin harmonic) */
export function playSaoConfirm(): void {
  playTone(1046, 1318, 0.075, 0.042, 0);
  playTone(1568, 2093, 0.11, 0.04, 0.055);
}

/** SAO cancel / dismiss tone */
export function playSaoCancel(): void {
  playTone(740, 440, 0.09, 0.038);
}

/** SAO holographic panel unfold */
export function playSaoOpen(): void {
  playTone(880, 1480, 0.095, 0.032);
}

/** SAO SYSTEM ALERT chime */
export function playSaoAlert(): void {
  playTone(1174, 1174, 0.08, 0.04, 0);
  playTone(1568, 1568, 0.12, 0.04, 0.085);
}

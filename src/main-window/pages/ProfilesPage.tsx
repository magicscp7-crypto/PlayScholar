import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Camera,
  Crosshair,
  Gamepad2,
  Keyboard,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanSearch,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  Trash2,
} from "lucide-react";
import { playSubtleChime } from "../../shared/audio/ttsEngine";
import { formatHotkeyLabel } from "../../shared/data/sampleDeck";
import {
  formatGamepadToken,
  GAMEPAD_BINDING_TEMPLATES,
  GAMEPAD_TYPE_PRESETS,
  getGamepadTypePreset,
  loadGamepadTypeId,
  saveGamepadTypeId,
  subscribeGamepadTypeChanged,
  type GamepadTypeId,
} from "../../shared/gamepad/presets";
import {
  DEFAULT_GAMEPAD_BINDINGS,
  getForegroundExe,
  listRunningWindowProcesses,
  loadOverlayThemeId,
  OVERLAY_THEME_PRESETS,
  saveOverlayThemeId,
  setAutoSwitchEnabled,
  setGamepadBindings,
  setGamepadEnabled,
  setOverlayProfile,
  subscribeOverlayThemeChanged,
  type OverlayThemeId,
  type RunningWindowProcess,
} from "../../shared/ipc/overlay";
import {
  deleteGameProfile,
  keyboardEventToShortcut,
  resetBuiltinProfile,
  saveOverlayGeometry,
  upsertGameProfile,
} from "../../shared/ipc/profiles";
import {
  captureVisualFingerprint,
  createDefaultSmartTriggerProfileConfig,
  getSmartTriggerSettings,
  OCR_KEYWORD_PRESETS,
  saveSmartTriggerSettings,
  subscribeSmartTriggerStatus,
  testSmartTriggerOcr,
  type OcrTestResult,
  type SmartTriggerProfileConfig,
  type SmartTriggerSettings,
  type SmartTriggerStatus,
} from "../../shared/ipc/smartTrigger";
import {
  DEFAULT_FEEDBACK_SETTINGS,
  getFeedbackSettings,
  saveFeedbackSettings,
  triggerGamepadRumble,
  type FeedbackSettings,
} from "../../shared/ipc/feedback";
import type {
  CardFilter,
  GamepadBindings,
  GameProfileRecord,
  OverlayRuntimeState,
  ProfileArchetype,
  ProfileHotkeys,
  SafetyTier,
} from "../../shared/types";

interface ProfilesPageProps {
  profiles: GameProfileRecord[];
  overlay: OverlayRuntimeState;
  onRefreshProfiles: () => Promise<void>;
  onOverlayStateChange: (next: OverlayRuntimeState) => void;
}

type ProfileEditorTab = "overlay" | "controls" | "smart";

const EDITOR_TABS: { id: ProfileEditorTab; icon: typeof SlidersHorizontal }[] = [
  { id: "overlay", icon: SlidersHorizontal },
  { id: "controls", icon: Keyboard },
  { id: "smart", icon: ScanSearch },
];

type HotkeySlot =
  | "choice0"
  | "choice1"
  | "choice2"
  | "choice3"
  | "prevOption"
  | "nextOption"
  | "flip"
  | "replayVoice"
  | "peekSource"
  | "flagReview"
  | "undo"
  | "toggleLock"
  | "panic";

type GamepadSlot =
  | "choice0"
  | "choice1"
  | "choice2"
  | "choice3"
  | "prevOption"
  | "nextOption"
  | "flip"
  | "replayVoice"
  | "peekSource"
  | "flagReview"
  | "toggleStudy"
  | "panic";

function assignGamepadSlotUnique(
  current: GamepadBindings,
  slot: GamepadSlot,
  value: string,
): GamepadBindings {
  const next: GamepadBindings = {
    ...current,
    choices: [...current.choices] as [string, string, string, string],
  };
  if (value) {
    for (let i = 0; i < 4; i++) {
      if (next.choices[i] === value) next.choices[i] = "";
    }
    const scalarSlots: (keyof Omit<GamepadBindings, "choices" | "stickNavEnabled">)[] = [
      "prevOption",
      "nextOption",
      "flip",
      "replayVoice",
      "peekSource",
      "flagReview",
      "toggleStudy",
      "panic",
    ];
    for (const k of scalarSlots) {
      if (next[k] === value) next[k] = "";
    }
  }
  if (slot === "choice0") next.choices[0] = value;
  else if (slot === "choice1") next.choices[1] = value;
  else if (slot === "choice2") next.choices[2] = value;
  else if (slot === "choice3") next.choices[3] = value;
  else next[slot] = value;
  return next;
}

const KEYMAP_TEMPLATES: {
  id: string;
  hotkeys: ProfileHotkeys;
}[] = [
  {
    id: "wheel_x2",
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "MouseWheelUp",
      nextOption: "MouseWheelDown",
      flip: "MouseX2",
      replayVoice: "MouseX1",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "side_only",
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "",
      nextOption: "MouseX2",
      flip: "MouseX1",
      replayVoice: "MouseMiddle",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "wheel_mid",
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "MouseWheelUp",
      nextOption: "MouseWheelDown",
      flip: "MouseMiddle",
      replayVoice: "MouseX1",
      peekSource: "Alt+P",
      flagReview: "MouseX2",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "alt_num",
    hotkeys: {
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      flip: "Alt+Space",
      replayVoice: "Alt+R",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "alt_qwer",
    hotkeys: {
      choices: ["Alt+Q", "Alt+W", "Alt+E", "Alt+R"],
      prevOption: "Alt+A",
      nextOption: "Alt+D",
      flip: "Alt+Space",
      replayVoice: "Alt+V",
      peekSource: "Alt+G",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
];

function rawMouseDebugToToken(payload: string): string | null {
  if (payload.startsWith("BUTTON_4")) return "MouseX1";
  if (payload.startsWith("BUTTON_5")) return "MouseX2";
  if (payload.startsWith("MIDDLE")) return "MouseMiddle";
  if (payload.startsWith("WHEEL_UP")) return "MouseWheelUp";
  if (payload.startsWith("WHEEL_DOWN")) return "MouseWheelDown";
  return null;
}

function assignSlotUnique(
  current: ProfileHotkeys,
  slot: HotkeySlot,
  value: string,
): ProfileHotkeys {
  const next: ProfileHotkeys = {
    ...current,
    choices: [...current.choices] as [string, string, string, string],
  };
  // Automatically clear any other slot currently using the same non-empty binding
  if (value) {
    for (let i = 0; i < 4; i++) {
      if (next.choices[i] === value) next.choices[i] = "";
    }
    const scalarSlots: (keyof Omit<ProfileHotkeys, "choices">)[] = [
      "prevOption",
      "nextOption",
      "flip",
      "replayVoice",
      "peekSource",
      "flagReview",
      "undo",
      "toggleLock",
      "panic",
    ];
    for (const k of scalarSlots) {
      if (next[k] === value) next[k] = "";
    }
  }
  if (slot === "choice0") next.choices[0] = value;
  else if (slot === "choice1") next.choices[1] = value;
  else if (slot === "choice2") next.choices[2] = value;
  else if (slot === "choice3") next.choices[3] = value;
  else next[slot] = value;
  return next;
}

const IGNORED_FOREGROUND_EXES = new Set([
  "playscholar.exe",
  "explorer.exe",
  "searchhost.exe",
  "shellexperiencehost.exe",
  "startmenuexperiencehost.exe",
  "applicationframehost.exe",
  "textinputhost.exe",
  "lockapp.exe",
  "taskmgr.exe",
]);

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function waitForGameSwitch(
  onTick: (remainSec: number) => void,
  cancelToken: { cancelled: boolean },
): Promise<string | null> {
  const timeoutMs = 20_000;
  const start = Date.now();

  while (!cancelToken.cancelled) {
    const remainMs = Math.max(0, timeoutMs - (Date.now() - start));
    onTick(Math.ceil(remainMs / 1000));

    let exe: string | null = null;
    try {
      exe = await getForegroundExe();
    } catch {
      exe = null;
    }
    if (cancelToken.cancelled) return null;

    const trimmed = exe?.trim() ?? "";
    if (trimmed && !IGNORED_FOREGROUND_EXES.has(trimmed.toLowerCase())) {
      // Let Alt+Tab / window transition animations finish before capturing.
      const settleStart = Date.now();
      while (Date.now() - settleStart < 1200) {
        if (cancelToken.cancelled) return null;
        await sleepMs(150);
      }
      if (cancelToken.cancelled) return null;
      return trimmed;
    }

    if (Date.now() - start >= timeoutMs) {
      return "TIMEOUT";
    }
    await sleepMs(250);
  }

  return null;
}

export function ProfilesPage({
  profiles,
  overlay,
  onRefreshProfiles,
  onOverlayStateChange,
}: ProfilesPageProps) {
  const { t } = useTranslation();

  const [selectedId, setSelectedId] = useState<string>(overlay.activeProfileId || "turn_based");
  const [draft, setDraft] = useState<GameProfileRecord | null>(null);
  const [autoPauseIntervalInput, setAutoPauseIntervalInput] = useState("0");
  const [autoPauseQuotaInput, setAutoPauseQuotaInput] = useState("1");
  const [editorTab, setEditorTab] = useState<ProfileEditorTab>("overlay");
  const [controlTab, setControlTab] = useState<"kbm" | "gamepad">("kbm");
  const [gamepadType, setGamepadType] = useState<GamepadTypeId>(loadGamepadTypeId);
  const [overlayTheme, setOverlayTheme] = useState<OverlayThemeId>(loadOverlayThemeId);

  useEffect(() => {
    let cancelled = false;
    let unlistenTheme: (() => void) | undefined;
    let unlistenPadType: (() => void) | undefined;
    void subscribeOverlayThemeChanged((next) => {
      if (!cancelled) setOverlayTheme(next);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenTheme = fn;
    });
    void subscribeGamepadTypeChanged((next) => {
      if (!cancelled) setGamepadType(next);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPadType = fn;
    });
    return () => {
      cancelled = true;
      unlistenTheme?.();
      unlistenPadType?.();
    };
  }, []);
  const [recordingSlot, setRecordingSlot] = useState<HotkeySlot | null>(null);
  const [recordingGamepadSlot, setRecordingGamepadSlot] = useState<GamepadSlot | null>(null);
  const [newExeInput, setNewExeInput] = useState("");
  const [pickerAnchor, setPickerAnchor] = useState<"bound" | "diagnostic" | null>(null);
  const [runningWindows, setRunningWindows] = useState<RunningWindowProcess[]>([]);
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastRawMouse, setLastRawMouse] = useState<string | null>(null);
  const [lastGamepad, setLastGamepad] = useState<string | null>(null);
  const [liveFgExe, setLiveFgExe] = useState<string | null>(overlay.lastDetectedExe ?? null);
  const [lastExternalExe, setLastExternalExe] = useState<string | null>(null);
  const [feedbackSettings, setFeedbackSettings] = useState<FeedbackSettings>(
    DEFAULT_FEEDBACK_SETTINGS,
  );

  useEffect(() => {
    let cancelled = false;
    void getFeedbackSettings()
      .then((res) => {
        if (!cancelled) setFeedbackSettings(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const updateFeedbackSettings = (next: FeedbackSettings) => {
    setFeedbackSettings(next);
    void saveFeedbackSettings(next)
      .then(setFeedbackSettings)
      .catch(() => {});
  };

  // Smart Scene Trigger state (per-profile)
  const [smartTriggerSettings, setSmartTriggerSettings] = useState<SmartTriggerSettings>({
    profiles: {},
  });
  const [smartTriggerStatus, setSmartTriggerStatus] = useState<SmartTriggerStatus | null>(null);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [ocrTestResult, setOcrTestResult] = useState<OcrTestResult | null>(null);
  const [sampleNameInput, setSampleNameInput] = useState("");
  const [capturingSample, setCapturingSample] = useState(false);
  const [armedCaptureMode, setArmedCaptureMode] = useState<"sample" | "ocr" | null>(null);
  const [armedRemainSec, setArmedRemainSec] = useState(20);
  const armedCancelRef = useRef<{ cancelled: boolean } | null>(null);

  useEffect(() => {
    return () => {
      if (armedCancelRef.current) {
        armedCancelRef.current.cancelled = true;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlistenSmartStatus: (() => void) | undefined;
    void getSmartTriggerSettings()
      .then((res) => {
        if (!cancelled) setSmartTriggerSettings(res);
      })
      .catch(() => {});
    void subscribeSmartTriggerStatus((st) => {
      if (!cancelled) setSmartTriggerStatus(st);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSmartStatus = fn;
    });
    return () => {
      cancelled = true;
      unlistenSmartStatus?.();
    };
  }, []);

  useEffect(() => {
    if (!draft || draft.safetyTier !== "offline_emulator") return;
    let cancelled = false;
    const poll = () => {
      void getForegroundExe()
        .then((exe) => {
          if (cancelled || !exe) return;
          setLiveFgExe(exe);
          const lower = exe.toLowerCase();
          if (!IGNORED_FOREGROUND_EXES.has(lower)) {
            setLastExternalExe(exe);
          }
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 800);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [draft?.safetyTier]);

  useEffect(() => {
    let cancelled = false;
    let unlistenMouse: (() => void) | undefined;
    let unlistenPad: (() => void) | undefined;
    void listen<string>("playscholar://raw-mouse-debug", (e) => {
      if (!cancelled) setLastRawMouse(e.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenMouse = fn;
    });
    void listen<string>("playscholar://gamepad-debug", (e) => {
      if (!cancelled) setLastGamepad(e.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPad = fn;
    });
    return () => {
      cancelled = true;
      unlistenMouse?.();
      unlistenPad?.();
    };
  }, []);

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null,
    [profiles, selectedId],
  );

  useEffect(() => {
    if (selectedProfile) {
      setDraft(structuredClone(selectedProfile));
      setAutoPauseIntervalInput(String(selectedProfile.autoPauseIntervalSec));
      setAutoPauseQuotaInput(String(Math.max(1, selectedProfile.autoPauseCardQuota)));
    }
  }, [selectedProfile]);

  const bindSlot = (slot: HotkeySlot, value: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, hotkeys: assignSlotUnique(prev.hotkeys, slot, value) };
    });
  };

  // Global keydown + raw-mouse listener while recording ANY binding slot
  useEffect(() => {
    if (!recordingSlot || !draft) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setRecordingSlot(null);
        return;
      }
      if (e.code === "Backspace" || e.code === "Delete") {
        bindSlot(recordingSlot, "");
        setRecordingSlot(null);
        return;
      }
      const shortcut = keyboardEventToShortcut(e);
      if (!shortcut) return;

      bindSlot(recordingSlot, shortcut);
      setRecordingSlot(null);
    };

    let cancelled = false;
    let unlistenMouse: (() => void) | undefined;
    void listen<string>("playscholar://raw-mouse-debug", (ev) => {
      if (cancelled) return;
      const tok = rawMouseDebugToToken(ev.payload);
      if (!tok) return;
      bindSlot(recordingSlot, tok);
      setRecordingSlot(null);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenMouse = fn;
    });

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelled = true;
      unlistenMouse?.();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [recordingSlot, draft]);

  const activeGamepadBindings: GamepadBindings =
    overlay.gamepadBindings ?? DEFAULT_GAMEPAD_BINDINGS;

  const commitGamepadBindings = async (nextBindings: GamepadBindings, toast?: string) => {
    const updated = await setGamepadBindings(nextBindings);
    onOverlayStateChange(updated);
    if (toast) flashMessage(toast);
  };

  // Global listener while recording ANY gamepad button slot
  useEffect(() => {
    if (!recordingGamepadSlot) return;

    let cancelled = false;
    let unlistenPad: (() => void) | undefined;
    let chordCommitTimer: number | null = null;
    const isChordSlot =
      recordingGamepadSlot === "toggleStudy" || recordingGamepadSlot === "panic";

    const commitToken = (tok: string) => {
      if (chordCommitTimer !== null) {
        window.clearTimeout(chordCommitTimer);
        chordCommitTimer = null;
      }
      const next = assignGamepadSlotUnique(activeGamepadBindings, recordingGamepadSlot, tok);
      setRecordingGamepadSlot(null);
      void commitGamepadBindings(next);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        setRecordingGamepadSlot(null);
      } else if (e.code === "Backspace" || e.code === "Delete") {
        e.preventDefault();
        commitToken("");
      }
    };

    void listen<string>("playscholar://gamepad-raw-token", (ev) => {
      if (cancelled || !ev.payload) return;
      const tok = ev.payload.trim();
      if (!tok) return;
      if (isChordSlot && !tok.includes("+")) {
        if (chordCommitTimer !== null) window.clearTimeout(chordCommitTimer);
        chordCommitTimer = window.setTimeout(() => {
          if (!cancelled) commitToken(tok);
        }, 260);
      } else {
        commitToken(tok);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPad = fn;
    });

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelled = true;
      if (chordCommitTimer !== null) window.clearTimeout(chordCommitTimer);
      unlistenPad?.();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [recordingGamepadSlot, activeGamepadBindings]);

  const duplicateKeys = useMemo(() => {
    if (!draft) return new Set<string>();
    const all = [
      ...draft.hotkeys.choices,
      draft.hotkeys.prevOption,
      draft.hotkeys.nextOption,
      draft.hotkeys.flip,
      draft.hotkeys.replayVoice ?? "",
      draft.hotkeys.peekSource,
      draft.hotkeys.flagReview,
      draft.hotkeys.undo ?? "",
      draft.hotkeys.toggleLock,
      draft.hotkeys.panic,
    ].filter(Boolean);
    const seen = new Set<string>();
    const dups = new Set<string>();
    for (const k of all) {
      if (seen.has(k)) dups.add(k);
      seen.add(k);
    }
    return dups;
  }, [draft]);

  const flashMessage = (msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage(null), 2400);
  };

  const handleSave = async () => {
    if (!draft) return;
    const parsedInterval = Math.max(0, Math.floor(Number(autoPauseIntervalInput) || 0));
    const parsedQuota = Math.max(1, Math.floor(Number(autoPauseQuotaInput) || 1));
    const payload: GameProfileRecord = {
      ...draft,
      autoPauseIntervalSec: parsedInterval,
      autoPauseCardQuota: parsedQuota,
    };
    setDraft(payload);
    setAutoPauseIntervalInput(String(parsedInterval));
    setAutoPauseQuotaInput(String(parsedQuota));
    const saved = await upsertGameProfile(payload);
    await saveSmartTriggerSettings(smartTriggerSettings);
    await onRefreshProfiles();
    if (saved.id === overlay.activeProfileId) {
      const next = await setOverlayProfile(saved.id, saved.opacity);
      onOverlayStateChange(next);
    }
    flashMessage(t("profilesPage.savedToast"));
  };

  const currentSmartCfg: SmartTriggerProfileConfig = useMemo(() => {
    const pid = draft?.id ?? selectedId;
    return smartTriggerSettings.profiles[pid] ?? createDefaultSmartTriggerProfileConfig();
  }, [smartTriggerSettings, draft?.id, selectedId]);

  const updateCurrentSmartCfg = (
    updater: (prev: SmartTriggerProfileConfig) => SmartTriggerProfileConfig,
  ) => {
    const pid = draft?.id ?? selectedId;
    setSmartTriggerSettings((prev) => {
      const base = prev.profiles[pid] ?? createDefaultSmartTriggerProfileConfig();
      return {
        ...prev,
        profiles: {
          ...prev.profiles,
          [pid]: updater(base),
        },
      };
    });
  };

  const parseKeywordList = (raw: string): string[] =>
    raw
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSaveSmartTriggerOnly = async () => {
    const saved = await saveSmartTriggerSettings(smartTriggerSettings);
    setSmartTriggerSettings(saved);
    flashMessage(t("profilesPage.smartTrigger.savedToast"));
  };

  const handleCancelArmed = () => {
    if (armedCancelRef.current) {
      armedCancelRef.current.cancelled = true;
      armedCancelRef.current = null;
    }
    setArmedCaptureMode(null);
    setOcrTesting(false);
    setCapturingSample(false);
  };

  const renderArmedBanner = (mode: "sample" | "ocr") => {
    if (armedCaptureMode !== mode) return null;
    const textKey =
      mode === "sample"
        ? "profilesPage.smartTrigger.armedWaitingSample"
        : "profilesPage.smartTrigger.armedWaitingOcr";
    return (
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px]"
        style={{
          borderColor: "var(--ps-warning)",
          backgroundColor: "var(--ps-accent-soft)",
          color: "var(--ps-text)",
        }}
      >
        <div className="flex items-center gap-2">
          <Timer className="h-3.5 w-3.5 shrink-0 animate-pulse text-[var(--ps-warning)]" />
          <span className="tabular-nums">{t(textKey, { sec: armedRemainSec })}</span>
        </div>
        <button
          type="button"
          onClick={handleCancelArmed}
          className="rounded border px-2 py-0.5 text-[11px] font-medium transition hover:opacity-90"
          style={{
            borderColor: "var(--ps-hairline-strong)",
            backgroundColor: "var(--ps-raised)",
            color: "var(--ps-text)",
          }}
        >
          {t("profilesPage.smartTrigger.armedCancelBtn")}
        </button>
      </div>
    );
  };

  const runArmedGameAction = async (
    mode: "sample" | "ocr",
    timeoutToastKey: string,
    setBusy: (busy: boolean) => void,
    action: (switchedExe: string, cancelToken: { cancelled: boolean }) => Promise<void>,
  ) => {
    if (armedCancelRef.current) {
      armedCancelRef.current.cancelled = true;
    }
    const cancelToken = { cancelled: false };
    armedCancelRef.current = cancelToken;
    setArmedCaptureMode(mode);
    setArmedRemainSec(20);
    setBusy(true);
    try {
      const switchedExe = await waitForGameSwitch((sec) => {
        if (!cancelToken.cancelled) setArmedRemainSec(sec);
      }, cancelToken);
      if (armedCancelRef.current === cancelToken) {
        setArmedCaptureMode(null);
      }
      if (cancelToken.cancelled || switchedExe === null) return;
      if (switchedExe === "TIMEOUT") {
        flashMessage(t(timeoutToastKey));
        return;
      }
      await action(switchedExe, cancelToken);
    } finally {
      if (armedCancelRef.current === cancelToken) {
        armedCancelRef.current = null;
        setArmedCaptureMode(null);
      }
      setBusy(false);
    }
  };

  const handleTestOcr = async () => {
    if (!draft) return;
    await runArmedGameAction(
      "ocr",
      "profilesPage.smartTrigger.armedTimeoutOcrToast",
      setOcrTesting,
      async (switchedExe, cancelToken) => {
        try {
          const res = await testSmartTriggerOcr({
            profileId: draft.id,
            config: currentSmartCfg,
          });
          if (cancelToken.cancelled) return;
          setOcrTestResult(res);
          playSubtleChime();
          flashMessage(
            t("profilesPage.smartTrigger.testedOcrToast", {
              exe: res.foregroundExe || switchedExe,
            }),
          );
        } catch (err) {
          if (!cancelToken.cancelled) {
            setOcrTestResult({
              engineAvailable: false,
              fullText: String(err),
              matchedKeyword: null,
              matchedRect: null,
              windowTitle: "",
              foregroundExe: null,
              latencyMs: 0,
            });
          }
        }
      },
    );
  };

  const handleCaptureVisualSample = async () => {
    await runArmedGameAction(
      "sample",
      "profilesPage.smartTrigger.armedTimeoutToast",
      setCapturingSample,
      async (switchedExe, cancelToken) => {
        try {
          const sample = await captureVisualFingerprint(
            sampleNameInput.trim() || `Scene ${currentSmartCfg.visualSamples.length + 1}`,
            currentSmartCfg.ocrRoi,
          );
          if (cancelToken.cancelled) return;
          const nextSettings: SmartTriggerSettings = {
            ...smartTriggerSettings,
            profiles: {
              ...smartTriggerSettings.profiles,
              [draft?.id ?? selectedId]: {
                ...currentSmartCfg,
                visualEnabled: true,
                visualSamples: [...currentSmartCfg.visualSamples, sample],
              },
            },
          };
          setSmartTriggerSettings(nextSettings);
          await saveSmartTriggerSettings(nextSettings);
          setSampleNameInput("");
          playSubtleChime();
          flashMessage(
            t("profilesPage.smartTrigger.capturedSampleToast", {
              name: sample.name,
              exe: switchedExe,
            }),
          );
        } catch {
          // ignore capture error when no foreground window
        }
      },
    );
  };

  const handleCreateCustom = async () => {
    const custom: GameProfileRecord = {
      id: "",
      name: t("profilesPage.customProfileDefaultName"),
      archetype: "action_bar",
      isBuiltin: false,
      processNames: [],
      x: 360,
      y: 20,
      width: 680,
      height: 220,
      opacity: 0.82,
      clickThroughDefault: true,
      hoverWakeupMs: null,
      cardFilter: "mcq",
      hotkeys: {
        panic: "Alt+Backquote",
        toggleLock: "Ctrl+Shift+L",
        flip: "Alt+Space",
        replayVoice: "MouseX1",
        peekSource: "Alt+P",
        flagReview: "Alt+F",
        undo: "Ctrl+Alt+Z",
        prevOption: "Alt+Q",
        nextOption: "Alt+E",
        choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
      },
      safetyTier: "online_strict",
      emulatorPauseKey: "F5",
      autoPauseOnStudy: false,
      dpadRealtimeEnabled: false,
      autoPauseIntervalSec: 0,
      autoPauseCardQuota: 1,
    };
    const created = await upsertGameProfile(custom);
    await onRefreshProfiles();
    setSelectedId(created.id);
    flashMessage(t("profilesPage.createdToast"));
  };

  const handleCaptureGeometry = async () => {
    if (!draft) return;
    const saved = await saveOverlayGeometry(draft.id);
    setDraft(saved);
    await onRefreshProfiles();
    flashMessage(
      t("profilesPage.capturedGeometryToast", {
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
      }),
    );
  };

  const handleResetBuiltin = async () => {
    if (!draft || !draft.isBuiltin) return;
    const reset = await resetBuiltinProfile(draft.id);
    setDraft(reset);
    setAutoPauseIntervalInput(String(reset.autoPauseIntervalSec));
    setAutoPauseQuotaInput(String(Math.max(1, reset.autoPauseCardQuota)));
    await onRefreshProfiles();
    if (reset.id === overlay.activeProfileId) {
      const next = await setOverlayProfile(reset.id, reset.opacity);
      onOverlayStateChange(next);
    }
    flashMessage(t("profilesPage.resetBuiltinToast"));
  };

  const handleDelete = async () => {
    if (!draft || draft.isBuiltin) return;
    await deleteGameProfile(draft.id);
    await onRefreshProfiles();
    setSelectedId("turn_based");
  };

  const addProcessName = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned || !draft) return;
    if (draft.processNames.some((p) => p.toLowerCase() === cleaned.toLowerCase())) return;
    setDraft({ ...draft, processNames: [...draft.processNames, cleaned] });
    setNewExeInput("");
  };

  const refreshRunningWindows = async () => {
    setLoadingWindows(true);
    try {
      const list = await listRunningWindowProcesses();
      setRunningWindows(list);
    } catch {
      setRunningWindows([]);
    } finally {
      setLoadingWindows(false);
    }
  };

  const toggleProcessPicker = (anchor: "bound" | "diagnostic") => {
    if (pickerAnchor === anchor) {
      setPickerAnchor(null);
      return;
    }
    setPickerAnchor(anchor);
    void refreshRunningWindows();
  };

  const renderRunningWindowPicker = () => {
    if (!draft) return null;
    return (
      <div className="ps-surface-card space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--ps-text)]">
            {t("profilesPage.runningWindowsTitle")}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshRunningWindows()}
              disabled={loadingWindows}
              className="ps-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]"
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingWindows ? "animate-spin" : ""}`}
              />
              <span>{t("profilesPage.refreshWindowsBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => setPickerAnchor(null)}
              className="ps-btn-secondary rounded-md px-2 py-1 text-[11px]"
            >
              {t("profilesPage.closePickerBtn")}
            </button>
          </div>
        </div>

        {loadingWindows ? (
          <div className="py-3 text-center text-[11px] text-[var(--ps-text-muted)]">
            {t("profilesPage.loadingWindows")}
          </div>
        ) : runningWindows.length === 0 ? (
          <div className="py-3 text-center text-[11px] text-[var(--ps-text-muted)]">
            {t("profilesPage.noRunningWindows")}
          </div>
        ) : (
          <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
            {runningWindows.map((proc) => {
              const alreadyAdded = draft.processNames.some(
                (p) => p.trim().toLowerCase() === proc.exeName.trim().toLowerCase(),
              );
              return (
                <div
                  key={proc.exeName.toLowerCase()}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-[var(--ps-text)]" title={proc.windowTitle}>
                      {proc.windowTitle}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-[var(--ps-text-muted)]">
                      {proc.exeName}
                    </div>
                  </div>
                  {alreadyAdded ? (
                    <span
                      className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                      style={{
                        backgroundColor: "var(--ps-positive-soft)",
                        color: "var(--ps-positive)",
                      }}
                    >
                      {t("profilesPage.addedWindowProcessBadge")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        addProcessName(proc.exeName);
                        flashMessage(
                          t("profilesPage.addedProcessToast", {
                            exe: proc.exeName,
                          }),
                        );
                      }}
                      className="shrink-0 rounded-md border border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ps-accent)] transition hover:opacity-90"
                    >
                      {t("profilesPage.addWindowProcessBtn")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  if (!draft) return null;

  const hotkeyRows: { slot: HotkeySlot; label: string; value: string }[] = [
    { slot: "choice0", label: t("profilesPage.slots.choice0"), value: draft.hotkeys.choices[0] },
    { slot: "choice1", label: t("profilesPage.slots.choice1"), value: draft.hotkeys.choices[1] },
    { slot: "choice2", label: t("profilesPage.slots.choice2"), value: draft.hotkeys.choices[2] },
    { slot: "choice3", label: t("profilesPage.slots.choice3"), value: draft.hotkeys.choices[3] },
    { slot: "prevOption", label: t("profilesPage.slots.prevOptionKbm"), value: draft.hotkeys.prevOption },
    { slot: "nextOption", label: t("profilesPage.slots.nextOptionKbm"), value: draft.hotkeys.nextOption },
    { slot: "flip", label: t("profilesPage.slots.flip"), value: draft.hotkeys.flip },
    { slot: "replayVoice", label: t("profilesPage.slots.replayVoice"), value: draft.hotkeys.replayVoice ?? "" },
    { slot: "peekSource", label: t("profilesPage.slots.peekSource"), value: draft.hotkeys.peekSource },
    { slot: "flagReview", label: t("profilesPage.slots.flagReview"), value: draft.hotkeys.flagReview },
    { slot: "undo", label: t("profiles.hotkeyUndo"), value: draft.hotkeys.undo ?? "Ctrl+Alt+Z" },
    { slot: "toggleLock", label: t("profilesPage.slots.toggleLock"), value: draft.hotkeys.toggleLock },
    { slot: "panic", label: t("profilesPage.slots.panicKbm"), value: draft.hotkeys.panic },
  ];

  return (
    <div className="mx-auto max-w-[1160px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("profilesPage.title")}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-secondary)]">
            {t("profilesPage.subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              const next = await setAutoSwitchEnabled(!overlay.autoSwitchEnabled);
              onOverlayStateChange(next);
            }}
            className="rounded-lg border px-3 py-1.5 text-xs font-medium transition"
            style={{
              borderColor: overlay.autoSwitchEnabled
                ? "color-mix(in srgb, var(--ps-positive) 45%, transparent)"
                : "var(--ps-hairline-strong)",
              backgroundColor: overlay.autoSwitchEnabled
                ? "var(--ps-positive-soft)"
                : "var(--ps-raised)",
              color: overlay.autoSwitchEnabled
                ? "var(--ps-positive)"
                : "var(--ps-text-secondary)",
            }}
          >
            {overlay.autoSwitchEnabled
              ? t("profilesPage.autoSwitchOn")
              : t("profilesPage.autoSwitchOff")}
          </button>
          <button
            type="button"
            onClick={() => void handleCreateCustom()}
            className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("profilesPage.newProfile")}</span>
          </button>
        </div>
      </header>

      {/* Overlay Layout & Geometry Style Picker */}
      <section className="ps-surface-card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-[var(--ps-text)]">
              {t("profilesPage.overlayLayoutTitle")}
            </div>
            <div className="text-[11px] text-[var(--ps-text-muted)]">
              {t("profilesPage.overlayLayoutDesc")}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {OVERLAY_THEME_PRESETS.map((preset) => {
            const active = overlayTheme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setOverlayTheme(preset.id);
                  void saveOverlayThemeId(preset.id);
                }}
                className="flex flex-col gap-2 rounded-lg border p-2.5 text-left transition"
                style={{
                  borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                  backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-card)",
                }}
              >
                {/* Wireframe Geometry Preview (Screen Box + HUD Shape) */}
                <div
                  className="relative flex h-14 w-full items-center justify-center rounded-md border p-1.5"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-page)",
                  }}
                >
                  {preset.id === "compact_card" && (
                    <div
                      className="flex h-11 w-11 flex-col gap-0.5 rounded border p-1"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-card)",
                      }}
                    >
                      <div className="h-1 w-6 rounded-full bg-current opacity-50" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                    </div>
                  )}
                  {preset.id === "wide_banner" && (
                    <div
                      className="mb-auto flex w-full flex-col gap-1 rounded border p-1"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-card)",
                      }}
                    >
                      <div className="h-1 w-12 rounded-full bg-current opacity-55" />
                      <div className="grid grid-cols-2 gap-0.5">
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                      </div>
                    </div>
                  )}
                  {preset.id === "narrow_sidebar" && (
                    <div
                      className="ml-auto flex h-full w-6 flex-col gap-0.5 rounded border p-1"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-card)",
                      }}
                    >
                      <div className="h-1 w-full rounded-full bg-current opacity-50" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-20" />
                    </div>
                  )}
                  {preset.id === "subtitle_ticker" && (
                    <div
                      className="mt-auto flex w-full flex-col gap-1 rounded border p-1"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-card)",
                      }}
                    >
                      <div className="h-1 w-14 rounded-full bg-current opacity-55" />
                      <div className="grid grid-cols-4 gap-0.5">
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                        <div className="h-1.5 rounded-sm bg-current opacity-25" />
                      </div>
                    </div>
                  )}
                  {preset.id === "focus_reading" && (
                    <div
                      className="flex h-11 w-16 flex-col gap-1 rounded border p-1.5"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-card)",
                      }}
                    >
                      <div className="h-1.5 w-10 rounded-full bg-current opacity-60" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-25" />
                      <div className="h-1.5 w-full rounded-sm bg-current opacity-25" />
                    </div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-[var(--ps-text)]">
                      {t(`profilesPage.overlayPresets.${preset.id}.name`)}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 font-mono text-[10px]"
                    style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                  >
                    {t(`profilesPage.overlayPresets.${preset.id}.tag`)}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[var(--ps-text-muted)]">
                    {t(`profilesPage.overlayPresets.${preset.id}.desc`)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {lastRawMouse && (
        <div
          className="rounded-lg border px-3 py-1.5 font-mono text-[11px]"
          style={{
            borderColor: "color-mix(in srgb, var(--ps-info) 35%, transparent)",
            backgroundColor: "var(--ps-info-soft)",
            color: "var(--ps-text)",
          }}
        >
          {t("profilesPage.liveRawMouse")}
          <span className="font-semibold text-[var(--ps-info)]">{lastRawMouse}</span>
        </div>
      )}

      {statusMessage && (
        <div
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
            backgroundColor: "var(--ps-positive-soft)",
            color: "var(--ps-positive)",
          }}
        >
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-12 items-start gap-5">
        {/* Left: Profile Selector List */}
        <aside className="ps-surface-card col-span-12 space-y-1 p-2 lg:col-span-4 xl:col-span-3">
          {profiles.map((p) => {
            const isSelected = p.id === draft.id;
            const isActive = p.id === overlay.activeProfileId;
            const archetypeLabel =
              p.archetype === "turn_based"
                ? t("profilesPage.archetypeTurnBased")
                : p.archetype === "action_bar"
                  ? t("profilesPage.archetypeActionBar")
                  : t("profilesPage.archetypeDesktopCard");
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                className="flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition"
                style={{
                  borderColor: isSelected ? "var(--ps-accent)" : "transparent",
                  backgroundColor: isSelected ? "var(--ps-accent-soft)" : "transparent",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-xs"
                    style={{
                      color: isSelected ? "var(--ps-text)" : "var(--ps-text-secondary)",
                      fontWeight: isSelected ? 600 : 500,
                    }}
                  >
                    {p.name}
                  </span>
                  {isActive && (
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: "var(--ps-positive-soft)",
                        color: "var(--ps-positive)",
                      }}
                    >
                      {t("profilesPage.activeBadge")}
                    </span>
                  )}
                </div>
                <div className="truncate text-[10.5px] text-[var(--ps-text-muted)]">
                  <span>{archetypeLabel}</span>
                  {p.processNames.length > 0 && (
                    <span className="font-mono"> · {p.processNames.slice(0, 2).join(", ")}</span>
                  )}
                </div>
              </button>
            );
          })}
        </aside>

        {/* Right: Tabbed Profile Editor */}
        <section className="ps-surface-card col-span-12 space-y-5 p-5 lg:col-span-8 xl:col-span-9">
          {/* Selected Profile Title & Action Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-semibold tracking-tight text-[var(--ps-text)]">
                  {draft.name || t("profilesPage.customProfileDefaultName")}
                </h2>
                {draft.id === overlay.activeProfileId && (
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "var(--ps-positive-soft)",
                      color: "var(--ps-positive)",
                    }}
                  >
                    {t("profilesPage.activeBadge")}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                <span>
                  {draft.archetype === "turn_based"
                    ? t("profilesPage.archetypeTurnBased")
                    : draft.archetype === "action_bar"
                      ? t("profilesPage.archetypeActionBar")
                      : t("profilesPage.archetypeDesktopCard")}
                </span>
                <span>·</span>
                <span className="font-mono">
                  X {draft.x} · Y {draft.y} · W {draft.width} × H {draft.height}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {draft.isBuiltin ? (
                <button
                  type="button"
                  onClick={() => void handleResetBuiltin()}
                  className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t("profilesPage.resetDefault")}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-90"
                  style={{
                    borderColor: "color-mix(in srgb, var(--ps-negative) 35%, transparent)",
                    backgroundColor: "var(--ps-negative-soft)",
                    color: "var(--ps-negative)",
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t("profilesPage.deleteProfile")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await handleSave();
                  const next = await setOverlayProfile(draft.id, draft.opacity);
                  onOverlayStateChange(next);
                }}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium transition hover:opacity-90"
                style={{
                  borderColor: "var(--ps-accent)",
                  backgroundColor: "var(--ps-accent-soft)",
                  color: "var(--ps-accent)",
                }}
              >
                {t("profilesPage.saveAndActivate")}
              </button>

              <button
                type="button"
                onClick={() => void handleSave()}
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{t("profilesPage.saveChanges")}</span>
              </button>
            </div>
          </div>

          {/* Linear-Style 1px Hairline Horizontal Sub-Tabs */}
          <div className="border-b border-[var(--ps-hairline)]">
            <nav
              role="tablist"
              aria-label={t("profilesPage.editorTabs.navAriaLabel")}
              className="-mb-px flex items-center gap-6 overflow-x-auto"
            >
              {EDITOR_TABS.map((tab) => {
                const active = editorTab === tab.id;
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`profile-editor-tab-${tab.id}`}
                    aria-selected={active}
                    aria-controls={`profile-editor-tabpanel-${tab.id}`}
                    onClick={() => {
                      setRecordingSlot(null);
                      setRecordingGamepadSlot(null);
                      setEditorTab(tab.id);
                    }}
                    className="relative inline-flex shrink-0 items-center gap-2 bg-transparent pb-3 pt-1 text-[13px] transition-colors focus-visible:outline-none"
                    style={{
                      color: active ? "var(--ps-text)" : "var(--ps-text-secondary)",
                      fontWeight: active ? 600 : 500,
                    }}
                  >
                    <Icon
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                    />
                    <span>{t(`profilesPage.editorTabs.${tab.id}`)}</span>
                    {tab.id === "smart" && currentSmartCfg.enabled && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: "var(--ps-positive)" }}
                      />
                    )}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[2px] rounded-full"
                        style={{ backgroundColor: "var(--ps-accent)" }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Tab 1: Overlay & Processes */}
          {editorTab === "overlay" && (
            <div
              role="tabpanel"
              id="profile-editor-tabpanel-overlay"
              aria-labelledby="profile-editor-tab-overlay"
              className="space-y-5"
            >
              {/* Core Profile & Overlay Appearance */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.profileNameLabel")}
                    </label>
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.safetyTierLabel")}
                    </label>
                    <select
                      value={draft.safetyTier}
                      onChange={(e) => {
                        const tier = e.target.value as SafetyTier;
                        const nextInterval =
                          tier === "offline_emulator" ? draft.autoPauseIntervalSec : 0;
                        setAutoPauseIntervalInput(String(nextInterval));
                        setDraft({
                          ...draft,
                          safetyTier: tier,
                          autoPauseOnStudy:
                            tier === "offline_emulator" ? draft.autoPauseOnStudy : false,
                          dpadRealtimeEnabled:
                            tier === "offline_emulator" ? draft.dpadRealtimeEnabled : false,
                          autoPauseIntervalSec: nextInterval,
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="online_strict">{t("profilesPage.safetyOnlineStrict")}</option>
                      <option value="offline_emulator">
                        {t("profilesPage.safetyOfflineEmulator")}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.archetypeLabel")}
                    </label>
                    <select
                      value={draft.archetype}
                      onChange={(e) =>
                        setDraft({ ...draft, archetype: e.target.value as ProfileArchetype })
                      }
                      className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="turn_based">{t("profilesPage.archetypeTurnBased")}</option>
                      <option value="action_bar">{t("profilesPage.archetypeActionBar")}</option>
                      <option value="desktop_card">
                        {t("profilesPage.archetypeDesktopCard")}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.cardFilterLabel")}
                    </label>
                    <select
                      value={draft.cardFilter}
                      onChange={(e) =>
                        setDraft({ ...draft, cardFilter: e.target.value as CardFilter })
                      }
                      className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="all">{t("profilesPage.filterAll")}</option>
                      <option value="mcq">{t("profilesPage.filterMcq")}</option>
                      <option value="cloze">{t("profilesPage.filterCloze")}</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.defaultOpacity")}</span>
                      <span className="font-mono">{Math.round(draft.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1}
                      step={0.02}
                      value={draft.opacity}
                      onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.hoverWakeupDelay")}</span>
                      <span className="font-mono">
                        {draft.hoverWakeupMs ? `${draft.hoverWakeupMs} ms` : "OFF"}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={600}
                      step={50}
                      value={draft.hoverWakeupMs ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setDraft({ ...draft, hoverWakeupMs: v > 0 ? v : null });
                      }}
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text)]">
                    <input
                      type="checkbox"
                      checked={draft.clickThroughDefault}
                      onChange={(e) =>
                        setDraft({ ...draft, clickThroughDefault: e.target.checked })
                      }
                    />
                    <span>{t("profilesPage.lockClickThroughDefault")}</span>
                  </label>

                  <div className="flex items-center gap-2.5 text-[11px] text-[var(--ps-text-secondary)]">
                    <span className="font-mono">
                      ({draft.x}, {draft.y}) · {draft.width}×{draft.height}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCaptureGeometry()}
                      className="ps-btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-xs"
                    >
                      <Crosshair className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>{t("profilesPage.captureOverlayPos")}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Bound Game Processes (.exe) */}
              <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-5">
                <div className="flex items-center justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("profilesPage.boundProcesses")}</span>
                  {overlay.lastDetectedExe && (
                    <button
                      type="button"
                      onClick={() => addProcessName(overlay.lastDetectedExe!)}
                      className="font-mono text-[var(--ps-accent)] hover:underline"
                    >
                      + {overlay.lastDetectedExe}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.processNames.map((exe) => (
                    <span
                      key={exe}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-0.5 font-mono text-[11px] text-[var(--ps-text)]"
                    >
                      {exe}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            processNames: draft.processNames.filter((p) => p !== exe),
                          })
                        }
                        className="text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={newExeInput}
                    onChange={(e) => setNewExeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProcessName(newExeInput);
                    }}
                    placeholder="e.g. dwrg.exe"
                    className="min-w-[160px] flex-1 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => addProcessName(newExeInput)}
                    className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs font-medium"
                  >
                    {t("profilesPage.addProcessBtn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleProcessPicker("bound")}
                    className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  >
                    <AppWindow className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{t("profilesPage.pickRunningWindowBtn")}</span>
                  </button>
                </div>
                {pickerAnchor === "bound" && renderRunningWindowPicker()}
              </div>

              {/* Offline / Emulator Auto-Pause Settings */}
              {draft.safetyTier === "offline_emulator" && (
                <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-5">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[var(--ps-text)]">
                    <div>
                      <div>{t("profilesPage.dpadRealtimeTitle")}</div>
                      <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                        {t("profilesPage.dpadRealtimeDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.dpadRealtimeEnabled}
                      onChange={(e) =>
                        setDraft({ ...draft, dpadRealtimeEnabled: e.target.checked })
                      }
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-[var(--ps-hairline)] pt-3 text-xs text-[var(--ps-text)]">
                    <span>{t("profilesPage.autoPauseOnChord")}</span>
                    <input
                      type="checkbox"
                      checked={draft.autoPauseOnStudy}
                      onChange={(e) =>
                        setDraft({ ...draft, autoPauseOnStudy: e.target.checked })
                      }
                    />
                  </label>

                  <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.periodicAutoPauseLabel")}</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          value={autoPauseIntervalInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setAutoPauseIntervalInput(raw);
                            if (raw.trim() === "") return;
                            const parsed = Math.floor(Number(raw));
                            if (Number.isFinite(parsed) && parsed >= 0) {
                              setDraft({
                                ...draft,
                                autoPauseIntervalSec: parsed,
                              });
                            }
                          }}
                          onBlur={() => {
                            const parsed = Math.max(
                              0,
                              Math.floor(Number(autoPauseIntervalInput) || 0),
                            );
                            setAutoPauseIntervalInput(String(parsed));
                            if (parsed !== draft.autoPauseIntervalSec) {
                              setDraft({
                                ...draft,
                                autoPauseIntervalSec: parsed,
                              });
                            }
                          }}
                          placeholder="0"
                          className="w-24 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-center font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                        />
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          {t("profilesPage.secondsUnit")}
                        </span>
                      </div>
                    </div>

                    {draft.autoPauseIntervalSec > 0 && (
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--ps-text-secondary)]">
                        <span>{t("profilesPage.cardsPerPauseLabel")}</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            value={autoPauseQuotaInput}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setAutoPauseQuotaInput(raw);
                              if (raw.trim() === "") return;
                              const parsed = Math.floor(Number(raw));
                              if (Number.isFinite(parsed) && parsed >= 1) {
                                setDraft({
                                  ...draft,
                                  autoPauseCardQuota: parsed,
                                });
                              }
                            }}
                            onBlur={() => {
                              const parsed = Math.max(
                                1,
                                Math.floor(Number(autoPauseQuotaInput) || 1),
                              );
                              setAutoPauseQuotaInput(String(parsed));
                              if (parsed !== draft.autoPauseCardQuota) {
                                setDraft({
                                  ...draft,
                                  autoPauseCardQuota: parsed,
                                });
                              }
                            }}
                            placeholder="1"
                            className="w-24 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-center font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                          />
                          <span className="text-[11px] text-[var(--ps-text-muted)]">
                            {t("profilesPage.cardsUnit")}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Live Auto-Pause Diagnostics Strip */}
                    {(() => {
                      const isProfileActive = overlay.activeProfileId === draft.id;
                      const fgExe = liveFgExe || overlay.lastDetectedExe || null;
                      const isSelfForeground =
                        Boolean(fgExe && fgExe.trim().toLowerCase() === "playscholar.exe");
                      const fgMatched = Boolean(
                        fgExe &&
                          !isSelfForeground &&
                          draft.processNames.some(
                            (p) => p.trim().toLowerCase() === fgExe.trim().toLowerCase(),
                          ),
                      );
                      const savedProcList = (selectedProfile?.processNames ?? [])
                        .map((p) => p.trim().toLowerCase())
                        .sort()
                        .join(",");
                      const draftProcList = draft.processNames
                        .map((p) => p.trim().toLowerCase())
                        .sort()
                        .join(",");
                      const targetsUnsaved = savedProcList !== draftProcList;
                      const intervalUnsaved =
                        isProfileActive &&
                        draft.autoPauseIntervalSec !== overlay.autoPauseIntervalSec;
                      const canQuickAddExternal = Boolean(
                        lastExternalExe &&
                          !draft.processNames.some(
                            (p) =>
                              p.trim().toLowerCase() === lastExternalExe.trim().toLowerCase(),
                          ),
                      );
                      const countdownText =
                        overlay.autoPauseCountdownSec !== null
                          ? `${Math.floor(overlay.autoPauseCountdownSec / 60)}:${String(
                              overlay.autoPauseCountdownSec % 60,
                            ).padStart(2, "0")}`
                          : null;

                      return (
                        <div className="space-y-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2.5 text-[11px]">
                          {/* Row 1: Bound Target Processes */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-[var(--ps-text-secondary)]">
                              <span>{t("profilesPage.boundTargetsLabel")}</span>
                              {draft.processNames.length === 0 ? (
                                <span className="text-[var(--ps-text-muted)]">
                                  {t("profilesPage.noBoundTargets")}
                                </span>
                              ) : (
                                draft.processNames.map((exe) => (
                                  <span
                                    key={exe}
                                    className="rounded px-1.5 py-0.5 font-mono text-[10.5px] font-medium"
                                    style={{
                                      backgroundColor: "var(--ps-positive-soft)",
                                      color: "var(--ps-positive)",
                                    }}
                                  >
                                    {exe}
                                  </span>
                                ))
                              )}
                              {targetsUnsaved && (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: "var(--ps-warning-soft)",
                                    color: "var(--ps-warning)",
                                  }}
                                >
                                  {t("profilesPage.unsavedTargetsHint")}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {canQuickAddExternal && lastExternalExe && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    addProcessName(lastExternalExe);
                                    flashMessage(
                                      t("profilesPage.addedProcessToast", {
                                        exe: lastExternalExe,
                                      }),
                                    );
                                  }}
                                  className="rounded border border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-accent)] hover:opacity-90"
                                  title={t("profilesPage.addExternalProcessTitle")}
                                >
                                  + {lastExternalExe}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleProcessPicker("diagnostic")}
                                className="ps-btn-secondary inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-medium"
                              >
                                <AppWindow className="h-3 w-3 text-[var(--ps-accent)]" />
                                <span>{t("profilesPage.pickRunningWindowBtn")}</span>
                              </button>
                            </div>
                          </div>
                          {pickerAnchor === "diagnostic" && (
                            <div className="pt-1">{renderRunningWindowPicker()}</div>
                          )}

                          {/* Row 2: Live Foreground Focus Status */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--ps-hairline)] pt-1.5">
                            <span className="text-[var(--ps-text-secondary)]">
                              {t("profilesPage.foregroundLabel")}
                            </span>
                            {isSelfForeground ? (
                              <div className="flex items-center gap-1.5">
                                <span className="text-[var(--ps-text-muted)]">
                                  {t("profilesPage.selfForegroundHint")}
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: "var(--ps-card)",
                                    color: "var(--ps-text-secondary)",
                                  }}
                                >
                                  {t("profilesPage.waitingGameBadge")}
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[var(--ps-text)]">
                                  {fgExe ?? t("profilesPage.detecting")}
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: fgMatched
                                      ? "var(--ps-positive-soft)"
                                      : "var(--ps-card)",
                                    color: fgMatched
                                      ? "var(--ps-positive)"
                                      : "var(--ps-text-muted)",
                                  }}
                                >
                                  {fgMatched
                                    ? t("profilesPage.matched")
                                    : t("profilesPage.notMatched")}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--ps-hairline)] pt-1.5">
                            <span className="text-[var(--ps-text-secondary)]">
                              {t("profilesPage.timerStatusLabel")}
                            </span>
                            {!isProfileActive ? (
                              <span className="text-[var(--ps-warning)]">
                                {t("profilesPage.profileNotActive")}
                              </span>
                            ) : intervalUnsaved ? (
                              <span className="text-[var(--ps-warning)]">
                                {t("profilesPage.unsavedInterval")}
                              </span>
                            ) : overlay.autoPauseIntervalSec <= 0 ? (
                              <span className="text-[var(--ps-text-muted)]">
                                {t("profilesPage.timerOff")}
                              </span>
                            ) : overlay.gamepadStudyMode &&
                              overlay.autoPauseRemainingCards > 0 ? (
                              <span
                                className="rounded px-1.5 py-0.5 font-medium"
                                style={{
                                  backgroundColor: "var(--ps-warning-soft)",
                                  color: "var(--ps-warning)",
                                }}
                              >
                                {t("profilesPage.pausedCardsLeft", {
                                  count: overlay.autoPauseRemainingCards,
                                })}
                              </span>
                            ) : countdownText ? (
                              <span className="flex items-center gap-1.5 font-mono text-[var(--ps-info)]">
                                <Timer size={14} strokeWidth={1.75} className="shrink-0" />
                                <span>{countdownText}</span>
                                <span className="font-sans text-[10px] text-[var(--ps-text-muted)]">
                                  {fgMatched
                                    ? t("profilesPage.timerRunning")
                                    : t("profilesPage.timerPausedUntilFocus")}
                                </span>
                              </span>
                            ) : (
                              <span className="text-[var(--ps-text-secondary)]">
                                {t("profilesPage.waitingEmulatorFocus", {
                                  sec: overlay.autoPauseIntervalSec,
                                })}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-hairline)] pt-3 text-xs text-[var(--ps-text-secondary)]">
                    <span>{t("profilesPage.emulatorPauseKeyLabel")}</span>
                    <input
                      value={draft.emulatorPauseKey}
                      onChange={(e) =>
                        setDraft({ ...draft, emulatorPauseKey: e.target.value })
                      }
                      placeholder="F5"
                      className="w-24 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-center font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Controls & Gamepad */}
          {editorTab === "controls" && (
            <div
              role="tabpanel"
              id="profile-editor-tabpanel-controls"
              aria-labelledby="profile-editor-tab-controls"
              className="space-y-4"
            >
              {/* Control Scheme Switcher (Keyboard & Mouse vs. Gamepad) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-hairline)] pb-3">
                <div className="inline-flex items-center rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingGamepadSlot(null);
                      setControlTab("kbm");
                    }}
                    className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition"
                    style={{
                      backgroundColor:
                        controlTab === "kbm" ? "var(--ps-card)" : "transparent",
                      color:
                        controlTab === "kbm"
                          ? "var(--ps-text)"
                          : "var(--ps-text-secondary)",
                      boxShadow:
                        controlTab === "kbm" ? "0 1px 2px rgba(0, 0, 0, 0.14)" : "none",
                    }}
                  >
                    <Keyboard className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{t("profilesPage.tabKbm")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingSlot(null);
                      setControlTab("gamepad");
                    }}
                    className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition"
                    style={{
                      backgroundColor:
                        controlTab === "gamepad" ? "var(--ps-card)" : "transparent",
                      color:
                        controlTab === "gamepad"
                          ? "var(--ps-text)"
                          : "var(--ps-text-secondary)",
                      boxShadow:
                        controlTab === "gamepad" ? "0 1px 2px rgba(0, 0, 0, 0.14)" : "none",
                    }}
                  >
                    <Gamepad2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{t("profilesPage.tabGamepad")}</span>
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: overlay.gamepadEnabled
                          ? "var(--ps-positive)"
                          : "var(--ps-text-muted)",
                      }}
                    />
                  </button>
                </div>

                {controlTab === "kbm" ? (
                  duplicateKeys.size > 0 && (
                    <span className="flex items-center gap-1 text-xs text-[var(--ps-warning)]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{t("profilesPage.duplicateHotkey")}</span>
                    </span>
                  )
                ) : (
                  <div className="flex items-center gap-2">
                    {overlay.gamepadStudyMode && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--ps-positive-soft)",
                          color: "var(--ps-positive)",
                        }}
                      >
                        {t("profilesPage.studyModeOn")}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const next = await setGamepadEnabled(!overlay.gamepadEnabled);
                        onOverlayStateChange(next);
                      }}
                      className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                      style={{
                        borderColor: overlay.gamepadEnabled
                          ? "color-mix(in srgb, var(--ps-positive) 45%, transparent)"
                          : "var(--ps-hairline-strong)",
                        backgroundColor: overlay.gamepadEnabled
                          ? "var(--ps-positive-soft)"
                          : "var(--ps-raised)",
                        color: overlay.gamepadEnabled
                          ? "var(--ps-positive)"
                          : "var(--ps-text-secondary)",
                      }}
                    >
                      {overlay.gamepadEnabled
                        ? t("profilesPage.gamepadListenOn")
                        : t("profilesPage.gamepadListenOff")}
                    </button>
                  </div>
                )}
              </div>

              {controlTab === "kbm" ? (
                <div className="space-y-4">
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {t("profilesPage.kbmHint")}
                  </p>

                  {/* One-Click Hybrid & Keyboard Combo Templates */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[var(--ps-text-muted)]">
                      {t("profilesPage.kbmPresetsLabel")}
                    </span>
                    {KEYMAP_TEMPLATES.map((tpl) => {
                      const tplLabel = t(`profilesPage.keymapTemplates.${tpl.id}`);
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setDraft({
                              ...draft,
                              hotkeys: structuredClone(tpl.hotkeys),
                            });
                            flashMessage(t("profilesPage.appliedKbmToast", { name: tplLabel }));
                          }}
                          className="rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-[11px] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                        >
                          {tplLabel}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setDraft({
                          ...draft,
                          hotkeys: { ...draft.hotkeys, choices: ["", "", "", ""] },
                        });
                      }}
                      className="ml-auto rounded-md border border-[var(--ps-hairline)] px-2 py-1 text-[11px] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)] hover:text-[var(--ps-text)]"
                      title={t("profilesPage.clearDirectKeysTitle")}
                    >
                      {t("profilesPage.clearDirectKeys")}
                    </button>
                  </div>

                  <div className="divide-y divide-[var(--ps-hairline)] border-t border-[var(--ps-hairline)]">
                    {hotkeyRows.map((row) => {
                      const isRecording = recordingSlot === row.slot;
                      const isDup = Boolean(row.value) && duplicateKeys.has(row.value);
                      const quickMouseOptions: { token: string; label: string }[] =
                        row.slot === "prevOption"
                          ? [
                              { token: "MouseWheelUp", label: t("profilesPage.mouseWheelUp") },
                              { token: "MouseX1", label: t("profilesPage.mouseBack") },
                              { token: "MouseX2", label: t("profilesPage.mouseForward") },
                            ]
                          : row.slot === "nextOption"
                            ? [
                                { token: "MouseWheelDown", label: t("profilesPage.mouseWheelDown") },
                                { token: "MouseX2", label: t("profilesPage.mouseForward") },
                                { token: "MouseX1", label: t("profilesPage.mouseBack") },
                              ]
                            : row.slot === "flip" ||
                                row.slot === "replayVoice" ||
                                row.slot === "peekSource" ||
                                row.slot === "flagReview" ||
                                row.slot === "toggleLock" ||
                                row.slot === "panic"
                              ? [
                                  { token: "MouseX2", label: t("profilesPage.mouseForward") },
                                  { token: "MouseX1", label: t("profilesPage.mouseBack") },
                                  { token: "MouseMiddle", label: t("profilesPage.mouseMiddle") },
                                ]
                              : [];

                      return (
                        <div
                          key={row.slot}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <span className="text-xs text-[var(--ps-text)]">{row.label}</span>
                          <div className="flex items-center gap-1">
                            {quickMouseOptions.map((opt) => {
                              const isSelected = row.value === opt.token;
                              return (
                                <button
                                  key={opt.token}
                                  type="button"
                                  onClick={() => bindSlot(row.slot, opt.token)}
                                  className="rounded border px-1.5 py-0.5 text-[11px] font-medium transition"
                                  style={{
                                    borderColor: isSelected
                                      ? "var(--ps-accent)"
                                      : "var(--ps-hairline-strong)",
                                    backgroundColor: isSelected
                                      ? "var(--ps-accent-soft)"
                                      : "var(--ps-raised)",
                                    color: isSelected
                                      ? "var(--ps-accent)"
                                      : "var(--ps-text-secondary)",
                                  }}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => setRecordingSlot(isRecording ? null : row.slot)}
                              className="min-w-28 rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-150"
                              style={{
                                borderColor: isRecording
                                  ? "var(--ps-accent)"
                                  : isDup
                                    ? "var(--ps-negative)"
                                    : row.value
                                      ? "var(--ps-hairline-strong)"
                                      : "var(--ps-hairline)",
                                backgroundColor: isRecording
                                  ? "var(--ps-accent-soft)"
                                  : row.value
                                    ? "var(--ps-card)"
                                    : "var(--ps-raised)",
                                color: isRecording
                                  ? "var(--ps-accent)"
                                  : isDup
                                    ? "var(--ps-negative)"
                                    : row.value
                                      ? "var(--ps-text)"
                                      : "var(--ps-text-muted)",
                              }}
                            >
                              {isRecording
                                ? t("profilesPage.pressKeyOrMouse")
                                : row.value
                                  ? formatHotkeyLabel(row.value)
                                  : t("profilesPage.unbound")}
                            </button>
                            {row.value && (
                              <button
                                type="button"
                                onClick={() => bindSlot(row.slot, "")}
                                className="rounded px-1.5 py-1 text-[11px] text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                                title={t("profilesPage.unbindTitle")}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (() => {
                const activePad = getGamepadTypePreset(gamepadType);
                const padLabels = activePad.labels;
                const gamepadRows: {
                  slot: GamepadSlot;
                  label: string;
                  value: string;
                  hint?: string;
                  accent?: boolean;
                }[] = [
                  {
                    slot: "choice0",
                    label: t("profilesPage.slots.choice0"),
                    value: activeGamepadBindings.choices[0],
                  },
                  {
                    slot: "choice1",
                    label: t("profilesPage.slots.choice1"),
                    value: activeGamepadBindings.choices[1],
                  },
                  {
                    slot: "choice2",
                    label: t("profilesPage.slots.choice2"),
                    value: activeGamepadBindings.choices[2],
                  },
                  {
                    slot: "choice3",
                    label: t("profilesPage.slots.choice3"),
                    value: activeGamepadBindings.choices[3],
                  },
                  {
                    slot: "prevOption",
                    label: t("profilesPage.slots.prevOptionPad"),
                    value: activeGamepadBindings.prevOption,
                    hint: activeGamepadBindings.stickNavEnabled
                      ? t("profilesPage.slots.stickUpHint")
                      : undefined,
                  },
                  {
                    slot: "nextOption",
                    label: t("profilesPage.slots.nextOptionPad"),
                    value: activeGamepadBindings.nextOption,
                    hint: activeGamepadBindings.stickNavEnabled
                      ? t("profilesPage.slots.stickDownHint")
                      : undefined,
                  },
                  {
                    slot: "flip",
                    label: t("profilesPage.slots.flip"),
                    value: activeGamepadBindings.flip,
                  },
                  {
                    slot: "replayVoice",
                    label: t("profilesPage.slots.replayVoice"),
                    value: activeGamepadBindings.replayVoice,
                  },
                  {
                    slot: "peekSource",
                    label: t("profilesPage.slots.peekSource"),
                    value: activeGamepadBindings.peekSource,
                  },
                  {
                    slot: "flagReview",
                    label: t("profilesPage.slots.flagReview"),
                    value: activeGamepadBindings.flagReview,
                  },
                  {
                    slot: "toggleStudy",
                    label: t("profilesPage.slots.toggleStudy"),
                    value: activeGamepadBindings.toggleStudy,
                    accent: true,
                  },
                  {
                    slot: "panic",
                    label: t("profilesPage.slots.panicPad"),
                    value: activeGamepadBindings.panic,
                  },
                ];
                return (
                  <div className="space-y-4">
                    {/* Gamepad Hardware Layout Picker (Xbox / Switch / PlayStation) */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--ps-text)]">
                          {t("profilesPage.gamepadTypeSection")}
                        </span>
                        {lastGamepad && (
                          <span
                            className="rounded border px-2 py-0.5 font-mono text-[10px]"
                            style={{
                              borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
                              backgroundColor: "var(--ps-positive-soft)",
                              color: "var(--ps-positive)",
                            }}
                          >
                            {t("profilesPage.gamepadLiveSignal", {
                              signal: formatGamepadToken(gamepadType, lastGamepad),
                            })}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {GAMEPAD_TYPE_PRESETS.map((preset) => {
                          const active = gamepadType === preset.id;
                          const presetName = t(`profilesPage.gamepadTypes.${preset.id}.name`);
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                setGamepadType(preset.id);
                                void saveGamepadTypeId(preset.id);
                                flashMessage(
                                  t("profilesPage.switchedGamepadTypeToast", { name: presetName }),
                                );
                              }}
                              className="flex flex-col items-start rounded-lg border px-3 py-2 text-left transition"
                              style={{
                                borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                                backgroundColor: active
                                  ? "var(--ps-accent-soft)"
                                  : "var(--ps-raised)",
                                color: active ? "var(--ps-text)" : "var(--ps-text-secondary)",
                              }}
                            >
                              <span className="text-xs font-medium text-[var(--ps-text)]">
                                {presetName}
                              </span>
                              <span className="mt-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                                {preset.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[11px] text-[var(--ps-text-muted)]">
                        {t(`profilesPage.gamepadTypes.${activePad.id}.hint`)}
                      </div>
                    </div>

                    {/* Gamepad Presets */}
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--ps-hairline)] pt-4">
                      <span className="mr-1 text-[11px] text-[var(--ps-text-muted)]">
                        {t("profilesPage.gamepadPresetsLabel")}
                      </span>
                      {GAMEPAD_BINDING_TEMPLATES.map((tpl) => {
                        const tplLabel = t(`profilesPage.gamepadTemplates.${tpl.id}`);
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => {
                              void commitGamepadBindings(
                                structuredClone(tpl.bindings),
                                t("profilesPage.appliedGamepadTemplateToast", { name: tplLabel }),
                              );
                            }}
                            className="rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-[11px] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                          >
                            {tplLabel}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          void commitGamepadBindings(
                            { ...activeGamepadBindings, choices: ["", "", "", ""] },
                            t("profilesPage.clearedGamepadDirectToast"),
                          );
                        }}
                        className="ml-auto rounded-md border border-[var(--ps-hairline)] px-2 py-1 text-[11px] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)] hover:text-[var(--ps-text)]"
                      >
                        {t("profilesPage.clearGamepadDirect")}
                      </button>
                    </div>

                    {/* Analog Stick Navigation Toggle + Recording Hint */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-hairline)] pt-4 text-[11px]">
                      <span className="text-[var(--ps-text-muted)]">
                        {t("profilesPage.gamepadRecordHint")}
                      </span>
                      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[var(--ps-text)]">
                        <input
                          type="checkbox"
                          checked={activeGamepadBindings.stickNavEnabled}
                          onChange={(e) => {
                            void commitGamepadBindings({
                              ...activeGamepadBindings,
                              stickNavEnabled: e.target.checked,
                            });
                          }}
                        />
                        <span>{t("profilesPage.stickNavLabel")}</span>
                      </label>
                    </div>

                    {/* Independent Opt-In Gamepad Micro-Rumble Feedback */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ps-hairline)] pt-4 text-[11px]">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-[var(--ps-text)]">
                            {t("profilesPage.feedback.title")}
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                            style={{
                              backgroundColor: feedbackSettings.gamepadRumbleEnabled
                                ? "var(--ps-accent-soft)"
                                : "var(--ps-raised)",
                              color: feedbackSettings.gamepadRumbleEnabled
                                ? "var(--ps-accent)"
                                : "var(--ps-text-muted)",
                            }}
                          >
                            {feedbackSettings.gamepadRumbleEnabled
                              ? t("profilesPage.feedback.badgeOn")
                              : t("profilesPage.feedback.badgeOff")}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-secondary)]">
                          {t("profilesPage.feedback.desc")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ps-text)]">
                          <input
                            type="checkbox"
                            checked={feedbackSettings.gamepadRumbleEnabled}
                            onChange={(e) =>
                              updateFeedbackSettings({
                                ...feedbackSettings,
                                gamepadRumbleEnabled: e.target.checked,
                              })
                            }
                          />
                          <span>{t("profilesPage.feedback.enableLabel")}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void triggerGamepadRumble("combo", true)}
                          className="ps-btn-secondary rounded-md px-2.5 py-1 text-[11px] font-medium"
                        >
                          {t("profilesPage.feedback.testBtn")}
                        </button>
                      </div>
                    </div>

                    {/* Section 1: Editable Pause / Study Mode Bindings */}
                    <div className="space-y-2 border-t border-[var(--ps-hairline)] pt-4">
                      <div className="text-[11px] font-medium text-[var(--ps-accent)]">
                        {t("profilesPage.pauseStudyBindingsHeader", {
                          name: t(`profilesPage.gamepadTypes.${activePad.id}.name`),
                        })}
                      </div>
                      <div className="divide-y divide-[var(--ps-hairline)]">
                        {gamepadRows.map((row) => {
                          const isRecording = recordingGamepadSlot === row.slot;
                          const displayLabel = formatGamepadToken(gamepadType, row.value);
                          return (
                            <div
                              key={row.slot}
                              className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs text-[var(--ps-text)]">{row.label}</span>
                                {row.hint && (
                                  <span className="rounded bg-[var(--ps-raised)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-muted)]">
                                    {row.hint}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRecordingGamepadSlot(isRecording ? null : row.slot)
                                  }
                                  className="min-w-28 rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-150"
                                  style={{
                                    borderColor: isRecording
                                      ? "var(--ps-accent)"
                                      : row.accent && row.value
                                        ? "var(--ps-accent)"
                                        : row.value
                                          ? "var(--ps-hairline-strong)"
                                          : "var(--ps-hairline)",
                                    backgroundColor: isRecording
                                      ? "var(--ps-accent-soft)"
                                      : row.accent && row.value
                                        ? "var(--ps-accent-soft)"
                                        : row.value
                                          ? "var(--ps-card)"
                                          : "var(--ps-raised)",
                                    color: isRecording
                                      ? "var(--ps-accent)"
                                      : row.value
                                        ? "var(--ps-text)"
                                        : "var(--ps-text-muted)",
                                  }}
                                >
                                  {isRecording
                                    ? t("profilesPage.pressGamepadButton")
                                    : displayLabel || t("profilesPage.unbound")}
                                </button>
                                {row.value && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = assignGamepadSlotUnique(
                                        activeGamepadBindings,
                                        row.slot,
                                        "",
                                      );
                                      void commitGamepadBindings(next);
                                    }}
                                    className="rounded px-1.5 py-1 text-[11px] text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                                    title={t("profilesPage.unbindTitle")}
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Section 2: Real-Time D-Pad Bindings (No Pause) */}
                    <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--ps-positive)]">
                          {t("profilesPage.dpadSectionTitle")}
                        </span>
                        {draft.safetyTier === "offline_emulator" ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                dpadRealtimeEnabled: !draft.dpadRealtimeEnabled,
                              })
                            }
                            className="rounded border px-2 py-0.5 text-[10px] font-medium transition"
                            style={{
                              borderColor: draft.dpadRealtimeEnabled
                                ? "color-mix(in srgb, var(--ps-positive) 45%, transparent)"
                                : "var(--ps-hairline-strong)",
                              backgroundColor: draft.dpadRealtimeEnabled
                                ? "var(--ps-positive-soft)"
                                : "var(--ps-raised)",
                              color: draft.dpadRealtimeEnabled
                                ? "var(--ps-positive)"
                                : "var(--ps-text-secondary)",
                            }}
                          >
                            {draft.dpadRealtimeEnabled
                              ? t("profilesPage.dpadEnabled")
                              : t("profilesPage.dpadOffClickEnable")}
                          </button>
                        ) : (
                          <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 py-0.5 text-[10px] text-[var(--ps-text-muted)]">
                            {t("profilesPage.dpadRequiresOffline")}
                          </span>
                        )}
                      </div>
                      <div
                        className={`grid grid-cols-2 gap-2 ${
                          draft.safetyTier === "offline_emulator" && draft.dpadRealtimeEnabled
                            ? ""
                            : "opacity-55"
                        }`}
                      >
                        {[
                          { label: t("profilesPage.dpadPrevOption"), key: padLabels.dpadUp },
                          { label: t("profilesPage.dpadNextOption"), key: padLabels.dpadDown },
                          { label: t("profilesPage.dpadFlipConfirm"), key: padLabels.dpadRight },
                          { label: t("profilesPage.dpadReplayVoice"), key: padLabels.dpadLeft },
                        ].map((item) => (
                          <div
                            key={item.label}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-1.5"
                          >
                            <span className="text-[11px] text-[var(--ps-text-secondary)]">
                              {item.label}
                            </span>
                            <span className="rounded border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ps-text)]">
                              {item.key}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Tab 3: Smart Scene Trigger */}
          {editorTab === "smart" && (
            <div
              role="tabpanel"
              id="profile-editor-tabpanel-smart"
              aria-labelledby="profile-editor-tab-smart"
              className="space-y-5"
            >
              {/* Master Toggle, Status Pills & Zero-Injection Guarantee */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ps-text)]">
                      <input
                        type="checkbox"
                        checked={currentSmartCfg.enabled}
                        onChange={(e) =>
                          updateCurrentSmartCfg((prev) => ({
                            ...prev,
                            enabled: e.target.checked,
                          }))
                        }
                      />
                      <span>{t("profilesPage.smartTrigger.masterToggle")}</span>
                    </label>
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                      style={{
                        borderColor: currentSmartCfg.enabled
                          ? "var(--ps-accent)"
                          : "var(--ps-hairline)",
                        backgroundColor: currentSmartCfg.enabled
                          ? "var(--ps-accent-soft)"
                          : "var(--ps-raised)",
                        color: currentSmartCfg.enabled
                          ? "var(--ps-accent)"
                          : "var(--ps-text-muted)",
                      }}
                    >
                      {currentSmartCfg.enabled
                        ? t("profilesPage.smartTrigger.sectionBadgeOn")
                        : t("profilesPage.smartTrigger.sectionBadgeOff")}
                    </span>
                    {smartTriggerStatus?.enabled && draft.id === overlay.activeProfileId && (
                      <span
                        className="rounded-full border px-2 py-0.5 font-mono text-[10px]"
                        style={{
                          borderColor: smartTriggerStatus.hushedByApm
                            ? "var(--ps-warning)"
                            : "var(--ps-hairline-strong)",
                          backgroundColor: smartTriggerStatus.hushedByApm
                            ? "var(--ps-accent-soft)"
                            : "var(--ps-raised)",
                          color: smartTriggerStatus.hushedByApm
                            ? "var(--ps-warning)"
                            : "var(--ps-text-secondary)",
                        }}
                      >
                        {smartTriggerStatus.hushedByApm
                          ? t("profilesPage.smartTrigger.liveHushedPill")
                          : t("profilesPage.smartTrigger.liveApmPill", {
                              apm: smartTriggerStatus.apm,
                            })}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSaveSmartTriggerOnly()}
                    className="rounded-lg border px-3 py-1.5 text-xs font-medium transition hover:opacity-90"
                    style={{
                      borderColor: "var(--ps-accent)",
                      backgroundColor: "var(--ps-accent-soft)",
                      color: "var(--ps-accent)",
                    }}
                  >
                    {t("profilesPage.smartTrigger.saveBtn")}
                  </button>
                </div>

                <div className="flex items-start gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[11px] text-[var(--ps-text-secondary)]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-positive)]" />
                  <span>{t("profilesPage.smartTrigger.zeroInjectionNote")}</span>
                </div>

                {/* Live Diagnostics Strip */}
                {smartTriggerStatus?.enabled && draft.id === overlay.activeProfileId && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono"
                      style={{
                        borderColor: "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-raised)",
                        color: "var(--ps-text)",
                      }}
                    >
                      <Activity className="h-3 w-3 text-[var(--ps-accent)]" />
                      {t("profilesPage.smartTrigger.liveApmPill", {
                        apm: smartTriggerStatus.apm,
                      })}
                    </span>
                    {smartTriggerStatus.followActive && (
                      <span
                        className="rounded-md border px-2 py-0.5"
                        style={{
                          borderColor: "var(--ps-accent)",
                          backgroundColor: "var(--ps-accent-soft)",
                          color: "var(--ps-accent)",
                        }}
                      >
                        {t("profilesPage.smartTrigger.liveFollowPill")}
                      </span>
                    )}
                    {smartTriggerStatus.matchedKeyword && (
                      <span
                        className="rounded-md border px-2 py-0.5"
                        style={{
                          borderColor: "var(--ps-positive)",
                          backgroundColor: "var(--ps-raised)",
                          color: "var(--ps-positive)",
                        }}
                      >
                        {t("profilesPage.smartTrigger.liveMatchedPill", {
                          keyword: smartTriggerStatus.matchedKeyword,
                        })}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 1. Offline OCR Keyword Wakeup */}
              <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ps-text)]">
                    <input
                      type="checkbox"
                      checked={currentSmartCfg.ocrEnabled}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("profilesPage.smartTrigger.ocrTitle")}</span>
                  </label>
                  <button
                    type="button"
                    disabled={ocrTesting || capturingSample || armedCaptureMode !== null}
                    onClick={() => void handleTestOcr()}
                    className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-90 disabled:opacity-50"
                    style={{
                      borderColor: "var(--ps-accent)",
                      backgroundColor: "var(--ps-accent-soft)",
                      color: "var(--ps-accent)",
                    }}
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    <span>
                      {armedCaptureMode === "ocr"
                        ? t("profilesPage.smartTrigger.waitingGameBtn")
                        : ocrTesting
                          ? t("profilesPage.smartTrigger.testingOcrBtn")
                          : t("profilesPage.smartTrigger.testOcrBtn")}
                    </span>
                  </button>
                </div>

                {renderArmedBanner("ocr")}

                {/* 1-Click Keyword Presets */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    {t("profilesPage.smartTrigger.ocrPresetsLabel")}
                  </span>
                  {(
                    [
                      {
                        key: "identity5_queue" as const,
                        label: t("profilesPage.smartTrigger.presetIdentity5"),
                      },
                      {
                        key: "turn_based" as const,
                        label: t("profilesPage.smartTrigger.presetTurnBased"),
                      },
                      {
                        key: "loading_respawn" as const,
                        label: t("profilesPage.smartTrigger.presetLoadingRespawn"),
                      },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrKeywords: [...OCR_KEYWORD_PRESETS[preset.key]],
                        }))
                      }
                      className="rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-0.5 text-[11px] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.smartTrigger.ocrKeywordsLabel")}
                    </label>
                    <input
                      type="text"
                      value={currentSmartCfg.ocrKeywords.join(", ")}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrKeywords: parseKeywordList(e.target.value),
                        }))
                      }
                      placeholder={t("profilesPage.smartTrigger.ocrKeywordsPlaceholder")}
                      className="w-full rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                      {t("profilesPage.smartTrigger.ocrExcludeLabel")}
                    </label>
                    <input
                      type="text"
                      value={currentSmartCfg.ocrExcludeKeywords.join(", ")}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrExcludeKeywords: parseKeywordList(e.target.value),
                        }))
                      }
                      placeholder={t("profilesPage.smartTrigger.ocrExcludePlaceholder")}
                      className="w-full rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>

                {/* Scan Mode Toggle: Full Window + Follow-Up vs Manual ROI */}
                <div className="space-y-2">
                  <div className="text-[11px] text-[var(--ps-text-secondary)]">
                    {t("profilesPage.smartTrigger.scanModeLabel")}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrRoi: null,
                          ocrFollowEnabled: true,
                        }))
                      }
                      className="rounded-md border px-2.5 py-1 text-[11px] font-medium transition"
                      style={{
                        borderColor:
                          currentSmartCfg.ocrRoi === null
                            ? "var(--ps-accent)"
                            : "var(--ps-hairline)",
                        backgroundColor:
                          currentSmartCfg.ocrRoi === null
                            ? "var(--ps-accent-soft)"
                            : "var(--ps-raised)",
                        color:
                          currentSmartCfg.ocrRoi === null
                            ? "var(--ps-accent)"
                            : "var(--ps-text-secondary)",
                      }}
                    >
                      {t("profilesPage.smartTrigger.scanModeFullFollow")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrRoi: prev.ocrRoi ?? { x: 0.25, y: 0.0, w: 0.5, h: 0.25 },
                          ocrFollowEnabled: false,
                        }))
                      }
                      className="rounded-md border px-2.5 py-1 text-[11px] font-medium transition"
                      style={{
                        borderColor:
                          currentSmartCfg.ocrRoi !== null
                            ? "var(--ps-accent)"
                            : "var(--ps-hairline)",
                        backgroundColor:
                          currentSmartCfg.ocrRoi !== null
                            ? "var(--ps-accent-soft)"
                            : "var(--ps-raised)",
                        color:
                          currentSmartCfg.ocrRoi !== null
                            ? "var(--ps-accent)"
                            : "var(--ps-text-secondary)",
                      }}
                    >
                      {t("profilesPage.smartTrigger.scanModeManualRoi")}
                    </button>
                  </div>

                  {currentSmartCfg.ocrRoi && (
                    <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-4">
                      {(
                        [
                          { key: "x" as const, label: t("profilesPage.smartTrigger.roiX") },
                          { key: "y" as const, label: t("profilesPage.smartTrigger.roiY") },
                          { key: "w" as const, label: t("profilesPage.smartTrigger.roiW") },
                          { key: "h" as const, label: t("profilesPage.smartTrigger.roiH") },
                        ] as const
                      ).map((axis) => (
                        <div key={axis.key} className="space-y-1">
                          <div className="flex justify-between text-[10px] text-[var(--ps-text-muted)]">
                            <span>{axis.label}</span>
                            <span className="font-mono">
                              {Math.round((currentSmartCfg.ocrRoi?.[axis.key] ?? 0) * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={axis.key === "w" || axis.key === "h" ? 5 : 0}
                            max={axis.key === "w" || axis.key === "h" ? 100 : 95}
                            value={Math.round((currentSmartCfg.ocrRoi?.[axis.key] ?? 0) * 100)}
                            onChange={(e) => {
                              const v = Number(e.target.value) / 100;
                              updateCurrentSmartCfg((prev) => ({
                                ...prev,
                                ocrRoi: {
                                  ...(prev.ocrRoi ?? { x: 0, y: 0, w: 1, h: 1 }),
                                  [axis.key]: v,
                                },
                              }));
                            }}
                            className="w-full accent-[var(--ps-accent)]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Interval & Debounce Controls */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.smartTrigger.intervalLabel")}</span>
                      <span className="font-mono">{currentSmartCfg.ocrIntervalMs} ms</span>
                    </div>
                    <input
                      type="range"
                      min={1000}
                      max={5000}
                      step={200}
                      value={currentSmartCfg.ocrIntervalMs}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrIntervalMs: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--ps-accent)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.smartTrigger.confirmFramesLabel")}</span>
                      <span className="font-mono">
                        {currentSmartCfg.ocrConfirmFrames}{" "}
                        {t("profilesPage.smartTrigger.framesUnit")}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      step={1}
                      value={currentSmartCfg.ocrConfirmFrames}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          ocrConfirmFrames: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--ps-accent)]"
                    />
                  </div>
                </div>

                {/* OCR Test Result Box */}
                {ocrTestResult && (
                  <div
                    className="rounded-lg border bg-[var(--ps-raised)] p-2.5 text-[11px]"
                    style={{
                      borderColor: ocrTestResult.matchedKeyword
                        ? "var(--ps-positive)"
                        : "var(--ps-hairline)",
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[var(--ps-text)]">
                      <span>
                        {!ocrTestResult.engineAvailable
                          ? t("profilesPage.smartTrigger.testOcrNoEngine")
                          : ocrTestResult.matchedKeyword
                            ? t("profilesPage.smartTrigger.testOcrMatched", {
                                keyword: ocrTestResult.matchedKeyword,
                                ms: ocrTestResult.latencyMs,
                              })
                            : t("profilesPage.smartTrigger.testOcrNoMatch", {
                                ms: ocrTestResult.latencyMs,
                              })}
                      </span>
                      {ocrTestResult.foregroundExe && (
                        <span className="font-mono text-[10px] text-[var(--ps-text-muted)]">
                          {t("profilesPage.smartTrigger.testOcrTargetPrefix", {
                            exe: ocrTestResult.foregroundExe,
                          })}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 max-h-20 overflow-y-auto break-all font-mono text-[10px] text-[var(--ps-text-muted)]">
                      {ocrTestResult.fullText.trim() ||
                        t("profilesPage.smartTrigger.testOcrEmptyText")}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Visual Fingerprint Sampling */}
              <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ps-text)]">
                    <input
                      type="checkbox"
                      checked={currentSmartCfg.visualEnabled}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          visualEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("profilesPage.smartTrigger.visualTitle")}</span>
                  </label>
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {t("profilesPage.smartTrigger.visualDesc")}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={sampleNameInput}
                    onChange={(e) => setSampleNameInput(e.target.value)}
                    placeholder={t("profilesPage.smartTrigger.sampleNamePlaceholder")}
                    className="min-w-[180px] flex-1 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                  <button
                    type="button"
                    disabled={capturingSample || ocrTesting || armedCaptureMode !== null}
                    onClick={() => void handleCaptureVisualSample()}
                    className="ps-btn-secondary flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-50"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>
                      {armedCaptureMode === "sample"
                        ? t("profilesPage.smartTrigger.waitingGameBtn")
                        : capturingSample
                          ? t("profilesPage.smartTrigger.capturingSampleBtn")
                          : t("profilesPage.smartTrigger.captureSampleBtn")}
                    </span>
                  </button>
                </div>
                {renderArmedBanner("sample")}
                {currentSmartCfg.visualSamples.length === 0 ? (
                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    {t("profilesPage.smartTrigger.noSamples")}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {currentSmartCfg.visualSamples.map((sample) => (
                      <span
                        key={sample.id}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-0.5 text-[11px] text-[var(--ps-text)]"
                      >
                        <span>{sample.name}</span>
                        <button
                          type="button"
                          title={t("profilesPage.smartTrigger.deleteSampleTitle")}
                          onClick={() =>
                            updateCurrentSmartCfg((prev) => ({
                              ...prev,
                              visualSamples: prev.visualSamples.filter((s) => s.id !== sample.id),
                            }))
                          }
                          className="text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. High-APM Ranked Focus Guard */}
              <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ps-text)]">
                  <input
                    type="checkbox"
                    checked={currentSmartCfg.apmGuardEnabled}
                    onChange={(e) =>
                      updateCurrentSmartCfg((prev) => ({
                        ...prev,
                        apmGuardEnabled: e.target.checked,
                      }))
                    }
                  />
                  <span>{t("profilesPage.smartTrigger.apmTitle")}</span>
                </label>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {t("profilesPage.smartTrigger.apmDesc")}
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.smartTrigger.apmThresholdLabel")}</span>
                      <span className="font-mono">{currentSmartCfg.apmThreshold} APM</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={240}
                      step={10}
                      value={currentSmartCfg.apmThreshold}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          apmThreshold: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--ps-accent)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.smartTrigger.apmCooldownLabel")}</span>
                      <span className="font-mono">
                        {currentSmartCfg.apmCooldownSec} {t("profilesPage.secondsUnit")}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={20}
                      step={1}
                      value={currentSmartCfg.apmCooldownSec}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          apmCooldownSec: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--ps-accent)]"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Optional Window Title & Idle Fallbacks */}
              <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-5">
                <div className="text-xs font-medium text-[var(--ps-text)]">
                  {t("profilesPage.smartTrigger.optionalTitle")}
                </div>
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={currentSmartCfg.titleEnabled}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          titleEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("profilesPage.smartTrigger.titleToggle")}</span>
                  </label>
                  {currentSmartCfg.titleEnabled && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--ps-text-muted)]">
                          {t("profilesPage.smartTrigger.titleWakeLabel")}
                        </label>
                        <input
                          type="text"
                          value={currentSmartCfg.titleWakeKeywords.join(", ")}
                          onChange={(e) =>
                            updateCurrentSmartCfg((prev) => ({
                              ...prev,
                              titleWakeKeywords: parseKeywordList(e.target.value),
                            }))
                          }
                          placeholder={t("profilesPage.smartTrigger.titleWakePlaceholder")}
                          className="w-full rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--ps-text-muted)]">
                          {t("profilesPage.smartTrigger.titleHideLabel")}
                        </label>
                        <input
                          type="text"
                          value={currentSmartCfg.titleHideKeywords.join(", ")}
                          onChange={(e) =>
                            updateCurrentSmartCfg((prev) => ({
                              ...prev,
                              titleHideKeywords: parseKeywordList(e.target.value),
                            }))
                          }
                          placeholder={t("profilesPage.smartTrigger.titleHidePlaceholder")}
                          className="w-full rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={currentSmartCfg.idleEnabled}
                      onChange={(e) =>
                        updateCurrentSmartCfg((prev) => ({
                          ...prev,
                          idleEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("profilesPage.smartTrigger.idleToggle")}</span>
                  </label>
                  {currentSmartCfg.idleEnabled && (
                    <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("profilesPage.smartTrigger.idleSecondsLabel")}</span>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        value={currentSmartCfg.idleSeconds}
                        onChange={(e) =>
                          updateCurrentSmartCfg((prev) => ({
                            ...prev,
                            idleSeconds: Math.max(1, Number(e.target.value) || 4),
                          }))
                        }
                        className="w-16 rounded-md border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-0.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                      />
                      <span>{t("profilesPage.secondsUnit")}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

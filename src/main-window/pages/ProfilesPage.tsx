import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  Crosshair,
  Gamepad2,
  Keyboard,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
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
  loadOverlayThemeId,
  OVERLAY_THEME_PRESETS,
  saveOverlayThemeId,
  setAutoSwitchEnabled,
  setGamepadBindings,
  setGamepadEnabled,
  setOverlayProfile,
  subscribeOverlayThemeChanged,
  type OverlayThemeId,
} from "../../shared/ipc/overlay";
import {
  deleteGameProfile,
  keyboardEventToShortcut,
  resetBuiltinProfile,
  saveOverlayGeometry,
  upsertGameProfile,
} from "../../shared/ipc/profiles";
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
  labelZh: string;
  labelEn: string;
  hotkeys: ProfileHotkeys;
}[] = [
  {
    id: "wheel_x2",
    labelZh: "滚轮切项 + 前侧键确认 + 后侧键重播",
    labelEn: "Wheel Cycle + Forward Confirm + Back Replay",
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "MouseWheelUp",
      nextOption: "MouseWheelDown",
      flip: "MouseX2",
      replayVoice: "MouseX1",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "side_only",
    labelZh: "前侧键切项 + 后侧键确认",
    labelEn: "Forward Cycle + Back Confirm",
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "",
      nextOption: "MouseX2",
      flip: "MouseX1",
      replayVoice: "MouseMiddle",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "wheel_mid",
    labelZh: "滚轮切项 + 中键确认",
    labelEn: "Wheel Cycle + Middle Confirm",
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
    labelZh: "纯键盘 Alt+1~4",
    labelEn: "Keyboard Alt+1..4",
    hotkeys: {
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      flip: "Alt+Space",
      replayVoice: "Alt+R",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "alt_qwer",
    labelZh: "纯键盘 Alt+QWER",
    labelEn: "Keyboard Alt+QWER",
    hotkeys: {
      choices: ["Alt+Q", "Alt+W", "Alt+E", "Alt+R"],
      prevOption: "Alt+A",
      nextOption: "Alt+D",
      flip: "Alt+Space",
      replayVoice: "Alt+V",
      peekSource: "Alt+G",
      flagReview: "Alt+F",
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

export function ProfilesPage({
  profiles,
  overlay,
  onRefreshProfiles,
  onOverlayStateChange,
}: ProfilesPageProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";

  const [selectedId, setSelectedId] = useState<string>(overlay.activeProfileId || "turn_based");
  const [draft, setDraft] = useState<GameProfileRecord | null>(null);
  const [autoPauseIntervalInput, setAutoPauseIntervalInput] = useState("0");
  const [autoPauseQuotaInput, setAutoPauseQuotaInput] = useState("1");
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
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastRawMouse, setLastRawMouse] = useState<string | null>(null);
  const [lastGamepad, setLastGamepad] = useState<string | null>(null);
  const [liveFgExe, setLiveFgExe] = useState<string | null>(overlay.lastDetectedExe ?? null);
  const [lastExternalExe, setLastExternalExe] = useState<string | null>(null);

  useEffect(() => {
    if (!draft || draft.safetyTier !== "offline_emulator") return;
    let cancelled = false;
    const poll = () => {
      void getForegroundExe()
        .then((exe) => {
          if (cancelled || !exe) return;
          setLiveFgExe(exe);
          const lower = exe.toLowerCase();
          if (lower !== "playscholar.exe" && lower !== "explorer.exe") {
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
    await onRefreshProfiles();
    if (saved.id === overlay.activeProfileId) {
      const next = await setOverlayProfile(saved.id, saved.opacity);
      onOverlayStateChange(next);
    }
    flashMessage(isZh ? "预设与键位已保存并实时生效！" : "Profile & hotkeys saved live!");
  };

  const handleCreateCustom = async () => {
    const custom: GameProfileRecord = {
      id: "",
      name: isZh ? "自定义游戏预设" : "Custom Game Profile",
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
    flashMessage(isZh ? "已创建自定义预设" : "Custom profile created");
  };

  const handleCaptureGeometry = async () => {
    if (!draft) return;
    const saved = await saveOverlayGeometry(draft.id);
    setDraft(saved);
    await onRefreshProfiles();
    flashMessage(
      isZh
        ? `已保存当前悬浮窗坐标 (${saved.x}, ${saved.y}) · ${saved.width}×${saved.height}`
        : `Saved geometry (${saved.x}, ${saved.y}) · ${saved.width}×${saved.height}`,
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
    flashMessage(isZh ? "已恢复默认键位与布局" : "Restored default hotkeys & layout");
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

  if (!draft) return null;

  const hotkeyRows: { slot: HotkeySlot; label: string; value: string }[] = [
    { slot: "choice0", label: isZh ? "直选选项 1 / 评分 Again" : "Direct Option 1 / Again", value: draft.hotkeys.choices[0] },
    { slot: "choice1", label: isZh ? "直选选项 2 / 评分 Hard" : "Direct Option 2 / Hard", value: draft.hotkeys.choices[1] },
    { slot: "choice2", label: isZh ? "直选选项 3 / 评分 Good" : "Direct Option 3 / Good", value: draft.hotkeys.choices[2] },
    { slot: "choice3", label: isZh ? "直选选项 4 / 评分 Easy" : "Direct Option 4 / Easy", value: draft.hotkeys.choices[3] },
    { slot: "prevOption", label: isZh ? "切换上一选项（双键游标）" : "Previous Option (2-Key Cycle)", value: draft.hotkeys.prevOption },
    { slot: "nextOption", label: isZh ? "切换下一选项（双键游标）" : "Next Option (2-Key Cycle)", value: draft.hotkeys.nextOption },
    { slot: "flip", label: isZh ? "确认高亮项 / 翻面 / 下一题" : "Confirm / Flip / Next Card", value: draft.hotkeys.flip },
    { slot: "replayVoice", label: isZh ? "重播当前语音" : "Replay Current Voice", value: draft.hotkeys.replayVoice ?? "" },
    { slot: "peekSource", label: isZh ? "原课件页码速览" : "Peek Source Slide", value: draft.hotkeys.peekSource },
    { slot: "flagReview", label: isZh ? "标为赛后复盘" : "Flag for Post-Match", value: draft.hotkeys.flagReview },
    { slot: "toggleLock", label: isZh ? "穿透锁开关" : "Toggle Click-Through Lock", value: draft.hotkeys.toggleLock },
    { slot: "panic", label: isZh ? "一键隐身 + 静音 (Panic)" : "Panic Hide + Mute", value: draft.hotkeys.panic },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Gamepad2 className="h-5 w-5 text-indigo-400" />
            <h1 className="text-xl font-semibold text-white">
              {isZh ? "游戏预设与键位自定义" : "Game Profiles & Custom Hotkeys"}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {isZh
              ? "每个动作都可自由绑定键盘按键或鼠标（滚轮、前/后侧键、中键）任意组合，点击按钮直接录入或使用下方快捷胶囊，保存后实时生效。"
              : "Freely bind any action to keyboard keys or mouse inputs (wheel, side buttons, middle click) in any combination."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              const next = await setAutoSwitchEnabled(!overlay.autoSwitchEnabled);
              onOverlayStateChange(next);
            }}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              overlay.autoSwitchEnabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400"
            }`}
          >
            {isZh
              ? `前台进程自动切换: ${overlay.autoSwitchEnabled ? "开" : "关"}`
              : `Auto-Switch by .exe: ${overlay.autoSwitchEnabled ? "ON" : "OFF"}`}
          </button>
          <button
            onClick={() => void handleCreateCustom()}
            className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isZh ? "新建预设" : "New Profile"}</span>
          </button>
        </div>
      </header>

      {/* Overlay Layout & Geometry Style Picker */}
      <section className="ps-surface-card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium">
              {isZh ? "悬浮窗排版与尺寸样式" : "Overlay HUD Layout & Proportions"}
            </div>
            <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {isZh
                ? "按游戏画面安全区选择悬浮窗长宽高与排版结构，点击立即实时变换（左下角也可快捷切换）"
                : "Choose HUD width, height, and option grid layout; applies live immediately."}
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
                  backgroundColor: active ? "var(--ps-raised)" : "var(--ps-card)",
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
                    <span className="text-xs font-medium">
                      {isZh ? preset.nameZh : preset.nameEn}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 font-mono text-[10px]"
                    style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                  >
                    {isZh ? preset.tagZh : preset.tagEn}
                  </div>
                  <div
                    className="mt-0.5 line-clamp-2 text-[10px] leading-snug"
                    style={{ color: "var(--ps-text-muted)" }}
                  >
                    {isZh ? preset.descZh : preset.descEn}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Profile Selector Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {profiles.map((p) => {
          const isSelected = p.id === draft.id;
          const isActive = p.id === overlay.activeProfileId;
          return (
            <button
              key={p.id}
              onClick={() => setSelectedId(p.id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                isSelected
                  ? "border-indigo-500 bg-indigo-500/15 font-medium text-white"
                  : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              <span>{p.name}</span>
              {isActive && (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  {isZh ? "当前激活" : "Active"}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {lastRawMouse && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 font-mono text-[11px] text-sky-200">
          {isZh ? "实时检测到鼠标原始信号: " : "Live Raw Mouse Signal: "}
          <span className="font-semibold text-white">{lastRawMouse}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-12 gap-5">
        {/* Left: General + Process Binding + Anti-Misclick */}
        <div className="col-span-5 space-y-4 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "预设名称" : "Profile Name"}
              </label>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {isZh ? "悬浮窗形态" : "Overlay Archetype"}
                </label>
                <select
                  value={draft.archetype}
                  onChange={(e) =>
                    setDraft({ ...draft, archetype: e.target.value as ProfileArchetype })
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                >
                  <option value="turn_based">{isZh ? "回合制折叠胶囊" : "Turn-Based Capsule"}</option>
                  <option value="action_bar">{isZh ? "动作顶部横条" : "Action Top Bar"}</option>
                  <option value="desktop_card">{isZh ? "通用桌面卡片" : "Desktop Card"}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {isZh ? "默认题型筛选" : "Default Card Filter"}
                </label>
                <select
                  value={draft.cardFilter}
                  onChange={(e) =>
                    setDraft({ ...draft, cardFilter: e.target.value as CardFilter })
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                >
                  <option value="all">{isZh ? "双轨混合" : "All (Mixed)"}</option>
                  <option value="mcq">{isZh ? "仅 4选1 选择题" : "MCQ Only"}</option>
                  <option value="cloze">{isZh ? "仅概念挖空卡" : "Cloze Only"}</option>
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                <span>{isZh ? "默认透明度" : "Default Opacity"}</span>
                <span>{Math.round(draft.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.02}
                value={draft.opacity}
                onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs">
              <span className="text-zinc-300">
                {isZh ? "切入时默认锁定穿透（防误触）" : "Lock Click-Through by Default"}
              </span>
              <input
                type="checkbox"
                checked={draft.clickThroughDefault}
                onChange={(e) => setDraft({ ...draft, clickThroughDefault: e.target.checked })}
                className="accent-indigo-500"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                <span>{isZh ? "悬停唤醒延迟（0 表示关闭）" : "Hover Wakeup Delay (0 = Off)"}</span>
                <span>{draft.hoverWakeupMs ? `${draft.hoverWakeupMs} ms` : "OFF"}</span>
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
                className="w-full accent-indigo-500"
              />
            </div>

            {/* Process .exe Binding */}
            <div className="space-y-2 border-t border-zinc-800 pt-3">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{isZh ? "绑定游戏进程名（.exe）" : "Bound Game Processes (.exe)"}</span>
                {overlay.lastDetectedExe && (
                  <button
                    onClick={() => addProcessName(overlay.lastDetectedExe!)}
                    className="text-indigo-400 hover:underline"
                  >
                    + {overlay.lastDetectedExe}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {draft.processNames.map((exe) => (
                  <span
                    key={exe}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-200"
                  >
                    {exe}
                    <button
                      onClick={() =>
                        setDraft({
                          ...draft,
                          processNames: draft.processNames.filter((p) => p !== exe),
                        })
                      }
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  value={newExeInput}
                  onChange={(e) => setNewExeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") addProcessName(newExeInput);
                  }}
                  placeholder="e.g. dwrg.exe"
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200"
                />
                <button
                  onClick={() => addProcessName(newExeInput)}
                  className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:text-white"
                >
                  {isZh ? "添加" : "Add"}
                </button>
              </div>
            </div>

            {/* Geometry Capture */}
            <div className="flex items-center justify-between border-t border-zinc-800 pt-3 text-[11px] text-zinc-400">
              <span>
                ({draft.x}, {draft.y}) · {draft.width}×{draft.height}
              </span>
              <button
                onClick={() => void handleCaptureGeometry()}
                className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-200 hover:border-indigo-500"
              >
                <Crosshair className="h-3 w-3 text-indigo-400" />
                <span>{isZh ? "记录当前悬浮窗位置" : "Capture Overlay Pos"}</span>
              </button>
            </div>
          </div>

          {/* Safety Policy Tier & Offline Emulator Auto-Pause */}
          <div className="space-y-2.5 border-t border-zinc-800/80 pt-3">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "安全策略分级（网游与模拟器彻底隔离）" : "Safety Policy Tier"}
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
                    autoPauseOnStudy: tier === "offline_emulator" ? draft.autoPauseOnStudy : false,
                    dpadRealtimeEnabled:
                      tier === "offline_emulator" ? draft.dpadRealtimeEnabled : false,
                    autoPauseIntervalSec: nextInterval,
                  });
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
              >
                <option value="online_strict">
                  {isZh
                    ? "网游严格模式 (online_strict) — 物理禁止模拟按键与联动"
                    : "Online Strict — Zero synthetic input"}
                </option>
                <option value="offline_emulator">
                  {isZh
                    ? "单机 / 模拟器模式 (offline_emulator) — 允许学习自动暂停"
                    : "Offline / Emulator — Allows auto-pause on Study Mode"}
                </option>
              </select>
            </div>

            {draft.safetyTier === "offline_emulator" && (
              <div className="space-y-2.5 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5">
                <label className="flex items-center justify-between gap-2 text-xs text-zinc-200">
                  <div>
                    <div>
                      {isZh
                        ? "实时十字键（D-Pad）边玩边答（不暂停）"
                        : "Real-time D-Pad answering (no pause)"}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {isZh
                        ? "↑↓ 切项 · → 翻面/确认/下一题 · ← 重播语音"
                        : "↑↓ Cycle · → Flip/Confirm/Next · ← Replay Voice"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.dpadRealtimeEnabled}
                    onChange={(e) =>
                      setDraft({ ...draft, dpadRealtimeEnabled: e.target.checked })
                    }
                    className="accent-indigo-500"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 border-t border-amber-500/15 pt-2 text-xs text-zinc-200">
                  <span>
                    {isZh
                      ? "手柄组合键进入/退出学习模式时暂停/恢复模拟器"
                      : "Pause/resume emulator on manual Study Chord"}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.autoPauseOnStudy}
                    onChange={(e) =>
                      setDraft({ ...draft, autoPauseOnStudy: e.target.checked })
                    }
                    className="accent-indigo-500"
                  />
                </label>

                <div className="space-y-2 border-t border-amber-500/15 pt-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-300">
                    <span>
                      {isZh
                        ? "定时自动暂停间隔（0 = 关闭）"
                        : "Periodic Auto-Pause Interval (0 = Off)"}
                    </span>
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
                        className="w-24 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-center font-mono text-[11px] text-zinc-100"
                      />
                      <span className="text-[10px] text-zinc-400">{isZh ? "秒" : "s"}</span>
                    </div>
                  </div>

                  {draft.autoPauseIntervalSec > 0 && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span>
                        {isZh
                          ? "每次定时暂停需答完题数（答完自动恢复）"
                          : "Cards per Auto-Pause (auto-resumes after)"}
                      </span>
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
                          className="w-24 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-center font-mono text-[11px] text-zinc-100"
                        />
                        <span className="text-[10px] text-zinc-400">
                          {isZh ? "题" : "cards"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Live Auto-Pause Diagnostics Strip */}
                  {(() => {
                    const isProfileActive = overlay.activeProfileId === draft.id;
                    const fgExe = liveFgExe || overlay.lastDetectedExe || null;
                    const fgMatched = Boolean(
                      fgExe &&
                        draft.processNames.some(
                          (p) => p.trim().toLowerCase() === fgExe.trim().toLowerCase(),
                        ),
                    );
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
                      <div className="space-y-1.5 rounded-md border border-zinc-800/90 bg-zinc-950/75 px-2.5 py-2 text-[10.5px]">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 text-zinc-400">
                            <span>{isZh ? "前台进程:" : "Foreground:"}</span>
                            <span className="font-mono text-zinc-100">
                              {fgExe ?? (isZh ? "检测中..." : "Detecting...")}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                fgMatched
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {fgMatched
                                ? isZh
                                  ? "已命中"
                                  : "Matched"
                                : isZh
                                  ? "未命中"
                                  : "Not matched"}
                            </span>
                          </div>
                          {canQuickAddExternal && lastExternalExe && (
                            <button
                              type="button"
                              onClick={() => {
                                addProcessName(lastExternalExe);
                                flashMessage(
                                  isZh
                                    ? `已将 ${lastExternalExe} 加入关联进程，点击保存生效`
                                    : `Added ${lastExternalExe}, click Save to apply`,
                                );
                              }}
                              className="rounded border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200 hover:bg-indigo-500/25"
                              title={
                                isZh
                                  ? "把最近切换过的外部程序加入此预设的进程列表"
                                  : "Add last active external process to this profile"
                              }
                            >
                              + {lastExternalExe}
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-zinc-800/70 pt-1.5">
                          <span className="text-zinc-400">
                            {isZh ? "倒计时状态:" : "Timer Status:"}
                          </span>
                          {!isProfileActive ? (
                            <span className="text-amber-300">
                              {isZh
                                ? "此预设未激活（请点右下角激活）"
                                : "Profile not active"}
                            </span>
                          ) : intervalUnsaved ? (
                            <span className="text-amber-300">
                              {isZh
                                ? "间隔已修改，请先点击保存生效"
                                : "Unsaved interval change"}
                            </span>
                          ) : overlay.autoPauseIntervalSec <= 0 ? (
                            <span className="text-zinc-500">
                              {isZh ? "已关闭（间隔为 0）" : "Off (interval = 0)"}
                            </span>
                          ) : overlay.gamepadStudyMode &&
                            overlay.autoPauseRemainingCards > 0 ? (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium text-amber-200">
                              {isZh
                                ? `定时答题中 · 剩 ${overlay.autoPauseRemainingCards} 题`
                                : `Paused · ${overlay.autoPauseRemainingCards} left`}
                            </span>
                          ) : countdownText ? (
                            <span className="flex items-center gap-1.5 font-mono text-sky-300">
                              <span>⏱ {countdownText}</span>
                              <span className="font-sans text-[10px] text-zinc-400">
                                {fgMatched
                                  ? isZh
                                    ? "(计时中)"
                                    : "(running)"
                                  : isZh
                                    ? "(已暂挂，切回模拟器继续)"
                                    : "(paused until emulator focused)"}
                              </span>
                            </span>
                          ) : (
                            <span className="text-zinc-400">
                              {isZh
                                ? `等待模拟器切至前台（目标 ${overlay.autoPauseIntervalSec}s）`
                                : `Waiting for emulator focus (${overlay.autoPauseIntervalSec}s)`}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-amber-500/15 pt-2 text-[11px] text-zinc-400">
                  <span>{isZh ? "模拟器暂停热键（Ryujinx 默认 F5）" : "Emulator Pause Key"}</span>
                  <input
                    value={draft.emulatorPauseKey}
                    onChange={(e) =>
                      setDraft({ ...draft, emulatorPauseKey: e.target.value })
                    }
                    placeholder="F5"
                    className="w-24 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-center font-mono text-xs text-zinc-100"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Separate Keyboard/Mouse & Gamepad Control Mappings */}
        <div className="col-span-7 flex flex-col justify-between rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
          <div className="space-y-3">
            {/* Control Scheme Tabs (Keyboard & Mouse vs. Gamepad) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
              <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setRecordingGamepadSlot(null);
                    setControlTab("kbm");
                  }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    controlTab === "kbm"
                      ? "bg-indigo-500/20 text-white shadow-sm ring-1 ring-indigo-500/40"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5 text-indigo-400" />
                  <span>{isZh ? "键盘 / 鼠标" : "Keyboard & Mouse"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecordingSlot(null);
                    setControlTab("gamepad");
                  }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    controlTab === "gamepad"
                      ? "bg-indigo-500/20 text-white shadow-sm ring-1 ring-indigo-500/40"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Gamepad2 className="h-3.5 w-3.5 text-indigo-400" />
                  <span>{isZh ? "手柄 (XInput)" : "Gamepad (XInput)"}</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      overlay.gamepadEnabled ? "bg-emerald-400" : "bg-zinc-600"
                    }`}
                  />
                </button>
              </div>

              {controlTab === "kbm" ? (
                duplicateKeys.size > 0 && (
                  <span className="flex items-center gap-1 text-xs text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{isZh ? "存在重复键位" : "Duplicate hotkey"}</span>
                  </span>
                )
              ) : (
                <div className="flex items-center gap-2">
                  {overlay.gamepadStudyMode && (
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      {isZh ? "学习模式 ON" : "Study Mode ON"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await setGamepadEnabled(!overlay.gamepadEnabled);
                      onOverlayStateChange(next);
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      overlay.gamepadEnabled
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {isZh
                      ? `手柄监听: ${overlay.gamepadEnabled ? "开" : "关"}`
                      : `Gamepad: ${overlay.gamepadEnabled ? "ON" : "OFF"}`}
                  </button>
                </div>
              )}
            </div>

            {controlTab === "kbm" ? (
              <>
                <div className="text-[11px] text-zinc-400">
                  {isZh
                    ? "点击任意右侧键位槽直接录入键盘组合键或鼠标输入（滚轮 / 侧键 / 中键），按 Backspace 清空，保存后实时生效。"
                    : "Click any slot to record keyboard combos or mouse inputs (wheel / side / middle click). Press Backspace to clear."}
                </div>

                {/* One-Click Hybrid & Keyboard Combo Templates */}
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-2">
                  <span className="mr-1 text-[11px] text-zinc-500">
                    {isZh ? "键鼠预设:" : "KBM Presets:"}
                  </span>
                  {KEYMAP_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      onClick={() => {
                        setDraft({
                          ...draft,
                          hotkeys: structuredClone(tpl.hotkeys),
                        });
                        flashMessage(
                          isZh
                            ? `已套用「${tpl.labelZh}」，可继续单独微调任意项，点保存生效`
                            : `Applied ${tpl.labelEn}, tweak freely and click Save`,
                        );
                      }}
                      className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 transition hover:border-indigo-500/60 hover:text-white"
                    >
                      {isZh ? tpl.labelZh : tpl.labelEn}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setDraft({
                        ...draft,
                        hotkeys: { ...draft.hotkeys, choices: ["", "", "", ""] },
                      });
                    }}
                    className="ml-auto rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                    title={isZh ? "清空 1~4 直选键，悬浮窗选项只显示 A/B/C/D" : "Clear direct 1-4 keys"}
                  >
                    {isZh ? "清空 1~4 直选键" : "Clear 1-4 Keys"}
                  </button>
                </div>

                <div className="space-y-1.5">
                  {hotkeyRows.map((row) => {
                    const isRecording = recordingSlot === row.slot;
                    const isDup = Boolean(row.value) && duplicateKeys.has(row.value);
                    const quickMouseOptions: { token: string; label: string }[] =
                      row.slot === "prevOption"
                        ? [
                            { token: "MouseWheelUp", label: "滚轮↑" },
                            { token: "MouseX1", label: "后侧" },
                            { token: "MouseX2", label: "前侧" },
                          ]
                        : row.slot === "nextOption"
                          ? [
                              { token: "MouseWheelDown", label: "滚轮↓" },
                              { token: "MouseX2", label: "前侧" },
                              { token: "MouseX1", label: "后侧" },
                            ]
                          : row.slot === "flip" ||
                              row.slot === "replayVoice" ||
                              row.slot === "peekSource" ||
                              row.slot === "flagReview" ||
                              row.slot === "toggleLock" ||
                              row.slot === "panic"
                            ? [
                                { token: "MouseX2", label: "前侧" },
                                { token: "MouseX1", label: "后侧" },
                                { token: "MouseMiddle", label: "中键" },
                              ]
                            : [];

                    return (
                      <div
                        key={row.slot}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-1.5"
                      >
                        <span className="text-xs text-zinc-200">{row.label}</span>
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
                                  borderColor: isSelected ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                                  backgroundColor: isSelected ? "var(--ps-accent-soft)" : "var(--ps-card)",
                                  color: isSelected ? "var(--ps-accent)" : "var(--ps-text-secondary)",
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
                              ? isZh
                                ? "按键或鼠标..."
                                : "Press key/mouse..."
                              : row.value
                                ? formatHotkeyLabel(row.value)
                                : isZh
                                  ? "未绑定"
                                  : "Unbound"}
                          </button>
                          {row.value && (
                            <button
                              type="button"
                              onClick={() => bindSlot(row.slot, "")}
                              className="rounded px-1.5 py-1 text-[11px] text-zinc-500 hover:text-rose-300"
                              title={isZh ? "解绑（关闭此槽位）" : "Unbind"}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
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
                  label: isZh ? "直选选项 1 / 评分 Again" : "Direct Option 1 / Again",
                  value: activeGamepadBindings.choices[0],
                },
                {
                  slot: "choice1",
                  label: isZh ? "直选选项 2 / 评分 Hard" : "Direct Option 2 / Hard",
                  value: activeGamepadBindings.choices[1],
                },
                {
                  slot: "choice2",
                  label: isZh ? "直选选项 3 / 评分 Good" : "Direct Option 3 / Good",
                  value: activeGamepadBindings.choices[2],
                },
                {
                  slot: "choice3",
                  label: isZh ? "直选选项 4 / 评分 Easy" : "Direct Option 4 / Easy",
                  value: activeGamepadBindings.choices[3],
                },
                {
                  slot: "prevOption",
                  label: isZh ? "切换上一选项（游标）" : "Previous Option",
                  value: activeGamepadBindings.prevOption,
                  hint: activeGamepadBindings.stickNavEnabled
                    ? isZh
                      ? "含摇杆 ↑"
                      : "+ Stick ↑"
                    : undefined,
                },
                {
                  slot: "nextOption",
                  label: isZh ? "切换下一选项（游标）" : "Next Option",
                  value: activeGamepadBindings.nextOption,
                  hint: activeGamepadBindings.stickNavEnabled
                    ? isZh
                      ? "含摇杆 ↓"
                      : "+ Stick ↓"
                    : undefined,
                },
                {
                  slot: "flip",
                  label: isZh ? "确认高亮项 / 翻面 / 下一题" : "Confirm / Flip / Next Card",
                  value: activeGamepadBindings.flip,
                },
                {
                  slot: "replayVoice",
                  label: isZh ? "重播当前语音" : "Replay Current Voice",
                  value: activeGamepadBindings.replayVoice,
                },
                {
                  slot: "peekSource",
                  label: isZh ? "原课件页码速览" : "Peek Source Slide",
                  value: activeGamepadBindings.peekSource,
                },
                {
                  slot: "flagReview",
                  label: isZh ? "标为赛后复盘" : "Flag for Post-Match",
                  value: activeGamepadBindings.flagReview,
                },
                {
                  slot: "toggleStudy",
                  label: isZh
                    ? "手动进入 / 退出学习模式（支持双键组合）"
                    : "Toggle Study Mode (Chord Supported)",
                  value: activeGamepadBindings.toggleStudy,
                  accent: true,
                },
                {
                  slot: "panic",
                  label: isZh
                    ? "一键隐身 + 静音 + 恢复模拟器 (Panic)"
                    : "Panic Hide + Mute + Resume",
                  value: activeGamepadBindings.panic,
                },
              ];
              return (
              <>
                {/* Gamepad Hardware Layout Picker (Xbox / Switch / PlayStation) */}
                <div className="space-y-2 rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-zinc-300">
                      {isZh ? "手柄类型与按键印字预设" : "Controller Type & Button Layout"}
                    </span>
                    {lastGamepad && (
                      <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
                        {isZh
                          ? `实时信号: ${formatGamepadToken(gamepadType, lastGamepad)}`
                          : `Live: ${formatGamepadToken(gamepadType, lastGamepad)}`}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {GAMEPAD_TYPE_PRESETS.map((preset) => {
                      const active = gamepadType === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setGamepadType(preset.id);
                            void saveGamepadTypeId(preset.id);
                            flashMessage(
                              isZh
                                ? `已切换为「${preset.nameZh}」键位显示（悬浮窗同步生效）`
                                : `Switched to ${preset.nameEn} layout (live on overlay)`,
                            );
                          }}
                          className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                            active
                              ? "border-indigo-500 bg-indigo-500/15 text-white"
                              : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:text-white"
                          }`}
                        >
                          <span className="text-xs font-medium">
                            {isZh ? preset.nameZh : preset.nameEn}
                          </span>
                          <span className="mt-0.5 font-mono text-[10px] text-zinc-400">
                            {preset.badge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {isZh ? activePad.hintZh : activePad.hintEn}
                  </div>
                </div>

                {/* Gamepad Presets (Analogous to KBM Presets) */}
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-2">
                  <span className="mr-1 text-[11px] text-zinc-500">
                    {isZh ? "手柄预设:" : "Gamepad Presets:"}
                  </span>
                  {GAMEPAD_BINDING_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        void commitGamepadBindings(
                          structuredClone(tpl.bindings),
                          isZh
                            ? `已套用手柄「${tpl.labelZh}」（实时生效）`
                            : `Applied ${tpl.labelEn} (live)`,
                        );
                      }}
                      className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 transition hover:border-indigo-500/60 hover:text-white"
                    >
                      {isZh ? tpl.labelZh : tpl.labelEn}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      void commitGamepadBindings(
                        { ...activeGamepadBindings, choices: ["", "", "", ""] },
                        isZh ? "已清空手柄 1~4 直选键" : "Cleared direct 1-4 gamepad buttons",
                      );
                    }}
                    className="ml-auto rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                  >
                    {isZh ? "清空 1~4 直选键" : "Clear 1-4"}
                  </button>
                </div>

                {/* Analog Stick Navigation Toggle + Recording Hint */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/40 px-3 py-1.5 text-[11px]">
                  <span className="text-zinc-400">
                    {isZh
                      ? "点击右侧任意槽位后直接按手柄按键录入（支持扳机键与双键组合），按 Backspace 清空，改完即刻生效。"
                      : "Click any slot and press a gamepad button (supports triggers & chords). Backspace clears; saves live."}
                  </span>
                  <label className="flex shrink-0 items-center gap-1.5 text-zinc-200">
                    <input
                      type="checkbox"
                      checked={activeGamepadBindings.stickNavEnabled}
                      onChange={(e) => {
                        void commitGamepadBindings({
                          ...activeGamepadBindings,
                          stickNavEnabled: e.target.checked,
                        });
                      }}
                      className="accent-indigo-500"
                    />
                    <span>{isZh ? "摇杆上下滑动选项" : "Stick Up/Down Nav"}</span>
                  </label>
                </div>

                {/* Section 1: Editable Pause / Study Mode Bindings */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-medium text-amber-300">
                      {isZh
                        ? `暂停 / 学习模式键位 · ${activePad.nameZh}（点击即可自由改键）`
                        : `Pause / Study Mode · ${activePad.nameEn} (Click to Remap)`}
                    </span>
                  </div>
                  {gamepadRows.map((row) => {
                    const isRecording = recordingGamepadSlot === row.slot;
                    const displayLabel = formatGamepadToken(gamepadType, row.value);
                    return (
                      <div
                        key={row.slot}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-1.5"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-zinc-200">{row.label}</span>
                          {row.hint && (
                            <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-400">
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
                                  ? "rgba(99, 102, 241, 0.55)"
                                  : row.value
                                    ? "var(--ps-hairline-strong)"
                                    : "var(--ps-hairline)",
                              backgroundColor: isRecording
                                ? "var(--ps-accent-soft)"
                                : row.accent && row.value
                                  ? "rgba(99, 102, 241, 0.14)"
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
                              ? isZh
                                ? "请按手柄键..."
                                : "Press button..."
                              : displayLabel || (isZh ? "未绑定" : "Unbound")}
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
                              className="rounded px-1.5 py-1 text-[11px] text-zinc-500 hover:text-rose-300"
                              title={isZh ? "解绑（关闭此槽位）" : "Unbind"}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Section 2: Real-Time D-Pad Bindings (No Pause) */}
                <div className="space-y-1.5 border-t border-zinc-800/80 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <span className="text-[11px] font-medium text-emerald-300">
                      {isZh
                        ? "实时十字键边玩边答（不暂停游戏，仅单机/模拟器模式）"
                        : "Real-Time D-Pad Mode (No Pause, Offline/Emulator Only)"}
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
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                          draft.dpadRealtimeEnabled
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {draft.dpadRealtimeEnabled
                          ? isZh
                            ? "已启用（保存生效）"
                            : "Enabled (Save to Apply)"
                          : isZh
                            ? "未启用 · 点击开启"
                            : "Off · Click to Enable"}
                      </button>
                    ) : (
                      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-500">
                        {isZh ? "需先在左侧切至单机/模拟器模式" : "Requires Offline/Emulator Tier"}
                      </span>
                    )}
                  </div>
                  <div
                    className={`grid grid-cols-2 gap-1.5 ${
                      draft.safetyTier === "offline_emulator" && draft.dpadRealtimeEnabled
                        ? ""
                        : "opacity-55"
                    }`}
                  >
                    {[
                      { label: isZh ? "切换上一选项" : "Prev Option", key: padLabels.dpadUp },
                      { label: isZh ? "切换下一选项" : "Next Option", key: padLabels.dpadDown },
                      { label: isZh ? "翻面 / 确认 / 下一题" : "Flip / Confirm / Next", key: padLabels.dpadRight },
                      { label: isZh ? "重播当前语音" : "Replay Voice", key: padLabels.dpadLeft },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-1.5"
                      >
                        <span className="text-[11px] text-zinc-300">{item.label}</span>
                        <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-100">
                          {item.key}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
              );
            })()}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
            <div className="flex items-center gap-2">
              {draft.isBuiltin ? (
                <button
                  onClick={() => void handleResetBuiltin()}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{isZh ? "恢复默认" : "Reset Default"}</span>
                </button>
              ) : (
                <button
                  onClick={() => void handleDelete()}
                  className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{isZh ? "删除预设" : "Delete"}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  await handleSave();
                  const next = await setOverlayProfile(draft.id, draft.opacity);
                  onOverlayStateChange(next);
                }}
                className="rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                {isZh ? "保存并立即启用此预设" : "Save & Activate"}
              </button>
              <button
                onClick={() => void handleSave()}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isZh ? "保存修改" : "Save"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

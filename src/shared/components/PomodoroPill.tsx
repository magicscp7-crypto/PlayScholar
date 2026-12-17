import { SessionHistory } from "../study/Stats";
import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { Music, Pause, Play, SkipForward, Timer, Trash2, Upload, Volume2 } from "lucide-react";
import { isTauriRuntime } from "../ipc/overlay";
import {
  BUILTIN_CHIMES,
  deleteStoredAudioAsset,
  ensureAudioUnlocked,
  getBgmPlaybackState,
  importAudioFile,
  listStoredAudioAssets,
  loadPomodoroAudioPrefs,
  pauseStudyBgm,
  playNextStudyBgm,
  playPomodoroChime,
  playStudyBgm,
  savePomodoroAudioPrefs,
  subscribeBgmPlaybackState,
  subscribePomodoroAudioPrefs,
  syncStudyBgmWithPomodoro,
  type BgmPlaybackState,
  type PomodoroAudioPrefs,
  type StoredAudioMeta,
} from "../audio/pomodoroAudio";
interface Config {
  focus: number;
  short: number;
  long: number;
  cycles: number;
  auto: boolean;
  sound: boolean;
}
interface Clock {
  id: string;
  phase: string;
  elapsed: number;
  total: number;
  running: boolean;
  cycles: number;
  today: number;
  config: Config;
}
export function fmt(sec: number) {
  return [Math.floor(sec / 60), sec % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
const command = (op: string, config?: Config) =>
  invoke<Clock>("pomodoro", { op, config });
export function useWidget(key: string) {
  const read = () => localStorage.getItem(key) === "1";
  const [value, set] = useState(read);
  useEffect(() => {
    const sync = () => set(read());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  return [
    value,
    (next: boolean) => {
      localStorage.setItem(key, next ? "1" : "0");
      set(next);
    },
  ] as const;
}
export function ExtraWidgets() {
  const en = useTranslation().i18n.language.startsWith("en");
  const [strip, setStrip] = useWidget("ps.studyStrip");
  const [time, setTime] = useWidget("ps.time"),
    [pet, setPet] = useWidget("ps.pet");
  return (
    <div className="flex gap-3 text-xs py-2">
      <label>
        <input
          type="checkbox"
          checked={time}
          onChange={(e) => setTime(e.target.checked)}
        />{" "}
        {en ? "Focus timer" : "专注计时"}
      </label>
      <label>
        <input
          type="checkbox"
          checked={pet}
          onChange={(e) => setPet(e.target.checked)}
        />{" "}
        {en ? "Companion" : "伴学伙伴"}
      </label>
      <label>
        <input
          type="checkbox"
          checked={strip}
          onChange={(e) => setStrip(e.target.checked)}
        />{" "}
        {en ? "Daily & session stats" : "今日与本轮统计"}
      </label>
    </div>
  );
}
export function PomodoroPill({
  hud = false,
  overview = false,
}: {
  hud?: boolean;
  overview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selected, pick] = useState("");
  const [notice, showNotice] = useState("");
  const [timer, set] = useState<Clock>();
  const [show] = useWidget("ps.time");
  const [draft, edit] = useState<Config>();
  const [audioPrefs, setAudioPrefs] = useState<PomodoroAudioPrefs>(loadPomodoroAudioPrefs);
  const [customChimes, setCustomChimes] = useState<StoredAudioMeta[]>([]);
  const [bgmTracks, setBgmTracks] = useState<StoredAudioMeta[]>([]);
  const [bgmState, setBgmState] = useState<BgmPlaybackState>(getBgmPlaybackState);
  const [audioMsg, setAudioMsg] = useState("");
  const chimeInputRef = useRef<HTMLInputElement>(null);
  const bgmInputRef = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const en = useTranslation().i18n.language.startsWith("en");

  const refreshAudioLibrary = async () => {
    try {
      const [chimes, bgms] = await Promise.all([
        listStoredAudioAssets("chime"),
        listStoredAudioAssets("bgm"),
      ]);
      setCustomChimes(chimes);
      setBgmTracks(bgms);
    } catch {
      // ignore IndexedDB errors in restricted environments
    }
  };

  useEffect(() => {
    if (hud) return;
    ensureAudioUnlocked();
    const unsubPrefs = subscribePomodoroAudioPrefs(setAudioPrefs);
    const unsubBgm = subscribeBgmPlaybackState(setBgmState);
    if (open) {
      void refreshAudioLibrary();
    }
    return () => {
      unsubPrefs();
      unsubBgm();
    };
  }, [hud, open]);

  useEffect(() => {
    if (!isTauriRuntime() || (hud && !show)) return;
    const isMainWindowOwner = !hud;
    const subs = [
      listen<Clock>("playscholar://pomodoro-tick", (e) => {
        set(e.payload);
        if (isMainWindowOwner) {
          syncStudyBgmWithPomodoro(e.payload.phase, e.payload.running);
        }
      }),
    ];
    let timeout = 0;
    if (isMainWindowOwner) {
      subs.push(
        listen<string>("playscholar://study-round", ({ payload }) => {
          showNotice(payload);
          clearTimeout(timeout);
          timeout = window.setTimeout(() => showNotice(""), 6500);
        }),
        listen("playscholar://pomodoro-finished", () => {
          void playPomodoroChime({ dedupeMs: 1200 });
        }),
        listen("playscholar://manual-resume", () =>
          alert(en ? "Resume the emulator manually." : "请手动恢复模拟器。"),
        ),
      );
    }
    void command("get").then((clock) => {
      set(clock);
      if (isMainWindowOwner) {
        syncStudyBgmWithPomodoro(clock.phase, clock.running);
      }
    });
    return () => {
      clearTimeout(timeout);
      subs.forEach((s) => void s.then((f) => f()));
    };
  }, [hud, show, en]);
  if (!timer || (hud && !show)) return null;
  const time = fmt(timer.total ? timer.total - timer.elapsed : timer.elapsed);
  if (hud)
    return timer.id ? (
      <span className="shrink-0 tabular-nums">{time}</span>
    ) : null;
  const c = draft ?? timer.config;
  const phase =
    (
      {
        short: en ? "Short break" : "短休",
        long: en ? "Long break" : "长休",
        free: en ? "Free focus" : "自由专注",
        focus: en ? "Focus" : "专注",
      } as Record<string, string>
    )[timer.phase] ?? (en ? "Focus timer" : "番茄钟");
  const run = async (op: string) => {
    try {
      if (draft) {
        await command("config", c);
        edit(undefined);
      }
      set(await command(op));
    } catch (e) {
      console.error(e);
      alert(
        en
          ? "Timer update failed. Check the settings."
          : "计时更新失败，请检查番茄钟设置。",
      );
    }
  };
  const btn = "rounded-md border border-current/20 px-3 py-2";
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          pick("");
          dialog.current?.showModal();
        }}
        aria-label={en ? "Pomodoro" : "番茄钟"}
        title={phase}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-xs tabular-nums"
      >
        <Timer size={16} />
        {overview && (timer.id ? phase : en ? "Pomodoro" : "番茄钟")}
        {timer.id ? time : overview ? fmt(timer.config.focus * 60) : ""}
      </button>
      {notice && !open && (
        <button
          className="fixed right-6 bottom-6 z-[510] rounded-lg bg-[var(--ps-accent)] px-4 py-3 text-xs text-[var(--ps-accent-ink)]"
          onClick={() => {
            setOpen(true);
            pick(notice);
            showNotice("");
            dialog.current?.showModal();
          }}
        >
          {en ? "Session ended · View report" : "本轮已结束 · 查看学习报告"}
        </button>
      )}
      <dialog
        onClose={() => setOpen(false)}
        ref={dialog}
        className="m-auto max-h-[90vh] w-[min(94vw,460px)] overflow-auto rounded-xl bg-[var(--ps-card)] p-5 text-[var(--ps-text)] shadow-2xl backdrop:bg-black/50"
      >
        <div className="flex items-center justify-between">
          {phase}
          <button
            aria-label={en ? "Close" : "关闭"}
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        <div className="my-4 text-center text-4xl font-medium tabular-nums">
          {timer.id ? time : fmt(c.focus * 60)}
        </div>
        <div className="text-center text-xs">
          {en ? "Today " : "今日专注 "}
          {fmt(timer.today)} · {timer.cycles} {en ? "cycles" : "轮"}
        </div>
        <div className="my-4 flex justify-center gap-2 text-sm">
          {timer.id ? (
            <>
              <button
                className={btn}
                onClick={() => run(timer.running ? "pause" : "resume")}
              >
                {timer.running
                  ? en
                    ? "Pause"
                    : "暂停"
                  : en
                    ? "Resume"
                    : "继续"}
              </button>
              <button
                className={btn}
                onClick={() => run(timer.phase === "free" ? "end" : "skip")}
              >
                {timer.phase === "free"
                  ? en
                    ? "Finish"
                    : "结束"
                  : en
                    ? "Skip"
                    : "跳过"}
              </button>
              <button className={btn} onClick={() => run("reset")}>
                {en ? "Reset" : "重置"}
              </button>
            </>
          ) : (
            <>
              <button className={btn} onClick={() => run("start")}>
                {en ? "Start" : "开始专注"}
              </button>
              <button className={btn} onClick={() => run("free")}>
                {en ? "Free focus" : "自由计时"}
              </button>
            </>
          )}
        </div>
        <div className="flex gap-2 mb-3 text-xs">
          {[25, 50].map((f) => (
            <button
              key={f}
              className={btn}
              onClick={() => edit({ ...c, focus: f, short: f / 5 })}
            >
              {f} / {f / 5}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          {(["focus", "short", "long", "cycles"] as const).map((k, i) => (
            <label key={k}>
              {
                (en
                  ? ["Focus", "Short", "Long", "Cycles"]
                  : ["专注分钟", "短休分钟", "长休分钟", "长休间隔"])[i]
              }{" "}
              <input
                className="w-14 rounded border border-current/20 p-1"
                type="number"
                min={1}
                max={240}
                value={c[k] || ""}
                onChange={(e) => edit({ ...c, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
          {(["auto", "sound"] as const).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={c[k]}
                onChange={(e) => edit({ ...c, [k]: e.target.checked })}
              />{" "}
              {k === "auto"
                ? en
                  ? "Auto break"
                  : "自动休息"
                : en
                  ? "Sound"
                  : "提示音"}
            </label>
          ))}
          {draft && (
            <button className={btn} onClick={() => run("get")}>
              {en ? "Save" : "保存配置"}
            </button>
          )}
        </div>

        {/* Sound Effects & Study BGM */}
        <details className="mt-4 rounded-lg border border-current/15 p-3 text-xs" open>
          <summary className="flex cursor-pointer items-center justify-between font-medium">
            <span className="flex items-center gap-1.5">
              <Volume2 size={14} />
              {en ? "Notification Sound & Study BGM" : "提示音与学习 BGM"}
            </span>
            {bgmState.playing && (
              <span className="flex items-center gap-1 text-[11px] opacity-80">
                <Music size={12} />
                {en ? "BGM On" : "BGM 播放中"}
              </span>
            )}
          </summary>

          <div className="mt-3 space-y-3">
            {/* Chime selection */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="opacity-80">{en ? "Alert chime" : "结束提示音"}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="rounded border border-current/20 px-2 py-0.5 hover:bg-current/10"
                    onClick={() => void playPomodoroChime()}
                  >
                    {en ? "Test" : "试听"}
                  </button>
                  <button
                    type="button"
                    className="flex items-center gap-1 rounded border border-current/20 px-2 py-0.5 hover:bg-current/10"
                    onClick={() => chimeInputRef.current?.click()}
                  >
                    <Upload size={11} />
                    {en ? "Import" : "导入音效"}
                  </button>
                  <input
                    ref={chimeInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const meta = await importAudioFile(file, "chime");
                        await refreshAudioLibrary();
                        savePomodoroAudioPrefs({ chimeId: meta.id });
                        setAudioMsg(
                          en ? `Imported chime: ${meta.name}` : `已导入提示音：${meta.name}`,
                        );
                        void playPomodoroChime({ chimeId: meta.id });
                      } catch {
                        setAudioMsg(en ? "Failed to import audio." : "导入音频失败。");
                      }
                    }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  className="min-w-0 flex-1 rounded border border-current/20 bg-transparent px-2 py-1"
                  value={audioPrefs.chimeId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    savePomodoroAudioPrefs({ chimeId: nextId });
                    void playPomodoroChime({ chimeId: nextId });
                  }}
                >
                  <optgroup label={en ? "Built-in Chimes" : "内置提示音"}>
                    {BUILTIN_CHIMES.map((item) => (
                      <option key={item.id} value={item.id}>
                        {en ? item.en : item.zh}
                      </option>
                    ))}
                  </optgroup>
                  {customChimes.length > 0 && (
                    <optgroup label={en ? "Imported Chimes" : "自定义导入"}>
                      {customChimes.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {customChimes.some((x) => x.id === audioPrefs.chimeId) && (
                  <button
                    type="button"
                    title={en ? "Delete imported chime" : "删除该自定义提示音"}
                    className="rounded border border-current/20 p-1 hover:bg-current/10"
                    onClick={async () => {
                      await deleteStoredAudioAsset(audioPrefs.chimeId);
                      await refreshAudioLibrary();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>

              <label className="flex items-center gap-2 opacity-85">
                <span className="w-16 shrink-0">{en ? "Volume" : "提示音量"}</span>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  className="flex-1"
                  value={audioPrefs.chimeVolume}
                  onChange={(e) =>
                    savePomodoroAudioPrefs({ chimeVolume: Number(e.target.value) })
                  }
                />
                <span className="w-9 text-right tabular-nums">
                  {Math.round(audioPrefs.chimeVolume * 100)}%
                </span>
              </label>
            </div>

            {/* Study BGM */}
            <div className="space-y-1.5 border-t border-current/10 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 opacity-80">
                  <Music size={12} />
                  {en ? "Study BGM" : "学习 BGM"}
                </span>
                <button
                  type="button"
                  className="flex items-center gap-1 rounded border border-current/20 px-2 py-0.5 hover:bg-current/10"
                  onClick={() => bgmInputRef.current?.click()}
                >
                  <Upload size={11} />
                  {en ? "Import BGM" : "导入 BGM"}
                </button>
                <input
                  ref={bgmInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (files.length === 0) return;
                    try {
                      let firstId = "";
                      for (const f of files) {
                        const meta = await importAudioFile(f, "bgm");
                        if (!firstId) firstId = meta.id;
                      }
                      await refreshAudioLibrary();
                      if (!audioPrefs.bgmId && firstId) {
                        savePomodoroAudioPrefs({ bgmId: firstId });
                      }
                      setAudioMsg(
                        en
                          ? `Imported ${files.length} BGM track(s).`
                          : `已导入 ${files.length} 首学习 BGM。`,
                      );
                    } catch {
                      setAudioMsg(en ? "Failed to import BGM." : "导入 BGM 失败。");
                    }
                  }}
                />
              </div>

              {bgmTracks.length === 0 ? (
                <div className="opacity-65">
                  {en
                    ? "Import local MP3/WAV/OGG tracks for ambient study music."
                    : "支持导入本地 MP3 / WAV / OGG / M4A 作为学习背景音乐（离线保存在本地）。"}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <select
                      className="min-w-0 flex-1 rounded border border-current/20 bg-transparent px-2 py-1"
                      value={audioPrefs.bgmId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        savePomodoroAudioPrefs({ bgmId: nextId });
                        if (bgmState.playing && nextId) {
                          void playStudyBgm(nextId);
                        }
                      }}
                    >
                      <option value="">{en ? "Select BGM track..." : "选择 BGM 曲目..."}</option>
                      {bgmTracks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      title={bgmState.playing ? (en ? "Pause BGM" : "暂停 BGM") : en ? "Play BGM" : "播放 BGM"}
                      className="rounded border border-current/20 p-1 hover:bg-current/10"
                      onClick={() => {
                        if (bgmState.playing) {
                          pauseStudyBgm();
                        } else {
                          void playStudyBgm(audioPrefs.bgmId || bgmTracks[0]?.id);
                        }
                      }}
                    >
                      {bgmState.playing ? <Pause size={12} /> : <Play size={12} />}
                    </button>
                    {bgmTracks.length > 1 && (
                      <button
                        type="button"
                        title={en ? "Next track" : "下一首"}
                        className="rounded border border-current/20 p-1 hover:bg-current/10"
                        onClick={() => void playNextStudyBgm()}
                      >
                        <SkipForward size={12} />
                      </button>
                    )}
                    {audioPrefs.bgmId && (
                      <button
                        type="button"
                        title={en ? "Delete selected BGM" : "删除当前 BGM"}
                        className="rounded border border-current/20 p-1 hover:bg-current/10"
                        onClick={async () => {
                          await deleteStoredAudioAsset(audioPrefs.bgmId);
                          await refreshAudioLibrary();
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  <label className="flex items-center gap-2 opacity-85">
                    <span className="w-16 shrink-0">{en ? "BGM Vol" : "BGM 音量"}</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      className="flex-1"
                      value={audioPrefs.bgmVolume}
                      onChange={(e) =>
                        savePomodoroAudioPrefs({ bgmVolume: Number(e.target.value) })
                      }
                    />
                    <span className="w-9 text-right tabular-nums">
                      {Math.round(audioPrefs.bgmVolume * 100)}%
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={audioPrefs.bgmAutoWithFocus}
                        onChange={(e) =>
                          savePomodoroAudioPrefs({ bgmAutoWithFocus: e.target.checked })
                        }
                      />
                      {en ? "Auto-play during focus" : "专注自动播放，休息暂停"}
                    </label>
                    <button
                      type="button"
                      className="rounded border border-current/20 px-2 py-0.5 hover:bg-current/10"
                      onClick={() =>
                        savePomodoroAudioPrefs({
                          bgmLoopMode: audioPrefs.bgmLoopMode === "single" ? "list" : "single",
                        })
                      }
                    >
                      {audioPrefs.bgmLoopMode === "single"
                        ? en
                          ? "Loop: Single"
                          : "单曲循环"
                        : en
                          ? "Loop: Playlist"
                          : "列表循环"}
                    </button>
                  </div>
                </>
              )}
            </div>

            {audioMsg && <div className="text-[11px] opacity-75">{audioMsg}</div>}
          </div>
        </details>
        {open && (
          <SessionHistory
            live={["free", "focus"].includes(timer.phase) ? timer.id : ""}
            selected={selected || notice}
          />
        )}
      </dialog>
    </>
  );
}

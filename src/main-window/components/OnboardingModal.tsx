import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Gamepad2, Headphones, ShieldCheck, Sparkles, X } from "lucide-react";

const ONBOARDING_KEY = "playscholar_onboarding_done_v1";

export function shouldShowOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, "1");
  } catch {
    // Ignore storage errors
  }
}

interface OnboardingModalProps {
  onClose: () => void;
  onLaunchOverlay: () => void;
}

export function OnboardingModal({ onClose, onLaunchOverlay }: OnboardingModalProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";
  const [step, setStep] = useState(0);

  const steps = [
    {
      icon: ShieldCheck,
      title: isZh ? "零门槛开箱即玩 · 反作弊安全" : "Zero-Key Quickstart & Anti-Cheat Safe",
      body: isZh
        ? "PlayScholar 已内置体验卡组，无需配置 API Key 即可立即体验 FSRS 记忆调度与游戏悬浮刷题。悬浮窗仅使用标准 Windows 外部透明置顶窗，零 DLL 注入与零内存读取；建议将游戏显示模式设为「无边框窗口化（Borderless Windowed）」。"
        : "PlayScholar ships with a built-in starter deck—no API key needed to try FSRS scheduling and the in-game HUD. The overlay uses standard non-activating Windows APIs (zero DLL injection/memory reads). Set games to Borderless Windowed for best always-on-top display.",
    },
    {
      icon: Gamepad2,
      title: isZh ? "穿透防误触 · 长按 Alt 临时解锁" : "Click-Through Lock & Hold Alt to Unlock",
      body: isZh
        ? "悬浮窗默认处于「鼠标全穿透」锁定状态，打游戏转视角或点牌桌绝不误触。需要拖动窗口或鼠标点选时，只需长按 Alt 约 0.35 秒即可临时解锁；遇关键团战按 Panic Key（默认 Alt+`）瞬间隐身并静音。关闭主窗口会最小化到系统托盘，点击托盘图标可随时恢复。"
        : "The overlay defaults to full mouse click-through so gameplay is never interrupted. Hold Alt (~0.35s) to temporarily unlock for dragging or clicking, and press the Panic Key (default Alt+`) to instantly hide and mute. Closing the main window minimizes to the system tray.",
    },
    {
      icon: Headphones,
      title: isZh ? "三种零遗漏制卡方式 + 真·语音磨耳朵" : "Zero-Omission Card Creation & Hands-Free Voice",
      body: isZh
        ? "你可以在「覆盖核对表」上传 PDF/PPTX 自动分片制卡，或在「牌组管理」一键导入 Markdown / CSV / Anki (.tsv / .apkg) 题库。实时动作游戏推荐开启悬浮窗右上角耳机图标的「语音磨耳朵」自动循环模式。"
        : "Upload PDF/PPTX slides in Coverage Audit for page-by-page AI extraction, or import Markdown / CSV / Anki (.tsv / .apkg) decks directly. For action games, toggle the headphones icon on the overlay for hands-free automatic voice study.",
    },
  ];

  const current = steps[step];
  const Icon = current.icon;

  const finish = (launch: boolean) => {
    markOnboardingDone();
    onClose();
    if (launch) onLaunchOverlay();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-indigo-400">
                PlayScholar V1.0 · {step + 1} / {steps.length}
              </div>
              <h2 className="text-base font-semibold text-white">{current.title}</h2>
            </div>
          </div>
          <button
            onClick={() => finish(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-zinc-300">{current.body}</p>

        <div className="mt-6 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? "w-6 bg-indigo-400" : "w-1.5 bg-zinc-700"
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-500"
              >
                {isZh ? "上一步" : "Back"}
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                onClick={() => setStep((s) => s + 1)}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>{isZh ? "下一步" : "Next"}</span>
              </button>
            ) : (
              <>
                <button
                  onClick={() => finish(false)}
                  className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-500"
                >
                  {isZh ? "进入工作台" : "Open Workspace"}
                </button>
                <button
                  onClick={() => finish(true)}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? "立即启动悬浮窗试用" : "Launch Overlay Now"}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

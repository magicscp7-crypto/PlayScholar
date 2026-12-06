import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  BookOpen,
  Eye,
  Gamepad2,
  Headphones,
  Keyboard,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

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

export type GuideTargetTab =
  | "dashboard"
  | "decks"
  | "profiles"
  | "settings"
  | "postMatch";

interface OnboardingModalProps {
  onClose: () => void;
  onLaunchOverlay: () => void;
  onNavigate?: (tab: GuideTargetTab) => void;
  onStartTour?: () => void;
}

interface GuideStep {
  id: string;
  shortLabel: string;
  icon: typeof ShieldCheck;
  title: string;
  subtitle: string;
  points: { label: string; detail: string; keys?: string[] }[];
  tip: string;
  ctaLabel?: string;
  ctaTab?: GuideTargetTab;
}

export function OnboardingModal({
  onClose,
  onLaunchOverlay,
  onNavigate,
  onStartTour,
}: OnboardingModalProps) {
  const { i18n, t } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [step, setStep] = useState(0);

  const steps: GuideStep[] = isEn
    ? [
        {
          id: "decks",
          shortLabel: "1. Decks",
          icon: BookOpen,
          title: "Import Courseware & Build Your Deck",
          subtitle: "Turn lecture slides, Markdown notes, or Anki decks into exam-ready cards.",
          points: [
            {
              label: "Zero-Omission Slide Pipeline",
              detail: "Import PDF/PPTX slides or Markdown/JSON/Anki (.apkg). Cards keep [P.n] page provenance so you can peek the original slide anytime.",
            },
            {
              label: "AI or Offline Local Workflow",
              detail: "Works with OpenAI/Gemini/Claude/Ollama APIs, or use the zero-cost Manual AI Bridge to paste prompts into any web LLM.",
            },
            {
              label: "FSRS-6.0 Spaced Repetition",
              detail: "Cards are scheduled automatically by exam priority and memory decay—just rate Again / Hard / Good / Easy.",
            },
          ],
          tip: "A sample deck is already preloaded so you can test the floating overlay immediately.",
          ctaLabel: "Go to Decks & Import",
          ctaTab: "decks",
        },
        {
          id: "profiles",
          shortLabel: "2. Games",
          icon: Gamepad2,
          title: "Bind Your Games & Choose a Profile",
          subtitle: "Anti-cheat-safe native Win32 overlay—zero DLL injection, zero memory reads.",
          points: [
            {
              label: "1-Click Running Game Picker",
              detail: "In Game Profiles, pick any running game window (.exe) to auto-bind it. PlayScholar switches layout & hotkeys automatically when you alt-tab.",
            },
            {
              label: "4 Built-in Archetypes",
              detail: "Action Bar (MOBA/FPS top strip), Turn-Based (card/strategy side HUD), Switch Emulator (gamepad blind-ops), and Desktop Companion.",
            },
            {
              label: "Borderless Windowed Recommended",
              detail: "For games to stay underneath the floating HUD, set your game display mode to Borderless Windowed (or Windowed).",
            },
          ],
          tip: "If a game runs as Administrator (e.g. Riot/Tencent launchers), launch PlayScholar via start-playscholar-admin.bat so global hotkeys work seamlessly.",
          ctaLabel: "Open Game Profiles",
          ctaTab: "profiles",
        },
        {
          id: "hud",
          shortLabel: "3. HUD & Keys",
          icon: Keyboard,
          title: "Master Overlay Controls & Opacity",
          subtitle: "Stay click-through while playing—control everything without losing game focus.",
          points: [
            {
              label: "Unlock, Move & Adjust Opacity",
              detail: "Toggle click-through lock to drag the HUD anywhere and slide opacity (25%–100%) live over your game.",
              keys: ["Ctrl+Shift+L"],
            },
            {
              label: "Cycle Options & Flip / Confirm",
              detail: "Navigate MCQ options or ratings, flip cards, or use your mouse side buttons (X1/X2) for one-hand review.",
              keys: ["Alt+Q/E", "Alt+Space", "Alt+1~4"],
            },
            {
              label: "5s Undo, Peek Slide & Panic Hide",
              detail: "Undo a misclick within 5 seconds, peek the original PDF/PPTX slide, or instantly hide the HUD.",
              keys: ["Ctrl+Alt+Z", "Alt+P", "Alt+~"],
            },
          ],
          tip: "Click the keyboard icon in the overlay header anytime to view or hide the compact hotkey cheat-sheet.",
        },
        {
          id: "smart",
          shortLabel: "4. Smart & Voice",
          icon: Headphones,
          title: "Smart Scene Trigger & Voice Immersion",
          subtitle: "Auto-popup only during downtime—stay silent during teamfights.",
          points: [
            {
              label: "Offline OCR + Visual Fingerprint",
              detail: "Detect lobby, matchmaking, death, or loading screens via Windows offline OCR keywords or 1-click visual sampling.",
            },
            {
              label: "High-APM Combat Guard",
              detail: "Automatically suppresses popups when your keyboard/mouse APM spikes so it never interrupts intense combat.",
            },
            {
              label: "WASAPI Auto-Ducking & Shadowing",
              detail: "Softly lowers game volume while Edge-TTS reads cards aloud, plus manual-advance Listening & Shadowing mode.",
            },
          ],
          tip: "Configure Smart Scene Triggers in Game Profiles -> Smart Trigger tab, and Voice / Audio Ducking in Settings.",
          ctaLabel: "Open Settings",
          ctaTab: "settings",
        },
        {
          id: "review",
          shortLabel: "5. Post-Match",
          icon: Sparkles,
          title: "Post-Match Drill, Dynamic Quiz & Sync",
          subtitle: "Close the loop after every gaming session and keep your data synced.",
          points: [
            {
              label: "Post-Match Closed-Loop Drill",
              detail: "Cards you missed or flagged during a match are collected automatically for a focused 3-minute post-match review with AI misconception diagnosis.",
            },
            {
              label: "Dynamic Mastery & Mock Exams",
              detail: "Practice adaptive AI-generated scenario questions (Bloom C3–C5) or run timed full-course mock exams.",
            },
            {
              label: "WebDAV Sync, AnkiConnect & FSRS Optimizer",
              detail: "Sync scrubbed backups across devices via WebDAV, bridge cards to Anki, and tune your personal 21-parameter FSRS-6.0 weights locally.",
            },
          ],
          tip: "You can reopen this guide anytime from the ? button in the bottom-left sidebar.",
          ctaLabel: "View Post-Match Review",
          ctaTab: "postMatch",
        },
      ]
    : [
        {
          id: "decks",
          shortLabel: "1. 导入题库",
          icon: BookOpen,
          title: "导入课件与卡组，建立零遗漏知识库",
          subtitle: "支持 Markdown / JSON / Anki (.apkg) 及 PDF/PPTX 课件一键解析。",
          points: [
            {
              label: "课件原页溯源 [P.n]",
              detail: "导入课件或卡组后，每张卡片保留原页定位，复习时按 Alt+P 可随时秒看原 PPT/PDF 页面。",
            },
            {
              label: "支持 API 或零成本手动桥接",
              detail: "既可接入 OpenAI / Gemini / Claude / 本地 Ollama，也能用「手动 AI 桥接」把提示词直接发给网页端大模型生成卡组。",
            },
            {
              label: "FSRS-6.0 科学遗忘曲线",
              detail: "系统按考试优先级与记忆衰减自动排期，只需按 Again / Hard / Good / Easy 评分即可。",
            },
          ],
          tip: "软件已内置示例卡组，你可以直接开启悬浮窗体验，稍后再导入自己的课程资料。",
          ctaLabel: "前往卡组与导入",
          ctaTab: "decks",
        },
        {
          id: "profiles",
          shortLabel: "2. 绑定游戏",
          icon: Gamepad2,
          title: "绑定游戏进程与场景预设",
          subtitle: "纯原生 Win32 置顶透明窗，零 DLL 注入、零内存读取，反作弊完全安全。",
          points: [
            {
              label: "一键点选正在运行的游戏",
              detail: "在「场景预设」里直接点选已打开的游戏窗口（如 dwrg.exe / League of Legends.exe），切入游戏自动切换对应布局与热键。",
            },
            {
              label: "4 大内置场景预设",
              detail: "实时动作条（MOBA/FPS 顶部横条）、回合制卡牌（侧边卡片）、Switch 模拟器（手柄盲操）与桌面伴学模式。",
            },
            {
              label: "推荐游戏设为「无边框窗口化」",
              detail: "Windows 下全屏独占会盖住所有置顶窗口，把游戏画面设为无边框窗口（Borderless）即可让悬浮窗稳定浮在最上层。",
            },
          ],
          tip: "如果游戏以管理员权限运行（如部分端游/反作弊启动器），请用根目录的 start-playscholar-admin.bat 启动，确保全局热键生效。",
          ctaLabel: "前往场景预设",
          ctaTab: "profiles",
        },
        {
          id: "hud",
          shortLabel: "3. 悬浮窗盲操",
          icon: Keyboard,
          title: "悬浮窗快捷键、穿透锁与透明度",
          subtitle: "默认鼠标穿透不抢游戏焦点，边玩边学零打断。",
          points: [
            {
              label: "解锁拖动 & 实时调透明度",
              detail: "解锁后可自由拖动悬浮窗位置，并用顶栏滑块实时把不透明度调至 25%–100%，完全不挡游戏画面。",
              keys: ["Ctrl+Shift+L"],
            },
            {
              label: "切选项、翻面与评分",
              detail: "键盘单手盲操即可切换选项、翻面确认与四档评分；也支持在设置中绑定鼠标前后侧键（X1/X2）。",
              keys: ["Alt+Q/E", "Alt+Space", "Alt+1~4"],
            },
            {
              label: "5 秒误触撤回、看原页与老板键",
              detail: "手滑点错评分可在 5 秒内一键撤回；随时速览课件原页或瞬间隐身悬浮窗。",
              keys: ["Ctrl+Alt+Z", "Alt+P", "Alt+~"],
            },
          ],
          tip: "平时悬浮窗保持极简无遮挡，点击悬浮窗右上角键盘图标即可随时展开/收起快捷键速查条。",
        },
        {
          id: "smart",
          shortLabel: "4. 智能感知",
          icon: Headphones,
          title: "智能场景感知与语音沉浸模式",
          subtitle: "只在排队、阵亡、读条或大厅空档弹出，团战操作绝不打扰。",
          points: [
            {
              label: "离线 OCR + 画面指纹识别",
              detail: "支持 Windows 本地离线 OCR 关键词（如「匹配中 / 阵亡」）或「切到游戏后自动抓拍画面指纹」，纯本地零上传。",
            },
            {
              label: "高 APM 激战静默保护",
              detail: "检测到键鼠操作频率飙升时自动暂缓弹窗，确保对枪或团战全程零干扰。",
            },
            {
              label: "游戏音量自动闪避 & 听读跟读",
              detail: "Edge-TTS 朗读题干时自动柔化压低游戏音量（WASAPI），还提供手动推进的「听力跟读」模式。",
            },
          ],
          tip: "智能触发可在「场景预设 → 智能触发」配置，语音朗读与音量闪避在「设置 → 语音与同步」开启。",
          ctaLabel: "前往设置",
          ctaTab: "settings",
        },
        {
          id: "review",
          shortLabel: "5. 复盘与进阶",
          icon: Sparkles,
          title: "战后复盘、动态刷题与跨端同步",
          subtitle: "把对局中的碎片错题变成考前硬实力。",
          points: [
            {
              label: "战后闭环复盘 & AI 错因微诊断",
              detail: "游戏中答错或标星的卡片会自动汇入「战后复盘」，打完一局花 3 分钟集中清扫，并可一键生成精准错因诊断。",
            },
            {
              label: "动态变式刷题 & 模拟考场",
              detail: "支持按薄弱点生成 Bloom C3–C5 场景变式题，以及限时全真模拟考。",
            },
            {
              label: "WebDAV 同步、Anki 桥接与 FSRS 调优",
              detail: "支持脱敏 WebDAV 云同步、本地 AnkiConnect 双向桥接，以及基于你个人复习日志的 FSRS-6.0 离线权重优化。",
            },
          ],
          tip: "之后随时可以点击左侧边栏底部的「?」使用引导按钮再次查看本指南。",
          ctaLabel: "前往战后复盘",
          ctaTab: "postMatch",
        },
      ];

  const current = steps[step];
  const Icon = current.icon;

  const finish = (launch: boolean) => {
    markOnboardingDone();
    onClose();
    if (launch) onLaunchOverlay();
  };

  const jumpToTab = (tab: GuideTargetTab) => {
    markOnboardingDone();
    onClose();
    onNavigate?.(tab);
  };

  const startTourFromModal = () => {
    markOnboardingDone();
    onClose();
    onStartTour?.();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-2xl rounded-2xl border p-6 shadow-2xl"
        style={{
          backgroundColor: "var(--ps-card)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--ps-accent-soft)",
                color: "var(--ps-accent)",
              }}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: "var(--ps-accent)" }}
              >
                PlayScholar {isEn ? "Quick Start Guide" : "完整使用引导"} · {step + 1} / {steps.length}
              </div>
              <h2 className="text-base font-semibold" style={{ color: "var(--ps-text)" }}>
                {current.title}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: "var(--ps-text-muted)" }}>
                {current.subtitle}
              </p>
            </div>
          </div>
          <button
            onClick={() => finish(false)}
            aria-label={t("onboarding.close")}
            className="rounded-lg p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step Navigation Pills */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {steps.map((s, idx) => {
            const active = idx === step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(idx)}
                className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: "var(--ps-accent-soft)",
                        borderColor: "color-mix(in srgb, var(--ps-accent) 45%, transparent)",
                        color: "var(--ps-accent)",
                      }
                    : {
                        backgroundColor: "var(--ps-raised)",
                        borderColor: "var(--ps-hairline)",
                        color: "var(--ps-text-secondary)",
                      }
                }
              >
                {s.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Structured Points */}
        <div className="mt-4 space-y-2.5">
          {current.points.map((pt, i) => (
            <div
              key={i}
              className="rounded-xl border px-3.5 py-2.5"
              style={{
                backgroundColor: "var(--ps-raised)",
                borderColor: "var(--ps-hairline)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: "var(--ps-text)" }}>
                  {pt.label}
                </span>
                {pt.keys && pt.keys.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {pt.keys.map((k) => (
                      <kbd key={k} className="ps-kbd">
                        {k}
                      </kbd>
                    ))}
                  </div>
                )}
              </div>
              <p
                className="mt-1 text-xs leading-relaxed"
                style={{ color: "var(--ps-text-secondary)" }}
              >
                {pt.detail}
              </p>
            </div>
          ))}
        </div>

        {/* Contextual Tip */}
        <div
          className="mt-3.5 flex items-start gap-2 rounded-xl border px-3.5 py-2 text-xs leading-relaxed"
          style={{
            backgroundColor: "var(--ps-accent-soft)",
            borderColor: "color-mix(in srgb, var(--ps-accent) 28%, transparent)",
            color: "var(--ps-text-secondary)",
          }}
        >
          <ShieldCheck
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--ps-accent)" }}
          />
          <span>{current.tip}</span>
        </div>

        {/* Footer Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            {current.ctaTab && current.ctaLabel && onNavigate && (
              <button
                type="button"
                onClick={() => jumpToTab(current.ctaTab!)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition hover:underline"
                style={{ color: "var(--ps-accent)" }}
              >
                <span>{current.ctaLabel}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
              >
                {t("onboarding.back")}
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
              >
                <span>{t("onboarding.next")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <>
                {onStartTour && (
                  <button
                    type="button"
                    onClick={startTourFromModal}
                    className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: "color-mix(in srgb, var(--ps-accent) 45%, var(--ps-hairline-strong))",
                      color: "var(--ps-accent)",
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{t("tour.onboardingCta")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => finish(false)}
                  className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
                >
                  {t("onboarding.openWorkspace")}
                </button>
                <button
                  type="button"
                  onClick={() => finish(true)}
                  className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{t("onboarding.launchOverlay")}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

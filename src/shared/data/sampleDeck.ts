import { newFsrsCard } from "../fsrs/scheduler";
import type { GameProfile, StudyCard } from "../types";

export const DEFAULT_GAME_PROFILES: GameProfile[] = [
  {
    id: "turn_based",
    nameKey: "profiles.turn_based",
    archetype: "turn_based",
    processNames: ["Shadowverse.exe", "Hearthstone.exe"],
    opacity: 0.86,
    clickThroughDefault: true,
    hoverWakeupMs: 250,
    cardFilter: "all",
    hotkeys: {
      panic: "Alt+Backquote",
      toggleLock: "Ctrl+Shift+L",
      flip: "Alt+Space",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      replayVoice: "MouseX1",
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      undo: "Ctrl+Alt+Z",
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
    },
  },
  {
    id: "action_bar",
    nameKey: "profiles.action_bar",
    archetype: "action_bar",
    processNames: ["dwrg.exe", "League of Legends.exe"],
    opacity: 0.9,
    clickThroughDefault: true,
    hoverWakeupMs: null,
    cardFilter: "mcq",
    hotkeys: {
      panic: "Alt+Backquote",
      toggleLock: "Ctrl+Shift+L",
      flip: "Alt+Space",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      replayVoice: "MouseX1",
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      undo: "Ctrl+Alt+Z",
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
    },
  },
  {
    id: "desktop_card",
    nameKey: "profiles.desktop_card",
    archetype: "desktop_card",
    processNames: [],
    opacity: 0.92,
    clickThroughDefault: false,
    hoverWakeupMs: null,
    cardFilter: "all",
    hotkeys: {
      panic: "Ctrl+Shift+H",
      toggleLock: "Ctrl+Shift+L",
      flip: "Alt+Space",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      replayVoice: "MouseX1",
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      undo: "Ctrl+Alt+Z",
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
    },
  },
];

export function formatHotkeyLabel(shortcut: string): string {
  const s = (shortcut || "").trim();
  if (!s) return "";
  switch (s) {
    case "MouseWheelUp":
      return "滚轮↑";
    case "MouseWheelDown":
      return "滚轮↓";
    case "MouseMiddle":
      return "中键";
    case "MouseX1":
      return "后侧键";
    case "MouseX2":
      return "前侧键";
    default:
      return s
        .replace(/^CommandOrControl\+/i, "Ctrl+")
        .replace(/Backquote/gi, "~")
        .replace(/NumpadDecimal/gi, "Num.")
        .replace(/NumpadSubtract/gi, "Num-")
        .replace(/Numpad(\d)/gi, "Num$1");
  }
}

export function createStarterCards(): StudyCard[] {
  const now = new Date();
  return [
    {
      id: "demo-1",
      knowledgePointId: "kp-fsrs",
      deckId: "starter",
      type: "mcq",
      pageNumber: 1,
      sourceTitle: "PlayScholar Quickstart Guide.pdf",
      question: "在 PlayScholar 的「实时动作/竞技」预设中，防反作弊安全的核心实现原则是什么？",
      options: [
        "仅使用外部系统级透明置顶窗口，零 DLL 注入与零内存读取",
        "通过 DirectX Hook 直接绘制到游戏渲染管线",
        "注入 DLL 监听游戏内部战斗状态变量",
        "接管显卡驱动帧缓冲层叠 UI",
      ],
      correctOptionIndex: 0,
      explanation:
        "外部置顶透明窗结合 Win32 WS_EX_NOACTIVATE 既不抢占焦点又完全不接触游戏进程，对所有反作弊系统 100% 安全。",
      speechQuestion: "在 PlayScholar 的实时动作预设中，防反作弊安全的核心实现原则是什么？",
      speechAnswer: "仅使用外部系统级透明置顶窗口，零 DLL 注入与零内存读取。",
      fsrs: newFsrsCard(now),
      flaggedForReview: false,
    },
    {
      id: "demo-2",
      knowledgePointId: "kp-algo",
      deckId: "starter",
      type: "cloze",
      pageNumber: 12,
      sourceTitle: "Computer Networks Ch.4.pdf",
      question:
        "TCP 拥塞控制中，慢启动阶段每经过一个 RTT，拥塞窗口 cwnd 呈 {{c1::指数（翻倍）}} 增长；达到阈值 ssthresh 后进入拥塞避免阶段，改为 {{c2::线性（加性）}} 增长。",
      clozeAnswer: "指数（翻倍） / 线性（加性）",
      explanation:
        "口诀：慢启动指数涨，过门限线性涨，遇超时门限折半、窗口归 1。",
      speechQuestion: "TCP 拥塞控制中，慢启动和拥塞避免阶段的拥塞窗口分别如何增长？",
      speechAnswer: "慢启动每 RTT 指数翻倍增长，达到阈值后改为拥塞避免的线性增长。",
      fsrs: newFsrsCard(now),
      flaggedForReview: false,
    },
    {
      id: "demo-3",
      knowledgePointId: "kp-os",
      deckId: "starter",
      type: "mcq",
      pageNumber: 27,
      sourceTitle: "Operating Systems Ch.3.pdf",
      question: "下列哪项不属于产生死锁（Deadlock）的四个必要条件？",
      options: [
        "互斥条件（Mutual Exclusion）",
        "请求与保持（Hold and Wait）",
        "时间片轮转（Round-Robin）",
        "循环等待（Circular Wait）",
      ],
      correctOptionIndex: 2,
      explanation:
        "死锁四必要条件为：互斥、占有且等待、不可剥夺（No Preemption）、循环等待。时间片轮转是 CPU 调度算法。",
      speechQuestion: "互斥、请求与保持、时间片轮转、循环等待，哪项不属于死锁必要条件？",
      speechAnswer: "时间片轮转不属于，死锁四个必要条件中的第四个是不可剥夺。",
      fsrs: newFsrsCard(now),
      flaggedForReview: false,
    },
  ];
}

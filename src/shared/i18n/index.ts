import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import coreLocale from "./locales/core";
import decksAuditLocale from "./locales/decksAudit";
import quizExamLocale from "./locales/quizExam";
import profilesSettingsLocale from "./locales/profilesSettings";
import overlayLocale from "./locales/overlay";
import tourLocale from "./locales/tour";

type TranslationRecord = Record<string, unknown>;

function isPlainObject(value: unknown): value is TranslationRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(target: TranslationRecord, source: TranslationRecord): TranslationRecord {
  const result: TranslationRecord = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const existing = result[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      result[key] = deepMerge(existing, value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

const baseZhCN: TranslationRecord = {
      appName: "PlayScholar",
      tagline: "边玩边学 · 零遗漏悬浮刷题与记忆工具",
      nav: {
        dashboard: "学习总览",
        decks: "课件与卡组",
        audit: "覆盖核对表",
        dynamicQuiz: "动态考官",
        mockExam: "模拟考",
        postMatch: "赛后复盘",
        profiles: "游戏预设",
        settings: "模型与设置",
      },
      overlay: {
        show: "开启游戏悬浮窗",
        hide: "隐藏悬浮窗",
        locked: "穿透已锁（防误触）",
        unlocked: "已解锁（可点击/拖拽）",
        unlockedPill: "已解锁 · 可拖拽",
        more: "更多",
        studyModeStatic: "静态",
        studyModeMixed: "混合",
        studyModeDynamic: "AI实时",
        studyModeTitle: "点击切换：静态卡库 / 混合穿插 / AI 实时",
        orderSmart: "智能",
        orderSeq: "顺序",
        orderShuf: "乱序",
        orderTitle: "点击切换出题顺序：智能 / 顺序(按页码) / 乱序",
        replayVoice: "重播语音",
        voiceLoop: "语音磨耳朵模式 (Voice Loop)",
        panic: "一键隐身 + 静音",
        panicRestored: "恢复悬浮窗",
        opacity: "透明度",
        flipHint: "翻面查看答案",
        revealAnswer: "查看答案",
        nextCard: "下一题",
        markReview: "标为赛后复盘",
        peekPage: "第 {{page}} 页原件速览",
        combo: "连击 x{{count}}",
        coverage: "今日 {{done}} · 待刷 {{due}}",
        altUnlockHint: "按住 Alt 临时解锁鼠标",
        lockShort: "穿透锁",
        panicShort: "隐身",
        peekShort: "原页",
        correctAutoGood: "答对 · 自动记 Good",
        wrongAutoAgain: "答错 · 已记 Again 并加入复盘",
        overrideHard: "蒙对 Hard",
        overrideEasy: "秒杀 Easy",
        selectedHard: "已选「蒙对 Hard」，按确认下一题",
        selectedEasy: "已选「秒杀 Easy」，按确认下一题",
        allCaughtUp: "当前待复习卡片已全部完成",
        allCaughtUpHint: "可在主窗口导入新卡组，或切换筛选条件",
        filterAll: "全部",
        filterMcq: "选择",
        filterCloze: "挖空",
        capsuleExpand: "展开刷题",
        capsuleCollapse: "收起胶囊",
        hideOptionsLabel: "先隐选项",
        hideOptionsTitle: "先只看题干主动回忆，再展开选项",
        revealOptions: "显示选项",
        confidenceConfident: "稳",
        confidenceGuess: "蒙",
        confidenceToggleTitle: "作答把握（稳/蒙）：蒙对将自动降为 Hard，高信心答错重点标记",
        highConfidenceMiss: "高信心误选 · 已重点标记",
        undoLabel: "撤销",
        undoHint: "撤销 {{hotkey}}",
        undoTooltip: "撤销上一题评分（5 秒内有效）",
        sessionGoalLabel: "本局微目标",
        sessionGoalDesc:
          "单局达到指定题数时静默轻提示；设为「关闭」时顶部进度条按今日总进度显示",
        sessionGoalCount: "{{count}} 题",
        sessionGoalOff: "关闭",
        sessionGoalReached: "本局目标达成 {{done}}/{{goal}}",
      },
      ratings: {
        again: "重来 (Again)",
        hard: "困难 (Hard)",
        good: "良好 (Good)",
        easy: "简单 (Easy)",
      },
      profiles: {
        turn_based: "回合制 / 策略卡牌",
        turn_based_desc: "侧边折叠胶囊 · 250ms 延时悬停唤醒 · 适合《影之诗》等",
        action_bar: "实时动作 / 竞技 MOBA",
        action_bar_desc: "顶部防遮挡横条 · 全穿透锁 + 小键盘隔离 · 适合《第五人格》等",
        desktop_card: "通用桌面 / 摸鱼伴学",
        desktop_card_desc: "标准磨砂卡片 · 自由停靠 · 适合日常学习与观影伴学",
        hotkeyUndo: "撤销上一题评分",
      },
      dashboard: {
        readyTitle: "学习总览",
        readySubtitle: "本地 FSRS 记忆调度与游戏悬浮窗实时同步",
        fsrsDemoTitle: "待复习队列",
        dueNow: "待复习",
        reviewedToday: "今日已刷",
        flaggedQueue: "待复盘",
        activePreset: "当前预设",
        masteryBreakdown: "知识掌握分布",
        newCards: "新学",
        learningCards: "学习中",
        masteredCards: "已精通",
        streakFreezeTooltip:
          "连胜冻结卡 {{count}}/{{max}}：每连续复习 7 天自动获得 1 张（最多 2 张），漏刷 1 天时自动消耗以保住连胜",
        borderlessTip:
          "使用外部置顶窗口（零 DLL 注入 / 零内存读取），游戏内请设为无边框窗口化以保持置顶",
      },
      decks: {
        title: "卡组与题库管理",
        newDeck: "新建卡组",
        deckNamePlaceholder: "例如：计算机网络期末冲刺",
        create: "创建",
        examDate: "考试日期",
        crunchMode: "考前冲刺模式",
        crunchDesc: "自动压缩最大复习间隔并提升目标留存率至 94%",
        daysLeft: "距考试 {{days}} 天",
        addCard: "手动建卡",
        importCards: "导入 CSV / MD / Anki",
        searchPlaceholder: "搜索题干、解析或课件名...",
        noCards: "该卡组暂无卡片，点击上方「手动建卡」或「导入」快速添加。",
        cardType: "卡片类型",
        cloze: "概念挖空卡",
        mcq: "4选1 选择题",
        questionLabel: "题干（支持 $公式$ 与 {{c1::挖空}}）",
        clozeAnswerLabel: "参考答案 / 关键词",
        explanationLabel: "一句话解析（支持 KaTeX 公式）",
        sourceLabel: "来源课件与页码",
        livePreview: "KaTeX 实时预览",
        saveCard: "保存卡片",
        cancel: "取消",
        importTitle: "批量导入（CSV / Anki TSV / Markdown）",
        importHint:
          "支持直接上传文件或粘贴文本：Anki 导出（Tab 分隔 Front\\tBack）、CSV（2列挖空或 6-7列选择题）、Markdown（Q:/A:、{{c1::挖空}} 或 - [x] 选择题）。",
        uploadFile: "选择本地文件",
        parsedCount: "已识别 {{count}} 张有效卡片",
        confirmImport: "确认导入到当前卡组",
      },
      postMatch: {
        title: "赛后错题复盘队列",
        subtitle: "对局中答错或标记的难点卡片汇总于此，便于集中对照原页消化",
        empty: "当前没有待复盘错题",
        markCleared: "已消化，移出队列",
      },
      common: {
        language: "EN",
        comingSoon: "将在后续版本中接入完整实现",
        sourcePage: "原课件 P.{{page}}",
        delete: "删除",
        edit: "编辑",
      },
      errorBoundary: {
        title: "界面出现异常",
        unknownError: "发生未知错误",
        reload: "重新加载窗口",
      },
      fonts: {
        sectionTitle: "外观与字体",
        sectionDesc:
          "自定义界面无衬线字体、代码等宽字体与中文回退字体；支持下载开源字体包或导入本地 .ttf / .otf / .woff2 文件，实时同步至主窗口与游戏悬浮窗。",
        resetDefaults: "恢复系统默认",
        uiFontLabel: "界面主字体 (UI Sans)",
        monoFontLabel: "等宽字体 (Code / Monospace)",
        cjkFallbackLabel: "中文回退字体（可选，搭配西文字体包）",
        systemDefault: "系统默认栈",
        noneOption: "无（跟随系统回退）",
        groupSystem: "系统内置字体",
        groupPacks: "已安装官方字体包",
        groupCustom: "已导入自定义字体",
        customSystemPlaceholder: "或输入本机已安装字体名，如 HarmonyOS Sans SC",
        customMonoPlaceholder: "或输入本机等宽字体名，如 Fira Code",
        previewTitle: "实时排版预览",
        previewSampleText: "边玩边学 · PlayScholar 实时记忆引擎确保每个知识点清晰易读、零遗漏覆盖。",
        previewDigitsLabel: "等宽数字 (.tnum)：",
        previewCodeLabel: "代码片段：",
        packsTitle: "官方开源字体包目录",
        packsSubtitle: "从固定 GitHub Releases 安全下载至本地应用目录（仅限官方域名 HTTPS）",
        roleSans: "界面",
        roleMono: "等宽",
        roleCjk: "中文",
        installedBadge: "已安装",
        activeBadge: "使用中",
        download: "下载",
        downloading: "下载中 {{pct}}%",
        apply: "应用",
        delete: "删除",
        customFontsTitle: "本地自定义字体导入",
        customFontsHint: "支持 .ttf、.otf、.woff2 格式（单文件上限 40 MB）",
        importButton: "导入本地字体文件",
        importing: "导入中...",
        noCustomFonts: "尚未导入自定义字体文件。",
        applyAsUi: "设为界面",
        applyAsMono: "设为等宽",
        applyAsCjk: "设为中文回退",
        sizeMb: "{{mb}} MB",
        statusApplied: "已应用字体「{{name}}」",
        statusDownloaded: "字体包「{{name}}」下载安装完成",
        statusImported: "已导入自定义字体「{{name}}」",
        statusDeleted: "已移除字体资源",
        statusReset: "已恢复系统默认字体栈",
      },
  };

const baseEnUS: TranslationRecord = {
      appName: "PlayScholar",
      tagline: "Learn While Playing · Zero-Omission Floating Study Overlay",
      nav: {
        dashboard: "Dashboard",
        decks: "Decks & Cards",
        audit: "Coverage Audit",
        dynamicQuiz: "Dynamic Quiz",
        mockExam: "Mock Exam",
        postMatch: "Post-Match Review",
        profiles: "Game Profiles",
        settings: "AI & Settings",
      },
      overlay: {
        show: "Launch Game Overlay",
        hide: "Hide Overlay",
        locked: "Click-Through Locked",
        unlocked: "Unlocked (Click / Drag)",
        unlockedPill: "Unlocked · drag",
        more: "More",
        studyModeStatic: "Static",
        studyModeMixed: "Mixed",
        studyModeDynamic: "Live AI",
        studyModeTitle: "Switch: Static / Mixed / Live AI",
        orderSmart: "Smart",
        orderSeq: "Seq",
        orderShuf: "Shuf",
        orderTitle: "Switch order: Smart / Sequential / Shuffle",
        replayVoice: "Replay Voice",
        voiceLoop: "Voice Loop Mode",
        panic: "Panic Hide + Mute",
        panicRestored: "Restore Overlay",
        opacity: "Opacity",
        flipHint: "Reveal Answer",
        revealAnswer: "Reveal Answer",
        nextCard: "Next",
        markReview: "Flag for Post-Match",
        peekPage: "Peek Slide P.{{page}}",
        combo: "Combo x{{count}}",
        coverage: "Today {{done}} · Due {{due}}",
        altUnlockHint: "Hold Alt to unlock cursor",
        lockShort: "Lock",
        panicShort: "Panic",
        peekShort: "Slide",
        correctAutoGood: "Correct · Auto Good",
        wrongAutoAgain: "Missed · Again & Flagged",
        overrideHard: "Guessed Hard",
        overrideEasy: "Instant Easy",
        selectedHard: "Selected Hard — confirm for next",
        selectedEasy: "Selected Easy — confirm for next",
        allCaughtUp: "All due cards reviewed!",
        allCaughtUpHint: "Import more cards in the main window or adjust filters",
        filterAll: "All",
        filterMcq: "MCQ",
        filterCloze: "Cloze",
        capsuleExpand: "Expand",
        capsuleCollapse: "Collapse",
        hideOptionsLabel: "Hide Opts",
        hideOptionsTitle: "Recall from stem first before revealing options",
        revealOptions: "Reveal Options",
        confidenceConfident: "Sure",
        confidenceGuess: "Guess",
        confidenceToggleTitle: "Confidence (Sure/Guess): guessed-right auto-grades Hard",
        highConfidenceMiss: "Confident miss · Flagged",
        undoLabel: "Undo",
        undoHint: "Undo {{hotkey}}",
        undoTooltip: "Undo last review (within 5s)",
        sessionGoalLabel: "Session micro-goal",
        sessionGoalDesc:
          "Quietly notes when you reach N cards in one session; when Off, the top bar tracks daily progress",
        sessionGoalCount: "{{count}}",
        sessionGoalOff: "Off",
        sessionGoalReached: "Session goal {{done}}/{{goal}}",
      },
      ratings: {
        again: "Again",
        hard: "Hard",
        good: "Good",
        easy: "Easy",
      },
      profiles: {
        turn_based: "Turn-Based / Card Games",
        turn_based_desc: "Side capsule · 250ms hover wakeup · e.g. Shadowverse",
        action_bar: "Real-Time Action / MOBA",
        action_bar_desc: "Top anti-occlusion bar · Full click-through + Numpad · e.g. Identity V",
        desktop_card: "Desktop Companion",
        desktop_card_desc: "Standard frosted card · Free docking · Study & browsing",
        hotkeyUndo: "Undo Last Review",
      },
      dashboard: {
        readyTitle: "PlayScholar Dashboard",
        readySubtitle:
          "Powered by local SQLite + ts-fsrs with real-time sync between workspace and overlay.",
        fsrsDemoTitle: "Due Queue (Sibling Burying & KaTeX Math Enabled)",
        dueNow: "Due Now",
        reviewedToday: "Reviewed Today",
        flaggedQueue: "Post-Match Queue",
        activePreset: "Active Game Profile",
        masteryBreakdown: "Mastery Breakdown",
        newCards: "New",
        learningCards: "Learning",
        masteredCards: "Mastered",
        streakFreezeTooltip:
          "Streak Freezes {{count}}/{{max}}: earn 1 every 7 consecutive study days (max 2); automatically protects your streak if you miss a day",
        borderlessTip:
          "Anti-Cheat Safe: PlayScholar uses a pure external Windows topmost overlay (zero DLL injection, zero memory reads). Set your game to Borderless Windowed mode for best overlay visibility.",
      },
      decks: {
        title: "Decks & Card Library",
        newDeck: "New Deck",
        deckNamePlaceholder: "e.g. Computer Networks Final",
        create: "Create",
        examDate: "Exam Date",
        crunchMode: "Exam Crunch Mode",
        crunchDesc: "Compresses max interval and raises retention target to 94%",
        daysLeft: "{{days}} days until exam",
        addCard: "Add Card",
        importCards: "Import CSV / MD / Anki",
        searchPlaceholder: "Search question, explanation, or slide...",
        noCards: "No cards yet. Click Add Card or Import to get started.",
        cardType: "Card Type",
        cloze: "Cloze Card",
        mcq: "4-Choice MCQ",
        questionLabel: "Question (supports $math$ and {{c1::cloze}})",
        clozeAnswerLabel: "Reference Answer",
        explanationLabel: "Short Explanation (supports KaTeX)",
        sourceLabel: "Source Slide & Page",
        livePreview: "Live KaTeX Preview",
        saveCard: "Save Card",
        cancel: "Cancel",
        importTitle: "Batch Import (CSV / Anki TSV / Markdown)",
        importHint:
          "Upload a file or paste text: Anki TSV (Front\\tBack), CSV (2-col Cloze or 6-7 col MCQ), or Markdown (Q:/A:, {{c1::cloze}}, or - [x] MCQ).",
        uploadFile: "Choose File",
        parsedCount: "Parsed {{count}} valid cards",
        confirmImport: "Import into Selected Deck",
      },
      postMatch: {
        title: "Post-Match Mistake Review",
        subtitle: "Cards missed or flagged during gameplay collect here for calm post-match review.",
        empty: "Your post-match queue is empty. Great job!",
        markCleared: "Mark Digested",
      },
      common: {
        language: "中文",
        comingSoon: "Scheduled in upcoming releases",
        sourcePage: "Slide P.{{page}}",
        delete: "Delete",
        edit: "Edit",
      },
      errorBoundary: {
        title: "Something went wrong",
        unknownError: "An unexpected error occurred",
        reload: "Reload window",
      },
      fonts: {
        sectionTitle: "Appearance & Fonts",
        sectionDesc:
          "Customize UI sans, monospace, and CJK fallback fonts. Download official open-source packs or import local .ttf / .otf / .woff2 files with live sync across main and overlay windows.",
        resetDefaults: "Reset to Defaults",
        uiFontLabel: "UI Font (Sans)",
        monoFontLabel: "Monospace Font",
        cjkFallbackLabel: "CJK Fallback Font (Optional)",
        systemDefault: "System Default Stack",
        noneOption: "None (System fallback)",
        groupSystem: "System Fonts",
        groupPacks: "Installed Official Packs",
        groupCustom: "Imported Custom Fonts",
        customSystemPlaceholder: "Or type any installed OS font family...",
        customMonoPlaceholder: "Or type any OS monospace font...",
        previewTitle: "Live Typography Preview",
        previewSampleText: "Learn While Playing · PlayScholar keeps every slide concept crisp and legible.",
        previewDigitsLabel: "Tabular Digits (.tnum):",
        previewCodeLabel: "Code Snippet:",
        packsTitle: "Official Font Packs",
        packsSubtitle: "Downloaded securely from pinned GitHub Releases into local app data (HTTPS allowlisted).",
        roleSans: "Sans",
        roleMono: "Mono",
        roleCjk: "CJK",
        installedBadge: "Installed",
        activeBadge: "Active",
        download: "Download",
        downloading: "Downloading {{pct}}%",
        apply: "Apply",
        delete: "Delete",
        customFontsTitle: "Custom Local Fonts",
        customFontsHint: "Supports .ttf, .otf, and .woff2 files (up to 40 MB each).",
        importButton: "Import Local Font File",
        importing: "Importing...",
        noCustomFonts: "No custom font files imported yet.",
        applyAsUi: "Set UI",
        applyAsMono: "Set Mono",
        applyAsCjk: "Set CJK",
        sizeMb: "{{mb}} MB",
        statusApplied: "Applied font \"{{name}}\"",
        statusDownloaded: "Downloaded & installed \"{{name}}\"",
        statusImported: "Imported custom font \"{{name}}\"",
        statusDeleted: "Removed font resource",
        statusReset: "Reset fonts to system defaults",
      },
};

const localeModules = [
  coreLocale,
  decksAuditLocale,
  quizExamLocale,
  profilesSettingsLocale,
  overlayLocale,
  tourLocale,
];

let zhCN: TranslationRecord = baseZhCN;
let enUS: TranslationRecord = baseEnUS;

for (const mod of localeModules) {
  zhCN = deepMerge(zhCN, mod.zh);
  enUS = deepMerge(enUS, mod.en);
}

const resources = {
  "zh-CN": {
    translation: zhCN,
  },
  "en-US": {
    translation: enUS,
  },
};

const UI_LANG_STORAGE_KEY = "playscholar_ui_language_v1";
const UI_LANG_EVENT = "playscholar://language-changed";

function loadInitialLanguage(): "zh-CN" | "en-US" {
  try {
    const saved = localStorage.getItem(UI_LANG_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en-US") return saved;
  } catch {
    // Ignore storage errors
  }
  return "zh-CN";
}

i18n.use(initReactI18next).init({
  resources,
  lng: loadInitialLanguage(),
  fallbackLng: "en-US",
  interpolation: {
    escapeValue: false,
  },
});

export async function setUiLanguage(lang: "zh-CN" | "en-US"): Promise<void> {
  await i18n.changeLanguage(lang);
  try {
    localStorage.setItem(UI_LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { emit } = await import("@tauri-apps/api/event");
      await emit(UI_LANG_EVENT, lang);
    } catch {
      // Ignore IPC errors
    }
  }
}

// Keep main & overlay windows automatically synchronized when language changes
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === UI_LANG_STORAGE_KEY && (e.newValue === "zh-CN" || e.newValue === "en-US")) {
      void i18n.changeLanguage(e.newValue);
    }
  });
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/event").then(({ listen }) => {
      void listen<string>(UI_LANG_EVENT, (ev) => {
        if (ev.payload === "zh-CN" || ev.payload === "en-US") {
          void i18n.changeLanguage(ev.payload);
        }
      });
    });
  }
}

export default i18n;

const zh: Record<string, unknown> = {
  tour: {
    onboardingCta: "开始互动导览",
    skip: "跳过导览",
    prev: "上一步",
    next: "下一步",
    finish: "完成",
    closeAria: "关闭导览",
    stepCounter: "{{current}} / {{total}}",
    completedToast: "🎉 已完成「{{title}}」！随时可在左下角「?」按钮重温",
    chapters: {
      start: "开始",
      learn: "学习",
      review: "复习",
      game: "游戏",
      settings: "设置",
    },
    menu: {
      globalTour: "全局新手导览",
      pageTour: "本页导览",
      quickGuide: "图文快速入门",
    },
    tours: {
      main: {
        title: "PlayScholar 全局导览",
        steps: {
          dashboard: {
            title: "学习总览",
            body: "这里汇总今日待复习卡片、掌握率、连续学习天数与 14 天复习热力曲线，每次打开一目了然。",
          },
          activeDecks: {
            title: "活跃卡组与一键开刷",
            body: "在活跃卡组表格中，点击按钮即可直接进入「从零精学」课程或开启悬浮窗 FSRS 记忆复习。",
          },
          decks: {
            title: "课件与卡组库",
            body: "导入 PDF/PPTX 课件、Markdown 笔记或 Anki (.apkg) 题库，并集中管理、编辑与导出每张卡片。",
          },
          audit: {
            title: "零遗漏覆盖核对表",
            body: "逐页扫描课件抽取知识点，结合覆盖热力图核对考试重点与盲区，再批量生成高价值考题卡。",
          },
          learn: {
            title: "从零精学：系统打底",
            body: "面对全新课程不知道从哪下手？这里提供 C1-C5 渐进式微课程讲解，学完再转入 FSRS 间隔复习。",
          },
          dynamicQuiz: {
            title: "动态考官：情景追问",
            body: "基于你的掌握度矩阵动态生成情景变式与陷阱辨析题，专治「背过原题一换问法就懵」。",
          },
          mockExam: {
            title: "限时模拟考场",
            body: "考前按真实计时进行整套模拟测试，交卷后立即给出薄弱知识点拆解与复习优先级。",
          },
          postMatch: {
            title: "赛后错题复盘",
            body: "对局期间答错或顺手标记的难点都会自动汇入这里，打完一局花几分钟对照课件原页消化。",
          },
          profiles: {
            title: "游戏预设与反作弊安全",
            body: "绑定不同游戏进程并挑选防遮挡布局。纯外部原生置顶窗，零 DLL 注入、零内存读取，守护账号安全。",
          },
          settings: {
            title: "模型配置与学习偏好",
            body: "设置 AI 服务商或零成本「手动 AI 桥接」、切换学习语言、语音朗读与 WebDAV 云备份。",
          },
          overlayToggle: {
            title: "开启游戏悬浮窗 HUD",
            body: "点此随时呼出或隐藏桌面/游戏内悬浮刷题窗，配合穿透锁与热键，边玩边学零打断。",
          },
          help: {
            title: "随时重看导览与快速入门",
            body: "点击左下角「?」按钮，可随时重看全局导览、当前页面专属导览或图文快速入门。",
          },
        },
      },
      learn: {
        title: "从零精学 · 本页导览",
        steps: {
          guideCard: {
            title: "系统精学 vs FSRS 刷题",
            body: "先在「从零精学」建立概念直觉与思维框架，再交给悬浮窗 FSRS 长期记忆调度巩固。",
          },
          courseSelect: {
            title: "切换当前精学课程",
            body: "下拉选择已创建的课程大纲，随时续学未完成章节或回看已掌握小节。",
          },
          newCourse: {
            title: "新建零基础课程",
            body: "输入主题或上传课件即可生成分章目录与 C1-C5 微课；即使暂未配置 API Key 也能导入使用。",
          },
          toc: {
            title: "章节目录与进度树",
            body: "左侧目录展示各章小节与认知层级进度，点击任意小节即可跳转学习或重测过关。",
          },
          lecture: {
            title: "微课讲解与互动精讲",
            body: "每节围绕一个核心概念展开，融合生活类比、关键公式与原课件页码溯源，读起来不枯燥。",
          },
          check: {
            title: "随堂过关检验",
            body: "学完一节立刻做几道随堂检验，巩固理解并自动点亮章节进度与对应复习卡。",
          },
          aiHint: {
            title: "多种 AI 接入方式",
            body: "可在「设置」配置直连 AI 模型、使用零成本手动桥接弹窗，或通过外部 Agent 调用 MCP `save_curriculum_tree` / Mode B Markdown 批量导入课程树。",
          },
        },
      },
      decks: {
        title: "卡组与题库 · 本页导览",
        steps: {
          strip: {
            title: "卡组切换与进度概览",
            body: "快速切换不同学科卡组，查看各卡组的已掌握比例、到期题数与考试倒计时。",
          },
          import: {
            title: "多格式批量导入",
            body: "支持直接导入 PDF/PPTX 课件、Markdown、CSV、JSON 与 Anki (.apkg)，自动保留原页定位。",
          },
          cardList: {
            title: "卡片检索与编辑",
            body: "支持按关键词筛选题干与解析，随时修改题面、挖空或预览 KaTeX 公式排版。",
          },
          crunch: {
            title: "考前冲刺模式",
            body: "临近考试时开启冲刺模式，系统会自动压缩最大复习间隔并将目标留存率提升至 94%。",
          },
        },
      },
      audit: {
        title: "覆盖核对表 · 本页导览",
        steps: {
          modeSwitch: {
            title: "切换核对工作流模式",
            body: "按需求在「直连 AI 自动核对」与「手动 AI 桥接 / 本地解析」流程之间灵活切换。",
          },
          upload: {
            title: "上传课件与大纲",
            body: "拖入或选择 PDF/PPTX 课件后，系统逐页提取文本与页码索引，确保每一页都不漏审。",
          },
          heatmap: {
            title: "课件覆盖热力图",
            body: "用颜色直观呈现每一页的知识点密度与卡片覆盖状态，一眼揪出还没出题的空白页。",
          },
          generate: {
            title: "一键生成高频考题卡",
            body: "选中未覆盖或高权重知识点，一键生成贴合考法的挖空卡或情景选择题写入目标卡组。",
          },
        },
      },
      settings: {
        title: "模型与设置 · 本页导览",
        steps: {
          aiProvider: {
            title: "AI 模型服务商配置",
            body: "配置 OpenAI、Gemini、Claude、兼容接口或本地 Ollama，驱动精学微课、动态考官与错因诊断。",
          },
          manualBridge: {
            title: "零成本手动 AI 桥接",
            body: "不想填 API Key？开启手动桥接即可一键复制结构化提示词到任意网页端大模型，粘贴回传即用。",
          },
          studyLanguage: {
            title: "学习语言与界面偏好",
            body: "分别控制界面语言与生成题库/讲解所使用的目标学习语言，同时管理字体、音频与云同步。",
          },
        },
      },
    },
  },
};

const en: Record<string, unknown> = {
  tour: {
    onboardingCta: "Start Interactive Tour",
    skip: "Skip Tour",
    prev: "Previous",
    next: "Next",
    finish: "Finish",
    closeAria: "Close tour",
    stepCounter: "{{current}} / {{total}}",
    completedToast: "🎉 Completed \"{{title}}\"! Reopen anytime from the \"?\" button",
    chapters: {
      start: "Start",
      learn: "Learn",
      review: "Review",
      game: "Game",
      settings: "Settings",
    },
    menu: {
      globalTour: "Full App Tour",
      pageTour: "This Page Tour",
      quickGuide: "Quick Visual Guide",
    },
    tours: {
      main: {
        title: "PlayScholar Full Tour",
        steps: {
          dashboard: {
            title: "Learning Dashboard",
            body: "See due cards today, mastery rate, study streak, and your 14-day FSRS review curve at a glance.",
          },
          activeDecks: {
            title: "Active Decks & 1-Click Start",
            body: "Launch zero-foundation guided lessons or jump straight into floating overlay FSRS review from your decks table.",
          },
          decks: {
            title: "Decks & Card Library",
            body: "Import PDF/PPTX slides, Markdown notes, or Anki (.apkg) decks and edit cards with live KaTeX previews.",
          },
          audit: {
            title: "Zero-Omission Coverage Audit",
            body: "Scan slides page-by-page into knowledge points, inspect coverage heatmaps, and turn gaps into exam cards.",
          },
          learn: {
            title: "Learn From Scratch",
            body: "New to a course? Build intuition with progressive C1–C5 micro-lessons before locking concepts into FSRS review.",
          },
          dynamicQuiz: {
            title: "Dynamic Quiz Probing",
            body: "Adaptive scenario questions and contrast traps generated around your live mastery matrix—no rote pattern guessing.",
          },
          mockExam: {
            title: "Timed Mock Exam",
            body: "Simulate full exam pressure under a timer and get an instant breakdown of weak knowledge points.",
          },
          postMatch: {
            title: "Post-Match Mistake Review",
            body: "Cards missed or flagged during gameplay gather here so you can calmly review them against original slides.",
          },
          profiles: {
            title: "Game Profiles & Anti-Cheat Safety",
            body: "Bind game executables and pick non-intrusive HUD layouts. Pure external topmost window—zero DLL injection or memory reads.",
          },
          settings: {
            title: "AI Models & Preferences",
            body: "Configure AI providers or the zero-cost Manual AI Bridge, study language, voice TTS, and WebDAV backup.",
          },
          overlayToggle: {
            title: "Launch In-Game Overlay HUD",
            body: "Toggle the floating study overlay anytime and pair it with click-through lock and hotkeys while gaming.",
          },
          help: {
            title: "Revisit Tours & Guides Anytime",
            body: "Click the \"?\" button here anytime to replay the Full App Tour, This Page Tour, or the Quick Visual Guide.",
          },
        },
      },
      learn: {
        title: "Learn Page Tour",
        steps: {
          guideCard: {
            title: "Guided Lessons vs FSRS Review",
            body: "Understand concepts from scratch here with structured micro-lessons, then reinforce them with FSRS flashcard review.",
          },
          courseSelect: {
            title: "Select Active Course",
            body: "Switch between your curriculum courses to resume pending sections or revisit completed lessons.",
          },
          newCourse: {
            title: "Create New Course",
            body: "Start a fresh zero-foundation curriculum from a topic or slides—works with an AI provider or offline import.",
          },
          toc: {
            title: "Course Table of Contents",
            body: "Track chapter progress and Bloom C1–C5 tiers across sections; click any lesson to jump right in.",
          },
          lecture: {
            title: "Micro-Lesson Reading Pane",
            body: "Focused explanations with analogies, formulas, and slide page links designed for fast, clear comprehension.",
          },
          check: {
            title: "Quick Understanding Check",
            body: "Test yourself right after each lesson to unlock progress and reinforce key takeaways.",
          },
          aiHint: {
            title: "Flexible AI Generation Options",
            body: "Use your AI model configured in Settings, the zero-cost Manual Bridge modal, or an external Agent via MCP `save_curriculum_tree` or Mode B Markdown import.",
          },
        },
      },
      decks: {
        title: "Decks Page Tour",
        steps: {
          strip: {
            title: "Deck Selector & Progress",
            body: "Switch decks and inspect mastery percentage, due count, and upcoming exam countdown at a glance.",
          },
          import: {
            title: "Multi-Format Batch Import",
            body: "Import PDF/PPTX courseware, Markdown, CSV, JSON, or Anki (.apkg) files while keeping slide provenance.",
          },
          cardList: {
            title: "Card Search & Editor",
            body: "Filter cards by keyword, edit stems or cloze deletions, and verify KaTeX math formatting inline.",
          },
          crunch: {
            title: "Exam Crunch Mode",
            body: "Before finals, enable Crunch Mode to tighten max review intervals and raise target retention to 94%.",
          },
        },
      },
      audit: {
        title: "Coverage Audit Tour",
        steps: {
          modeSwitch: {
            title: "Audit Workflow Mode",
            body: "Switch cleanly between direct AI extraction and Manual AI Bridge / local parsing workflows.",
          },
          upload: {
            title: "Upload Slides & Materials",
            body: "Load PDF or PPTX decks so every page is indexed with page provenance for zero-omission auditing.",
          },
          heatmap: {
            title: "Slide Coverage Heatmap",
            body: "Visualize knowledge density and card coverage page-by-page to spot uncovered exam material immediately.",
          },
          generate: {
            title: "Generate Exam Cards",
            body: "Select uncovered or high-priority points and convert them directly into cloze or scenario MCQ cards.",
          },
        },
      },
      settings: {
        title: "Settings Page Tour",
        steps: {
          aiProvider: {
            title: "AI Provider Setup",
            body: "Connect OpenAI, Gemini, Claude, OpenAI-compatible endpoints, or local Ollama for lessons and dynamic quizzes.",
          },
          manualBridge: {
            title: "Zero-Cost Manual AI Bridge",
            body: "No API key? Enable Manual Bridge to copy structured prompts into any web LLM and paste results back.",
          },
          studyLanguage: {
            title: "Study Language & Preferences",
            body: "Set your preferred study content language independently from UI language, alongside fonts, voice, and sync.",
          },
        },
      },
    },
  },
};

export default { zh, en };

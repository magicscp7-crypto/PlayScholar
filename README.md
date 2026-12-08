# PlayScholar

**边玩边学 · 开源桌面悬浮刷题、系统化技能习得与 FSRS 记忆伴学工具（v1.1.0）**

**简体中文** | [English](./README_EN.md)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar 将**系统化学习（大学课件冲刺、考证面试、外语积累、专业书精读、从零入门新技能）**自然融入 PC 游戏的**碎片时间**（匹配排队、对手思考、动画演出、观战或单机休闲）。

基于 **Tauri v2 + React + TypeScript + `ts-fsrs`** 构建，安装包轻量、零 Python 依赖，**零 DLL 注入、零进程内存读取、零图形层 Hook**，反作弊完全安全。

---

## 演示预览

### 1. 悬浮窗 `1-4` 单键刷题、挖空翻面 & 按需快捷键面板
<p align="center">
  <img src="./docs/assets/demo-overlay-quiz.gif" alt="PlayScholar 悬浮窗刷题与按需快捷键面板演示" width="520" />
</p>

### 2. 主界面完整导览（Editorial 总览 / 3×3 配色矩阵 / 卡组 / 动态考官 / 三标签页游戏预设）
<p align="center">
  <img src="./docs/assets/demo-app-tour.gif" alt="PlayScholar 主界面导览" width="880" />
</p>

### 3. 核心页面截图

<table>
  <tr>
    <th align="center">Editorial 学习总览 & 课程双牌组表</th>
    <th align="center">「从零精学」双栏讲义工作台与初学统计</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/overview.png" alt="Editorial 学习总览与课程双牌组表" /></td>
    <td align="center"><img src="./docs/assets/learn-workspace.png" alt="从零精学双栏讲义工作台与初学统计" /></td>
  </tr>
  <tr>
    <th align="center">「覆盖核对表」复习牌组 vs 初学牌组独立热力表</th>
    <th align="center">课件与卡组管理（分页检索 & 复习牌组标识）</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/audit-heatmap.png" alt="覆盖核对表复习牌组与初学牌组独立热力表" /></td>
    <td align="center"><img src="./docs/assets/decks.png" alt="课件与卡组管理（分页检索与复习牌组标识）" /></td>
  </tr>
  <tr>
    <th align="center">游戏式全站聚光灯互动导览</th>
    <th align="center">游戏悬浮窗初学模式（Markdown/Mermaid 渲染 & 单键顺序展开）</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/tour-spotlight.png" alt="游戏式全站聚光灯互动导览" /></td>
    <td align="center"><img src="./docs/assets/overlay-teach.png" alt="游戏悬浮窗初学模式与单键顺序展开" /></td>
  </tr>
  <tr>
    <th align="center">3×3 主题配色矩阵 & 零捆绑字体管理</th>
    <th align="center">动态考官 & 5 阶段掌握度矩阵</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/settings-theme.png" alt="3×3 主题配色矩阵与零捆绑字体管理" /></td>
    <td align="center"><img src="./docs/assets/dynamic-mastery.png" alt="动态考官与掌握度矩阵" /></td>
  </tr>
  <tr>
    <th colspan="2" align="center">三标签页游戏预设、运行窗口进程拾取器 & 智能场景触发</th>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="./docs/assets/profiles.png" alt="三标签页游戏预设、进程拾取器与智能场景触发" width="760" /></td>
  </tr>
</table>

---

## 下载与快速开始

1. 前往 **[GitHub Releases](https://github.com/magicscp7-crypto/PlayScholar/releases)** 下载最新 Windows 安装包（`.exe` / `.msi`）。
2. 安装后即可启动；若使用源码目录或便携启动，可直接运行根目录下的 `start-playscholar.bat`。如遇管理员权限运行的游戏导致全局热键受 Windows UIPI 隔离，可使用 `start-playscholar-admin.bat` 一键以管理员权限拉起。
3. **开箱即用（零 Key 体验）**：内置双语示例卡组，无需配置任何 API Key 即可体验悬浮窗刷题、FSRS 记忆调度与 Edge-TTS 语音朗读。
4. **BYOK（自带模型接口）**：需要 AI 制卡、动态考官变式出题或错因微诊断时，可在设置中填入任意 **OpenAI 兼容接口**（支持 DeepSeek、通义千问 Qwen、OpenAI、本地 Ollama / LM Studio 及各类自定义 Base URL 中转站）。

---

## v1.1.0 更新日志（对比 v1.0.4）

- **课程 → 初学牌组 / 复习牌组双层隔离**：同一门课程共享课件 PDF 与考试日期，初学牌组与复习牌组保持 100% 卡片与学习统计隔离，支持各自独立删除与重置进度。
- **全新「从零精学」工作台**：提供 3 步创建向导、双栏互动讲义（`Beat 1 直觉引入 → Beat 2 核心原理 → 课后检测`）、`[P.n]` 课件页预览、4 种课程生成路径（内置 API / 手动桥接 / MCP `save_curriculum_tree` / Mode B Markdown 导入）、初学专属统计面板与可折叠逐页覆盖热力图。
- **「覆盖核对表」双热力对比**：独立追踪并同屏对比「复习牌组」与「初学牌组」的逐页考点覆盖率。
- **悬浮窗 v1.1.0 体验升级**：零外部依赖且防 XSS 的 Markdown + Mermaid + KaTeX `<RichText>` 富文本渲染、`[Teach]` 单键顺序展开链（兼容「先隐藏中文」）、`answer_then_support` 双语揭晓顺序、顶部课节/步数进度条（如 `1/14 节` + `2/5 步`），以及悬浮窗配置中的智能初学/复习牌组切换。
- **游戏式聚光灯互动导览与界面易用性增强**：内置 5 套全站聚光灯互动导览（Spotlight Tour）、非侵入式 `?` 浮动提示气泡（`HelpTip`）、全应用统一 `PaginationBar` 分页检索，以及自动化 i18n 守卫测试。
- **语音设置持久化**：TTS 与语音朗读配置正式接入 SQLite 持久化存储，重启不丢失。

---

## 核心特性（v1.1.0 完整功能集）

### 1. 课程双层隔离、「从零精学」与独立覆盖审计
- **课程 → 初学牌组 / 复习牌组双层隔离（`Course → Learn Deck / Review Deck`）**：同一课程统一管理课件 PDF 与考试倒计时，同时将「从零精学」初学牌组与考前冲刺「复习牌组」的卡片池、FSRS 状态与统计数据 100% 隔离，支持互不干扰地独立重置进度或单独删除。
- **「从零精学」双栏互动工作台（Learn From Scratch）**：
  - **3 步创建向导 & 4 路导入**：支持通过**内置 API**、**手动桥接复制 Prompt**、**MCP（`save_curriculum_tree`）**或 **Mode B Markdown** 一键构建结构化课程树。
  - **三段式精学节拍与 `[P.n]` 课件联动**：双栏工作台按 `Beat 1 直觉引入 → Beat 2 核心原理 → 课后检测（End-of-Lesson Check）` 渐进呈现讲义，点击 `[P.n]` 徽标即可即时弹出对应课件原页预览。
  - **初学专属统计 & 逐页热力图**：实时统计课节完成进度、讲解卡/检测卡数量与预计剩余学习分钟数，并内嵌可折叠课件页覆盖热力图。
- **「覆盖核对表」双轨独立热力图**：在「覆盖核对表」中分别计算并并排对比 **复习牌组（Review Deck）** 与 **初学牌组（Learn Deck）** 对每页 PPT/PDF 的覆盖情况，精准定位遗漏页并支持按需补卡。

### 2. Editorial 界面、聚光灯互动导览与 3×3 配色矩阵
- **游戏式全站聚光灯互动导览 & `HelpTip` 提示**：内置 **5 套交互式聚光灯导览**引导核心工作流，配合轻量非侵入式浮动 `?` 提示气泡（`HelpTip`）即时释疑；全站列表统一接入 `PaginationBar` 分页与检索，并配备自动化 i18n 测试守卫保障中英文文案完整一致。
- **克制的编辑部视觉语言**：Editorial 卡片层级、清晰的排版节奏与低干扰留白，主窗口与悬浮窗进度条同步遵循同一套设计 Token。
- **3×3 配色矩阵**：3 套基底画布（`暖纸/暖炭 Warm Paper/Charcoal`、`石板/石板夜 Slate`、`墨绿/墨青 Ink & Moss`）× 3 套强调色（`赭石琥珀 Ochre`、`钴蓝 Cobalt`、`苔绿 Moss`），支持 **浅色 / 深色 / 跟随系统**，并可开启**深浅模式分别指定配色方案**。
- **零捆绑运行时字体系统**：默认使用原生系统字体栈，**安装包体积增量 0 MB**；支持随时导入本地 `.ttf/.otf/.woff2` 字体，或一键在线下载官方开源字体包（`IBM Plex Sans`、`JetBrains Mono`、`Inter`、`LXGW WenKai 霞鹜文楷`、`Source Han Sans CN 思源黑体`）。

### 3. 反作弊安全悬浮窗（v1.1.0 富文本 & 顺序揭晓）与智能场景触发
- **悬浮窗初学模式与 `<RichText>` 富文本引擎**：悬浮窗内置零外部依赖、XSS 安全的 **Markdown + Mermaid 流程图 + KaTeX 公式**渲染器；支持 `[Teach]` **单键顺序展开链**（严格尊重「先隐藏中文」设置）与 **`answer_then_support` 双语揭晓顺序**，顶部同步显示课节与步数进度条（例如 `1/14 节` + `2/5 步`），并在悬浮窗配置中支持智能选择初学或复习牌组。
- **原生非激活外置 HUD**：采用 Windows 原生外部置顶透明窗（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`），绝不抢占游戏窗口焦点。
- **防误触交互与布局**：默认开启全穿透锁，按住 `Alt` 临时解锁交互；提供 **5 套悬浮布局**，内置**按需一键展开的快捷键速查面板**，保持日常视口极简干净。
- **运行窗口进程拾取器**：自动列出当前活跃桌面应用并过滤系统外壳噪声窗口，一键绑定目标游戏 `.exe`。
- **离线 `Windows.Media.Ocr` 场景触发**：基于 Windows 原生离线 WinRT OCR 执行全窗口扫描与语义匹配，支持对可拖拽 UI（如《第五人格》匹配排队条）进行**自动坐标追踪随动**，并在截图采集前**自动遮罩 PlayScholar 自身悬浮窗**防止误识别。
- **视觉指纹采样与排位保护**：支持 8×8 感知哈希 `dHash` + 亮度/饱和度视觉指纹采样（切回游戏自动抓帧对比），以及 **高 APM 排位专注保护（High-APM Ranked Focus Guard）**，避免激战操作时突然弹窗。
- **可选伴学反馈**：支持按需开启 **XInput 手柄微震动提示**（入场/连击/对错）及**游戏退出学习小结报告**。

### 4. FSRS 记忆调度、复习容错与动态考官
- **双轨调度与考前冲刺**：同一知识点支持「概念挖空（Cloze）」与「4 选 1 选择题（MCQ）」，由 `ts-fsrs` 独立调度并启用姊妹卡避让（Sibling Burying），支持考前倒计时冲刺模式。
- **离线 21 参数 FSRS 权重优化器**：纯本地基于你的历史复习日志拟合优化 21 维 FSRS 参数，越用越贴合个人记忆曲线。
- **5 秒复习撤销（`Ctrl+Alt+Z`）**：手滑按错或临时反悔可在 5 秒内一键回滚上一张卡片的评分与调度状态。
- **正向节律激励**：支持单次学习微目标（Session Micro-Goals）与**非惩罚性连续天数冻结保护（Streak Freeze）**，中断一天不会清零归零。
- **动态考官 5 阶段掌握度矩阵**：实时追踪知识点的 `未见过 → 薄弱 → 成长中 → 已验证 → 已掌握` 五级状态，多角度动态出题检验真实理解。
- **赛后闭环复盘与 AI 错因微诊断**：对局中答错自动记为 `Again` 并归集至赛后错题专练；支持调用 AI 进行单题**错因微诊断（Misconception Micro-Diagnosis）**并将易错点一键追加至卡片解析。

### 5. 免动手语音朗读（SQLite 持久化）与听力跟读模式
- **多引擎原生语音 & SQLite 持久化**：内置 Rust 原生 **Edge-TTS**（免费免 Key、中英混读自然、预缓存零延迟），支持自定义 TTS 接口与 Windows SAPI 离线兜底；所有语音引擎、音色、语速与自动朗读偏好均通过 **SQLite 持久化保存**。
- **刷题语音 vs 听力跟读双模式**：
  - **刷题语音模式**：自动 `读题 → 停顿思考 → 报答案与解析`。
  - **听力跟读模式（Shadowing Mode）**：支持常速/慢速多轮复读与节拍器提示，**严格仅支持手动切换下一题，绝不自动跳过**，专注听辨与开口跟读。
- **WASAPI 游戏音频自动闪避（Auto-Ducking）**：通过 Windows WASAPI 只读音量监听，当游戏内出现高响度音效或语音时自动压低或避让学习语音，不干扰听声辨位。

### 6. 零 Python 导入、云同步与开放生态
- **本地文档解析与两阶段覆盖审计**：本地直接解析 **PDF / PPTX / DOCX**，先通过两阶段审计生成「逐页覆盖热力表」定位 0 考点漏页并按需视觉重扫，再批量生成双轨卡片。
- **内置 MCP Server（`playscholar-mcp`）**：随安装包直接打包 `playscholar-mcp` 二进制，可接入 **Claude Desktop / Cursor** 等 AI 客户端，由 Agent 直接规划学习大纲、调用 `save_curriculum_tree` 构建从零精学课程并写入本地卡组。
- **WebDAV 云端同步**：支持加密 WebDAV 备份与拉取，上传前自动脱敏剥离敏感密钥，拉取前自动创建本地安全快照以防误覆盖。
- **AnkiConnect 双向桥接与全格式互通**：支持本地 `127.0.0.1:8765` **AnkiConnect 双向同步**，并支持 **`.apkg` / Markdown / CSV / JSON** 导入导出。

---

## 安全与反作弊保证

PlayScholar 的全部能力均建立在系统公开、只读或明确授权的标准桌面 API 之上：

- **反作弊零侵入**：不使用任何 DLL 注入、驱动加载、进程内存读写或 DirectX/Vulkan 渲染劫持；仅使用标准外部置顶透明窗口（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`）、只读前台进程名查询（`PROCESS_QUERY_LIMITED_INFORMATION`）、全局快捷键、Raw Input 与只读 XInput 状态。对在线竞技游戏默认开启 `online_strict` 模式，硬性禁止任何模拟按键输出。
- **SSRF 防护 AI 代理**：所有 AI 请求统一经由 Rust 端校验转发，拦截内网探测、云元数据地址（如 `169.254.169.254`）及非法协议跳转。
- **DPAPI 凭据加密与备份脱敏**：API Key 与 WebDAV 密码在本地通过 Windows **DPAPI** 加密存储；导出备份与云同步包自动剥离敏感凭据。
- **最小权限窗口隔离**：Tauri 主窗口（`main`）与悬浮窗（`overlay`）分离配置独立 `capabilities`，悬浮窗仅拥有事件通信、拖拽与调整尺寸等最小权限。
- **实用建议**：
  - 游戏显示模式建议设为 **无边框窗口化（Borderless Windowed）**，确保外部置顶窗正常显示。
  - 若目标游戏以管理员权限运行，请使用 `start-playscholar-admin.bat` 启动 PlayScholar，避免 Windows UIPI 屏蔽全局热键。
  - 开源版本未使用商业代码签名证书，首次运行若弹出 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」或从源码自行构建即可。

---

## 本地开发与构建

### 环境要求
- **Node.js** >= 20 与 **pnpm** >= 9
- **Rust**（stable，`x86_64-pc-windows-msvc`）
- **Visual Studio 2022 C++ Build Tools**（使用 C++ 的桌面开发 + Windows 10/11 SDK）

### 本地运行
```bash
pnpm install
pnpm tauri dev
```

### 生产构建
```bash
pnpm build
pnpm tauri build
```

---

## License

[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> 社区交流：[LINUX DO](https://linux.do/)

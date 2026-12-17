# PlayScholar

**边玩边学 · 开源桌面悬浮刷题、系统化技能习得、外语背词与 FSRS 记忆伴学工具（v2.0.0）**

**简体中文** | [English](./README_EN.md)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/Version-v2.0.0-emerald.svg)](https://github.com/magicscp7-crypto/PlayScholar/releases/tag/v2.0.0)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar 将**系统化学习（大学课件冲刺、考证面试、外语背词、专业书精读、从零入门新技能）**与**防松懈自律机制（掌握度目标、内置番茄钟、暂停/赛后 TODO 门禁、伴学激励图鉴）**自然融入 PC 游戏的**碎片时间**（匹配排队、对手思考、动画演出、对局结算或单机休闲）。

基于 **Tauri v2 + React 19 + TypeScript + SQLite + `ts-fsrs`** 构建，安装包轻量、零 Python 依赖，坚持**零 DLL 注入、零进程内存读取、零图形层 Hook**，反作弊完全安全。

---

## v2.0.0 版本更新说明（对比 v1.2.4）

> **升级安全保障**：v2.0.0 引入了**数据库迁移前自动备份机制（Pre-Migration Backup）**，桌面端与 `playscholar-mcp` 在执行版本结构升级前会自动创建本地安全快照，老用户从 `v1.2.4` 升级无需担心学习进度与卡组丢失。

### 1. 学习目标与防松懈系统
- 新增基于 FSRS 真实掌握度与薄弱项的**学习目标系统**（支持每日复习、牌组掌握度、薄弱卡清零、每日专注时长等目标类型），自动追踪每日快照与卡组变更版本，实时计算今日缺口与达标节奏，防止看到部分进度就松懈。
- 零新增主导航 Tab，目标面板直接融入总览工作台，并可在悬浮窗按需开启目标缺口微缩显示。

### 2. 内置极简番茄钟与统一活动统计
- 新增 Rust 后端单源驱动的**内置番茄钟**（专注 / 短休 / 长休、循环周期、自动连播与提示音），跨主窗口顶栏、悬浮窗可选组件与系统托盘实时同步。
- 全新**统一学习活动统计与每日学习复盘面板（Daily Study Debrief）**：打通复习刷卡、专注番茄钟、目标达成与激励产出，提供时段分布与每日复盘总览。

### 3. 独立 TODO 清单 + 暂停游戏 / 对局结束任务门禁
- 新增不与牌组强绑定的**独立轻量 TODO 清单**（支持优先级、截止日期、每日循环任务）。
- 接入游戏防松懈门禁：在**单机/模拟器自动暂停模式**或**实时游戏对局结束**（结合离线 OCR 结算关键词 / 视觉指纹 / 冷却保护）时，弹出不注入游戏进程、不抢焦点的置顶任务门禁条，要求完成指定数量的待办任务后再继续下一局。

### 4. 激励成就、学者图鉴卡包 & 桌宠 SSP 联动
- 新增**经验等级（XP）、星尘币（Dust）、成就徽章墙、6 只可成长伴学伙伴与悬浮窗皮肤/称号**，全部收纳在顶栏点击弹出的独立收集抽屉中，零日常繁琐负担。
- 新增**学者图鉴收集册与卡包抽卡**（内置欧几里得、高斯、欧拉、牛顿、爱因斯坦、诺特等学科先驱图鉴卡，附带趣味小问答，含 SR/SSR 保底与重复碎片合成）。
- 支持联动本机桌宠 **SSP（伺か / Ukagaka）**，在番茄钟专注、休息、完成与学者升级时触发桌宠互动播报。

### 5. 课件分析与 AI 制卡引擎 v2（借鉴开源标杆）
- **多栏 PDF 排序与多格式零 Python 解析**：优化本地 PDF 多栏阅读顺序提取，新增 `.docx` / `.md` / `.txt` 文档解析支持。
- **语义主题边界智能分片（Semantic Chunker）**：按章节与连续同标题幻灯片动态寻界切分，避免知识点被硬切腰斩。
- **一键对接外部高精度 OCR/解析器**：内置 **MinerU / Docling Serve / Marker / Mistral OCR** 预设与多页 Markdown 自动拆分合并，上传前提供明确确认保护隐私。
- **卡片质量自检与一键精修（Quality Review）**：自动筛查题干过长、重复题干、LaTeX 公式未闭合、干扰项过弱、选项长度泄题与挖空不明确等问题，支持单卡一键 AI 精修。
- **考纲级出题升级**：强化 Bloom C3–C5 场景题与自包含题干规范，新增 **I/II/III/IV 多陈述陷阱选择题**生成模式，以及卡片格式预设与题量预算控制。

### 6. 全新「背词模式（Vocab Mode）」与词书生态
- 全面上线并统一 Editorial 与 SAO 双主题的**背词工作台与悬浮窗背词 HUD**，内置**词书商店**与自定义词书导入向导。
- 支持**语境挖空（Context Cloze）**、智能混淆干扰项引擎、单词/例句发音与 **AI 串联微故事卡片（Vocab Micro-Story）**，在游戏间隙高效磨单词。

### 7. 悬浮窗实战打磨（Focus Burst / 闪电卡 / 零闪烁）
- 新增**实时专注冲刺（Focus Burst）双形态**、**英文题干速览高亮（Glance Highlighter）** 与 **AI 精炼闪电卡（Blitz）半进度机制**。
- 支持**按范围统计悬浮窗进度（Scoped Overlay Progress）**、悬浮窗配置直选卡片类型、**乐观预切卡消除切换闪烁**、以及**可选悬浮窗小组件开关**（专注计时 / 伴学伙伴 / 今日与本轮统计）。
- 修复滚轮切选项误揭晓译文、跨牌组导入课节 ID 冲突、以及批量生成微课的 JSON 解析与错误持久化问题。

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
3. **开箱即用（零 Key 体验）**：内置双语示例卡组与词书商店，无需配置任何 API Key 即可体验悬浮窗刷题、背词、FSRS 记忆调度、番茄钟、TODO 门禁与 Edge-TTS 语音朗读。
4. **BYOK（自带模型接口）**：需要 AI 制卡、动态考官变式出题、闪电卡提炼或错因微诊断时，可在设置中填入任意 **OpenAI 兼容接口**（支持 DeepSeek、通义千问 Qwen、OpenAI、Gemini、本地 Ollama / LM Studio 及各类自定义 Base URL 中转站），也支持零 API Key 的**手动桥接复制 Prompt**工作流。

---

## 核心特性（v2.0.0 完整功能集）

### 1. 防松懈自律闭环：掌握度目标、内置番茄钟与 TODO 游戏门禁
- **数据驱动学习目标**：依据 FSRS 掌握度、薄弱卡数、复习量与专注时长设定目标，自动计算每日缺口与推进节奏，拒绝“虚假满足感”。
- **纯极简内置番茄钟**：Rust 单源 1Hz 计时器，跨主窗口顶栏、悬浮窗可选组件与系统托盘实时同步，专注记录自动汇入统一活动统计。
- **独立 TODO 清单 & 暂停/赛后强制门禁**：不与牌组强耦合，支持单机/模拟器自动暂停门禁与实时游戏对局结束（OCR/视觉指纹）门禁，强制完成指定数量现实待办再继续游戏。

### 2. 正向激励体系：成就、伴学伙伴、学者图鉴卡包 & 桌宠联动
- **零负担养成收集**：复习、专注、达标与完成 TODO 自动产出 XP 与星尘币，用于抽取 **N/R/SR/SSR 学者图鉴卡包**（带保底与碎片合成）、进化 6 只伴学伙伴、解锁悬浮窗皮肤与成就勋章。
- **本机桌宠 SSP（伺か）联动**：可选接入本机 SSP 桌宠，在专注开始、休息、结束与升级瞬间获得桌宠语音/气泡陪伴。
- **统一活动统计与每日复盘**：整合刷题、专注、目标与奖励数据，生成清晰的每日学习复盘报告与热力图/到期预测。

### 3. 课件分析与 AI 制卡引擎 v2（零 Python + 开源解析器生态）
- **本地多格式解析**：零 Python 直接解析 **PDF（多栏重排） / PPTX / DOCX / Markdown / TXT**，按**语义主题边界**智能分片，减少跨页概念截断。
- **一键外接高精度解析器**：内置 **MinerU / Docling Serve / Marker / Mistral OCR** 预设，支持多页 Markdown 自动拆分合并，同时保留本地高清原页截图用于游戏内溯源。
- **两阶段覆盖审计 & 卡片质检器**：通过「逐页覆盖热力表」定位 0 考点漏页并按需视觉重扫；出卡后自动运行质量审计（拦截题干过长、重复题干、公式未闭合、弱干扰项、选项长度泄题等）并支持一键 AI 精修。
- **高阶考纲出题**：支持 Bloom C3–C5 场景应用题、**I/II/III/IV 多陈述陷阱 MCQ**、概念挖空（Cloze）、以及卡片格式预设与题量预算控制。

### 4. 外语背词模式（Vocab Mode）与词书生态
- **内置词书商店 & 自定义导入**：支持一键安装词书或导入个人词汇表，Editorial 与 SAO 双主题全适配。
- **多维词卡训练**：支持四选一辨析（智能混淆干扰项）、翻面闪卡、听力辨音、**语境挖空（Context Cloze）**、单词/例句自动发音及 **AI 串联微故事卡片**。

### 5. 课程双层隔离与「从零精学」双栏工作台
- **Course → Learn Deck / Review Deck 双层隔离**：同一门课程共享课件与考期，初学牌组与考前冲刺复习牌组 100% 隔离卡片与统计，独立核对逐页覆盖热力图。
- **「从零精学」微课工作台**：3 步创建向导、4 种生成路径（内置 API / 手动桥接 / MCP `save_curriculum_tree` / Mode B Markdown），按 `直觉引入 → 核心原理 → 课后检测` 递进，支持 `[P.n]` 原页即时预览。

### 6. 反作弊安全悬浮窗与智能场景触发
- **极致流畅与多形态 HUD**：原生非激活透明置顶窗（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`），默认全穿透锁、按住 `Alt` 临时解锁；支持**零闪烁乐观切卡**、**实时专注冲刺（Focus Burst）**、**英文速览高亮**、**闪电卡（Blitz）**、Markdown/Mermaid/KaTeX 富文本渲染与按需开关的迷你小组件。
- **智能场景感知**：内置运行窗口进程拾取器、离线 `Windows.Media.Ocr` 全窗口识别与排队条随动追踪（截图前自动遮罩自身悬浮窗）、8×8 `dHash` 视觉指纹采样、**高 APM 排位专注保护**与可选 XInput 手柄微震动反馈。

### 7. FSRS 记忆调度、语音磨耳朵与开放生态
- **科学记忆与容错**：`ts-fsrs` 双轨调度、姊妹卡避让、考前倒计时冲刺、离线 21 参数 FSRS 权重优化器、5 秒撤销（`Ctrl+Alt+Z`）、动态考官 5 阶段掌握度矩阵与 AI 错因微诊断。
- **免动手语音朗读 & 听力跟读**：Rust 原生 Edge-TTS（免 Key、预缓存零延迟）+ 自定义 TTS + Windows SAPI 离线兜底；支持刷题播报与手动切题的听力跟读（Shadowing）模式，配合 **WASAPI 游戏音频自动闪避**。
- **Editorial & SAO 双界面风格 + 开放生态**：提供克制编辑部（Editorial，含 3×3 配色矩阵与零捆绑字体管理）与全息 SAO 双主题；内置 **`playscholar-mcp`**（接入 Claude Desktop / Cursor）、加密 **WebDAV 云同步**、**AnkiConnect 双向同步**及 `.apkg` / Markdown / CSV / JSON 全格式互通。

---

## 安全与反作弊保证

PlayScholar 的全部能力均建立在系统公开、只读或明确授权的标准桌面 API 之上：

- **反作弊零侵入**：不使用任何 DLL 注入、驱动加载、进程内存读写或 DirectX/Vulkan 渲染劫持；仅使用标准外部置顶透明窗口（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`）、只读前台进程名查询（`PROCESS_QUERY_LIMITED_INFORMATION`）、全局快捷键、Raw Input 与只读 XInput 状态。对在线竞技游戏默认开启 `online_strict` 模式，硬性禁止任何模拟按键输出。
- **SSRF 防护 AI 代理**：所有 AI 请求统一经由 Rust 端校验转发，拦截内网探测、云元数据地址（如 `169.254.169.254`）及非法协议跳转。
- **DPAPI 凭据加密与备份脱敏**：API Key 与 WebDAV 密码在本地通过 Windows **DPAPI** 加密存储；导出备份与云同步包自动剥离敏感凭据；大版本数据库迁移前自动留存本地备份快照。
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

### 测试与生产构建
```bash
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
pnpm build
pnpm tauri build
```

---

## 历史版本记录

- **v2.0.0**（当前版本）：学习目标防松懈系统、内置番茄钟、独立 TODO 与暂停/赛后游戏门禁、激励成就/学者图鉴卡包/桌宠 SSP 联动、课件分析与制卡引擎 v2（多栏 PDF/DOCX/语义分片/外部 OCR 预设/卡片质检/I-IV 多陈述陷阱题）、全新背词模式与词书商店、悬浮窗 Focus Burst / Blitz / 零闪烁切卡、统一活动统计复盘与迁移前自动备份。
- **v1.2.x**：SAO 全息主题、智能触发器与游戏预设增强、手动桥接与多端同步优化。
- **v1.1.0**：课程双层隔离（初学/复习牌组）、「从零精学」双栏工作台、覆盖核对双热力表、悬浮窗 `<RichText>` 富文本、聚光灯互动导览与语音设置持久化。
- **v1.0.x**：初始公开发布，零注入悬浮刷题、FSRS 双轨调度、Edge-TTS 语音磨耳朵、两阶段零遗漏 AI 制卡与 `playscholar-mcp`。

---

## License

[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> 社区交流：[LINUX DO](https://linux.do/)

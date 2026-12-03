# PlayScholar

**边玩边学 · 开源桌面悬浮刷题、新技能习得与 FSRS 记忆伴学工具**  
**Learn While Playing · Open-Source Floating Study Overlay, Skill-Learning & FSRS Companion**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar 将**系统化学习（从零入门一门新技能、考证面试、外语积累、专业书精读、大学课件冲刺）**与 PC 游戏的**碎片时间**（匹配排队、对手思考、动画演出、修机/观战、单机刷图）无缝结合。

基于 **Tauri v2 + React + TypeScript + `ts-fsrs`** 构建，安装包轻量、零 Python 重型依赖，**严禁任何 DLL 注入、内存读取或图形层 Hook**，反作弊 100% 安全。

> 完整架构设计与分阶段路线图请参阅 [DESIGN.md](./DESIGN.md)。

---

## 演示预览 / Preview

### 1. 悬浮窗 `1-4` 单键极速刷题 & 挖空翻面（GIF）
<p align="center">
  <img src="./docs/assets/demo-overlay-quiz.gif" alt="PlayScholar Floating Overlay Quiz Demo" width="520" />
</p>

### 2. 主界面完整导览（FSRS 总览 / 多卡组 / 动态考官掌握图谱 / 游戏预设）
<p align="center">
  <img src="./docs/assets/demo-app-tour.gif" alt="PlayScholar Main App Tour" width="880" />
</p>

### 3. 核心页面高清截图

| 学习总览 & FSRS 记忆调度 | 课件与多技能卡组管理 |
| :---: | :---: |
| ![学习总览](./docs/assets/overview.png) | ![课件与卡组](./docs/assets/decks.png) |

| 动态考官 & 知识掌握图谱 | 游戏预设 & 键鼠手柄自定义 |
| :---: | :---: |
| ![动态考官掌握图谱](./docs/assets/dynamic-mastery.png) | ![游戏预设](./docs/assets/profiles.png) |

---

## 下载与零门槛体验 / Download & Quick Start

1. 前往 **[GitHub Releases](https://github.com/magicscp7-crypto/PlayScholar/releases)** 下载最新的 Windows 安装包（`.exe` / `.msi`）。
2. 双击安装并启动（开源未签名包如弹出 SmartScreen 提示，见下方[安全声明](#反作弊与安全声明--anti-cheat-safety--windows-smartscreen)）。
3. **开箱即用**：首次启动自带中英双语体验卡组，**无需配置 API Key** 即可立即体验悬浮窗、FSRS 调度与 Edge-TTS 语音磨耳朵。
4. **BYOK（自带 Key）**：如需 AI 制卡或动态变式出题，可在设置页填入任意 **OpenAI 兼容接口（支持自定义 Base URL，兼容 DeepSeek、通义千问、OpenAI 及各类中转站/公益站）**。

---

## 适用场景：不止于大学课件 / Use Cases

PlayScholar 不仅适合大学期末/期中课件突击，理论上可以帮你**从零开始系统学习任意一门新技能或知识领域**：

- **从零学习新技能 / 技术栈**：搭配内置 **MCP Server (`playscholar-mcp`)** 接入 Claude Desktop / Cursor 等 AI Agent，直接按学习路径从零生成概念卡、场景选择题与实操辨析卡，或者导入技术文档 / Markdown 笔记。
- **外语与跨语言学习**：支持多语种学习模式、双语揭示顺序控制与 Edge-TTS 自然中英/多语混读，在游戏间隙磨耳朵背单词与表达。
- **考证、面试与专业书籍**：导入教材 PDF / 题库 Markdown / 现有 Anki 卡组（`.apkg`），通过 FSRS 科学复习 + 动态多维出题检验真实理解。
- **大学课程高分复习**：课件 PDF/PPTX/DOCX 逐页解析 + 覆盖热力表审计，确保重要考点零遗漏，考前支持倒计时冲刺与模拟考。

---

## 核心特性 / Key Features

- **多源导入与零 Python 依赖制卡流水线**
  - **文档解析**：本地 `pdf.js` / `jszip` 直接解析 **PDF / PPTX / DOCX**，普通文字页走低成本文本 LLM，公式/图表/扫描页自动按需走视觉模型。
  - **两阶段审计 + 断点续传**：先生成「逐页覆盖热力表」标出 0 考点异常页并支持一键视觉重扫，再批量生成双轨卡片。
  - **生态互通**：支持 **Anki (`.apkg`)、Markdown、CSV/TSV、JSON** 导入导出，以及完整数据库一键备份/恢复。
  - **AI Agent MCP 联动**：内置 `playscholar-mcp` 服务，可让 AI 助手直接向你的本地题库规划大纲并写入高质量卡片，实现「从零学新技能」自动化制卡。
- **双轨卡片、FSRS 调度与动态多维检验**
  - 同一知识点同时支持「概念挖空卡」与「4 选 1 选择题」，基于 `ts-fsrs` 独立调度并启用姊妹卡避让（Sibling Burying），支持考前倒计时冲刺模式。
  - **动态变式出题与掌握度矩阵**：针对知识点按多维度视角动态生成新题，追踪 `未见过 / 薄弱 / 成长中 / 已验证 / 已掌握` 状态，避免只会背固定题面。
  - **单键极速流 + 赛后复盘 + 模拟考**：游戏中按 `1-4` 直接判分（答错记 `Again` 并自动进入赛后错题复盘；答对记 `Good` 并支持停留期一键覆写 `Hard/Easy`）。
- **跨游戏无感悬浮与多外设防误触（Game Profiles）**
  - Windows 原生外部置顶透明窗（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`），永不抢占游戏焦点。
  - 默认「全穿透锁」杜绝鼠标误触，按住 `Alt` 临时解锁；回合制预设支持 250ms 延时悬停唤醒。
  - 内置 3 套通用原型预设（回合制胶囊 / 实时动作顶部防遮挡横条 / 通用桌面伴学），支持前台 `.exe` 自动无感切换与 **Panic Key 一键隐身 + 静音**。
  - 支持全局快捷键、Raw Input 鼠标侧键、XInput 手柄操控，以及**单机模拟器定时自动暂停答题模式**（含实时前台进程与倒计时诊断）。
- **语音磨耳朵模式（TTS Audio Loop）**
  - Rust 原生 Edge-TTS（免费免 Key、中英混读自然、预缓存零延迟）+ 自定义 TTS 接口 / 音色参考文件 + Windows 系统语音离线兜底，支持 `读题 → 默答停顿 → 报答案解析 → 自动切题`。

---

## 本地开发与源码构建 / Development

### 环境要求 / Prerequisites
- **Node.js** >= 20 & **pnpm** >= 9
- **Rust** (stable, `x86_64-pc-windows-msvc`)
- **Visual Studio 2022 C++ Build Tools** (Desktop development with C++ + Windows 10/11 SDK)

### 本地运行 / Run Locally
```bash
pnpm install
pnpm tauri dev
```

### 生产构建 / Build
```bash
pnpm build
pnpm tauri build
```

---

## 反作弊与安全声明 / Anti-Cheat Safety & Windows SmartScreen

PlayScholar 仅使用标准 Windows 外部置顶透明窗口（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`）、只读前台窗口进程名查询（`PROCESS_QUERY_LIMITED_INFORMATION`）、以及按需启用的全局快捷键 / Raw Input 鼠标侧键与只读 XInput 手柄状态，**绝不进行任何 DLL 注入、进程内存读取、驱动加载或 DirectX/Vulkan Hook**。对于联网竞技游戏，系统强制处于「网游严格模式（`online_strict`）」并硬性拦截任何模拟按键输入。

- **显示模式建议**：游戏内请将显示模式设为 **「无边框窗口化（Borderless Windowed）」** 以获得最佳置顶体验。
- **管理员权限游戏（UIPI）**：部分网游以管理员权限运行时，Windows UIPI 会隔离普通权限应用的全局热键；如遇热键无响应，可右键以管理员身份运行 PlayScholar。
- **开源未签名安装包提示**：当前开源安装包尚未购买商业代码签名证书，首次运行可能弹出 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」即可，或直接从源码自行执行 `pnpm tauri build` 构建。

## License
[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> Community link to [LINUX DO](https://linux.do/).

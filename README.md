# PlayScholar

**边玩边学 · 开源桌面悬浮刷题与 FSRS 记忆工具**  
**Learn While Playing · Open-Source Floating Study Overlay & FSRS Companion**

[![License: MIT](https://img.shields.io/badge/License-MIT-indigo.svg)](#license)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)

PlayScholar 将大学课件的 **100% 高分考点覆盖** 与 PC 游戏的 **碎片时间**（匹配排队、对手思考、动画演出、修机/观战）无缝结合，基于 **Tauri v2 + React + TypeScript + `ts-fsrs`** 构建，安装包轻量、零 Python 重型依赖，**严禁任何 DLL 注入、内存读取或图形层 Hook**，反作弊 100% 安全。

> 完整架构设计与分阶段路线图请参阅 [DESIGN.md](./DESIGN.md)。

---

## 核心特性 / Key Features

- **100% 考点覆盖制卡流水线（零 Python 依赖）**
  - 本地 `pdf.js` 逐页提取文本与原页渲染图，普通文字页走低成本文本 LLM，公式/图表/扫描页自动按需走视觉模型。
  - 两阶段确认 + 断点续传：先生成「逐页覆盖热力表」标出 0 考点异常页并支持一键视觉重扫，再批量生成双轨卡片。
- **双轨学习与 FSRS 科学调度**
  - 同一考点同时生成「概念挖空卡」与「4选1 选择题」，基于 `ts-fsrs` 独立调度并启用姊妹卡避让（Sibling Burying），支持考前倒计时冲刺模式。
  - 选择题采用**单键极速流**：按 `1-4` 直接判分（答错记 `Again` 并加入赛后复盘；答对记 `Good` 并支持停留期一键覆写 `Hard/Easy`）。
- **跨游戏无感悬浮与防误触（Game Profiles）**
  - Windows 原生外部置顶透明窗（`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`），永不抢占游戏焦点。
  - 默认「全穿透锁」杜绝鼠标误触，按住 `Alt` 临时解锁；回合制预设支持 250ms 延时悬停唤醒。
  - 内置 3 套通用原型预设（回合制胶囊 / 实时动作顶部防遮挡横条 / 通用桌面伴学），支持前台 `.exe` 自动无感切换与 **Panic Key 一键隐身 + 静音**。
- **语音磨耳朵模式（TTS Audio Loop）**
  - Rust 原生 Edge-TTS（免费免 Key、中英混读自然、预缓存零延迟）+ Windows 系统语音离线兜底，支持 `读题 → 默答停顿 → 报答案解析 → 自动切题`。
- **零门槛体验（BYOK + 内置体验卡组）**
  - 首次打开自带中英双语体验卡组，无需配置 API Key 即可立即试用悬浮窗与 FSRS 调度。

---

## 快速开始 / Development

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
MIT

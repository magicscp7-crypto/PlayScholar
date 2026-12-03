# PlayScholar

**Learn While Playing · Open-Source Floating Study Overlay, Skill-Learning & FSRS Companion**

[简体中文](./README.md) | **English**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar seamlessly combines **structured learning (picking up a new skill from scratch, tech interviews, certifications, foreign languages, textbooks, and university exam prep)** with the **idle micro-moments of PC gaming** (matchmaking queues, opponent turns, cutscenes, spectating, or casual grinding).

Built with **Tauri v2 + React + TypeScript + `ts-fsrs`**, it ships as a lightweight native installer with zero heavy Python dependencies and **strictly zero DLL injection, zero memory reading, and zero graphics-layer hooking**—100% anti-cheat safe.

> For full architecture design and roadmap details, see [DESIGN.md](./DESIGN.md).

---

## Preview

### 1. Floating Overlay `1-4` Rapid Quiz & Cloze Reveal (GIF)
<p align="center">
  <img src="./docs/assets/demo-overlay-quiz.gif" alt="PlayScholar Floating Overlay Quiz Demo" width="520" />
</p>

### 2. Main App Tour (FSRS Overview / Multi-Skill Decks / Dynamic Mastery Matrix / Game Profiles)
<p align="center">
  <img src="./docs/assets/demo-app-tour.gif" alt="PlayScholar Main App Tour" width="880" />
</p>

### 3. High-Resolution Screenshots

| FSRS Overview & Study Analytics | Multi-Skill Decks & Courseware |
| :---: | :---: |
| ![Study Overview](./docs/assets/overview.png) | ![Decks Management](./docs/assets/decks.png) |

| Dynamic Examiner & Mastery Matrix | Game Profiles & Peripheral Bindings |
| :---: | :---: |
| ![Dynamic Mastery Matrix](./docs/assets/dynamic-mastery.png) | ![Game Profiles](./docs/assets/profiles.png) |

---

## Download & Quick Start

1. Go to **[GitHub Releases](https://github.com/magicscp7-crypto/PlayScholar/releases)** and download the latest Windows installer (`.exe` / `.msi`).
2. Install and launch (if Windows SmartScreen prompts for an unsigned open-source binary, see [Anti-Cheat Safety & Windows SmartScreen](#anti-cheat-safety--windows-smartscreen) below).
3. **Zero-Config Out of the Box**: Ships with a built-in bilingual demo deck—try the floating overlay, FSRS scheduling, and Edge-TTS audio loop immediately **without any API Key**.
4. **BYOK (Bring Your Own Key)**: For AI card generation or dynamic variant quizzes, configure any **OpenAI-compatible endpoint** in Settings (supports custom Base URLs, DeepSeek, Qwen, OpenAI, and third-party relays).

---

## Use Cases: Beyond University Courseware

PlayScholar isn't limited to university exam cramming—it is designed to help you **learn virtually any new skill or knowledge domain from scratch**:

- **Learning a New Skill / Tech Stack from Scratch**: Connect the built-in **MCP Server (`playscholar-mcp`)** to AI Agents like Claude Desktop or Cursor so they can design a curriculum and write concept cards, scenario MCQs, and misconception checks directly into your local database—or import technical docs and Markdown notes.
- **Foreign Language Learning**: Multi-language study modes, configurable bilingual reveal order, and natural Edge-TTS voice playback let you drill vocabulary and expressions hands-free between matches.
- **Certifications, Interviews & Technical Books**: Import textbook PDFs, Markdown question banks, or existing **Anki (`.apkg`)** decks, then test real understanding with FSRS + dynamic multi-angle questions.
- **University Course Mastery**: Page-by-page PDF/PPTX/DOCX parsing with a visual coverage heatmap ensures zero missed exam topics, backed by countdown crunch mode and closed-book mock exams.

---

## Key Features

- **Multi-Source Import & Zero-Python Card Generation Pipeline**
  - **Local Document Parsing**: Uses `pdf.js` and `jszip` locally to parse **PDF / PPTX / DOCX**—plain text pages route to low-cost text LLMs while formula/diagram/scanned pages route on demand to vision models.
  - **Two-Stage Audit & Resume**: Generates a page-by-page coverage heatmap highlighting zero-concept pages with one-click vision rescan and resumable batch generation.
  - **Ecosystem Interop**: Import and export **Anki (`.apkg`), Markdown, CSV/TSV, JSON**, plus one-click full local backup/restore (`.playscholar.zip`).
  - **Built-in MCP Server (`playscholar-mcp`)**: Allows AI assistants to directly organize decks and author high-quality study cards into your local SQLite database.
- **Dual-Track Cards, FSRS Scheduling & Dynamic Examiner**
  - Each knowledge point supports both **Cloze** and **4-Option MCQ** cards, independently scheduled via `ts-fsrs` with sibling burying and exam-countdown crunch mode.
  - **Dynamic Variant Quizzes & Mastery Matrix**: Generates fresh multi-angle questions per concept and tracks mastery progression (`Unseen / Fragile / Developing / Verified / Mastered`) so you master concepts instead of memorizing wording.
  - **Single-Key Rapid Flow + Post-Match Review + Mock Exams**: Press `1-4` in-game to grade instantly (wrong answers log `Again` and queue for post-match review; correct answers log `Good` with quick `Hard/Easy` override).
- **Anti-Cheat Safe Overlay & Multi-Peripheral Control (Game Profiles)**
  - Native Windows external topmost transparent window (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`) that never steals game focus.
  - Default **full click-through lock** prevents accidental misclicks; hold `Alt` to temporarily unlock, or enable 250ms hover-wakeup for turn-based games.
  - 5 overlay layouts, automatic foreground `.exe` profile switching, and **Panic Key** one-tap hide + mute.
  - Supports global hotkeys, Raw Input mouse side buttons, XInput gamepads, and **offline emulator timed auto-pause mode** with live foreground process & countdown diagnostics.
- **Hands-Free Audio Loop (TTS)**
  - Native Rust Edge-TTS (free, no API key required, natural bilingual voices, pre-cached for zero latency) + custom TTS endpoints / voice reference audio + Windows system speech offline fallback (`Read Question → Think Pause → Reveal Explanation → Auto Next`).

---

## Local Development & Build

### Prerequisites
- **Node.js** >= 20 & **pnpm** >= 9
- **Rust** (stable, `x86_64-pc-windows-msvc`)
- **Visual Studio 2022 C++ Build Tools** (Desktop development with C++ + Windows 10/11 SDK)

### Run Locally
```bash
pnpm install
pnpm tauri dev
```

### Production Build
```bash
pnpm build
pnpm tauri build
```

---

## Anti-Cheat Safety & Windows SmartScreen

PlayScholar relies solely on standard Windows external topmost transparent windows (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`), read-only foreground process name queries (`PROCESS_QUERY_LIMITED_INFORMATION`), and opt-in global hotkeys / Raw Input mouse side buttons / read-only XInput controller polling. **It never performs DLL injection, process memory reads, kernel driver loading, or DirectX/Vulkan hooking.** For online multiplayer games, `online_strict` mode is enforced and blocks all simulated keystrokes.

- **Display Mode**: Set your game to **Borderless Windowed** mode for seamless topmost overlay rendering.
- **Elevated Games (UIPI)**: If a game runs as Administrator, Windows UIPI isolates global hotkeys from non-elevated apps; run PlayScholar as Administrator if hotkeys do not respond.
- **Unsigned Open-Source Installer**: Because this personal open-source build is not signed with a commercial code-signing certificate, Windows SmartScreen may show a warning on first launch. Click **More info → Run anyway**, or build directly from source via `pnpm tauri build`.

## License
[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> Community link to [LINUX DO](https://linux.do/).

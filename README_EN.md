# PlayScholar

**Learn While Playing · Open-Source Floating Study Overlay, Skill-Learning & FSRS Companion (v1.0.3)**

[简体中文](./README.md) | **English**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar turns **PC gaming micro-downtime** (matchmaking queues, opponent turns, cutscenes, spectating, or casual grinding) into steady progress across **structured learning—from university exam prep and certifications to technical interviews, foreign languages, textbooks, and picking up new skills from scratch**.

Built with **Tauri v2 + React + TypeScript + `ts-fsrs`**, it ships as a compact native Windows app with zero Python dependencies and **strictly zero DLL injection, zero process memory reads, and zero graphics-layer hooks**.

---

## Preview

### 1. Floating Overlay `1-4` Quiz, Cloze Reveal & On-Demand Hotkey Sheet
<p align="center">
  <img src="./docs/assets/demo-overlay-quiz.gif" alt="PlayScholar Floating Overlay Quiz and On-Demand Hotkey Sheet Demo" width="520" />
</p>

### 2. Main App Tour (Editorial Overview / 3×3 Palette Matrix / Decks / Dynamic Mastery / 3-Tab Profiles)
<p align="center">
  <img src="./docs/assets/demo-app-tour.gif" alt="PlayScholar Main App Tour" width="880" />
</p>

### 3. Feature Screenshots

<table>
  <tr>
    <th align="center">Editorial Overview & FSRS Analytics</th>
    <th align="center">3×3 Theme Matrix & Zero-Bundle Font Manager</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/overview.png" alt="Editorial Overview and FSRS Analytics" /></td>
    <td align="center"><img src="./docs/assets/settings-theme.png" alt="3x3 Theme Matrix and Zero-Bundle Font Manager" /></td>
  </tr>
  <tr>
    <th align="center">Decks & Courseware Management</th>
    <th align="center">Dynamic Examiner & 5-Stage Mastery Matrix</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/decks.png" alt="Decks and Courseware Management" /></td>
    <td align="center"><img src="./docs/assets/dynamic-mastery.png" alt="Dynamic Examiner and Mastery Matrix" /></td>
  </tr>
  <tr>
    <th colspan="2" align="center">3-Tab Game Profiles, Running Window Process Picker & Smart Scene Trigger</th>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="./docs/assets/profiles.png" alt="3-Tab Game Profiles, Process Picker and Smart Scene Trigger" width="760" /></td>
  </tr>
</table>

---

## Download & Quick Start

1. Download the latest Windows installer (`.exe` / `.msi`) from **[GitHub Releases](https://github.com/magicscp7-crypto/PlayScholar/releases)**.
2. Install and launch—or run `start-playscholar.bat` from the app/source directory. If your game runs as Administrator and Windows UIPI isolates global hotkeys, launch with `start-playscholar-admin.bat` for elevated hotkey parity.
3. **Zero-Key Out of the Box**: Includes a built-in bilingual starter deck so you can test the floating overlay, FSRS scheduling, and Edge-TTS voice playback immediately without any API key.
4. **BYOK OpenAI-Compatible Endpoints**: Connect DeepSeek, Qwen, OpenAI, local Ollama / LM Studio, or any custom OpenAI-compatible relay in Settings for AI card generation, dynamic examiner variants, and misconception diagnosis.

---

## Core Features (v1.0.3)

### 1. Editorial UI, 3×3 Palette Matrix & Zero-Bundle Fonts
- **Editorial Design System**: Clean typographic hierarchy, calm contrast, and synchronized tokens across the main workspace and floating HUD progress bar.
- **3×3 Palette Matrix**: Combine **3 Canvas Bases** (`Warm Paper / Charcoal`, `Slate Light / Night`, `Ink & Moss`) × **3 Accents** (`Ochre`, `Cobalt`, `Moss`) across **Light / Dark / Follow System** modes, with optional **split light/dark palette pairing**.
- **Zero-Bundle Runtime Font Manager**: Uses your native system font stack by default (**0 MB added to the installer**). Import local `.ttf/.otf/.woff2` fonts or download verified open-source font packs on demand in one click (`IBM Plex Sans`, `JetBrains Mono`, `Inter`, `LXGW WenKai`, `Source Han Sans CN`).

### 2. Anti-Cheat Safe Overlay & Smart Scene Trigger
- **External Non-Activating HUD**: Built on standard Windows topmost transparent windows (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`) so it never steals game focus.
- **Click-Through Safety & 5 Layouts**: Full click-through lock by default with hold-`Alt` temporary unlock, 5 HUD layouts, and a **1-click on-demand hotkey sheet** that stays hidden until needed.
- **Running Window Process Picker**: Lists active desktop applications while filtering Windows shell noise so binding a game `.exe` takes seconds.
- **Offline `Windows.Media.Ocr` Scene Trigger**: Performs local WinRT OCR full-window scans with **automatic coordinate follow-up tracking** (ideal for draggable UI elements like Identity V's queue bar) and **overlay self-masking** prior to capture so the HUD never triggers itself.
- **Visual `dHash` Sampling & Ranked Guard**: Computes 8×8 perceptual `dHash` + luma/saturation fingerprints (including switch-to-game auto-capture) alongside **High-APM Ranked Focus Guard** to suppress prompts during intense mechanical play.
- **Opt-In Tactile & Session Feedback**: Optional **XInput controller micro-rumble** cues and an automatic **game-exit study summary report**.

### 3. FSRS Scheduling, Review Safety & Dynamic Examiner
- **Dual-Track Cards & Crunch Mode**: Generates paired **Cloze** and **4-Option MCQ** cards per concept, independently scheduled via `ts-fsrs` with sibling burying and exam-countdown crunch mode.
- **Offline 21-Parameter FSRS Optimizer**: Trains all 21 FSRS weights locally against your personal review log history without uploading data.
- **5s Review Undo (`Ctrl+Alt+Z`)**: Instant 5-second rollback for mispressed ratings or accidental advances, restoring exact FSRS state.
- **Session Micro-Goals & Non-Punitive Streak Freeze**: Track bite-sized session targets and protect study streaks with automatic streak freezes rather than punishing missed days.
- **Dynamic Examiner 5-Stage Mastery Matrix**: Tracks concept progression (`Unseen → Fragile → Developing → Verified → Mastered`) via fresh multi-angle questions rather than static wording recall.
- **Post-Match Wrong-Answer Drill & AI Misconception Micro-Diagnosis**: Automatically queues missed in-game cards (`Again`) into a closed-loop post-match review drill, with optional one-click **AI misconception micro-diagnosis** appendable directly to card explanations.

### 4. Hands-Free Voice & Shadowing Mode
- **Native Multi-Engine TTS**: Rust-native **Edge-TTS** (free, no key required, bilingual-ready, pre-cached) plus custom TTS endpoints and Windows SAPI offline fallback.
- **Quiz Voice Mode vs. Listening & Shadowing Mode**:
  - **Quiz Voice Mode**: Automated `Read Prompt → Think Pause → Reveal Answer & Explanation`.
  - **Listening & Shadowing Mode**: Dedicated normal/slow repeat cycles and metronome cues with **manual advance only (never auto-skips)** for focused listening and speaking drills.
- **Read-Only WASAPI Game Audio Auto-Ducking**: Monitors game audio peak levels via read-only Windows WASAPI to automatically duck or pause study speech when in-game sound or voice comms spike.

### 5. Zero-Python Import, Cloud Sync & Ecosystem
- **Local Document Parsing & 2-Stage Audit**: Parses **PDF / PPTX / DOCX** locally without Python, runs a 2-stage coverage heatmap audit to flag zero-concept slides for targeted vision rescan, and batches dual-track card generation.
- **Bundled MCP Server (`playscholar-mcp`)**: Ships ready for **Claude Desktop / Cursor** integration so AI agents can structure study plans and author cards directly into your local database.
- **WebDAV Cloud Sync**: Bidirectional WebDAV sync with automatic secret scrubbing before upload and pre-pull local safety snapshots before restoring.
- **AnkiConnect Bridge & Open Formats**: Bidirectional **AnkiConnect (`127.0.0.1:8765`)** integration plus import/export for **`.apkg`**, **Markdown**, **CSV**, and **JSON**.

---

## Security & Anti-Cheat Guarantee

PlayScholar operates strictly through documented, read-only or user-authorized Windows desktop interfaces:

- **Zero Injection / Zero Hooks**: No DLL injection, no kernel drivers, no process memory reads, and no DirectX/Vulkan graphics hooks. Uses only external `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` windows, `PROCESS_QUERY_LIMITED_INFORMATION` foreground checks, global hotkeys, Raw Input, and read-only XInput polling. Online multiplayer profiles enforce `online_strict` mode and block all simulated keystrokes.
- **SSRF-Hardened AI Proxy**: All model requests pass through Rust-side URL validation blocking loopback/private network probing, link-local metadata endpoints (`169.254.169.254`), and unsafe redirects.
- **DPAPI Secret Encryption & Scrubbed Backups**: API keys and WebDAV credentials are encrypted locally via Windows **DPAPI** and automatically stripped from exported backups and cloud sync payloads.
- **Least-Privilege Window Capabilities**: Separate Tauri capability manifests isolate the `main` window from the `overlay` window, restricting the overlay strictly to IPC events, window dragging, and resizing.
- **Usage Notes**:
  - Set games to **Borderless Windowed** mode for consistent topmost overlay rendering.
  - Use `start-playscholar-admin.bat` when playing games that run elevated so Windows UIPI does not block global hotkeys.
  - Because this open-source release is unsigned, Windows SmartScreen may prompt on first run—click **More info → Run anyway** or build from source.

---

## Development & Build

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

## License

[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> Community: [LINUX DO](https://linux.do/)

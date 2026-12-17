# PlayScholar

**Learn While Playing · Open-Source Floating Study Overlay, Skill-Learning, Vocab & FSRS Companion (v2.0.0)**

[简体中文](./README.md) | **English**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-indigo.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/Version-v2.0.0-emerald.svg)](https://github.com/magicscp7-crypto/PlayScholar/releases/tag/v2.0.0)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)](https://tauri.app/)
[![Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#)
[![GitHub Release](https://img.shields.io/github/v/release/magicscp7-crypto/PlayScholar?color=emerald)](https://github.com/magicscp7-crypto/PlayScholar/releases)

PlayScholar turns **PC gaming micro-downtime** (matchmaking queues, opponent turns, cutscenes, post-match screens, or casual single-player pauses) into steady progress across **structured learning—university exam prep, certifications, foreign vocabulary, textbook study, and picking up new skills from scratch**—reinforced by **anti-slacking mastery goals, a built-in Pomodoro timer, pause/post-match TODO gates, and companion rewards**.

Built with **Tauri v2 + React 19 + TypeScript + SQLite + `ts-fsrs`**, it ships as a compact native Windows app with zero Python dependencies and **strictly zero DLL injection, zero process memory reads, and zero graphics-layer hooks**.

---

## What's New in v2.0.0 (vs. v1.2.4)

> **Upgrade Safety**: v2.0.0 adds automatic **pre-migration database backups** for both the desktop app and `playscholar-mcp`, creating a local safety snapshot before applying schema migrations so existing `v1.2.4` decks and progress upgrade safely.

### 1. Mastery-Driven Goals & Anti-Slacking Engine
- Set targets grounded in real FSRS data (daily reviews, deck mastery, weakness clearance, daily focus minutes) with daily snapshots and automatic deck-revision tracking, surfacing today's remaining gap and pace so partial progress never lulls you into slacking.
- Embedded cleanly into the existing workspace with **zero new main navigation tabs**, plus an optional compact goal-gap indicator in the floating overlay.

### 2. Built-In Minimalist Pomodoro & Unified Activity Debrief
- Rust-driven single-source **Pomodoro timer** (Focus / Short Break / Long Break, cycles, auto-advance, and chimes) synchronized across the main header, optional overlay widget, and system tray.
- New **Unified Activity Statistics & Daily Study Debrief** combining card reviews, focus sessions, goal progress, and rewards in one view.

### 3. Independent TODO List + Pause-Game / Post-Match Task Gates
- Lightweight **independent TODO list** decoupled from study decks (supporting priorities, due dates, and daily recurring tasks).
- **Zero-injection Game Task Gates**: during **offline/emulator auto-pause** or **real-time post-match screens** (via offline OCR keywords, visual fingerprints, and cooldown guards), a non-activating topmost TODO bar appears and requires completing your configured task quota before jumping into the next match.

### 4. Achievements, Companion Pets, Scholar Codex Packs & SSP (Ukagaka) Sync
- Earn **XP and Stardust** from reviews, focus sessions, goals, and TODO gates to unlock achievements, evolve **6 study companions**, customize overlay skins/titles, and open **Scholar Codex card packs** (featuring scientist/scholar trivia cards such as Euclid, Gauss, Euler, Newton, Einstein, and Noether with SR/SSR pity and duplicate fragment crafting)—all tucked neatly inside a header rewards drawer.
- Optional **SSP (Ukagaka)** desktop pet integration that sends live notices on Pomodoro focus, break, completion, and level-up events.

### 5. Courseware Parsing & AI Card-Gen Engine v2
- **Multi-Column PDF Sorting & Multi-Format Zero-Python Ingestion**: Improved reading-order extraction for multi-column PDFs plus native local parsing for **`.docx` / `.md` / `.txt`**.
- **Semantic Topic-Boundary Chunking**: Groups consecutive slides by heading/section boundaries instead of rigid page slices so multi-slide concepts stay intact.
- **One-Click External High-Precision Parser Presets**: Built-in adapters for **MinerU / Docling Serve / Marker / Mistral OCR** with multi-page Markdown splitting and an explicit upload confirmation dialog.
- **Automated Card Quality Audit & One-Click AI Refine**: Flags overly long prompts, duplicate stems, unclosed LaTeX delimiters, weak distractors, length-clue options, and ambiguous clozes—with single-card AI refinement.
- **Exam-Rigor Generation Modes**: Enforces Bloom C3–C5 novel scenario rigor and self-contained stems, adds **I/II/III/IV multi-statement trap MCQs**, plus card format presets and volume budget controls.

### 6. Unified Vocab Mode & Built-In Wordbook Store
- Full **Vocab Mode** unified across Editorial and SAO themes with a dedicated **Vocab Overlay HUD**, built-in **Wordbook Store**, and custom vocabulary import wizard.
- Supports **Context Cloze**, smart confusable distractor generation, word/example audio playback, and **AI Vocab Micro-Story cards**.

### 7. Overlay Polish (Focus Burst, Blitz, Glance Highlight & Zero-Flicker)
- Added dual-form real-time **Focus Burst**, **English Glance Highlighter**, and **AI-distilled Blitz half-progress** cards.
- Added **scoped overlay progress**, direct Card Type selection in overlay settings, **optimistic card switching** to eliminate flicker, and opt-in overlay mini-widgets (focus timer / companion / daily & session stats).
- Fixed scroll-wheel option cycling accidentally revealing translations, colliding curriculum module/lesson IDs across decks, and batch micro-lesson JSON parsing/error persistence.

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
    <th align="center">Editorial Overview & Dual-Deck Course Table</th>
    <th align="center">"Learn From Scratch" Dual-Pane Lecture Workbench & Stats</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/overview.png" alt="Editorial Overview and Dual-Deck Course Table" /></td>
    <td align="center"><img src="./docs/assets/learn-workspace.png" alt="Learn From Scratch Dual-Pane Lecture Workbench and Stats" /></td>
  </tr>
  <tr>
    <th align="center">Coverage Audit: Review Deck vs. Learn Deck Heatmaps</th>
    <th align="center">Decks & Courseware Management (Pagination & Review Deck Badges)</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/audit-heatmap.png" alt="Coverage Audit Separate Review vs. Learn Heatmaps" /></td>
    <td align="center"><img src="./docs/assets/decks.png" alt="Decks and Courseware Management with Pagination and Review Badges" /></td>
  </tr>
  <tr>
    <th align="center">Game-Style Spotlight Interactive Tour</th>
    <th align="center">Overlay Teach Mode (Markdown/Mermaid Rendering & Sequential Reveal)</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/tour-spotlight.png" alt="Game-Style Spotlight Interactive Tour" /></td>
    <td align="center"><img src="./docs/assets/overlay-teach.png" alt="Overlay Teach Mode with Markdown/Mermaid Rendering and Sequential Reveal" /></td>
  </tr>
  <tr>
    <th align="center">3×3 Theme Matrix & Zero-Bundle Font Manager</th>
    <th align="center">Dynamic Examiner & 5-Stage Mastery Matrix</th>
  </tr>
  <tr>
    <td align="center"><img src="./docs/assets/settings-theme.png" alt="3x3 Theme Matrix and Zero-Bundle Font Manager" /></td>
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
3. **Zero-Key Out of the Box**: Includes a built-in bilingual starter deck and Wordbook Store so you can immediately use the floating overlay, Vocab Mode, FSRS scheduling, Pomodoro timer, TODO gates, and Edge-TTS voice playback without any API key.
4. **BYOK OpenAI-Compatible Endpoints**: Connect DeepSeek, Qwen, OpenAI, Gemini, local Ollama / LM Studio, or any custom OpenAI-compatible relay in Settings—or use the zero-key **Manual Bridge** prompt workflow.

---

## Core Features (v2.0.0)

### 1. Anti-Slacking Loop: Mastery Goals, Pomodoro & TODO Game Gates
- **Data-Driven Study Goals**: Track daily reviews, deck mastery, weakness clearance, and focus minutes with daily gap calculations and revision-aware snapshots.
- **Built-In Minimalist Pomodoro**: Rust-synced 1Hz focus/break timer across the main header, optional overlay pill, and system tray, feeding focus minutes into unified daily stats.
- **Independent TODO List & Pause/Post-Match Gates**: Decoupled real-life task list that enforces completing a chosen number of tasks during offline auto-pauses or after real-time matches before starting the next round.

### 2. Positive Motivation: Achievements, Companions, Codex Packs & SSP Sync
- **Zero-Chore Collection System**: Study actions grant XP and Stardust for unlocking achievements, evolving 6 companion pets, customizing HUD skins/titles, and opening **N/R/SR/SSR Scholar Codex card packs** with pity and fragment crafting.
- **SSP (Ukagaka) Desktop Pet Sync**: Optional bridge to local SSP desktop pets for live focus, break, completion, and level-up reactions.
- **Unified Activity Stats & Daily Debrief**: Consolidated analytics across reviews, focus sessions, heatmaps, due forecasts, and daily debriefs.

### 3. Courseware Parsing & AI Card-Gen Engine v2
- **Zero-Python Multi-Format Parsing**: Locally parses **PDF (multi-column reading order) / PPTX / DOCX / Markdown / TXT** with **semantic topic-boundary chunking** to avoid splitting related slides.
- **External High-Precision Parser Presets**: One-click integration with **MinerU / Docling Serve / Marker / Mistral OCR** for multi-page Markdown enrichment while preserving local slide screenshots.
- **2-Stage Coverage Audit & Card Quality Review**: Per-page coverage heatmaps flag zero-concept slides for vision rescan; automated quality checks catch long/duplicate prompts, broken LaTeX, weak distractors, and length-clue answers with one-click AI refinement.
- **Exam-Rigor Question Formats**: Supports Bloom C3–C5 scenario questions, **I/II/III/IV multi-statement trap MCQs**, Cloze cards, card format presets, and volume budget controls.

### 4. Vocab Mode & Built-In Wordbook Store
- **Built-In Wordbook Store & Importer**: One-click wordbook installation and custom vocabulary import across both Editorial and SAO themes.
- **Multi-Modal Word Drills**: 4-option MCQ with confusable distractors, flashcards, listening drills, **Context Cloze**, audio playback, and **AI Micro-Story cards**.

### 5. Dual-Layer Course Isolation & Learn From Scratch Workbench
- **Course → Learn Deck / Review Deck Isolation**: Share PDFs and exam dates under one course while isolating Learn Deck and Review Deck cards, FSRS schedules, and coverage heatmaps.
- **Learn From Scratch Workbench**: 3-step creation wizard, 4 authoring paths (Built-in API / Manual Bridge / MCP `save_curriculum_tree` / Mode B Markdown), progressive lecture beats, and instant `[P.n]` source slide peeks.

### 6. Anti-Cheat Safe Overlay & Smart Scene Trigger
- **Fluid, Restrained HUD**: External non-activating topmost window (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`), click-through lock with hold-`Alt` unlock, zero-flicker optimistic card advance, **Focus Burst**, **English Glance Highlighter**, **Blitz cards**, XSS-safe Markdown/Mermaid/KaTeX `<RichText>`, and opt-in mini-widgets.
- **Smart Scene Trigger**: Running window process picker, offline `Windows.Media.Ocr` with automatic UI coordinate follow-up and overlay self-masking, 8×8 `dHash` visual fingerprints, **High-APM Ranked Focus Guard**, and optional XInput controller micro-rumble.

### 7. FSRS Scheduling, Hands-Free Voice & Open Ecosystem
- **FSRS & Dynamic Mastery**: Dual-track scheduling via `ts-fsrs`, sibling burying, exam crunch mode, offline 21-parameter FSRS optimizer, 5s undo (`Ctrl+Alt+Z`), Dynamic Examiner 5-stage mastery matrix, and AI misconception micro-diagnosis.
- **Hands-Free Voice & Shadowing**: Rust-native Edge-TTS (free, pre-cached) + custom TTS + Windows SAPI fallback, Quiz Voice vs. manual-advance Shadowing Mode, and read-only **WASAPI game audio auto-ducking**.
- **Editorial & SAO Themes + Open Ecosystem**: Editorial (3×3 palette matrix + zero-bundle font manager) and SAO holographic themes; bundled **`playscholar-mcp`** (Claude Desktop / Cursor), encrypted **WebDAV sync**, **AnkiConnect** bridge, and `.apkg` / Markdown / CSV / JSON support.

---

## Security & Anti-Cheat Guarantee

PlayScholar operates strictly through documented, read-only or user-authorized Windows desktop interfaces:

- **Zero Injection / Zero Hooks**: No DLL injection, no kernel drivers, no process memory reads, and no DirectX/Vulkan graphics hooks. Uses only external `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` windows, `PROCESS_QUERY_LIMITED_INFORMATION` foreground checks, global hotkeys, Raw Input, and read-only XInput polling. Online multiplayer profiles enforce `online_strict` mode and block all simulated keystrokes.
- **SSRF-Hardened AI Proxy**: All model requests pass through Rust-side URL validation blocking loopback/private network probing, link-local metadata endpoints (`169.254.169.254`), and unsafe redirects.
- **DPAPI Secret Encryption & Safe Backups**: API keys and WebDAV credentials are encrypted locally via Windows **DPAPI** and stripped from exported backups and cloud sync payloads; automatic local backups are created prior to major database migrations.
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

### Test & Production Build
```bash
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
pnpm build
pnpm tauri build
```

---

## Release History

- **v2.0.0** (Current): Mastery goals & anti-slacking engine, built-in Pomodoro timer, independent TODO list with pause/post-match game gates, achievements / companion pets / Scholar Codex packs / SSP desktop pet sync, Courseware & Card-Gen v2 (multi-column PDF, DOCX/MD/TXT, semantic chunking, MinerU/Docling/Marker/Mistral OCR presets, Card Quality Audit, I/II/III/IV trap MCQs), unified Vocab Mode & Wordbook Store, Focus Burst / Blitz / zero-flicker overlay, unified activity debrief, and pre-migration backups.
- **v1.2.x**: SAO holographic theme, Smart Trigger & game profile enhancements, Manual Bridge, and sync improvements.
- **v1.1.0**: Dual-layer Course → Learn/Review Deck isolation, Learn From Scratch dual-pane workbench, separate coverage heatmaps, overlay `<RichText>`, spotlight tours, and SQLite-persisted voice settings.
- **v1.0.x**: Initial public release with zero-injection floating overlay, dual-track FSRS scheduling, Edge-TTS voice study, 2-stage zero-omission AI card generation, and `playscholar-mcp`.

---

## License

[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)

> Community: [LINUX DO](https://linux.do/)

# Contributing to PlayScholar

欢迎参与 **PlayScholar** 开源贡献！/ Welcome to contributing to **PlayScholar**!

## Development Setup / 本地开发环境
1. Install **Node.js >= 20**, **pnpm >= 9**, **Rust (stable)**, and **Visual Studio 2022 C++ Build Tools** (Windows).
2. Clone & install:
   ```bash
   pnpm install
   pnpm tauri dev
   ```
3. Verify before opening a PR:
   ```bash
   pnpm build
   cd src-tauri && cargo check
   ```

## Architecture Overview / 架构说明
Please read [DESIGN.md](./DESIGN.md) for the complete architecture, SQLite schema, dual-window design, and anti-cheat safety rules:
- **Zero DLL Injection / Zero Memory Reads / Zero Graphics Hooks** — All game integrations MUST remain strictly external and read-only.
- **Zero Heavy Python Runtime Dependencies** — Keep the default installer lightweight and self-contained.
- **Bilingual i18n** — User-facing strings should support both `zh-CN` and `en-US`.

## Good First Contributions
- Community Game Profile presets & hotkey ergonomics
- Additional courseware / Anki importers & exporters
- macOS / Linux platform adapters under `src-tauri/src/platform/`
- Local offline ONNX TTS voice pack plugins

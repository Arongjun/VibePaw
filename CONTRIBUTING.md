# Contributing to VibePaw / 参与贡献

感谢你对 **VibePaw** 的关注！无论是提交 Bug、添加新宠物配饰、完善本地 AI 工具识别器还是改进交互体验，都非常欢迎你的 PR 与 Issue。

## Development Setup / 本地开发环境

- **Node.js** >= 20
- **Rust** >= 1.77 (`cargo`, `rustup`)
- **macOS**: Xcode Command Line Tools
- **Windows**: MSVC Build Tools + WebView2 Runtime

```bash
git clone https://github.com/Arongjun/VibePaw.git
cd VibePaw
npm install
npm run dev
```

## Required Checks Before Opening a PR / 提交前必跑检查

1. **Sync shared assets into `docs/`** (if you edited shared `src/pet/*`, `src/cursor/*`, `src/vibe-card.js`, `src/sfx.js`, `src/logo.png`, `src/vendor/three.module.js`, `src/pet/plaza-thumb-renderer.js`, `llms.txt`, or `SKILL.md`):
   ```bash
   npm run demo:sync
   ```
2. **Run syntax, SPDX license header, docs sync, version parity checks, Node unit tests, and Rust tests**:
   ```bash
   npm test
   ```
   This executes `npm run check` (`node scripts/check.mjs` plus the Node unit test suites in `tests/*.test.mjs`) and `cargo test --manifest-path src-tauri/Cargo.toml`.

## Code & Privacy Guidelines / 代码与安全规范

- **SPDX Header**: All `.js` / `.mjs` / `.rs` source files authored in this repo under `src/`, `src-tauri/src/`, `scripts/`, and `workers/` must start with:
  ```js
  // SPDX-License-Identifier: GPL-3.0-only
  // Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
  ```
- **Pure-Local AI Adapters**: Quota or coding-status adapters in `src-tauri/src/` **must remain 100% read-only on local disk files**. PRs introducing network probes, token scraping, or reverse proxies to vendor quota APIs will not be accepted.
- **Keep Releases & Manifests Aligned**: When bumping versions, update all 8 version-checked files together: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `scripts/homebrew-cask.rb`, `docs/index.html`, `docs/workshop.html`, `docs/download-helper.js`, and `docs/install.sh` (`npm run check` enforces parity).
- **No Personal Data in Assets**: Showcase screenshots or test fixtures committed to `assets/` or `src-tauri/` tests must use synthetic dummy accounts (e.g., `dev@example.com`, `Demo Cat`).

## Pull Request Checklist

- [ ] `npm run demo:sync` ran cleanly (if `src/pet/*`, `src/cursor/*`, `src/vibe-card.js`, `src/sfx.js`, `src/logo.png`, `src/vendor/three.module.js`, `src/pet/plaza-thumb-renderer.js`, `llms.txt`, or `SKILL.md` changed)
- [ ] `npm test` (`npm run check` [including Node unit tests] + `cargo test`) passed with zero warnings/errors
- [ ] New UI changes visually verified on macOS/Windows WebView or headless Chromium
- [ ] No real email addresses, tokens, or local user paths committed

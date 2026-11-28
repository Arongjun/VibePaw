# Changelog / 更新日志

All notable changes to **VibePaw** are documented in this file.

## [1.2.0] - 2026-11-28

### Added
- **Pure-Local AI Quota Planner & Desktop Widget** (`src-tauri/src/ai_quota.rs`, `src/quota-widget.{html,css,js}`):
  - Multi-account read-only local detection for **Codex** (`auth.json`, SQLite state, `rate_limits`, official reset cards), **Antigravity** (anti-ban local storage & 5h rolling session observation), **Claude Code**, **Devin**, **WorkBuddy**, **Trae / Trae CN**, **Cursor**, and **GitHub Copilot**, plus optional **Magpie** quota JSON reuse.
  - Urgency-sorted **"Today's Recommended Tool" (今日宜用防浪费规划)** banner and pinned floating desktop card (`Always-On-Top`, mini/compact toggle, dynamic provider & reset-card filter tabs).
- **7th MCP Tool & HTTP API** (`src-tauri/src/{mcp.rs,bridge.rs,ai_quota.rs}`):
  - Added `get_ai_quotas` stdio/HTTP MCP tool and `GET http://127.0.0.1:27520/api/quotas` endpoint returning masked-label, pure-local quota summaries.
- **Control Center v2 Right-Click Menu** (`src/{index.html,style.css,app.js}`):
  - Frosted glass compact/expanded dual-panel control center with 4-pet switcher grid, 1-click desktop quota card launcher, compact icon pills (keyboard/privacy/sound/click-through), edge peek, and scale controls.
- **Daily Vibe Card Share Modal & Extended Token Analytics** (`src-tauri/src/token_stats.rs`, `src/{vibe-card.js,vibe-card-win.*}`):
  - Preview-first modal popup with real daily keystroke + AI token breakdown, folder reveal, and QQ / WeChat direct share helpers.
- **Repo Engineering & CI Hygiene**:
  - Added `scripts/check.mjs` (JS syntax, SPDX header check, `src/` ↔ `docs/` parity, manifest version parity), `.github/workflows/ci.yml`, `SECURITY.md`, `CONTRIBUTING.md`, issue templates, and PR template.

### Changed
- Added **Hoodie Doll (`doll`)** and **Snowman (`snow`)** 3D procedural pets alongside **Dimo (`dimo`)** and **Black Cat (`cat`)**.
- Improved macOS build packaging via `diskutil image create` in `scripts/package.mjs`.

## [1.1.0] - 2026-04

### Changed
- Rebranded project from **KeyPet** to **VibePaw** with backward-compatible preference & state migration.
- Added MCP server (`vibepaw --mcp`) with 6 core pet/status/privacy tools, SSE OBS overlay streaming, Claude Code hook integration, and Theme Workshop (`theme-kit.js`).

## [1.0.0] - 2026-03

### Added
- Initial release of 3D desktop typing & mouse-tracking pet (`Dimo` & `Black Cat`) on Tauri v2 + Three.js.

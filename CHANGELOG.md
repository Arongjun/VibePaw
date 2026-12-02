# Changelog / 更新日志

All notable changes to **VibePaw** are documented in this file.

## [1.3.0] - 2026-12-02

### Added
- **Zero-Code 3D Pet Creative Workshop & Viral Sharing** (`src/pet/{pet-blueprint.js,live3d-custom.js}`, `docs/workshop.{html,css,js}`):
  - Visual browser builder for custom 3D typing pets (4 archetypes, 8 ears/horns, 5 eye expressions, 5 mouths, 6 tails/wings, 7 headwear items, custom keyboard palettes, and up to 16 mirrorable 3D geometric blocks).
  - Generates `#pet=vp1...` share URLs, showcase poster PNGs, and `1–3 KB` `.vibepaw-pet.json` files with 1-click desktop import via clipboard paste or drag-and-drop.
- **Dual Desktop Glass Cards (AI Quota + Today's Vibe Stats)** (`src-tauri/src/{ai_quota.rs,vibe_widget.rs}`, `src/{quota-widget,vibe-widget}.{html,css,js}`):
  - Unified Apple Sonoma Frost (Light) & Midnight Aurora (Dark) glass styling with automatic system Light/Dark sync, manual quick toggle, and persisted **65%–100% opacity slider**.
  - Added reliable native window dragging, macOS top-left widget avoidance, 1-click "Close All Desktop Cards", and horizontally scrollable AI Quota filter tabs (wheel, trackpad momentum, drag-scroll, and edge arrows).
- **6-Perspective Viral Vibe Achievements & Dual-Theme Daily Report** (`src/vibe-card.js`, `src/vibe-card-win.{html,css,js}`):
  - Auto-tiered & switchable multi-angle labor payoff conversions (《三体》 / 《小王子》 / 《哈利·波特》 / 《资治通鉴》 / Early Linux Kernel / Saved Workdays / Equivalent Compute & Coffee Payback / Human-AI Leverage) synced between the desktop Vibe Card (`1/6 ↻`) and the `960×600` Daily Report Poster.
  - Added Dark Aurora / Light Frost poster theme toggle and 1-click viral social share caption copy.
- **Edge-Peek Curious Listening Mode (Zero Air-Typing)** (`src/{app.js,style.css}`, `src/pet/live3d-*.js`):
  - When auto-snapped to a screen edge or when the keyboard is manually hidden, all 5 3D skins keep paws at rest instead of air-typing, leaning out gently with screen-center gaze, rhythmic head nods/tilts, perked ears, and happy tail sway.

### Changed
- **Control Center v2 & Native Tray Menu Redesign** (`src/pet-menu.{html,js}`, `src/style.css`, `src-tauri/src/lib.rs`):
  - Upgraded the non-occluding pet right-click popover with auto Light/Dark glass styling, Hero action rows, 2-column Desktop Card Bento tiles (platform-aware macOS/Windows labels), and pill size stepper; decluttered the system tray menu into 4 concise groups.
- **Doubao & DoubaoWork AI Progress Monitoring** (`src-tauri/src/ai_monitor.rs`):
  - Added local progress detection for Doubao / DoubaoWork alongside Claude Code, Codex, Antigravity, Devin, WorkBuddy, and Trae.

### Fixed
- **Zero-Clipping Password Eye-Cover Shield Across All 5 3D Pets** (`src/pet/live3d-{dimo,cat,snow,doll,custom}.js`):
  - Anchored password-shield paw targets dynamically in each character's `head` local space with paw-thickness and nose/collar clearance plus outward lift arcs, eliminating hand clipping on Dimo, Cat, Snow, Hoodie Doll, and Custom Workshop pets.
- **Cross-Platform CI & Stability** (`src-tauri/build.rs`, `src-tauri/src/ai_monitor.rs`):
  - Embedded Windows Common Controls v6 manifest for unit tests and eliminated flakiness in Devin probe lifecycle tests.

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

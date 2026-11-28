<div align="center">

<img src="src/logo.png" width="128" height="128" alt="VibePaw Logo" />

# VibePaw

**Lightweight 3D Desktop Typing Pet & AI Coding Companion for macOS & Windows**

Built with **Tauri v2 + Three.js** · Pure-Local Anti-Ban AI Quota Planner · Built-in MCP Server · OBS Live Overlay

[![CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?color=4f8eff&label=Release)](https://github.com/Arongjun/VibePaw/releases)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#download--installation)
[![Live Demo](https://img.shields.io/badge/Playground-Try%20Online-34d399.svg)](https://arongjun.github.io/VibePaw/)

[简体中文](README.md) · [Online Playground](https://arongjun.github.io/VibePaw/) · [Releases](https://github.com/Arongjun/VibePaw/releases) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

</div>

---

## ✨ Live Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-skins.webp" width="100%" alt="4 Procedural 3D Desktop Pets" /><br/>
      <sub><b>4 Original Procedural 3D Pets</b> · Dimo / Black Cat / Snowman / Hoodie Doll</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-ai-privacy.webp" width="100%" alt="AI Progress Bubbles & Password Privacy Shield" /><br/>
      <sub><b>AI Status Bubbles & Privacy Eye-Cover Shield</b> · Instant task & password cues</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-menu.png" width="100%" alt="Control Center v2 Menu" /><br/>
      <sub><b>Control Center v2</b> · Quick pet grid, desktop widget pin, and compact toggles</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-quota.png" width="100%" alt="Pure-Local AI Quota Planner & Desktop Card" /><br/>
      <sub><b>AI Quota Planner & Floating Widget</b> · 100% local read-only · Reset-card countdown</sub>
    </td>
  </tr>
</table>

> Want to preview skins, themes, and the Daily Vibe Card in your browser first? Try the **[VibePaw Online Playground](https://arongjun.github.io/VibePaw/)**.

---

## 🚀 Key Features

### 1. Procedural 3D Desktop Pets & Global Key/Mouse Sync
- **Dimo (default), Black Cat, Snowman, and Hoodie Doll**: Zero external `.glb`/`.fbx` asset bloat — 100% procedural Three.js rigs with minimal idle CPU/GPU footprint.
- **Per-Key & Cursor Tracking**: Paws strike exact 3D keyboard zones matching real global keystrokes (with optional mechanical/typewriter audio feedback), while head/eyes subtly track cursor movement.
- **Interactive Controls**: Global edge-peek shortcut (`Shift+Cmd+H` on macOS / `Shift+Ctrl+H` on Windows), click-through passthrough mode, adjustable viewport scaling, and drag-anywhere placement.

### 2. Pure-Local AI Quota Planner & Floating Desktop Card (Anti-Ban)
- **Zero Reverse Proxy · Zero Network Probing**: VibePaw strictly reads **only local on-disk files** (config JSONs, SQLite state DBs, and session logs) — it never makes remote quota requests or replays OAuth tokens, preventing account bans on Google Antigravity, OpenAI Codex, or Claude ([read SECURITY.md](SECURITY.md)).
- **Waste-Avoidance Planner**: Sorts subscriptions by soonest reset deadline and expiring bonus/reset-card timers, surfacing today's best tool pick inside an optional always-on-top desktop widget.

| Provider / Tool | Local Data Sources | Quota & Countdown Support | Safety Model |
| --- | --- | --- | --- |
| **Codex (OpenAI)** | `~/.codex/auth.json`, SQLite state, `sessions/` | Live `rate_limits` %, 5h/7d reset timers, **official reset-card count & expiry**, multi-account detection | 100% local read-only |
| **Antigravity (Google)** | `~/.gemini/antigravity`, `app_storage.json`, PB state | Active/historical accounts, **5h rolling token observation**, honest local calibration (no fake %) | Zero cloud probing (anti-ban) |
| **Claude Code** | `~/.claude/` config & session logs | Active instance status, real daily token stats, manual calibration | 100% local read-only |
| **Devin** | Local desktop state & Magpie `quotas.json` | 7-day window percentage, dollar balance detail, reset timer | 100% local read-only |
| **WorkBuddy / Trae** | `~/.wb-switch`, Trae / Trae CN local caches | Monthly & bonus credits, **expiring credit countdown** | 100% local read-only |
| **Cursor / Copilot / Doubao** | Local caches & Magpie quota reuse | Opt-in discovery drawer so unused tools never clutter your main list | 100% local read-only |

### 3. AI Coding Monitor & Daily Vibe Card
- **Non-Intrusive Status Bubbles**: Automatically detects active coding states from Claude Code, Codex, Antigravity, Devin, and Trae.
- **Automatic Password Eye-Cover Shield**: Detects focused password fields and pauses keystroke SSE broadcasts while the pet covers its eyes.
- **Preview-First Daily Vibe Card**: Tracks daily keystrokes alongside per-tool real AI token consumption, opens a crisp share modal first, and lets you export or share directly to **QQ / WeChat**.

---

## 🤖 Built-in MCP Server & Local HTTP API (7 Tools)

Connect Claude Code, Codex CLI, or Cursor to VibePaw via stdio MCP (`--mcp`) or local HTTP (`127.0.0.1:27520`):

```json
{
  "mcpServers": {
    "vibepaw": {
      "command": "/Applications/VibePaw.app/Contents/MacOS/VibePaw",
      "args": ["--mcp"]
    }
  }
}
```

| Tool Name | Description |
| --- | --- |
| `get_pet_state` | Read current pet skin, active AI status list, and privacy/keyboard flags |
| `pet_say` | Display a speech bubble above the pet |
| `pet_react` | Trigger reaction animations (`happy`, `celebrate`, `sleep`, `attention`) |
| `set_ai_progress` | Report custom AI task status (`working`, `done`, `waiting`, `idle`) |
| `switch_skin` | Switch pet skin (`dimo`, `cat`, `snow`, `doll`) |
| `set_privacy_shield` | Toggle eye-cover `shield` or `privacy` mode |
| `get_ai_quotas` | Read sanitized, masked-label local AI quotas, reset-card timers, and planner recommendation |

### Local HTTP & OBS Streaming Endpoints
- **OBS Transparent Browser Source**: `http://127.0.0.1:27520/` (powered by `/events` SSE stream)
- **Live State Snapshot**: `GET http://127.0.0.1:27520/api/state`
- **Sanitized Local Quotas**: `GET http://127.0.0.1:27520/api/quotas` (`pure_local: true`, masked account labels)
- **HTTP MCP Proxy**: `POST http://127.0.0.1:27520/api/mcp`

---

## 📦 Download & Installation

Download prebuilt installers from **[GitHub Releases](https://github.com/Arongjun/VibePaw/releases)**:
- **macOS Apple Silicon**: `VibePaw_*_aarch64.dmg`
- **macOS Intel**: `VibePaw_*_x86_64.dmg`
- **Windows 10 / 11 (x64)**: `VibePaw_*_x64-setup.exe`

---

## 🛠️ Development & Verification

```bash
npm install
npm run dev        # Launch Tauri dev app
npm run demo:sync  # Sync shared src/ runtime assets to docs/
npm run check      # JS syntax, SPDX headers, docs/ sync parity, manifest versions
npm test           # Run npm run check + cargo test
```

---

## 📄 License

Licensed under the **[GNU General Public License v3.0 (GPL-3.0-only)](LICENSE)**. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) for guidelines and security boundaries.

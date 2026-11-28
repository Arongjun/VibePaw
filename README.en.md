<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.svg" />
  <img src="assets/hero-dark.svg" width="100%" alt="VibePaw Hero Banner" />
</picture>

<br/><br/>

<img src="assets/logo.png" width="96" height="96" alt="VibePaw High-Res Logo" />

# VibePaw

**Lightweight 3D Desktop Typing Pet · Pure-Local AI Quota Planner · Visual 3D Pet Workshop**

[![CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?color=4f8eff&label=Release)](https://github.com/Arongjun/VibePaw/releases)
[![Stars](https://img.shields.io/github/stars/Arongjun/VibePaw?style=flat&color=f59e0b)](https://github.com/Arongjun/VibePaw/stargazers)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#download--installation)
[![Playground](https://img.shields.io/badge/Playground-Try%20Online-34d399.svg)](https://arongjun.github.io/VibePaw/)
[![3D Workshop](https://img.shields.io/badge/Workshop-3D%20Pet%20Creator-ec4899.svg)](https://arongjun.github.io/VibePaw/workshop.html)

[简体中文](README.md) · [Online Playground](https://arongjun.github.io/VibePaw/) · [🎨 3D Pet Workshop](https://arongjun.github.io/VibePaw/workshop.html) · [Releases](https://github.com/Arongjun/VibePaw/releases) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/Arongjun/VibePaw/discussions) · [Security](SECURITY.md)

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
      <img src="assets/demo-menu.png" width="100%" alt="Non-Occluding Control Center v2 Popover" /><br/>
      <sub><b>Non-Occluding Control Center v2</b> · Side popover & saved Workshop pets</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-quota.png" width="100%" alt="Pure-Local AI Quota Planner & Floating Widget" /><br/>
      <sub><b>AI Quota Planner & Floating Widget</b> · 100% local read-only · Reset-card timer</sub>
    </td>
  </tr>
</table>

---

## 🎨 Visual 3D Pet Creative Workshop (No-Code Character Builder & Viral Sharing)

<div align="center">
  <a href="https://arongjun.github.io/VibePaw/workshop.html">
    <img src="assets/demo-workshop.png" width="100%" alt="VibePaw 3D Character Creative Workshop" />
  </a>
</div>

Create your own custom 3D desktop typing companion with **zero coding or 3D modeling skills** inside **[VibePaw 3D Pet Workshop](https://arongjun.github.io/VibePaw/workshop.html)**:
- **Modular 3D Builder**: Mix & match **4 body archetypes, 8 ear/horn styles, 5 eye expressions, 5 mouth styles, 6 tail/wing options, 7 headwear pieces, and custom keyboard palettes**—or start from 8 curated presets and a Random Idea generator.
- **Free-Form 3D Block Assembly**: Attach spheres, boxes, capsules, cones, rings, or stars to the head or body with 3-axis sliders and 1-click left-right symmetry mirroring.
- **Built for Frictionless Sharing & Community Growth**:
  - **Shareable Promo Text & `#pet=vp1...` Link**: Anyone opening your link can immediately type on their keyboard to test-drive the 3D pet in the browser; paste the full copied message directly into **VibePaw Desktop → More Tools → Paste Workshop Link** to summon and save it locally!
  - **Branded Poster PNG & `.vibepaw-pet.json`**: Export a tiny `1–3 KB` file with embedded VibePaw attribution & instructions, or drag-and-drop it straight onto the desktop pet (automatically mirrored to OBS too).

---

## 🧭 Architecture Overview

```mermaid
flowchart LR
  subgraph Local["100% Pure-Local Inputs & Disk Readers"]
    Hooks["Global Key / Mouse Hook\n+ Password Shield Guard"]
    Quotas["Local Quota & Token Scanner\n(Codex / Antigravity / Claude / Devin / WorkBuddy / Trae)"]
    Workshop["3D Workshop Blueprints\n(.vibepaw-pet.json / vp1 Share Code)"]
  end

  Core["VibePaw Tauri + Rust Core"]

  Hooks --> Core
  Quotas --> Core
  Workshop --> Core

  Core --> Pet["3D Desktop Pet (Three.js)\nDimo / Cat / Snow / Doll / Custom"]
  Core --> Menu["Floating Control Center\n(Non-Occluding Side Popover)"]
  Core --> Widget["AI Quota Floating Widget\n(Top / Bottom Desktop Layer)"]
  Core --> Bridge["Local HTTP & MCP Bridge\n(127.0.0.1:27520 / OBS / 7 Tools)"]
```

---

## 🚀 Key Features

### 1. Procedural 3D Desktop Pets & Real-Time Key/Mouse Sync
- **Zero `.glb`/`.fbx` Bloat**: All built-in and Workshop characters run on lightweight procedural Three.js rigs with minimal idle CPU/GPU usage.
- **Interactive Controls**: Global edge-peek (`Shift+Cmd+H` / `Shift+Ctrl+H`), click-through lock, mechanical keystroke audio, pet petting reactions, and per-zone keycap paw strikes.

### 2. Pure-Local AI Quota Planner & Floating Widget (Anti-Ban)
- **Zero Reverse Proxy · Zero Network Probing**: Reads **only existing on-disk config JSONs, SQLite DBs, and session logs**—never initiates remote vendor quota polls or OAuth replays ([read SECURITY.md](SECURITY.md)).
- **Waste-Avoidance Sorting**: Ranks subscriptions by soonest reset deadline and expiring bonus credits / official Codex reset cards, inside an always-on-top or desktop-pinned floating widget.

| Provider / Tool | Local Data Sources | Quota & Countdown Support | Safety Model |
| --- | --- | --- | --- |
| **Codex (OpenAI)** | `~/.codex/auth.json`, SQLite state, `sessions/` | Live `rate_limits` %, 5h/7d timers, **official reset-card count & expiry**, multi-account | 100% local read-only |
| **Antigravity (Google)** | `~/.gemini/antigravity`, `app_storage.json`, PB state | Active & historical accounts, **5h rolling token observation**, honest calibration | Zero cloud probing (anti-ban) |
| **Claude Code** | `~/.claude/` config & session logs | Active instance status, real daily token stats, manual calibration | 100% local read-only |
| **Devin** | Local state & Magpie `quotas.json` | 7-day window %, USD balance detail, reset timer | 100% local read-only |
| **WorkBuddy / Trae** | `~/.wb-switch`, Trae / Trae CN local caches | Monthly & bonus credits, **expiring credit countdown** | 100% local read-only |
| **Cursor / Copilot / Doubao** | Local caches & Magpie quota reuse | Opt-in discovery drawer without cluttering main cards | 100% local read-only |

### 3. Daily Vibe Card & MCP / OBS Integration
- **Preview-First Daily Vibe Card**: Aggregates keystrokes and real daily AI token totals with 1-click clipboard copy for QQ / WeChat.
- **7 Built-in MCP Tools & HTTP Loopback (`127.0.0.1:27520`)**: Includes `get_pet_state`, `pet_say`, `pet_react`, `set_ai_progress`, `switch_skin`, `set_privacy_shield`, and `get_ai_quotas`, plus `GET /api/quotas` and `/obs` transparent overlay.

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
npm run demo:sync  # Sync shared src/ modules to docs/
npm run check      # JS syntax, SPDX headers, docs/ sync parity, manifest versions
npm test           # Run npm run check + cargo test
```

---

## 📄 License & Community

Licensed under **[GPL-3.0-only](LICENSE)**. See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [SECURITY.md](SECURITY.md), and [CHANGELOG.md](CHANGELOG.md). Share your custom 3D pet links and `.vibepaw-pet.json` creations in **[GitHub Discussions](https://github.com/Arongjun/VibePaw/discussions)**!

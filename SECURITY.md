# Security Policy / 安全与隐私策略

VibePaw (**3D 桌面陪伴搭子**) operates at the desktop-utility boundary where trust and transparency matter most. This document explains our security guarantees and how to report vulnerabilities.

> **Privacy boundary in one line / 一句话隐私边界**: 默认零上传按键与蓝图 · 隐私边界清晰可控 — zero keystroke or blueprint uploads by default · clear, opt-out privacy boundaries. Keystrokes, key labels, AI quota data and custom-pet blueprints never leave the machine by default. The only network features are signed update checks, the explicit Workshop Plaza publish/adopt actions you trigger yourself, and the anonymous presence counter described below (one click to turn off).

## Core Privacy & Anti-Ban Guarantees

1. **Zero Keystroke Logging / Zero Key-Value Exfiltration**
   - Keyboard and mouse hooks only record anonymous key-label cadence and spatial targets locally to drive the 3D pet animation and daily key-count counters.
   - The automatic shield uses macOS Secure Input and, on Windows, native password edit controls and the focused UI Automation element’s password property. Windows suppresses input when this property cannot be determined. Apps that misreport the field type can limit detection. The manual shield remains active until explicitly released. Privacy mode also removes key labels from OBS events.
2. **100% Pure-Local AI Quota Analysis (Zero Reverse-Proxy / Anti-Ban)**
   - VibePaw **never** initiates HTTP reverse proxies, OAuth impersonation, token replay, or cloud quota polling endpoints (especially against Google Antigravity, OpenAI Codex, or Anthropic Claude).
   - It reads **only already-persisted local files** on disk (`~/Library/Application Support/orca/`, `agy-sessions/`, `~/.codex/auth.json`, `~/.codex/sessions`, `~/.gemini/antigravity`, `~/.claude`, `~/.config/magpie/quotas.json`, etc.).
3. **Sanitized Local Bridge & MCP Boundary**
   - OBS uses a private read-only source URL. MCP and direct HTTP clients use a separate bearer credential in the OS user profile. Programs with access to that profile can read its credentials. HTTP requests must use the loopback Host and browser requests must be same-origin.
   - `GET http://127.0.0.1:27520/api/quotas` and MCP tool `get_ai_quotas` bind exclusively to `127.0.0.1`, redact/mask account identifiers (`us***@domain.com`), and never expose API keys, session tokens, cookies, or refresh credentials.

## Signed Auto-Updates & Edge Mirror Hardening / 签名自动更新与边缘镜像加固

- **`requireSignedVersion` & Cryptographic Bundle Verification**: `src-tauri/tauri.conf.json` enforces `plugins.updater.requireSignedVersion = true` against the pinned Minisign public key (`pubkey`), rejecting unsigned or tampered update manifests and bundles before installation.
- **Draft Release Atomic Publish**: `.github/workflows/release.yml` uploads all macOS/Windows installers, updater archives, and `.sig` files to a draft GitHub Release (`releaseDraft: true`), verifies every macOS `.dmg` and `.app.tar.gz` bundle with `codesign --verify --deep --strict` (`Identifier=com.arong.vibepaw`, `Sealed Resources version=2`), validates and uploads `latest.json` via `scripts/finalize-latest-json.mjs`, and only then atomically promotes the release (`gh release edit --draft=false --latest`).
- **Edge Mirror Hardening (`workers/vibepaw-dl/worker.js`)**:
  - **Canonical Origin Pinning & Strict Manifest Validation**: Locks `https://dl.vibepaw.app` upstream fetches to `github.com/Arongjun/VibePaw` and refuses to cache or serve partial/malformed `latest.json` (no `stale-while-revalidate`; requires HTTP 200, valid semver, all 3 core platform targets, and strict per-platform host/tag/filename checks).
  - **Bounded HTTPS Redirect Allowlist**: Follows upstream redirects manually (`redirect: "manual"`) up to a maximum of **3 hops** (`MAX_UPSTREAM_REDIRECTS = 3`), restricting every hop to HTTPS without userinfo/custom ports on `github.com`, `api.github.com`, `objects.githubusercontent.com`, and `release-assets.githubusercontent.com`.
  - **15s Single-Flight Coalescing & Failure Backoff**: Coalesces concurrent `no-cache` revalidations in-flight with a **15s** minimum edge refresh interval (`MIN_EDGE_REFRESH_INTERVAL_MS = 15_000`) and **10s** upstream failure backoff (`MIN_FAILURE_RETRY_MS = 10_000`) to prevent cache stampedes and origin-amplification DoS.

## Plaza API & Anonymous Presence (P2 / P3) / 工坊广场接口与匿名陪伴计数

- **Pinned `https://api.vibepaw.app` Client (`src-tauri/src/plaza.rs`, `presence.rs`)**: reqwest over rustls with `redirect::Policy::none()`, 3–5s timeouts, and a hard ≤24 KiB response cap. All plaza commands are `main`-window-only; `publish_custom_pet_to_plaza` is never exposed to the HTTP/MCP bridge.
- **Explicit Plaza Publish Only (P2)**: a blueprint is uploaded only after the user ticks the public-publishing confirmation and clicks 「一键发布到工坊广场」 in the Workshop's non-modal inline panel (the desktop-side `publish_custom_pet_to_plaza` command is likewise `main`-only). The server returns a `VP-XXXXXX` adoption code. Nothing is published automatically.
- **Adopted Blueprints Re-Validated Locally**: plaza `VP-XXXXXX` fetches are checked against `^VP-[A-Z0-9]{6}$` and every downloaded blueprint re-runs the full `custom_pets` 16 KiB whitelist/malicious-corpus validation. Adoption writes happen only after an explicit non-modal confirmation in `main`, honor the 48-pet library cap, and never silently overwrite (`insert_new_pet_only` → `overwrite_confirmed_pet` with undo snapshot).
- **Anonymous Presence Heartbeats (P3)**: on by default, announced by a non-modal first-run notice capsule, and switchable off in one click via 「匿名陪伴计数」 in the menu. The desktop posts only `{ sid, petKind }` to `/api/v1/presence/hb`. `sid` is a 32-byte CSPRNG random ticket regenerated per launch and held in memory only (never persisted); `petKind` is one of the 7 built-in pet IDs, and every custom pet reports `"custom"`. No keystrokes, hardware IDs, long-term device IDs, or blueprints are ever sent, and the server never stores raw IPs or long-term device IDs. Beats follow the server-driven `nextSec` (30–60 min, ±15% jitter) plus `sampleRate`/`pauseSec` circuit-breaking, pause after 45 min of input inactivity, stop instantly when toggled off in 「偏好与工具」, and persist only `{ enabled, noticeAcked }` to `~/.config/vibepaw/presence.json` via `0600` atomic writes.
- **Zero-Cost Edge API (`workers/vibepaw-api/`)**: Cloudflare Workers + D1 + KV with 100% parameterized SQL, CORS locked to `https://vibepaw.app`, server-side daily-salted SHA-256 voter/session fingerprints (raw IPs are never stored), hourly/daily publish rate limits, a 20 KiB body cap, and a 50% free-tier budget circuit breaker that degrades to `{ ok, pauseSec, degraded: true }` so `dl.vibepaw.app` stays protected.

## Local Agent HTTP API (P1) / 本机 Agent 捏宠接口

- **Default OFF, two separate channels**: the third-party channel is Streamable HTTP MCP (`POST /mcp`) + REST v1 (`/api/v1/*`) on the loopback bridge (`127.0.0.1`, port probed in `27520..=27525`). It is off until the user turns on 「本机 Agent 捏宠接口」, uses its own 256-bit OS CSPRNG Bearer token (rotatable from the menu, old token invalid immediately) and exposes only the 7 pet-creator tools (`AGENT_ALLOWED_TOOLS`). The Stdio `vibepaw --mcp` channel is a separate 14-tool channel (7 desktop-companion + 7 pet-creator tools) for local developers only.
- **Keyless discovery & credential isolation**: `~/.config/vibepaw/bridge/agent-discovery.json` holds only port, endpoints, `enabled` and the tool whitelist — no secrets. The token lives only in `api.curl`, which exists only while the API is enabled; disabling commits `agent-api.json` (`enabled=false`) first, then removes `api.curl` and fails closed (`Err`) if removal fails.
- **Desktop confirmation**: preview never writes to disk; overwriting an existing pet and every `patch_custom_pet` are staged as `pending_confirmation` tickets (`pending_id`, 180s TTL, max 32 waiting) and only persist after the user confirms in the `main` window. A brand-new pet is inserted with an atomic insert-only path (48-pet cap, `409 library_full`, never evicts).
- **Hardened file & socket handling**: all bridge/credential files go through `src-tauri/src/safe_fs.rs` (symlink/reparse-point rejection, atomic writes; Unix `0600` files in `0700` dirs, Windows inherits the user-profile ACL and is not claimed to be equal to `0600`). Each connection reads headers + body under a `DeadlineReader` 5s total deadline with a 32 KiB body cap (`413`), and connections beyond 24 concurrent are rejected with `503` before any request is read.

## Window Capability Isolation & Explicit TCC Cleanup / 窗口能力隔离与显式 TCC 清理

- **Least-Privilege Window Capabilities**: `src-tauri/capabilities/default.json` excludes `process:default` and `autostart:default` so secondary windows cannot directly invoke process relaunch or autostart plugins; Rust backend commands (`src-tauri/src/lib.rs`) enforce explicit caller-window allowlists.
- **`main`-Exclusive One-Shot Pending Action Queues**: every command headed for the `main` window (tray, pet menu, local bridge, Agent bridge) is first pushed into a Rust-side, `Mutex`-guarded bounded queue (`PENDING_MAIN_ACTIONS` / `PENDING_PET_MCP_ACTIONS`, max 64 entries, oldest dropped). The broadcast event (`pet-pending-action` / `pet-mcp-pending`) is a payload-free wake-up signal carrying zero secrets. Only the `main` window may drain the queues (`take_pending_main_actions` / `take_pending_pet_mcp_actions`); other callers get `Err` without consuming anything, and drained actions cannot be replayed. Pet-menu actions are validated against strict action/field allowlists (`validate_pet_menu_action_payload`), and any client-supplied `_token` field is rejected.
- **`perm-guide`-Only Explicit TCC Reset & Symlink-Safe `0600` State Files**: Startup Input Monitoring checks (`src-tauri/src/input_mac.rs`) are strictly read-only and never invoke `tccutil`. Executing the hardcoded `/usr/bin/tccutil reset ListenEvent com.arong.vibepaw` command (zero shell interpolation, serialized via global mutex with timeout) is restricted exclusively to the `perm-guide` window (`is_authorized_tcc_reset_window`) on explicit user action. Local permission state persistence (`~/.vibepaw/input-monitoring.json`) rejects symlinks on both directory and target file (`ensure_not_symlink`) and writes atomically with `0600` permissions.

## Reporting a Vulnerability

- **Do not** open a public GitHub issue for security vulnerabilities, credential leaks, or path traversal bugs.
- Please report privately via [GitHub Security Advisories](https://github.com/Arongjun/VibePaw/security/advisories/new).
- Include reproduction steps, OS version (macOS / Windows), and affected file paths if known. We aim to respond within 72 hours.

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.7.x` | Yes |
| `< 1.7.0` | Upgrade recommended |

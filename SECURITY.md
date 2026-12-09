# Security Policy / 安全与隐私策略

VibePaw (**3D 桌面陪伴搭子**) operates at the desktop-utility boundary where trust and transparency matter most. This document explains our security guarantees and how to report vulnerabilities.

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

## Plaza API & Anonymous Presence / 工坊广场接口与匿名陪伴计数

- **Pinned `https://api.vibepaw.app` Client (`src-tauri/src/plaza.rs`, `presence.rs`)**: reqwest over rustls with `redirect::Policy::none()`, 3–5s timeouts, and a hard ≤24 KiB response cap. All plaza commands are `main`-window-only; `publish_custom_pet_to_plaza` is never exposed to the HTTP/MCP bridge.
- **Adopted Blueprints Re-Validated Locally**: plaza `VP-XXXXXX` fetches are checked against `^VP-[A-Z0-9]{6}$` and every downloaded blueprint re-runs the full `custom_pets` 16 KiB whitelist/malicious-corpus validation. Adoption writes happen only after an explicit non-modal confirmation in `main`, honor the 48-pet library cap, and never silently overwrite (`insert_new_pet_only` → `overwrite_confirmed_pet` with undo snapshot).
- **Anonymous Presence Heartbeats**: the desktop posts only `{ sid, petKind }` to `/api/v1/presence/hb`. `sid` is a 32-byte CSPRNG random ticket regenerated per launch and held in memory only (never persisted); `petKind` is one of the 7 built-in pet IDs or `"custom"`. No keystrokes, IPs, hardware IDs, or blueprints are ever sent. Beats follow the server-driven `nextSec` (30–60 min, ±15% jitter) plus `sampleRate`/`pauseSec` circuit-breaking, pause after 45 min of input inactivity, stop instantly when toggled off in 「偏好与工具」, and persist only `{ enabled, noticeAcked }` to `~/.config/vibepaw/presence.json` via `0600` atomic writes.
- **Zero-Cost Edge API (`workers/vibepaw-api/`)**: Cloudflare Workers + D1 + KV with 100% parameterized SQL, CORS locked to `https://vibepaw.app`, server-side daily-salted SHA-256 voter/session fingerprints (raw IPs are never stored), hourly/daily publish rate limits, a 20 KiB body cap, and a 50% free-tier budget circuit breaker that degrades to `{ ok, pauseSec, degraded: true }` so `dl.vibepaw.app` stays protected.

## Window Capability Isolation & Explicit TCC Cleanup / 窗口能力隔离与显式 TCC 清理

- **Least-Privilege Window Capabilities**: `src-tauri/capabilities/default.json` excludes `process:default` and `autostart:default` so secondary windows cannot directly invoke process relaunch or autostart plugins; Rust backend commands (`src-tauri/src/lib.rs`) enforce explicit caller-window allowlists.
- **256-Bit `main`-Exclusive Menu & Tray Event Token**: `src-tauri/src/lib.rs` generates a per-process 256-bit random `MENU_EVENT_TOKEN` readable exclusively by the `main` window (`get_pet_menu_event_token`). All `pet-menu-action` and `pet-command` internal events are validated against strict action/field allowlists and signed with `_token` before dispatch to prevent cross-window command spoofing.
- **`perm-guide`-Only Explicit TCC Reset & Symlink-Safe `0600` State Files**: Startup Input Monitoring checks (`src-tauri/src/input_mac.rs`) are strictly read-only and never invoke `tccutil`. Executing the hardcoded `/usr/bin/tccutil reset ListenEvent com.arong.vibepaw` command (zero shell interpolation, serialized via global mutex with timeout) is restricted exclusively to the `perm-guide` window (`is_authorized_tcc_reset_window`) on explicit user action. Local permission state persistence (`~/.vibepaw/input-monitoring.json`) rejects symlinks on both directory and target file (`ensure_not_symlink`) and writes atomically with `0600` permissions.

## Reporting a Vulnerability

- **Do not** open a public GitHub issue for security vulnerabilities, credential leaks, or path traversal bugs.
- Please report privately via [GitHub Security Advisories](https://github.com/Arongjun/VibePaw/security/advisories/new).
- Include reproduction steps, OS version (macOS / Windows), and affected file paths if known. We aim to respond within 72 hours.

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.6.x` | Yes |
| `< 1.6.0` | Upgrade recommended |

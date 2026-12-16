# Security Policy / 安全与隐私策略

VibePaw responds to global input and reads local tool state. For a permissions walkthrough see [安装与排障](guides/usage.md) or [Setup and troubleshooting](guides/usage.en.md). For a vulnerability, [report privately](#reporting-a-vulnerability).

> **隐私边界 / Privacy**: 默认不上传按键、AI 额度或自创宠蓝图。检查更新和访问广场会联网，匿名陪伴计数可关闭。VibePaw does not upload keystrokes, key labels, AI quota data or pet blueprints by default. Network features include update checks, Workshop Plaza requests and the optional anonymous presence counter described below.

<details>
<summary><b>本机数据路径图 / Local data flow</b></summary>

<p><img src="assets/arch-flow-zh.svg" width="100%" alt="本机输入和 AI 工具日志经 Rust 处理，驱动桌宠和本机界面。" /></p>
<p><img src="assets/arch-flow-en.svg" width="100%" alt="The Rust core processes local input and AI tool logs for the desktop pet and local interfaces." /></p>

</details>

## Local input and AI data / 本机输入与 AI 数据

1. **Local input and screen sharing**
   - Keyboard and mouse events drive local animations and counters. Key labels may appear on screen. Enable privacy mode before screen sharing.
   - The automatic shield uses macOS Secure Input and, on Windows, native password edit controls and the focused UI Automation element’s password property. Windows suppresses input when this property cannot be determined. Apps that misreport the field type can limit detection. The manual shield remains active until explicitly released. Privacy mode also removes key labels from OBS events.
2. **Local quota analysis**
   - VibePaw **never** initiates HTTP reverse proxies, OAuth impersonation, token replay, or cloud quota polling endpoints (especially against Google Antigravity, OpenAI Codex, or Anthropic Claude).
   - It reads **only already-persisted local files** on disk (`~/Library/Application Support/orca/`, `agy-sessions/`, `~/.codex/auth.json`, `~/.codex/sessions`, `~/.gemini/antigravity`, `~/.claude`, `~/.config/magpie/quotas.json`, etc.).
3. **Sanitized Local Bridge & MCP Boundary**
   - OBS uses a private read-only source URL. MCP and direct HTTP clients use a separate bearer credential in the OS user profile. Programs with access to that profile can read its credentials. HTTP requests must use the loopback Host and browser requests must be same-origin.
   - `GET http://127.0.0.1:27520/api/quotas` and MCP tool `get_ai_quotas` bind exclusively to `127.0.0.1`, redact/mask account identifiers (`us***@domain.com`), and never expose API keys, session tokens, cookies, or refresh credentials.

## Signed Auto-Updates & Edge Mirror Hardening / 签名自动更新与边缘镜像加固

- **`requireSignedVersion` & Cryptographic Bundle Verification**: `src-tauri/tauri.conf.json` enforces `plugins.updater.requireSignedVersion = true` against the pinned Minisign public key (`pubkey`), requiring a valid signature that covers the update bundle and its version. This does not authenticate every field of the JSON manifest or establish OS publisher identity.
- **Manual installation**: Compare the downloaded file against the same GitHub release’s SHA-256 file. The current Mac configuration uses ad hoc signing, not Developer ID signing or Apple notarization. Never disable OS protections to install VibePaw.
- **Draft Release Atomic Publish**: `.github/workflows/release.yml` uploads all macOS/Windows installers, updater archives, and `.sig` files to a draft GitHub Release (`releaseDraft: true`), verifies every macOS `.dmg` and `.app.tar.gz` bundle with `codesign --verify --deep --strict` (`Identifier=com.arong.vibepaw`, `Sealed Resources version=2`), validates and uploads `latest.json` via `scripts/finalize-latest-json.mjs`, and only then atomically promotes the release (`gh release edit --draft=false --latest`).
- **Edge Mirror Hardening (`workers/vibepaw-dl/worker.js`)**:
  - **Canonical Origin Pinning & Strict Manifest Validation**: Locks `https://dl.vibepaw.app` upstream fetches to `github.com/Arongjun/VibePaw` and refuses to cache or serve partial/malformed `latest.json` (no `stale-while-revalidate`; requires HTTP 200, valid semver, all 3 core platform targets, and strict per-platform host/tag/filename checks).
  - **Bounded HTTPS Redirect Allowlist**: Follows upstream redirects manually (`redirect: "manual"`) up to a maximum of **3 hops** (`MAX_UPSTREAM_REDIRECTS = 3`), restricting every hop to HTTPS without userinfo/custom ports on `github.com`, `api.github.com`, `objects.githubusercontent.com`, and `release-assets.githubusercontent.com`.
  - **15s Single-Flight Coalescing & Failure Backoff**: Coalesces concurrent `no-cache` revalidations in-flight with a **15s** minimum edge refresh interval (`MIN_EDGE_REFRESH_INTERVAL_MS = 15_000`) and **10s** upstream failure backoff (`MIN_FAILURE_RETRY_MS = 10_000`) to prevent cache stampedes and origin-amplification DoS.

## Plaza API & Anonymous Presence (P2 / P3) / 工坊广场接口与匿名陪伴计数

- **Pinned `https://api.vibepaw.app` Client (`src-tauri/src/plaza.rs`, `presence.rs`)**: reqwest over rustls with `redirect::Policy::none()`, 3–5s timeouts, and a hard ≤24 KiB response cap. All plaza commands are `main`-window-only; `publish_custom_pet_to_plaza` is never exposed to the HTTP/MCP bridge.
- **Explicit Plaza Publish Only (P2)**: a blueprint is uploaded only after the user ticks the public-publishing confirmation and clicks 「一键发布到工坊广场」 in the Workshop's non-modal inline panel (the desktop-side `publish_custom_pet_to_plaza` command is likewise `main`-only). The server returns a `VP-XXXXXX` adoption code. Nothing is published automatically.
- **Adopted Blueprints Re-Validated Locally**: plaza `VP-XXXXXX` fetches are checked against `^VP-[A-Z0-9]{6}$` and every downloaded blueprint re-runs the full `custom_pets` 16 KiB whitelist/malicious-corpus validation. Adoption writes happen only after an explicit non-modal confirmation in `main`, honor the 48-pet library cap, and never silently overwrite (`insert_new_pet_only` → `overwrite_confirmed_pet` with undo snapshot).
- **Anonymous Presence Heartbeats (P3)**: no first-run prompt. Fresh, undecided, invalid and unreadable configurations send nothing. Prior explicit opt-in/out choices remain in effect; the local daily counters are independent. An exact legacy unfinished setting may receive an optional, dismissible reminder and at most one follow-up at least 72 hours later. The count and time stay local. Background readiness never focuses a window; the follow-up is surfaced in the preferences drawer. Ignoring it never opts in. Only `{ enabled, noticeAcked }` is stored in `~/.config/vibepaw/presence.json` via atomic writes (`0600` on Unix). You can explicitly opt in or out using the labeled online-counter switch in the app. Both fields are saved together before opt-in takes effect. Opt-out immediately stops new sends even if saving fails (reported to the user); requests already started cannot be recalled.
- **Heartbeat Payload and Timing**: the desktop posts only `{ sid, petKind }` to `/api/v1/presence/hb`. `sid` is a 32-byte OS CSPRNG ticket, lazily generated at the first permitted send in each launch and held only in memory; RNG failure disables sending. `petKind` is one of the seven built-in IDs or `"custom"`. No keystrokes, hardware IDs, long-term device IDs, or blueprints are sent. The desktop honors server sampling and pause hints subject to a 30-minute minimum between sends, including after jitter, and suspends new sends after 45 minutes of input inactivity.
- **Edge Privacy and Counts**: the presence route does not read, hash or persist source IPs; the network and Cloudflare infrastructure may still see request metadata. D1 presence rows contain only a daily-salted session hash, allowed pet kind and last-seen time. New sessions use one global, unrelated time-bucket limit with no device or source key; repeated session codes cannot renew early. Counts cover activity within the last 65 minutes, not distinct users or devices. Cron refreshes the aggregate about every ten minutes and normally cleans rows older than 90 minutes; a paused budget can delay cleanup. See [presence cutover and legacy retention](workers/vibepaw-api/PRESENCE-CUTOVER.md). Plaza routes retain their separate daily-salted source abuse limits.
- **Edge API Guardrails (`workers/vibepaw-api/`)**: parameterized SQL, origin allowlisting (`https://vibepaw.app` plus explicit overrides), hourly/daily publish limits, a streaming 20 KiB request cap, and an independent 16 KiB blueprint cap. A pet auto-hides after three distinct salted source fingerprints report it in the same UTC day; the same sanitized blueprint cannot be republished while hidden.
- **Worker-Level Soft Budget**: the API conservatively reserves D1 write units for heartbeats, Plaza changes, rate counters, index updates, budget accounting and Cron cleanup. It applies sampling before pausing writes at its own 50% reference for the D1 free-tier daily write quota. A KV pause marker and short-lived cache let paused POSTs return without calling D1; a transactional D1 guard covers races and stale KV reads. Cron may still read and refresh the KV stats snapshot while cleanup is paused. This is a best-effort resource protection and degradation mechanism for this Worker, not a hard separation or guarantee of Cloudflare account quotas for `dl.vibepaw.app` or any other service.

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

Please include the installed version in your report. Do not delay a private security report if you cannot test the latest release.

| Version | Guidance |
| --- | --- |
| [Latest stable release](https://github.com/Arongjun/VibePaw/releases/latest) | Preferred for reproduction |
| `1.8.x` | Supported |
| `< 1.8.0` | Upgrade recommended |

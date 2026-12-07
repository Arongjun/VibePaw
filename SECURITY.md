# Security Policy / 安全与隐私策略

VibePaw (**3D 桌面陪伴搭子**) operates at the desktop-utility boundary where trust and transparency matter most. This document explains our security guarantees and how to report vulnerabilities.

## Core Privacy & Anti-Ban Guarantees

1. **Zero Keystroke Logging / Zero Key-Value Exfiltration**
   - Keyboard and mouse hooks only record anonymous key-label cadence and spatial targets locally to drive the 3D pet animation and daily key-count counters.
   - The automatic shield uses macOS Secure Input and, on Windows, native password edit controls and the focused UI Automation element’s password property. Windows suppresses input when this property cannot be determined. Apps that misreport the field type can limit detection. The manual shield remains active until explicitly released. Privacy mode also removes key labels from OBS events.
2. **100% Pure-Local AI Quota Analysis (Zero Reverse-Proxy / Anti-Ban)**
   - VibePaw **never** initiates HTTP reverse proxies, OAuth impersonation, token replay, or cloud quota polling endpoints (especially against Google Antigravity, OpenAI Codex, or Anthropic Claude).
   - It reads **only already-persisted local files** on disk (`~/.codex/auth.json`, `~/.codex/sessions`, `~/.gemini/antigravity`, `~/.claude`, `~/.config/magpie/quotas.json`, etc.).
3. **Sanitized Local Bridge & MCP Boundary**
   - OBS uses a private read-only source URL. MCP and direct HTTP clients use a separate bearer credential in the OS user profile. Programs with access to that profile can read its credentials. HTTP requests must use the loopback Host and browser requests must be same-origin.
   - `GET http://127.0.0.1:27520/api/quotas` and MCP tool `get_ai_quotas` bind exclusively to `127.0.0.1`, redact/mask account identifiers (`us***@domain.com`), and never expose API keys, session tokens, cookies, or refresh credentials.

## Reporting a Vulnerability

- **Do not** open a public GitHub issue for security vulnerabilities, credential leaks, or path traversal bugs.
- Please report privately via [GitHub Security Advisories](https://github.com/Arongjun/VibePaw/security/advisories/new).
- Include reproduction steps, OS version (macOS / Windows), and affected file paths if known. We aim to respond within 72 hours.

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.6.x` | Yes |
| `< 1.6.0` | Upgrade recommended |

[← Setup and troubleshooting](usage.en.md#local-integrations) · [简体中文](integrations.md)

# Local integration reference

This reference is for an installed desktop app. Desktop pets and the browser workshop do not need a development environment. Compare the two local channels and their permissions before connecting a trusted client.

## Choose a channel

- **Third-party pet creation:** Enable **偏好与工具 → 本机 Agent 捏宠接口** only when needed. It is off by default and limited to seven creation tools. Previews do not save. New pets can be saved directly. Patches and replacements need desktop confirmation. See [SKILL.md](../SKILL.md).
- **Local developers:** Use `vibepaw --mcp` with trusted clients only. This Stdio channel adds seven desktop tools for 14 in total, including quota access, pet switching and privacy controls. Example for a Mac installation below. On Windows replace `command` with the installed executable’s full path and double the backslashes in JSON.

```json
{
  "mcpServers": {
    "vibepaw": {
      "command": "/Applications/VibePaw.app/Contents/MacOS/vibepaw",
      "args": ["--mcp"]
    }
  }
}
```

### Tools and compatibility

- **Companion tools (local Stdio only):** `get_pet_state`, `pet_say`, `pet_react`, `set_ai_progress`, `switch_skin`, `set_privacy_shield`, `get_ai_quotas`.
- **Creator tools (Stdio and the enabled HTTP API):** `get_pet_schema`, `validate_blueprint`, `preview_or_apply_pet`, `patch_custom_pet`, `list_pets`, `switch_pet`, `export_pet`.
- **Example Windows path:** `C:\Program Files\VibePaw\VibePaw.exe`. Substitute your installed path if different. Escape each backslash in JSON.
- **Local compatibility bridge:** `/api/state`, `/api/quotas` and `/api/mcp` are trusted loopback endpoints, separate from the opt-in creator `/mcp`. The Stdio integration reads local `mcp.json` without manually sharing credentials. Keep this bridge on loopback; do not forward the port. See [security boundaries](../SECURITY.md).
- **Optional Claude Code hook:** Developers can run `npm run hook:claude` from the trusted checkout to connect task events to the running pet app. It changes local Claude Code settings. Review [the script](../scripts/install-claude-hook.mjs) and back up the settings before installing or updating an older hook. Skip it if you do not want to change settings.

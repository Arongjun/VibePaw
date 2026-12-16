[← README](../README.en.md) · [简体中文](usage.md)

# Setup and troubleshooting

The [web stage](https://vibepaw.app/?lang=en#stage-wrap) is a browser preview. It does not need permission to monitor system-wide input. Use the desktop app for reactions across apps, system cursors and snow on windows and the Dock or taskbar. Chinese menu labels below match the app.

**Can't install, or lost input after an update?** [Verify your installer](#verify-your-installer) · [OS warnings](../README.en.md#if-your-system-blocks-installation) · [Input permissions](#input-and-permissions)

**Something isn't responding?** [Cursors & effects](#cursors-and-effects) · [Snow](#snow) · [AI alerts](#ai-alerts)

**Connecting another tool or reporting an issue?** [Local integrations](#local-integrations) · [Report safely](#report-a-problem-safely)

## Verify your installer

Choose the right [download](../README.en.md#download). The mirror uses stable filenames. On [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest), look for the versioned installer and checksum under **Assets**, not the source, `.sig` or `.app.tar.gz` files.

- **Windows 10 / 11, x64**: `_x64-setup.exe` · `windows_x64.sha256`
- **Mac, Apple silicon**: `_aarch64.dmg` · `mac_arm64.sha256`
- **Mac, Intel**: `_x64.dmg` · `mac_intel.sha256`

From the download folder, run the command for your system. Replace the quoted filename with yours. These commands read the file without starting it.

### Windows · PowerShell

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath ".\VibePaw-Windows-x64-setup.exe"
```

### macOS · Terminal

Apple silicon example:

```sh
shasum -a 256 "VibePaw-macOS-arm64.dmg"
```

Compare all 64 hexadecimal digits with the checksum file for the same version and architecture. Case does not matter. **Do not run the installer if they differ.** A mirror can lag behind a new release. Download both files from the same GitHub release and check again. A match confirms file consistency, not the publisher’s identity.

### Before opening the installer

- **Windows:** Setup installs for the machine and may require admin approval. The UI uses WebView2. Check local policy on managed devices.
- **Mac:** The [bundle configuration](../src-tauri/tauri.conf.json) specifies macOS 10.15 as a minimum, not a guarantee that every feature was tested on older releases. Drag VibePaw to Applications before running it. Current Mac builds are ad hoc signed, not Developer ID signed or notarized by Apple.
- **If the system blocks launch:** Follow the README's [steps for the exact warning](../README.en.md#if-your-system-blocks-installation). In-app update signatures are separate from OS trust checks.

## Input and permissions

Right-click the pet or left-click the Windows tray icon. If clicks pass through it, disable **点击穿透** from the menu bar or tray. If it is peeking from the screen edge, toggle **贴边** again.

1. Open **试一下**. Type a dummy letter such as `A` in a blank document and move the pointer. Never use real messages or passwords to test.
2. **The pet moves but the letter is missing.** Check keyboard visibility (**键盘**) and privacy mode (**隐私**). Privacy hides labels without revoking OS permission. Turn it on before streaming or recording. Automatic shielding relies on the system recognizing a password field.
3. **No input on Mac.** Check VibePaw under **System Settings → Privacy & Security → Input Monitoring**. On older systems, look in **System Preferences → Security & Privacy**. Enable it only if you want cross-app reactions.
4. **Input stopped after a Mac update.** If the permission guide appears, **Clean & Authorize** requests a reset of VibePaw’s previous Input Monitoring entry only. You still approve the switch. If the current app is missing, use **Open Finder** and drag the installed copy into the list. Relaunch if prompted, then try again. No system-wide reset is needed.

## Cursors and effects

- **Pointer unchanged:** A preview does not apply a theme. In **指针美化**, choose a theme and click **一键应用指针**. The web lab cannot change system settings.
- **Pointer changed but no burst:** Enable **桌面拖尾** and **点击联动**. Briefly left-click an empty area in a regular, non-sensitive window without dragging. Full-screen, privacy and secure input can suppress effects. The full character animations in the lab are not a promise of full-body movement on every system click.
- **Restore a previous pointer:** Choose **恢复原有指针**. On Windows, if **指针恢复手记** appears, open the system pointer settings, select the desired scheme and choose **重新检测**. A missing backup may prevent exact restoration of a custom scheme. Keep the app data while troubleshooting.

## Snow

Turn on **冬日飘雪** and click the heading. Exit full screen, leave the bottom edge unobstructed and check **底栏积雪** and **允许滚雪球和叠雪人**.

- **Play directly:** Hold the left button and drag through visible snow above the bottom Dock or taskbar. Hovering does not roll snow. Keep clear of icons and buttons as the click can reach them.
- **Window ledges and stacking:** Select **玩雪 → 开始玩雪 · 15 秒**. Release, then drag an existing snowball to stack it. Press Esc to finish early. For a side, top or hidden bar, or reduced motion, try the green practice lane in **雪球工坊**.
- **No visitors?** Under **玩雪**, choose **看小剧场** for a show or **召唤雪橇** for the regular sleigh. Shows need free space and pause during interactive play or battery saving. Choose **圣诞夜邮** instead to light up houses. In battery saver, they light up automatically.
- **Only one screen:** This is the default. **设置 → 外接屏飘雪** adds silent, click-through snow on one extended display, not a second interactive scene. Full-screen pause and hiding snow from recordings are separate options. Not every recorder honors the exclusion request.

## AI alerts

Enable **AI 陪伴**, expand the heading and check the relevant tool in **监控子项**. Check that **暖心鼓励** is not off. **仅 AI 完工** only shows completion bubbles. Wait for a normal task to finish.

The [tool list](../src/ai-tools.js) tracks supported apps, not guaranteed quota availability. **今日战况** counts key presses, not words. **AI 额度** depends on local records and may be missing or older than the provider’s view. No one needs your access token to help diagnose it.

### Local AI data sources

These are examples; you do not need to open or upload files. Activity and quota use different data. A tool can expose progress without making its quota available.

- **Orca:** `Library/Application Support/orca/agy-sessions` on Mac and `AppData/Roaming/orca/agy-sessions` on Windows. Shows local multi-agent progress and pending decisions; includes deduplicated tokens and rate when present. Has its own toggle.
- **Codex, Claude Code and Antigravity:** Read local sessions or state from directories such as `~/.codex`, `~/.claude` and `~/.gemini/antigravity`. Codex can provide measured `rate_limits`; some other displays use observed time windows or manual calibration. The optional Claude Code hook is not needed for every tool.
- **Devin, WorkBuddy, Trae, Cursor and others:** Available local caches or exported records vary by tool and OS. Examples include WorkBuddy’s `credit_usage_snapshots.json` and the Magpie `quotas.json` file. A quota or reset time is shown only when available.

See the [tool catalog](../src/ai-tools.js) and the [status](../src-tauri/src/ai_monitor.rs) and [quota](../src-tauri/src/ai_quota.rs) adapters. A local observation is not a live provider balance.

## Local integrations

- **OBS:** Under **偏好与工具**, select **复制 OBS 透明源** and paste it into a browser source. The URL contains a private credential. Test privacy mode off-air. Do not share the URL or scene file.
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

## Report a problem safely

A [public issue](https://github.com/Arongjun/VibePaw/issues/new/choose) only needs the app version, OS, shortest steps, expected and actual results. For display issues, include monitor count, scaling, bar position and full-screen state. Leave out full desktop captures, account details, conversations, credentials, OBS URLs, config folders and raw logs. Public issues show your GitHub account.

Example: “Windows 11 x64, two displays at 150% and 100%, taskbar at the bottom. After exiting full screen on the main display, trails return but short left-clicks no longer drop candy. Relaunching fixes it.”

For a vulnerability or credential leak, [report privately](../SECURITY.md#reporting-a-vulnerability). Do not include active credentials.

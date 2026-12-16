<p align="center"><a href="README.md">简体中文</a> · <b>English</b></p>

<p align="center">
  <a href="https://github.com/Arongjun/VibePaw/releases/latest"><img src="https://img.shields.io/github/v/release/Arongjun/VibePaw?style=flat-square&amp;color=2563eb&amp;label=Release" alt="Release" /></a>
  <a href="https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml"><img src="https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-0ea5e9?style=flat-square" alt="License" /></a>
  <a href="https://github.com/Arongjun/VibePaw/releases/latest"><img src="https://img.shields.io/badge/Platform-macOS_%7C_Windows-334155?style=flat-square" alt="Platform" /></a>
  <a href="https://github.com/Arongjun/VibePaw/stargazers"><img src="https://img.shields.io/github/stars/Arongjun/VibePaw?style=flat-square&amp;color=f59e0b" alt="Stars" /></a>
  <a href="https://linux.do"><img src="https://img.shields.io/badge/LINUX-DO-e5a00d?style=flat-square&amp;labelColor=27272a" alt="LINUX DO" /></a>
</p>

<p align="center">
  <a href="https://vibepaw.app/?lang=en#stage-wrap"><img src="assets/readme/cover-en.webp" width="100%" alt="VibePaw: 3D pets that type with you. Santa Naiwa glances at a candy cane cursor, a sack of presents on his shoulder. For Windows and macOS." /></a>
</p>

<p align="center">
  <a href="https://vibepaw.app/?lang=en#stage-wrap"><b>Try online</b></a> · <a href="#download"><b>Download</b></a> · <a href="https://vibepaw.app/workshop">Workshop</a> · <a href="https://github.com/Arongjun/VibePaw/releases/latest">Releases</a> · <a href="#-support-vibepaw">Support</a>
</p>

<p align="center">
  <a href="#-highlights">Feature gallery</a> · <a href="#if-your-system-blocks-installation">Setup help</a> · <a href="#-privacy--architecture">Privacy</a> · <a href="#-star-history">Star History</a>
</p>

**VibePaw** is an open-source desktop pet. It taps along as you type, follows your pointer with its eyes and lets you know when Codex or Claude Code finishes a task.

Try typing on the [web stage](https://vibepaw.app/?lang=en#stage-wrap), then pat your pet on the head. The demo only reacts inside the page. Install the desktop app to follow input across apps, change your system cursors and let snow collect on your windows.

## 🌟 Highlights

<p align="center">
  <a href="#-visual-showcase"><img src="assets/readme/overview-pet.webp" width="140" alt="01 Desktop pets: Lulu with keyboard and mouse" /></a>
  <a href="#try-a-cursor-theme"><img src="assets/readme/overview-cursor.webp" width="140" alt="02 Cursors: Kitty with a star wand pointer" /></a>
  <a href="#keep-an-eye-on-work"><img src="assets/readme/overview-report.webp" width="140" alt="03 Work: example daily activity report" /></a>
  <a href="#christmas-on-the-desktop"><img src="assets/readme/overview-snow.webp" width="140" alt="04 Winter: reindeer sleigh and night mail houses" /></a>
  <br />
  <sub>01 Pets · 02 Cursors · 03 AI &amp; reports · 04 Winter</sub>
</p>

The desktop app is free and open source, with no VibePaw subscription required.

## New here? Try this first

- **Play without installing.** On the web stage, click **Type** to see Lulu tap along. Switch to Santa Naiwa, pat his head or try the [candy cane pointer](https://vibepaw.app/?lang=en#cursor-lab).
- **Start with the pet.** After installing, right-click your pet or left-click the Windows tray icon. Lulu is the default; change pets at the top of the menu. Open **试一下**, move the mouse and type a letter in a blank document to check input. Use **键盘** to show the keyboard.
- **Turn on just what you want.** Choose which of the pet, cursor effects, AI alerts and snowfall to use. You do not need a VibePaw account.

## Download

| Platform | Installer | Hash |
| :--- | :--- | :--- |
| Windows 10 / 11, x64 | [Setup .exe](https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/windows_x64.sha256) |
| Mac, Apple silicon | [ARM64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_arm64.sha256) |
| Mac, Intel | [x64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_intel.sha256) |

The installers come from the project mirror; checksums come from GitHub. You can also use the [download picker](https://vibepaw.app/?lang=en#downloads) or get the installer under **Assets** on [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest). No source build required.

Not sure which Mac? Choose **Apple menu → About This Mac**.

### Homebrew on macOS

Already use Homebrew? Install VibePaw from the project's [official tap](https://github.com/Arongjun/homebrew-tap) on Apple silicon or Intel:

```sh
brew install --cask arongjun/tap/vibepaw
```

Homebrew checks the installer’s SHA-256, and the cask clears only VibePaw’s quarantine marker after verifying the app. No separate `xattr` command is needed. If you installed from a DMG already, you don't have to reinstall.

### First launch

- **Windows:** Run the installer and review the system prompt. After launch, left-click the tray icon to open the controls.
- **Mac:** Open the disk image and drag VibePaw to Applications before launching. To sync with typing across apps, follow the Input Monitoring guide. Mac builds are currently ad hoc signed, not notarized by Apple. This is separate from in-app update signatures.

[Setup and troubleshooting](guides/usage.en.md) · [Verify an installer](guides/usage.en.md#verify-your-installer) · [Restore input after an update](guides/usage.en.md#input-and-permissions)

### 📦 Download & Guides

**Want help from Doubao or WorkBuddy?** Copy: `Help me install VibePaw (Arongjun/VibePaw).` [Assistant reference](llms.txt)

### If your system blocks installation

First check that the installer comes from [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest) and [verify the SHA-256](guides/usage.en.md#verify-your-installer) for that release and architecture. If the hash differs, don't run the file; download it again.

- **Windows protected your PC:** If SmartScreen only says the app is unrecognized, and you've verified the file and trust the source, choose **More info → Run anyway**. If the browser blocked the download, try the official GitHub release instead. If the warning identifies malware, an administrator blocks it, or no **Run anyway** option is shown, don't turn off protection. [Microsoft guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)
- **Mac says the app is damaged and can't be opened:** If the DMG you already downloaded matches the official SHA-256 for the same release and architecture, **there's no need to download it again**. Keep that DMG and follow the repair below for the copy in Applications. Re-download only if the file is incomplete, the hash differs, or you have the wrong installer.
- **Mac only says the developer can't be verified or Apple can't check for malware:** If you've verified the file and trust the source, use **System Settings → Privacy & Security → Open Anyway** and confirm. This option is for that warning, not for an app reported as damaged. [Apple guidance](https://support.apple.com/en-us/102445)

#### If Mac still reports “damaged”: VibePaw-specific repair

If you verified the DMG against the SHA-256 from the same [GitHub release](https://github.com/Arongjun/VibePaw/releases/latest) and copied VibePaw into Applications, run this once in Terminal. **No need to download the DMG again.**

```sh
xattr -d com.apple.quarantine /Applications/VibePaw.app && open /Applications/VibePaw.app
```

This clears only VibePaw’s quarantine attribute and opens the app. If Terminal reports that the attribute is already missing, try opening VibePaw from Applications. If it still fails, or macOS identifies malware, stop and [report the exact warning](https://github.com/Arongjun/VibePaw/issues/new/choose).

<details>
<summary><b>Prefer the official Mac installer?</b></summary>

Save the [installer](https://vibepaw.app/install.sh) ([source](docs/install.sh)) as `install.sh` in Downloads. Run `sh ~/Downloads/install.sh --dry-run` to see the plan, then `sh ~/Downloads/install.sh` to install. It detects your chip, verifies the official installer and app, and opens VibePaw.

</details>

## ✨ Visual Showcase

### Pets, keyboards and mice

<p align="center">
  <a href="assets/readme/desktop-keyboard.webp"><img src="assets/readme/desktop-keyboard.webp" width="820" loading="lazy" alt="Lulu, Rilakkuma and Kitty with matching keyboards and mice" /></a><br />
  <sub>Three of the seven built-in pets with their desk sets. They tap as you type, rest their chin when AI is thinking and purr at 24.5 Hz with more audible higher tones when patted.</sub>
</p>

### Try a cursor theme

1. **Apply a theme.** Open **指针美化**. Preview seven themes with 17 states each, including text selection, busy and resize. Adjust the pointer size from 32 to 112 px. Select **一键应用指针** to apply or **恢复原有指针** to restore.
2. **Turn on click effects.** In the same panel enable **桌面拖尾**, then **点击联动**. Briefly left-click in a normal window. Candy falls from Naiwa’s cane, while Lulu splashes orange juice. Dragging or holding does not trigger a burst. Applying a cursor theme alone does not enable these effects.

<p align="center">
  <a href="assets/readme/cursor-states.webp"><picture><source media="(max-width: 520px)" srcset="assets/readme/cursor-states-mobile.webp" /><img src="assets/readme/cursor-states.webp" width="820" loading="lazy" alt="Native cursor samples from Lulu, Santa Naiwa, Dimo, Usagi, Kitty, Rilakkuma and Kuro" /></picture></a><br />
  <sub>One sample state from each of the seven themes. Click effects are a separate setting.</sub>
</p>

The [web cursor lab](https://vibepaw.app/?lang=en#cursor-lab) only changes the preview area.

[Offline cursor lab](https://raw.githubusercontent.com/Arongjun/VibePaw/main/tools/cursor-lab/index.html) (save as `index.html` and open in your browser) · [Lab notes](tools/cursor-lab/README.md). This standalone reference is for comparison. In-page trails, clicks and drag feedback are distinct from native cursor loops.

### Make your own pet

Start from one of 16 [Workshop](https://vibepaw.app/workshop) presets and swap colors, accessories or outfits. Copy the finished pet’s share link or a `VP-XXXXXX` adoption code from the [Plaza](https://vibepaw.app/plaza). Paste it into **偏好与工具 → 导入自创宠** and confirm.

<p align="center">
  <a href="assets/readme/workshop.webp"><img src="assets/readme/workshop.webp" width="660" loading="lazy" alt="Workshop with a 3D Shiba preview, starter templates and share controls" /></a><br />
  <sub>Workshop preview: check your pet on the left, pick a preset on the right and copy the import link.</sub>
</p>

You can also export a `.vibepaw-pet.json` file from the Workshop, drag it into the pet window and confirm the import. Preview before saving. Publishing to the Plaza requires a separate confirmation.

## Keep an eye on work

- **AI alerts:** Turn on **AI 陪伴** and expand the heading to pick tools under **监控子项**. The two-line panel uses your pet’s colors. For completion bubbles only, choose **暖心鼓励 → 仅 AI 完工**.
- **Daily stats:** **今日战况** shows keystrokes, not words, and any locally available token usage. **AI 额度** shows quota and reset information when available.
- **Make room:** Choose **贴边** to tuck the pet at the edge; toggle it again to bring the pet back. If clicks pass through the pet, turn off **点击穿透** from the menu bar or tray.

<p align="center">
  <a href="assets/readme/ai-companion-hud.webp"><img src="assets/readme/ai-companion-hud.webp" width="660" loading="lazy" alt="Lulu beneath a two-line Orca status panel and completion bubble, using sample data" /></a><br />
  <sub>AI companion example: Orca status above and a completion bubble below. Progress and usage values are for demonstration.</sub>
</p>

Status depends on what [supported tools](src/ai-tools.js) save locally. Some tools do not expose progress or quota. VibePaw does not poll providers for your balance.

### Save a snapshot or take a break

- **Share a report:** Type a few test keys, then choose **今日战报**. Preview the 960 × 600 image before saving or sharing it. **今日战况** is a live card, not an automatic post.
- **Set a break reminder:** In **暖心鼓励**, toggle the water and stretch reminder separately. It waits for a pause after about 50 minutes of continuous focus.

<p align="center">
  <a href="assets/readme/daily-report.webp"><img src="assets/readme/daily-report.webp" width="514" loading="lazy" alt="Example daily report with a pet, keystrokes and token usage" /></a><br />
  <sub>Export preview for the daily report. Numbers illustrate the layout, not a live account’s usage.</sub>
</p>

## Christmas on the desktop

<img src="assets/readme/winter.webp" width="100%" alt="A montage of in-app winter art: the snowplow, gingerbread and snowman show, reindeer sleigh and night mail houses." />

<sub>Left to right: the plow, bottom-bar performers, a sleigh delivery and the night mail houses. This illustration combines project assets; the events do not necessarily run together.</sub>

Right-click the pet, turn on **冬日飘雪** and click the heading. Leave a window unmaximized. Once snow builds up, narrow the window and watch where the snow falls.

- **Roll a snowball.** Hold the left button and drag through visible snow above the bottom Dock or taskbar. No extra mode required. The click may also select items underneath. For a side or hidden bar, try the green practice lane in **玩雪 → 雪球工坊**.
- **Deliver the night mail.** Choose **玩雪 → 圣诞夜邮 → 出发 · 24 秒**. Leave room on a window ledge for a parcel to turn into a house, then shake the window to light it up. **召唤雪橇** calls a regular sleigh instead.
- **Watch a show.** Leave space at the bottom and choose **玩雪 → 看小剧场**, then move your pointer away. To clear snow, use **设置 → 铲雪车与雪橇 → 出动铲雪车**.

By default, full-screen apps pause snow on that display. Snow resumes in the same session, but piles are not saved on quit. **设置 → 外接屏飘雪** optionally adds silent, click-through snowfall on one extended display. Games and manual events stay on the main snow scene.

## 🔒 Privacy & Architecture

Input reactions run locally. VibePaw does not upload keystrokes or pet designs by default. **Use 隐私 to hide key labels before sharing your screen.** Automatic shielding depends on the system recognizing a password field and may not work in every app.

<p align="center">
  <a href="assets/readme/privacy-shield.webp"><img src="assets/readme/privacy-shield.webp" width="660" loading="lazy" alt="Lulu and Rilakkuma cover their eyes in a supported password-field example" /></a><br />
  <sub>Privacy example: key feedback pauses when secure input is recognized. Not every input field can be detected.</sub>
</p>

Update checks and Plaza actions use the network. Once you acknowledge the first-run notice, the anonymous counter sends a random per-launch session ID and pet type if enabled. Turn it off in **偏好与工具 → 匿名陪伴计数**. [Security details and private reporting](SECURITY.md)

- **Convenience:** Under **偏好与工具**, opt in to silent launch at login (macOS LaunchAgent or Windows Run). The bottom of the control panel lets you check for updates. In-app signature verification is separate from the OS trust check for a downloaded installer.
- **Data sources:** For example, Orca session files, Codex usage and WorkBuddy credit snapshots. Local observations are not provider balances. See the [source and capability matrix](guides/usage.en.md#local-ai-data-sources).

<details>
<summary><b>OBS, MCP and local API setup</b></summary>

**OBS:** Choose **偏好与工具 → 复制 OBS 透明源** and paste the URL into an OBS browser source. It contains a private credential; keep it out of footage and screenshots.

**Local MCP (Stdio):** Use this configuration with a trusted client. macOS example:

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

On Windows, replace `command` with your installed path (for example, `C:\Program Files\VibePaw\VibePaw.exe`). Double each backslash in JSON. This channel exposes [14 local tools](guides/integrations.en.md#tools-and-compatibility).

**Local creator API (HTTP / MCP):** Turn on **偏好与工具 → 本机 Agent 捏宠接口** only when needed. It's off by default and offers seven pet-creation tools. Your client can find the local address in the keyless `agent-discovery.json` file. Do not share credentials or expose the API on the internet. [REST and MCP setup](SKILL.md#path-a-local-hot-load-curl-rest-v1-or-streamable-http-mcp).

</details>

[Permissions, local connections and OBS](guides/usage.en.md#local-integrations)

## ☕ Support VibePaw

If you enjoy VibePaw, leave a [Star](https://github.com/Arongjun/VibePaw/stargazers) or scan with WeChat to buy the author a coffee or Lulu a tangerine. Sponsoring is optional. Tap the image to enlarge the code.

<p align="center"><a href="assets/sponsor-wechat-en.png"><img src="assets/sponsor-wechat-en.png" width="680" alt="Original WeChat sponsor QR code for the VibePaw author" /></a></p>

## ⭐ Star History

<div align="center">
<a href="https://www.star-history.com/#Arongjun/VibePaw&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Arongjun/VibePaw&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Arongjun/VibePaw&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Arongjun/VibePaw&type=Date" width="640" />
  </picture>
</a>
</div>

[View the full Star History chart](https://www.star-history.com/#Arongjun/VibePaw&Date)

---

[Troubleshooting](guides/usage.en.md) · [Report a bug](https://github.com/Arongjun/VibePaw/issues/new/choose) · [Discussions](https://github.com/Arongjun/VibePaw/discussions) · [Changelog](CHANGELOG.md) · [Support the author](#-support-vibepaw) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md)

Code: [GPL-3.0-only](LICENSE). Snow physics and holiday effects adapted from [SnowTale](https://github.com/zeyu-snowtale/SnowTale) (MIT), Copyright (c) 2026 Shi Yike, Copyright (c) 2026 SnowTale Contributors. Visual inspiration: [yike-shi/WINTER_IS_COMING](https://github.com/yike-shi/WINTER_IS_COMING). See [third-party notices](THIRD_PARTY_NOTICES.md).

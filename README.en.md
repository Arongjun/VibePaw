<p align="center"><a href="README.md">简体中文</a> · <b>English</b></p>

<a href="https://vibepaw.app/?lang=en#stage-wrap"><img src="assets/readme/cover-en.webp" width="100%" alt="VibePaw: 3D pets that type with you. Santa Naiwa glances at a candy cane cursor, a sack of presents on his shoulder. For Windows and macOS." /></a>

<p align="center">
  <a href="https://vibepaw.app/?lang=en#stage-wrap"><b>Try online</b></a> · <a href="#download"><b>Download</b></a> · <a href="https://vibepaw.app/workshop">Workshop</a> · <a href="https://github.com/Arongjun/VibePaw/releases/latest">Releases</a>
</p>

**VibePaw** is an open-source desktop pet. It taps along as you type, follows your pointer with its eyes and lets you know when Codex or Claude Code finishes a task.

Try typing on the [web stage](https://vibepaw.app/?lang=en#stage-wrap), then pat your pet on the head. The demo only reacts inside the page. Install the desktop app to follow input across apps, change your system cursors and let snow collect on your windows.

## Download

| Platform | Installer | Hash |
| :--- | :--- | :--- |
| Windows 10 / 11, x64 | [Setup .exe](https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/windows_x64.sha256) |
| Mac, Apple silicon | [ARM64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_arm64.sha256) |
| Mac, Intel | [x64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_intel.sha256) |

The download links use the project mirror. Checksums come from GitHub. Not sure which Mac? Choose **Apple menu → About This Mac**. You can also use the [download picker](https://vibepaw.app/?lang=en#downloads) or get the installer under **Assets** on [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest). No source build required.

- **Windows:** Run the installer and review the system prompt. After launch, left-click the tray icon to open the controls.
- **Mac:** Open the disk image and drag VibePaw to Applications before launching. To sync with typing across apps, follow the Input Monitoring guide. Mac builds are currently ad hoc signed, not notarized by Apple. This is separate from in-app update signatures.

Blocked at launch, checking a file or fixing input after an update? See [setup and troubleshooting](guides/usage.en.md). **Do not run a file if the checksum differs.**

## Pick a pet and try its cursors

<a href="https://vibepaw.app/?lang=en#cursor-lab"><img src="assets/readme/pets-cursors.webp" width="100%" alt="Rendered with the project: Capybara Lulu, Santa Naiwa, Dimo, Usagi, Kitty, Rilakkuma and Kuro, each with a sample cursor state." /></a>

1. **Check input.** Right-click the pet and choose **试一下**. Move your mouse and type a letter in a blank document. Lulu is the default. Choose another pet at the top of the menu.
2. **Change pointers.** Open **指针美化**. Preview seven themes with 17 states each, including text selection, busy and resize. Select **一键应用指针** to apply or **恢复原有指针** to restore.
3. **Make it pop.** In the same panel enable **桌面拖尾**, then **点击联动**. Briefly left-click in a normal window. Candy falls from Naiwa’s cane, while Lulu splashes orange juice. Dragging or holding does not trigger a burst. Applying a cursor theme alone does not enable these effects.

The [web cursor lab](https://vibepaw.app/?lang=en#cursor-lab) only changes the preview area. Want a custom pet? Copy a share link from the [3D Workshop](https://vibepaw.app/workshop) or a `VP-XXXXXX` adoption code from the [Plaza](https://vibepaw.app/plaza). Paste it into **偏好与工具 → 导入自创宠** and confirm.

## Keep an eye on work

- **AI alerts:** Turn on **AI 陪伴** and expand the heading to pick tools under **监控子项**. For completion bubbles only, choose **暖心鼓励 → 仅 AI 完工**.
- **Daily stats:** **今日战况** shows keystrokes, not words, and any locally available token usage. **AI 额度** shows quota and reset information when available.
- **Make room:** Choose **贴边** to move the pet to the edge. If clicks pass through the pet, turn off **点击穿透** from the menu bar or tray.

Status depends on what [supported tools](src/ai-tools.js) save locally. Some tools do not expose progress or quota. VibePaw does not poll providers for your balance.

## Christmas on the desktop

<img src="assets/readme/winter.webp" width="100%" alt="A montage of in-app winter art: the snowplow, gingerbread and snowman show, reindeer sleigh and night mail houses." />

Right-click the pet, turn on **冬日飘雪** and click the heading. Leave a window unmaximized. Once snow builds up, narrow the window and watch where the snow falls.

- **Roll a snowball.** Hold the left button and drag through visible snow above the bottom Dock or taskbar. No extra mode required. The click may also select items underneath. For a side or hidden bar, try the green practice lane in **玩雪 → 雪球工坊**.
- **Deliver the night mail.** Choose **玩雪 → 圣诞夜邮 → 出发 · 24 秒**. Leave room on a window ledge for a parcel to turn into a house, then shake the window to light it up. **召唤雪橇** calls a regular sleigh instead.
- **Watch a show.** Leave space at the bottom and choose **玩雪 → 看小剧场**, then move your pointer away. To clear snow, use **设置 → 铲雪车与雪橇 → 出动铲雪车**.

By default, full-screen apps pause snow on that display. Snow resumes in the same session, but piles are not saved on quit. **设置 → 外接屏飘雪** optionally adds silent, click-through snowfall on one extended display. Games and manual events stay on the main snow scene.

## Privacy and network use

Input reactions run locally. VibePaw does not upload keystrokes or pet designs by default. **Use 隐私 to hide key labels before sharing your screen.** Automatic shielding depends on the system recognizing a password field and may not work in every app.

Update checks and Plaza actions use the network. Once you acknowledge the first-run notice, the anonymous counter sends a random per-launch session ID and pet type if enabled. Turn it off in **偏好与工具 → 匿名陪伴计数**. [Security details and private reporting](SECURITY.md)

<details>
<summary><b>Streaming, development and local integrations</b></summary>

- **OBS:** In **偏好与工具**, choose **复制 OBS 透明源** and paste it into a browser source. The URL contains a private credential. Keep it out of screenshots.
- **Pet creation:** The local Agent HTTP API is off by default and limited to seven creation tools. See [SKILL.md](SKILL.md) for previews and saves. Trusted local developers can use 14 tools via `vibepaw --mcp`. See [access and permissions](guides/usage.en.md#local-integrations).
- **Build:** Use Node.js 22, stable Rust and the platform build tools. Run `npm ci` and `npm run dev` after cloning. Run `npm run demo:sync` for shared files and `npm test` before submitting. See [contributing](CONTRIBUTING.md) and [CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml).

</details>

[Troubleshooting](guides/usage.en.md) · [Report a bug](https://github.com/Arongjun/VibePaw/issues/new/choose) · [Discussions](https://github.com/Arongjun/VibePaw/discussions) · [Changelog](CHANGELOG.md) · [Support the author](assets/sponsor-wechat-en.png) · [Code of conduct](CODE_OF_CONDUCT.md)

Code: [GPL-3.0-only](LICENSE). Snow physics and holiday effects adapted from [SnowTale](https://github.com/zeyu-snowtale/SnowTale) (MIT), Copyright (c) 2026 Shi Yike, Copyright (c) 2026 SnowTale Contributors. Visual inspiration: [yike-shi/WINTER_IS_COMING](https://github.com/yike-shi/WINTER_IS_COMING). See [third-party notices](THIRD_PARTY_NOTICES.md).

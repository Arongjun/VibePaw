<p align="center"><b>简体中文</b> · <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/Arongjun/VibePaw/releases/latest"><img src="https://img.shields.io/github/v/release/Arongjun/VibePaw?style=flat-square&amp;color=2563eb&amp;label=Release" alt="Release" /></a>
  <a href="https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml"><img src="https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Arongjun/VibePaw/releases/latest"><img src="https://img.shields.io/badge/Platform-macOS_%7C_Windows-334155?style=flat-square" alt="Platform" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-0ea5e9?style=flat-square" alt="License" /></a>
  <a href="https://github.com/Arongjun/VibePaw/stargazers"><img src="https://img.shields.io/github/stars/Arongjun/VibePaw?style=flat-square&amp;color=f59e0b" alt="Stars" /></a>
  <a href="https://linux.do"><img src="https://img.shields.io/badge/LINUX-DO-e5a00d?style=flat-square&amp;labelColor=27272a" alt="LINUX DO" /></a>
</p>

<p align="center">
  <a href="https://vibepaw.app/#stage-wrap"><img src="assets/readme/cover-zh.webp" width="100%" alt="VibePaw：会跟你一起敲键盘的 3D 桌宠。圣诞奶蛙背着礼物袋，瞟向糖果拐杖指针。支持 Windows 和 macOS。" /></a>
</p>

<p align="center">
  <a href="https://vibepaw.app/#stage-wrap"><b>在线试玩</b></a> · <a href="#下载安装"><b>下载</b></a> · <a href="https://vibepaw.app/workshop">捏宠工坊</a> · <a href="https://github.com/Arongjun/VibePaw/releases/latest">发行说明</a> · <a href="#-请我喝杯咖啡">赞赏</a>
</p>

<p align="center">
  <b>快速导航</b><br />
  <a href="#-核心亮点">功能亮点</a> · <a href="#-视觉画廊">桌宠与指针</a> · <a href="#工作时让它帮你看进度">AI 与战报</a> · <a href="#圣诞奶蛙的桌面">冬日飘雪</a><br />
  <a href="#-下载与进阶">安装与进阶</a> · <a href="#-隐私与架构">隐私与架构</a> · <a href="#-star-history">Star 趋势</a>
</p>

**VibePaw** 是一款开源桌宠。你打字，它也敲键盘；你挪动鼠标，它的视线跟着走。等 Codex 或 Claude Code 跑任务时，让它在桌角盯着进度，做完再叫你。

先在[网页舞台](https://vibepaw.app/#stage-wrap)试试「打字」，再点一下它的头。网页只在页面内互动。要让它跟着别的应用里的输入做动作、换系统指针，或在窗沿积雪，请装桌面版。

## 第一次用？一分钟就能试明白

- **先玩，不用安装。** 在官网点「打字」，看噜噜跟着敲键，再换圣诞奶蛙，点点头或者试试[糖果拐杖指针](https://vibepaw.app/#cursor-lab)。
- **装好从桌宠开始。** 在桌面右键点它（Windows 也可左键点托盘）。新装默认是水豚噜噜，点菜单顶部可换角色。选「试一下」，移动鼠标，在空白文档敲个字母；打开「键盘」可显示键帽。
- **喜欢哪样就开哪样。** 想让 Codex 做完来叫你，开「AI 陪伴」；想换指针，点「指针美化」；想给窗沿堆雪，打开「冬日飘雪」。不用全开，也不需要注册 VibePaw 账号。

## 下载安装

| 电脑 | 最新版直连 | 校验值 |
| :--- | :--- | :--- |
| Windows 10 / 11，x64 | [安装包 .exe](https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/windows_x64.sha256) |
| Mac · Apple 芯片 | [下载 ARM64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_arm64.sha256) |
| Mac · Intel | [下载 x64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_intel.sha256) |

安装包来自项目镜像，校验值来自 GitHub。也可用[官网选包](https://vibepaw.app/#downloads)，或在 [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest) 的 **Assets** 下载同版安装包，不用下源码。

不确定 Mac 的芯片型号？在 **苹果菜单 → 关于本机** 查看。

### macOS：用 Homebrew 安装

已经装了 Homebrew？Apple 芯片和 Intel Mac 都可以从 [VibePaw 自有 Tap](https://github.com/Arongjun/homebrew-tap) 一键安装：

```sh
brew install --cask arongjun/tap/vibepaw
```

Homebrew 会核对安装包的 SHA-256。配方验证应用后，只解除 VibePaw 自己的隔离标记，不用再手动输入 `xattr`。已经用 DMG 装好的用户不用重装。

### 装好后怎么开始

- **Windows**：运行安装程序，确认系统安装提示。启动后，左键点托盘图标打开控制中心。
- **Mac**：打开磁盘映像，将 VibePaw 拖到「应用程序」后再启动。想让它跟着全局输入打字，按引导给 VibePaw 开启「输入监控」。当前 Mac 版本为临时签名，未经 Apple 公证；这与应用内更新包的签名是两回事。

更新后不跟手或想先核对安装包？看[安装与排障](guides/usage.md)。**校验值不一致时不要运行。**

### 📦 下载与进阶

<p align="center">
  <a href="https://vibepaw.app/#downloads"><img src="assets/download-macos-zh.svg" height="46" alt="下载 macOS 版 (Apple 芯片 &amp; Intel · .dmg)" /></a>
  <a href="https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe"><img src="assets/download-windows-zh.svg" height="46" alt="下载 Windows 版 (Windows 10/11 x64 · .exe)" /></a>
  <a href="https://vibepaw.app/#stage-wrap"><img src="assets/download-web-zh.svg" height="46" alt="浏览器在线试玩 (3D 桌宠 &amp; 创意工坊 · 免安装)" /></a>
</p>

**想让豆包或 WorkBuddy 帮忙？** 复制这句：`帮我安装 VibePaw（Arongjun/VibePaw）。` [助手参考](llms.txt)

### 安装时被系统拦住怎么办？

先确认安装包来自 [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest)，并[核对同版本、同芯片的 SHA-256](guides/usage.md#核对安装包)。校验不一致就别运行，重新下载。

- **Windows 显示「Windows 已保护你的电脑」**：如果只是 SmartScreen 的「无法识别的应用」提示，且你已核对文件并信任来源，可以点 **更多信息 → 仍要运行**。如果浏览器拦了下载，先去 GitHub 发布页重新下载。若明确报病毒、出现管理员限制，或没有「仍要运行」，不要关闭防护强行安装。[微软说明](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)
- **Mac 显示「已损坏，无法打开」**：手头的 DMG 如果和 GitHub 同版本、同芯片的 SHA-256 一致，**不用重新下载**。保留这份 DMG，直接按下方步骤修复「应用程序」里的 VibePaw。只有下载不完整、校验值不一致或下错版本时才需要重下。
- **Mac 只是提示「无法验证开发者」或「Apple 无法检查是否包含恶意软件」**：确认来源和文件都没问题后，打开 **系统设置 → 隐私与安全性 → 仍要打开**，按提示确认。这和「已损坏」不是同一种提示。[Apple 说明](https://support.apple.com/zh-cn/102445)

#### Mac 仍提示「已损坏」：VibePaw 专用修复

如果原 DMG 已和 [GitHub 同版本的 SHA-256](https://github.com/Arongjun/VibePaw/releases/latest) 核对一致，并且已把 VibePaw 拖入「应用程序」，在 Mac 终端执行下面这一行即可。**不用重新下载。**

```sh
xattr -d com.apple.quarantine /Applications/VibePaw.app && open /Applications/VibePaw.app
```

这条命令只解除 VibePaw 的隔离标记，然后打开它。若终端提示该标记不存在，可直接从「应用程序」打开；仍打不开或系统明确报恶意软件时，不要强行运行，请[反馈原报错](https://github.com/Arongjun/VibePaw/issues/new/choose)。

<details>
<summary><b>想用官方 Mac 安装脚本？</b></summary>

将[官方安装脚本](https://vibepaw.app/install.sh)（[查看源码](docs/install.sh)）存为「下载」里的 `install.sh`，执行 `sh ~/Downloads/install.sh --dry-run` 可先看计划。确认后执行 `sh ~/Downloads/install.sh`，脚本会识别芯片、核对安装包和应用，再安装启动。

</details>

## 🌟 核心亮点

- **桌宠陪伴**：内置 7 款 3D 桌宠，打字时会敲键盘。AI 工作中可以托腮思考，摸头可触发轻柔呼噜；呼噜含 24.5Hz 低频和较易听到的泛音。
- **光标与创作**：7 套原生动态主题，每套 17 态，支持 32–112px 调整。在 [3D 创意工坊](https://vibepaw.app/workshop)里从 16 个模板选起，给自己的桌宠换帽子、面饰、穿搭和配色。
- **工作面板**：AI 进度用随角色配色的双行 HUD；可看「今日战况」，导出 960×600 的「今日战报」，或开启连续专注约 50 分钟后的喝水休息提示。桌面版免费，无需为这些功能另买订阅。

## ✨ 视觉画廊

<a href="https://vibepaw.app/#cursor-lab"><img src="assets/readme/pets-cursors.webp" width="100%" alt="项目渲染实图：水豚噜噜、圣诞奶蛙、迪莫、乌萨奇、Kitty、轻松熊、小黑，以及各自的一种指针状态。" /></a>

### 换一套指针

1. **应用主题。** 打开「指针美化」，预览 7 套主题。每套有 17 种状态，包括文本选择、忙碌和调整大小。确认后点「一键应用指针」，需要还原时点「恢复原有指针」。
2. **打开点击反馈。** 同一页先开「桌面拖尾」，再开「点击联动」。在普通窗口内短按左键，奶蛙的杖尖会掉糖果，噜噜会溅出橘汁。拖动和长按不触发。只换系统指针不会自动打开特效。

[在网页试指针](https://vibepaw.app/#cursor-lab)只影响体验区。

<details>
<summary><b>展开原有画廊：桌宠、光标、AI 状态栏、捂眼与今日战报</b></summary>

<img src="assets/showcase-pets-and-cursors.png" width="100%" loading="lazy" alt="原展示：七款桌宠、键盘和不同的动态指针状态" />

<img src="assets/showcase-companion-hud.png" width="100%" loading="lazy" alt="原展示：双行 AI 状态栏、密码框捂眼、捏宠工坊与今日战报海报" />

</details>

[下载离线光标试验台](https://raw.githubusercontent.com/Arongjun/VibePaw/main/tools/cursor-lab/index.html)（另存为 `index.html` 后在浏览器打开）· [试验台说明](tools/cursor-lab/README.md)。这是用于比较的独立版本；网页里的拖尾、点击与拖选反馈不等于系统指针本身的循环动画。

### 捏一只自己的桌宠

在 [3D 创意工坊](https://vibepaw.app/workshop)复制分享链接，或去[工坊广场](https://vibepaw.app/plaza)拿到 `VP-XXXXXX` 领养码，打开「偏好与工具 → 导入自创宠」粘贴并确认。

工坊也可导出 `.vibepaw-pet.json`，拖到桌宠窗口后确认导入。保存前可以先预览；发布到广场需单独确认。

## 工作时，让它帮你看进度

- **AI 陪伴**：打开右侧开关，点左侧标题展开「监控子项」，选择你在用的工具。只想看完工气泡，选「暖心鼓励 → 仅 AI 完工」。
- **今日战况**：看今天敲了多少次键，以及能从本机读到的 Token 用量。按键次数不是文章字数。「AI 额度」另显示可用的额度与重置信息。
- **留出空间**：点「贴边」让它躲到屏幕边，再点一次恢复。开了「穿透」后点不到宠物？从菜单栏或托盘把「点击穿透」关掉。

AI 状态来自[支持的工具](src/ai-tools.js)留在本机的文件。各工具提供的信息不同，没有记录时可能看不到进度或额度。VibePaw 不会替你向模型服务商查询余额。

### 记下今天，或者休息一下

- **导出图卡**：敲几个测试键，点「今日战报 → 一键晒图」，先预览再保存或分享。「今日战况」是实时卡片，不会自动发出去。
- **久坐提醒**：「暖心鼓励 → 久坐喝水提醒」可以单独开关。

## 圣诞奶蛙的桌面

<img src="assets/readme/winter.webp" width="100%" alt="项目雪景素材合成示意：铲雪车、姜饼人与雪人、驯鹿雪橇和夜邮小屋。" />

右键桌宠，打开「冬日飘雪」右侧开关，再点标题进面板。留一扇没有最大化的窗口，等窗沿积一点雪，再把窗口拉窄，看看雪落到哪里。

- **滚雪球**：底部程序坞或任务栏上沿有可见积雪时，按住左键沿雪拖动，不用先开工坊。系统仍可能选中下方的图标。如果底栏在侧边或自动隐藏，可改用「玩雪 → 雪球工坊」里的绿雪道。
- **收一封圣诞夜邮**：「玩雪 → 圣诞夜邮 → 出发 · 24 秒」。给窗沿留出空位，看包裹落下变成小屋，再晃一晃窗口点灯。「召唤雪橇」是另一趟普通航班。
- **看小剧场和铲雪车**：给底部留些空位，把鼠标移开，点「玩雪 → 看小剧场」。想看铲雪车清理积雪，进「设置 → 铲雪车与雪橇 → 出动铲雪车」。

默认全屏时暂停该屏雪景，返回后保留本次积雪；退出应用不会存雪堆。「设置 → 外接屏飘雪」默认关闭，可另开一块扩展屏，静音、不接管鼠标。玩雪和手动活动仍在主雪景上。

## 🔒 隐私与架构

<img src="assets/arch-flow-zh.svg" width="100%" alt="架构：本机输入与工具记录经 Rust 核心处理，再由桌宠、光标、AI 面板、MCP 与 OBS 消费。" />

桌宠在本机响应键鼠，默认不上传按键内容或自创宠蓝图。**展示屏幕前可手动打开「隐私」隐藏键名。** 自动捂眼依赖系统能否识别密码框，不能保证每个应用都能识别。

更新检查会联网；发布、领养和浏览广场也会联网。首次确认提示后，如「偏好与工具 → 匿名陪伴计数」保持开启，会发送本次启动的随机会话标识和宠物类型。可随时关闭。[安全机制与私下报告漏洞](SECURITY.md)

- **快捷工具**：「偏好与工具」里可开关「开机自启动」，按系统登录静默启动（Mac LaunchAgent / Windows Run）。控制中心底部可检查更新。应用会验证更新包签名，和系统对下载文件的信任检查不同。
- **本地数据**：例如 Orca 会话、Codex 本地用量记录与 WorkBuddy 积分快照。区分实测额度与本地观测，不把估计数当官方余额。见[数据源对照](guides/usage.md#本地-ai-数据源)。

<details>
<summary><b>直播、开发与本机工具接入</b></summary>

- **OBS**：在「偏好与工具」点「复制 OBS 透明源」，粘贴到 OBS 的浏览器源中。地址含私密凭据，不要截图分享。
- **捏宠接口**：本机 Agent HTTP 接口默认关闭，开启后只提供 7 项捏宠工具。用法、预览与保存规则见 [SKILL.md](SKILL.md)。受信任的本机开发者另可使用 `vibepaw --mcp` 的 14 项工具，见[接入与权限](guides/usage.md#本机接入)。
- **本机工具**：查看[完整的 14 项 Stdio 工具](guides/usage.md#工具清单与兼容接入)、macOS 配置示例、Windows 路径和可选的 Claude Code Hook。不要把不同接口的凭据混用。
- **源码**：使用 Node.js 22、Rust stable 和对应平台的构建工具。克隆后运行 `npm ci`、`npm run dev`。修改共享文件后执行 `npm run demo:sync`，提交前运行 `npm test`。详见[贡献指南](CONTRIBUTING.md)和 [CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)。

</details>

## ☕ 请我喝杯咖啡

喜欢 VibePaw？可以给仓库点一颗 [Star](https://github.com/Arongjun/VibePaw/stargazers)，也可以用微信扫一扫，给作者买杯咖啡或给噜噜添颗橘子。赞赏随意，不影响使用。手机上可以点图片打开大图。

<p align="center"><a href="assets/sponsor-wechat-zh.png"><img src="assets/sponsor-wechat-zh.png" width="680" alt="原版微信赞赏码，给 VibePaw 作者请杯咖啡" /></a></p>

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

[查看完整 Star History](https://www.star-history.com/#Arongjun/VibePaw&Date)

---

[排障指南](guides/usage.md) · [反馈问题](https://github.com/Arongjun/VibePaw/issues/new/choose) · [交流](https://github.com/Arongjun/VibePaw/discussions) · [更新日志](CHANGELOG.md) · [支持作者](#-请我喝杯咖啡) · [行为准则](CODE_OF_CONDUCT.md)

代码采用 [GPL-3.0-only](LICENSE)。雪景物理与节日特效改编自 [SnowTale](https://github.com/zeyu-snowtale/SnowTale)（MIT），Copyright (c) 2026 Shi Yike、Copyright (c) 2026 SnowTale Contributors。感谢 [yike-shi/WINTER_IS_COMING](https://github.com/yike-shi/WINTER_IS_COMING) 提供视觉灵感。见[第三方声明](THIRD_PARTY_NOTICES.md)。

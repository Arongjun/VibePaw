<p align="center"><b>简体中文</b> · <a href="README.en.md">English</a></p>

<a href="https://vibepaw.app/#stage-wrap"><img src="assets/readme/cover-zh.webp" width="100%" alt="VibePaw：会跟你一起敲键盘的 3D 桌宠。圣诞奶蛙背着礼物袋，瞟向糖果拐杖指针。支持 Windows 和 macOS。" /></a>

<p align="center">
  <a href="https://vibepaw.app/#stage-wrap"><b>在线试玩</b></a> · <a href="#下载安装"><b>下载</b></a> · <a href="https://vibepaw.app/workshop">捏宠工坊</a> · <a href="https://github.com/Arongjun/VibePaw/releases/latest">发行说明</a>
</p>

**VibePaw** 是一款开源桌宠。你打字，它也敲键盘；你挪动鼠标，它的视线跟着走。等 Codex 或 Claude Code 跑任务时，让它在桌角盯着进度，做完再叫你。

先在[网页舞台](https://vibepaw.app/#stage-wrap)试试「打字」，再点一下它的头。网页只在页面内互动。要让它跟着别的应用里的输入做动作、换系统指针，或在窗沿积雪，请装桌面版。

## 下载安装

| 电脑 | 最新版直连 | 校验值 |
| :--- | :--- | :--- |
| Windows 10 / 11，x64 | [安装包 .exe](https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/windows_x64.sha256) |
| Mac · Apple 芯片 | [下载 ARM64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_arm64.sha256) |
| Mac · Intel | [下载 x64 .dmg](https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg) | [SHA-256](https://github.com/Arongjun/VibePaw/releases/latest/download/mac_intel.sha256) |

安装包来自项目镜像，校验值来自 GitHub。不确定芯片型号？打开 Mac 的 **苹果菜单 → 关于本机**。也可用[官网选包](https://vibepaw.app/#downloads)，或在 [GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest) 的 **Assets** 下载同版安装包，不用下源码。

- **Windows**：运行安装程序，确认系统安装提示。启动后，左键点托盘图标打开控制中心。
- **Mac**：打开磁盘映像，将 VibePaw 拖到「应用程序」后再启动。想让它跟着全局输入打字，按引导给 VibePaw 开启「输入监控」。当前 Mac 版本为临时签名，未经 Apple 公证；这与应用内更新包的签名是两回事。

系统拦截、更新后不跟手或想先核对文件？看[安装与排障](guides/usage.md)。**校验值不一致时不要运行。**

## 选一只，再试试它的指针

<a href="https://vibepaw.app/#cursor-lab"><img src="assets/readme/pets-cursors.webp" width="100%" alt="项目渲染实图：水豚噜噜、圣诞奶蛙、迪莫、乌萨奇、Kitty、轻松熊、小黑，以及各自的一种指针状态。" /></a>

1. **试键鼠。** 右键点桌宠，选「试一下」。动动鼠标，在空白文档里敲个字母。新安装默认是水豚噜噜，点菜单顶部的角色可以换宠。
2. **换指针。** 打开「指针美化」，预览 7 套主题。每套有 17 种状态，包括文本选择、忙碌和调整大小。确认后点「一键应用指针」，需要还原时点「恢复原有指针」。
3. **点出糖果。** 同一页先开「桌面拖尾」，再开「点击联动」。在普通窗口内短按左键，奶蛙的杖尖会掉糖果，噜噜会溅出橘汁。拖动和长按不触发。只换系统指针不会自动打开特效。

[在网页试指针](https://vibepaw.app/#cursor-lab)只影响体验区。要换一只自己设计的桌宠？在 [3D 创意工坊](https://vibepaw.app/workshop)复制分享链接，或去[工坊广场](https://vibepaw.app/plaza)拿到 `VP-XXXXXX` 领养码，打开「偏好与工具 → 导入自创宠」粘贴并确认。

## 工作时，让它帮你看进度

- **AI 陪伴**：打开右侧开关，点左侧标题展开「监控子项」，选择你在用的工具。只想看完工气泡，选「暖心鼓励 → 仅 AI 完工」。
- **今日战况**：看今天敲了多少次键，以及能从本机读到的 Token 用量。按键次数不是文章字数。「AI 额度」另显示可用的额度与重置信息。
- **需要空间时**：点「贴边」让它躲到屏幕边。开了「穿透」后点不到宠物？从菜单栏或托盘把「点击穿透」关掉。

AI 状态来自[支持的工具](src/ai-tools.js)留在本机的文件。各工具提供的信息不同，没有记录时可能看不到进度或额度。VibePaw 不会替你向模型服务商查询余额。

## 圣诞奶蛙的桌面

<img src="assets/readme/winter.webp" width="100%" alt="项目雪景素材合成示意：铲雪车、姜饼人与雪人、驯鹿雪橇和夜邮小屋。" />

右键桌宠，打开「冬日飘雪」右侧开关，再点标题进面板。留一扇没有最大化的窗口，等窗沿积一点雪，再把窗口拉窄，看看雪落到哪里。

- **滚雪球**：底部程序坞或任务栏上沿有可见积雪时，按住左键沿雪拖动，不用先开工坊。系统仍可能选中下方的图标。如果底栏在侧边或自动隐藏，可改用「玩雪 → 雪球工坊」里的绿雪道。
- **收一封圣诞夜邮**：「玩雪 → 圣诞夜邮 → 出发 · 24 秒」。给窗沿留出空位，看包裹落下变成小屋，再晃一晃窗口点灯。「召唤雪橇」是另一趟普通航班。
- **看小剧场和铲雪车**：给底部留些空位，把鼠标移开，点「玩雪 → 看小剧场」。想看铲雪车清理积雪，进「设置 → 铲雪车与雪橇 → 出动铲雪车」。

默认全屏时暂停该屏雪景，返回后保留本次积雪；退出应用不会存雪堆。「设置 → 外接屏飘雪」默认关闭，可另开一块扩展屏，静音、不接管鼠标。玩雪和手动活动仍在主雪景上。

## 隐私与连接

桌宠在本机响应键鼠，默认不上传按键内容或自创宠蓝图。**展示屏幕前可手动打开「隐私」隐藏键名。** 自动捂眼依赖系统能否识别密码框，不能保证每个应用都能识别。

更新检查会联网；发布、领养和浏览广场也会联网。首次确认提示后，如「偏好与工具 → 匿名陪伴计数」保持开启，会发送本次启动的随机会话标识和宠物类型。可随时关闭。[安全机制与私下报告漏洞](SECURITY.md)

<details>
<summary><b>直播、开发与本机工具接入</b></summary>

- **OBS**：在「偏好与工具」点「复制 OBS 透明源」，粘贴到 OBS 的浏览器源中。地址含私密凭据，不要截图分享。
- **捏宠接口**：本机 Agent HTTP 接口默认关闭，开启后只提供 7 项捏宠工具。用法、预览与保存规则见 [SKILL.md](SKILL.md)。受信任的本机开发者另可使用 `vibepaw --mcp` 的 14 项工具，见[接入与权限](guides/usage.md#本机接入)。
- **源码**：使用 Node.js 22、Rust stable 和对应平台的构建工具。克隆后运行 `npm ci`、`npm run dev`。修改共享文件后执行 `npm run demo:sync`，提交前运行 `npm test`。详见[贡献指南](CONTRIBUTING.md)和 [CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)。

</details>

[排障指南](guides/usage.md) · [反馈问题](https://github.com/Arongjun/VibePaw/issues/new/choose) · [交流](https://github.com/Arongjun/VibePaw/discussions) · [更新日志](CHANGELOG.md) · [支持作者](assets/sponsor-wechat-zh.png) · [行为准则](CODE_OF_CONDUCT.md)

代码采用 [GPL-3.0-only](LICENSE)。雪景物理与节日特效改编自 [SnowTale](https://github.com/zeyu-snowtale/SnowTale)（MIT），Copyright (c) 2026 Shi Yike、Copyright (c) 2026 SnowTale Contributors。感谢 [yike-shi/WINTER_IS_COMING](https://github.com/yike-shi/WINTER_IS_COMING) 提供视觉灵感。见[第三方声明](THIRD_PARTY_NOTICES.md)。

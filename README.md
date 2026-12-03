<div align="center">

<a href="https://arongjun.github.io/VibePaw/">
  <img src="assets/logo.png" width="84" height="84" alt="VibePaw Logo" />
</a>

# VibePaw

**会敲键盘的 3D 桌面萌宠 · 配套 17 态动态鼠标指针、纯本地 AI 额度管家与每日战报**

[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?style=flat-square&color=2563eb&label=Release)](https://github.com/Arongjun/VibePaw/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Arongjun/VibePaw/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-macOS_%7C_Windows-334155?style=flat-square)](https://github.com/Arongjun/VibePaw/releases/latest)
[![License](https://img.shields.io/badge/License-GPL--3.0-0ea5e9?style=flat-square)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Arongjun/VibePaw?style=flat-square&color=f59e0b)](https://github.com/Arongjun/VibePaw/stargazers)

[**🌐 在线试玩广场**](https://arongjun.github.io/VibePaw/) · [**🎨 3D 角色创意工坊**](https://arongjun.github.io/VibePaw/workshop.html) · [**⬇️ 下载 v1.4.0**](#-下载安装与本地开发) · [**🛡️ 安全白皮书**](SECURITY.md) · [**English**](README.en.md)

<br/>

<a href="https://arongjun.github.io/VibePaw/">
  <img src="assets/hero-desktop.png" width="100%" alt="VibePaw v1.4.0 macOS 实机桌面全景 — 3D 桌面萌宠、Sonoma 明暗双卡片与 AI 进度胶囊" />
</a>

</div>

---

## ✨ 实机动态演示

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-skins.webp" width="100%" alt="6 款程序化 3D 萌宠自由切换与贴边躲猫猫" /><br/>
      <sub><b>6 款程序化 3D 萌宠 & 贴边好奇探头</b><br/>迪莫 · Hello Kitty · 乌萨奇 · 帽兜娃娃 · 雪怪 · 小黑 · 贴边自动收键盘零空打字</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-ai-privacy.webp" width="100%" alt="AI 进度气泡与头部锚定零穿模密码捂眼盾" /><br/>
      <sub><b>AI 进度气泡 & 零穿模密码捂眼盾</b><br/>AI 待确认招手提醒 / 完工欢呼 · 焦点进密码框瞬间熔断并头部锚定捂眼</sub>
    </td>
  </tr>
</table>

| 核心模块 | v1.4.0 亮点能力 |
| :--- | :--- |
| 🐾 **6+ 3D 萌宠 & 贴边** | **迪莫、Hello Kitty、乌萨奇、帽兜娃娃、雪怪、小黑** 6 款原创程序化 3D 角色 + 创意工坊无限二创，按需懒加载与低配核显自动降档；贴边收键盘自动转为好奇探头倾听。 |
| 🎀 **17 态鼠标指针美化** | 内置 **鼠标指针美化工坊（Cursor Studio）**，提供 **Hello Kitty** 与 **乌萨奇** 两套 17 种独立动态指针、三档大小可选，支持 macOS / Windows 一键应用、随时恢复默认与导出 `.ani`。 |
| 🛡️ **隐私捂眼 & 防封** | 系统焦点切入密码框瞬间触发监听熔断，全系列 3D 角色按头部姿态实时捂眼零穿模；AI 额度雷达 **100% 纯本地只读、零反代、零云端探测**。 |
| 🪟 **Sonoma 双卡片** | **AI 额度规划** + **今日 Vibe 战况**双悬浮桌面卡片，支持跟随系统明暗或手动切换浅色霜白 / 深色极光、`65%–100%` 透明度调节与贴桌置底。 |
| 🏆 **6 维战报 & 生态** | 将每日 AI Token 与击键换算为《三体》/《资治通鉴》/ 估省工作日 / 咖啡回本等 6 种视角一键晒图；内置 **7 项 MCP 工具**与零抠像 **OBS** 透明直播源。 |

---

## 💬 不会折腾？复制一句话发给你的 AI 就能上手

普通用户无需懂终端命令或 JSON 配置——把下面任意一句**复制粘贴**进你的 AI 助手，即可一键安装、自动配好 MCP 联动或定制专属 3D 桌宠：

**🫧 豆包 / 豆包电脑版（零门槛小白安装向导）**

```text
帮我查一下 GitHub 开源 3D 桌面键盘宠项目 https://github.com/Arongjun/VibePaw，根据我现在的电脑系统（Mac 苹果芯片 / Intel 或 Windows），一步步教我下载最新 v1.4.0 安装包、开启权限，并告诉我怎么切换 Hello Kitty / 乌萨奇桌宠与同款动态鼠标指针、打开桌面 AI 额度卡片和今日 Vibe 战报。
```

**🤝 WorkBuddy / Trae / Cursor / Antigravity（AI 自动下载安装 + 接入 MCP 联动）**

```text
帮我自动安装并配置开源 3D 桌面键盘宠 VibePaw（https://github.com/Arongjun/VibePaw）：1）识别我当前的系统架构，从 GitHub Releases 下载安装最新版 VibePaw；2）自动把 VibePaw 的 --mcp 服务接入当前 AI 工具的 MCP 配置；3）配置完成后调用 pet_say 让桌宠说一句“配置成功，主人今天一起 Vibe Coding 吧！”并触发庆祝动作。
```

<details>
<summary>⚡ <b>Claude Code / Codex CLI</b>（一句话接通 AI 进度气泡与完工庆祝）</summary>

```text
帮我接入本机已安装的 VibePaw MCP Server（macOS 路径 /Applications/VibePaw.app/Contents/MacOS/VibePaw --mcp，Windows 路径 C:\Program Files\VibePaw\VibePaw.exe --mcp）。以后每次开始长任务、等待我确认或跑完测试时，主动调用 VibePaw 的 set_ai_progress、pet_say 和 pet_react 让桌宠提醒我并欢呼庆祝。
```

</details>

<details>
<summary>🎨 <b>任意 AI 对话框</b>（一句话让 AI 帮你设计专属 3D 桌宠）</summary>

```text
帮我设计一只专属的 VibePaw 3D 桌面键盘宠（在线工坊：https://arongjun.github.io/VibePaw/workshop.html），我想要一只【换成你的想法，比如：戴粉色耳机的白色布偶猫 / 戴墨镜的赛博柴犬】。请给我具体的外观配色与积木搭配方案，或直接生成 .vibepaw-pet.json 文件，并告诉我怎么拖进桌面版秒变新宠物。
```

</details>

<details>
<summary>📣 <b>顺手安利给朋友</b>（小红书 / 朋友圈 / 即刻一句话安利文案）</summary>

```text
挖到一个超治愈的免费开源 3D 桌面键盘宠 VibePaw（Mac / Win 都能用）：内置 Hello Kitty、乌萨奇、迪莫等 6 只 3D 萌宠跟着敲机械键盘，还送全套 17 态动态鼠标指针一键变身！贴边自动歪头听节奏、输密码害羞捂眼，还能把每天 AI 消耗的 Token 换算成「相当于几部《资治通鉴》/ 估省几小时」贴在桌面上，免安装在线试玩 👉 https://arongjun.github.io/VibePaw/
```

</details>

---

## 🎀 Hello Kitty & 乌萨奇 3D 萌宠 · 17 态鼠标指针美化工坊

<div align="center">
  <img src="assets/showcase-cursor.png" width="100%" alt="VibePaw 鼠标指针美化工坊 Cursor Studio 与 Hello Kitty / 乌萨奇 3D 键鼠桌宠" />
</div>

- **整套同 IP 治愈桌搭**：全新加入 **Hello Kitty**（经典红蝴蝶结物理弹跳 + 草莓粉机械键盘）与 **乌萨奇 Usagi**（YAHA! 软耳物理摆动 + 奶黄蜜桃键鼠），勾选即可在应用鼠标指针时**一键同步切换同款 3D 桌宠**。
- **17 种独立动态指针状态**：覆盖普通选择、后台工作、忙碌、文本、手写、链接、双向调整等全部 **17 种系统光标态**，支持 `48px / 64px / 84px` 三档尺寸与 1:1 实时尺寸预览。
- **双平台原生生效 & 随时还原**：支持 **Windows & macOS** 一键应用动画指针、一键恢复系统默认，并支持导出包含 `install.inf` 的标准 `.ani` 动态指针包。

---

## 🪟 明暗自适应双桌面卡片 & Control Center v2

<div align="center">
  <img src="assets/showcase-cards.png" width="100%" alt="Sonoma Frost 浅色霜白与 Midnight Aurora 深色极光双桌面卡片及 6 宠 Control Center v2" />
</div>

- **Sonoma 霜白 / 深色极光自适应**：双桌面卡片与侧边控制中心均支持跟随系统明暗或手动切换，并提供 `65%–100%` 磨砂透明度与置顶 / 贴桌置底分层。
- **AI 额度防浪费智能规划**：纯本地扫描多账号剩余额度，自动置顶临期账号与 **Codex 官方重置卡** 过期提醒，支持横滑筛选、单卡折叠与手动校准。
- **零遮挡侧边控制中心 v2**：升级 `3×2` 6 宠分段切换器与 **鼠标指针美化** 快捷入口，内置双桌面卡片直达按钮、创意工坊角色热切换、缩放与贴边躲猫猫快捷键。

---

## 🏆 今日 Vibe 战报 & 6 维劳动成果换算

<div align="center">
  <img src="assets/showcase-vibe.png" width="100%" alt="今日 Vibe 战报浅色霜白（Hello Kitty）与深色极光（迪莫）双主题高清海报" />
</div>

- **6 维劳动成果一键换算**：将今日实测 AI Token 与手敲击键换算成 **《三体》/《资治通鉴》/《哈利·波特》/ 早期 Linux 内核 / 估省工作日 / 咖啡回本 / 人机杠杆** 6 种激励视角，桌面卡片与战报同步切换。
- **双主题 `960×600` 高清海报直发**：内置深色极光与浅色霜白两套高清战报模板，支持全部 6 款内置宠与自定义工坊宠，一键复制配文并自动写入剪贴板唤起 **微信 / QQ** 发送。
- **100% 本地真实战绩**：实时聚合本机 Antigravity、Claude Code、Codex、Devin 等会话 Token 与个人峰值 KPM、摸头互动数据，拒绝虚标。

---

## 🎨 零代码 3D 角色创意工坊

<div align="center">
  <a href="https://arongjun.github.io/VibePaw/workshop.html">
    <img src="assets/showcase-workshop.png" width="100%" alt="VibePaw 浏览器零代码 3D 角色创意工坊" />
  </a>
</div>

- **像捏脸 + 搭乐高一样创作 3D 萌宠**：打开 **[VibePaw 3D 创意工坊](https://arongjun.github.io/VibePaw/workshop.html)**，自由组合 **4 种体型 + 8 种耳朵头角 + 5 种眼神 + 5 种嘴型 + 6 种尾巴背翼 + 7 款头饰 + 键鼠配色**，外加最多 **16 个 3D 积木**（球体 / 方块 / 胶囊 / 圆锥 / 圆环 / 星芒）一键镜像对称。
- **短链试玩 & 一键导入桌面**：支持生成 `#pet=vp1...` 分享短链让好友免安装在线试玩；整段复制微信/QQ 推广文案，在桌面端点击 **「粘贴工坊链接导入」** 自动提取短码秒换新宠。
- **`1–3 KB` 轻量蓝图永久收藏**：导出自带开源署名与教程的 `.vibepaw-pet.json` 或炫耀海报 PNG，直接拖入桌面宠物窗口即刻收藏并同步推送至 OBS。

---

## 🛡️ 纯本地防封架构 · MCP Server & OBS 生态

```mermaid
flowchart LR
  subgraph Local["100% Pure-Local Inputs & Disk Readers"]
    Hooks["Global Key / Mouse Hook\n+ Zero-Clipping Password Guard & Tap Auto-Recovery"]
    Quotas["Local Quota & Token Scanner\n(Codex · Antigravity · Claude · Devin · WorkBuddy · Trae · Doubao)"]
    Workshop["3D Workshop Blueprints\n(.vibepaw-pet.json / vp1 Share Code)"]
  end

  Core["VibePaw Tauri v2 + Rust Core"]

  Hooks --> Core
  Quotas --> Core
  Workshop --> Core

  Core --> Pet["6+ Procedural 3D Pets (Lazy-Loaded Three.js)\nDimo · Hello Kitty · Usagi · Doll · Snow · Kuro · Custom"]
  Core --> Cursor["17-State Cursor Theme Studio\n(Hello Kitty / Usagi · macOS & Windows · .ani Export)"]
  Core --> Cards["Sonoma Light/Dark Cards & Control Center v2\nAI Quota Planner & Today's Vibe Payoff"]
  Core --> Bridge["Local HTTP, OBS & 7-Tool MCP Bridge\n(127.0.0.1:27520 / /obs / --mcp)"]
```

- **绝对纯本地 · 零反代防封号**：AI 额度雷达 **零反代、零 OAuth 重放、零任何云端探测请求**，仅只读扫描本机已落盘客户端配置与 SQLite，从根源规避风控封号风险（详见 [SECURITY.md](SECURITY.md)）。
- **按需懒加载 · 核显自适应省电**：3D 角色引擎采用动态 `import()` 按需加载，并针对低配 / 集成显卡自动调节 DPR 与抗锯齿档位，待机极低 CPU / GPU 占用。

<details>
<summary>🔌 <b>展开查看 10 秒接入 Claude Code / Cursor / Codex 的 MCP 配置与 OBS 地址</b></summary>

```json
{
  "mcpServers": {
    "vibepaw": {
      "command": "/Applications/VibePaw.app/Contents/MacOS/VibePaw",
      "args": ["--mcp"]
    }
  }
}
```

- **Windows 路径**：将 `"command"` 替换为 `C:\\Program Files\\VibePaw\\VibePaw.exe`。
- **7 项内置 MCP 工具**：`get_pet_state`、`pet_say`、`pet_react`、`set_ai_progress`、`switch_skin`（支持 `dimo / cat / snow / doll / usagi / hellokitty`）、`set_privacy_shield`、脱敏只读 `get_ai_quotas`。
- **本地 HTTP & OBS 零抠像直播源**：监听 `http://127.0.0.1:27520`（提供 `GET /api/quotas` 与透明背景源 `http://127.0.0.1:27520/obs`）。

</details>

<details>
<summary>📋 <b>展开查看 9+ AI 工具纯本地只读数据源与重置卡支持矩阵</b></summary>

| 支持工具 / 生态 | 本机只读数据源 | 额度与倒计时机制 | 安全模型 |
| :--- | :--- | :--- | :--- |
| **Codex (OpenAI)** | `~/.codex/auth.json`、`global-state.sqlite`、`sessions/` | 实测 `rate_limits` % + 5h/7d 窗 + **官方重置卡次数/过期倒计时** + 多历史号 | 100% 纯本地只读 |
| **Antigravity (Google)** | `~/.gemini/antigravity`、`app_storage.json`、PB 状态 | 主号与历史号识别 + **5h 滚动 Token 观测** + 手动校准（绝不伪造 %） | 零远程探测 · 防封保护 |
| **Claude Code** | `~/.claude/` 本地配置与会话日志 | 在线实例识别 + 今日真实 Token 统计 + 手动校准 | 100% 纯本地只读 |
| **Devin** | 本地状态与 Magpie `quotas.json` | 7 天窗口剩余 % + 余额明细 + 重置倒计时 | 100% 纯本地只读 |
| **WorkBuddy / Trae** | `~/.wb-switch`、Trae / Trae CN 本地配置 | 月度 / 加餐积分 + **临期积分过期倒计时** | 100% 纯本地只读 |
| **Cursor / Copilot / 豆包** | 本地配置 & Magpie 额度缓存 | 按需接入「本机发现」抽屉，不污染主卡片 | 100% 纯本地只读 |

</details>

---

## 📦 下载安装与本地开发

| 平台 | 最新版本（v1.4.0） | 说明 |
| :--- | :--- | :--- |
| **macOS Apple Silicon (M1–M4)** | [VibePaw_1.4.0_aarch64.dmg](https://github.com/Arongjun/VibePaw/releases/download/v1.4.0/VibePaw_1.4.0_aarch64.dmg) | 拖入 Applications，首次运行在系统设置中授予输入监控权限 |
| **macOS Intel (x64)** | [VibePaw_1.4.0_x64.dmg](https://github.com/Arongjun/VibePaw/releases/download/v1.4.0/VibePaw_1.4.0_x64.dmg) | 原生通用兼容包，支持应用内一键检查更新 |
| **Windows 10 / 11 (x64)** | [VibePaw_1.4.0_x64-setup.exe](https://github.com/Arongjun/VibePaw/releases/download/v1.4.0/VibePaw_1.4.0_x64-setup.exe) | 简体中文向导；SmartScreen 提示请点 **更多信息 → 仍要运行** |
| **浏览器免安装试玩** | [arongjun.github.io/VibePaw](https://arongjun.github.io/VibePaw/) | 无需下载即可体验全部 6 款 3D 宠物、创意工坊与 AI 提示词 |

<details>
<summary>🛠️ <b>从源码构建与本地开发命令</b></summary>

```bash
npm install
npm run dev        # 启动 Tauri v2 桌面端开发环境
npm run demo:sync  # 同步 src/ 共享模块至 GitHub Pages (docs/)
npm test           # 运行 JS 语法、SPDX 头、docs 同步校验及 cargo test
```

</details>

---

<div align="center">

基于 **[GNU GPL-3.0-only](LICENSE)** 开源 · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全机制](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)

欢迎到 **[GitHub Discussions](https://github.com/Arongjun/VibePaw/discussions)** 晒出你的 3D 创意工坊萌宠、鼠标指针桌搭与今日 Vibe 战报 ✨

</div>

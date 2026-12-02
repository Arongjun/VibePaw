<div align="center">

<a href="https://arongjun.github.io/VibePaw/">
  <img src="assets/hero-banner.png" width="100%" alt="VibePaw — Lightweight 3D Desktop Typing Pet & AI Coding Companion" />
</a>

<br/><br/>

[![CI](https://img.shields.io/github/actions/workflow/status/Arongjun/VibePaw/ci.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?style=for-the-badge&color=2563eb&label=Release)](https://github.com/Arongjun/VibePaw/releases)
[![Stars](https://img.shields.io/github/stars/Arongjun/VibePaw?style=for-the-badge&color=f59e0b)](https://github.com/Arongjun/VibePaw/stargazers)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-0ea5e9?style=for-the-badge)](LICENSE)
[![Online Playground](https://img.shields.io/badge/Live_Demo-在线试玩-10b981?style=for-the-badge)](https://arongjun.github.io/VibePaw/)
[![3D Workshop](https://img.shields.io/badge/3D_Workshop-创意捏宠工坊-ec4899?style=for-the-badge)](https://arongjun.github.io/VibePaw/workshop.html)

**[English](README.en.md)** · **[在线试玩广场](https://arongjun.github.io/VibePaw/)** · **[🎨 3D 角色创意工坊](https://arongjun.github.io/VibePaw/workshop.html)** · **[下载安装包](https://github.com/Arongjun/VibePaw/releases)** · **[安全机制 (SECURITY)](SECURITY.md)** · **[社区作品区](https://github.com/Arongjun/VibePaw/discussions)**

</div>

---

## ✨ 实机视觉总览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-skins.webp" width="100%" alt="4 款原创 3D 宠物自由切换" /><br/>
      <sub><b>4 款程序化 3D 萌宠随心切换</b> · 迪莫 / 小黑 / 雪怪 / 帽兜娃娃</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-ai-privacy.webp" width="100%" alt="AI 进度气泡与输密码隐私捂眼盾" /><br/>
      <sub><b>AI 进度气泡 & 输密码自动捂眼盾</b> · 焦点入密码框瞬间熔断闭眼</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/showcase-control.png" width="100%" alt="Control Center v2 明暗自适应控制中心" /><br/>
      <sub><b>Sonoma 质感 Control Center v2</b> · 明暗自适应 · 双桌面卡片直达 · 零遮挡侧边弹出</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/showcase-quota.png" width="100%" alt="纯本地防封 AI 额度与今日战况双桌面卡片" /><br/>
      <sub><b>AI 额度 + 今日战况双桌面卡片</b> · 明暗与透明度可调 · 横滑筛选 · 纯本地防封</sub>
    </td>
  </tr>
</table>

---

## 💬 不会折腾？复制一句话发给你的 AI 就能上手

普通用户完全不需要懂命令行或 JSON 配置——直接把下面任意一句**复制粘贴**进你常用的 AI 工具即可一键安装、自动配置联动，或顺手安利给朋友 👇

- **🫧 豆包 / 豆包电脑版（零门槛小白向导）**

```text
帮我查一下 GitHub 开源 3D 桌面键盘宠项目 https://github.com/Arongjun/VibePaw，根据我现在的电脑系统（Mac 苹果芯片 / Intel 或 Windows），一步步教我下载最新安装包、开启权限，并告诉我怎么打开桌面 AI 额度卡片、今日 Vibe 战报和输密码自动捂眼。
```

- **🤝 WorkBuddy / Trae / Cursor / Antigravity（AI 直接帮你安装并配好 MCP 联动）**

```text
帮我自动安装并配置开源 3D 桌面键盘宠 VibePaw（https://github.com/Arongjun/VibePaw）：1）识别我当前的系统架构，从 GitHub Releases 下载安装最新版 VibePaw；2）自动把 VibePaw 的 --mcp 服务接入当前 AI 工具的 MCP 配置；3）配置完成后调用 pet_say 让桌宠说一句“配置成功，主人今天一起 Vibe Coding 吧！”并触发庆祝动作。
```

- **⚡ Claude Code / Codex CLI（一句话接通 AI 进度气泡 & 完工庆祝）**

```text
帮我接入本机已安装的 VibePaw MCP Server（macOS 路径 /Applications/VibePaw.app/Contents/MacOS/VibePaw --mcp，Windows 路径 C:\Program Files\VibePaw\VibePaw.exe --mcp）。以后每次开始长任务、等待我确认或跑完测试时，主动调用 VibePaw 的 set_ai_progress、pet_say 和 pet_react 让桌宠提醒我并欢呼庆祝。
```

- **🎨 任意 AI 对话框（一句话让 AI 帮你捏一只专属 3D 桌宠）**

```text
帮我设计一只专属的 VibePaw 3D 桌面键盘宠（在线工坊：https://arongjun.github.io/VibePaw/workshop.html），我想要一只【换成你的想法，比如：戴粉色耳机的白色布偶猫 / 戴墨镜的赛博柴犬】。请给我具体的外观配色与积木搭配方案，或直接生成 .vibepaw-pet.json 文件，并告诉我怎么拖进桌面版秒变新宠物。
```

<details>
<summary>📣 <b>顺手安利给朋友 / 发小红书、朋友圈、即刻的一句话安利文案</b></summary>

```text
挖到一个超治愈的免费开源 3D 桌面键盘宠 VibePaw（Mac / Win 都能用）：打字时桌宠跟着敲机械键盘，贴边还能歪头听节奏，切到密码框自动害羞捂眼，还能把每天 AI 消耗的 Token 换算成「相当于多少本《三体》/ 估省几小时」贴在桌面上，甚至能像搭乐高一样零代码捏自己的 3D 桌宠！不用下载也能在浏览器直接试玩 👉 https://arongjun.github.io/VibePaw/
```

</details>

---

## 🎨 零代码 3D 角色创意工坊（分享链接 & 文件一键进桌面）

<div align="center">
  <a href="https://arongjun.github.io/VibePaw/workshop.html">
    <img src="assets/showcase-workshop.png" width="100%" alt="VibePaw 3D 角色创意工坊展示" />
  </a>
</div>

不懂 3D 建模或编程，也能像 **“捏脸 + 搭乐高”** 一样亲手打造专属桌面伴侣！打开 **[VibePaw 3D 角色创意工坊](https://arongjun.github.io/VibePaw/workshop.html)**：

- **模块化捏宠 + 自由 3D 积木**：自由组合 **4 种体型 + 8 种耳朵头角 + 5 种眼神 + 5 种嘴型 + 6 种尾巴背翼 + 7 款头饰 + 键鼠配色**，并可拼装最多 16 个**球体 / 方块 / 胶囊 / 圆锥 / 圆环 / 星芒**，支持一键左右镜像对称。
- **社交裂变与无感导入**：
  - **一键推广文案 + `#pet=vp1...` 分享短链**：好友点开链接即可直接在浏览器敲键盘试玩；**整段复制微信/QQ文案**，在桌面版 VibePaw → 切换宠物 → **「粘贴工坊链接导入」** 自动提取短码秒变新角色。
  - **炫耀海报 PNG & `.vibepaw-pet.json`**：导出仅 `1–3 KB` 且自带开源署名与教程的角色文件，直接**拖进桌面宠物窗口**即可永久收藏至本地角色库，并自动同步推流至 OBS。

---

## 📊 6 维劳动成果换算 · 今日 Vibe 战报 & MCP / OBS 生态

<div align="center">
  <img src="assets/showcase-vibe.png" width="100%" alt="今日 Vibe 战报双主题海报与 6 维成果换算" />
</div>

- **6 维「今日劳动成果换算」& 裂变海报**：自动汇总今日手敲击键与本地 **Antigravity / Claude Code / Codex** 实测 Token 消耗，支持 **《三体》/《小王子》/《哈利·波特》/ 早期 Linux 内核 / 估省工作日 / 咖啡回本 / 人机杠杆** 6 种视角一键切换，战报弹窗支持 **深色极光 / 浅色霜白** 双主题高清 PNG 与一键复制晒图配文，直发 **QQ / 微信**。
- **贴边好奇探头 & 零穿模密码捂眼**：拖至屏幕边缘自动贴边收起键盘，敲字时停止空打字转为可爱探头倾听与节奏点头/立耳；焦点切入密码框瞬间全 5 套 3D 宠物实时按头部姿态外弧抬手捂眼，彻底杜绝穿模。
- **内置 MCP Server（7 工具）& OBS 透明源**：通过 `--mcp` 暴露 `get_pet_state`、`pet_say`、`pet_react`、`set_ai_progress`、`switch_skin`、`set_privacy_shield` 与脱敏 **`get_ai_quotas`**；同时提供 `http://127.0.0.1:27520/obs` 零抠像透明浏览器直播源。

<details>
<summary>🔌 <b>展开查看 10 秒接入 Claude Code / Cursor / Codex 的 MCP 配置</b></summary>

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

Windows 路径替换为 `C:\\Program Files\\VibePaw\\VibePaw.exe`。本地 HTTP 桥默认监听 `http://127.0.0.1:27520`（含 `GET /api/quotas` 脱敏只读接口与 `/obs` 直播源）。

</details>

---

## 🛡️ 核心架构 & 纯本地防封机制

```mermaid
flowchart LR
  subgraph Local["100% Pure-Local Inputs & Disk Readers"]
    Hooks["Global Key / Mouse Hook\n+ Password Shield Guard"]
    Quotas["Local Quota & Token Scanner\n(Codex / Antigravity / Claude / Devin / WorkBuddy / Trae)"]
    Workshop["3D Workshop Blueprints\n(.vibepaw-pet.json / vp1 Share Code)"]
  end

  Core["VibePaw Tauri v2 + Rust Core"]

  Hooks --> Core
  Quotas --> Core
  Workshop --> Core

  Core --> Pet["3D Desktop Pet (Three.js)\nDimo / Cat / Snow / Doll / Custom"]
  Core --> Menu["Floating Control Center v2\n(Non-Occluding Side Popover)"]
  Core --> Widget["AI Quota Floating Widget\n(Top / Bottom Desktop Layer)"]
  Core --> Bridge["Local HTTP & MCP Bridge\n(127.0.0.1:27520 / OBS / 7 Tools)"]
```

- **绝对纯本地 · 零反代防封号**：AI 额度雷达 **零反代、零 OAuth 重放、零任何云端探测请求**，仅只读扫描本机已落盘客户端配置与 SQLite，从根本上避免风控封号风险（[查看 SECURITY.md](SECURITY.md)）。
- **极致轻量无重模型**：全部角色与创意工坊积木均由 Three.js 程序化构建，无需几十 MB 外部模型资产，待机极低 GPU / CPU 占用。

<details>
<summary>📋 <b>展开查看 8+ AI 工具纯本地数据源与重置卡支持矩阵</b></summary>

| 支持工具 / 生态 | 本机只读数据源 | 额度与倒计时机制 | 安全模型 |
| --- | --- | --- | --- |
| **Codex (OpenAI)** | `~/.codex/auth.json`、`global-state.sqlite`、`sessions/` | 实测 `rate_limits` % + 5h/7d 窗 + **官方重置卡次数/过期倒计时** + 多历史号 | 100% 纯本地只读 |
| **Antigravity (Google)** | `~/.gemini/antigravity`、`app_storage.json`、PB 状态 | 识别主号与历史号 + **5h 滚动 Token 观测** + 手动校准（绝不伪造 %） | 零远程探测 · 防封保护 |
| **Claude Code** | `~/.claude/` 本地配置与会话日志 | 在线实例识别 + 今日真实 Token 统计 + 手动校准 | 100% 纯本地只读 |
| **Devin** | 本地状态与 Magpie `quotas.json` | 7 天窗口剩余 % + 余额明细 + 重置倒计时 | 100% 纯本地只读 |
| **WorkBuddy / Trae** | `~/.wb-switch`、Trae / Trae CN 本地配置 | 月度/加餐积分 + **临期积分过期倒计时** | 100% 纯本地只读 |
| **Cursor / Copilot / 豆包** | 本地配置 & Magpie 额度缓存 | 按需接入「本机发现」抽屉，不污染主卡片 | 100% 纯本地只读 |

</details>

---

## 📦 下载安装 & 本地开发

前往 **[GitHub Releases](https://github.com/Arongjun/VibePaw/releases)** 下载对应安装包：
- **macOS Apple Silicon (M1–M4)**: `VibePaw_*_aarch64.dmg`
- **macOS Intel**: `VibePaw_*_x86_64.dmg`
- **Windows 10 / 11 (x64)**: `VibePaw_*_x64-setup.exe`（简体中文安装向导；SmartScreen 提示点击 **更多信息 → 仍要运行**）

```bash
npm install
npm run dev        # 启动桌面端开发环境
npm run demo:sync  # 同步 src/ 共享模块至 GitHub Pages (docs/)
npm test           # 运行 JS 语法、SPDX 头、docs 同步及 cargo test
```

---

<div align="center">

基于 **[GNU GPL-3.0-only](LICENSE)** 开源 · [贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [更新日志](CHANGELOG.md) · 欢迎到 **[Discussions](https://github.com/Arongjun/VibePaw/discussions)** 晒出你的创意工坊 3D 角色！

</div>

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.svg" />
  <img src="assets/hero-dark.svg" width="100%" alt="VibePaw Hero Banner" />
</picture>

<br/><br/>

<img src="assets/logo.png" width="96" height="96" alt="VibePaw High-Res Logo" />

# VibePaw（桌面键盘宠）

**陪你 Vibe Coding 的轻量 3D 桌面键盘宠 · 纯本地 AI 额度规划师 · 3D 角色创意工坊**

[![CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?color=4f8eff&label=Release)](https://github.com/Arongjun/VibePaw/releases)
[![Stars](https://img.shields.io/github/stars/Arongjun/VibePaw?style=flat&color=f59e0b)](https://github.com/Arongjun/VibePaw/stargazers)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载与安装)
[![Playground](https://img.shields.io/badge/Playground-%E5%9C%A8%E7%BA%BF%E8%AF%95%E7%8E%A9-34d399.svg)](https://arongjun.github.io/VibePaw/)
[![3D Workshop](https://img.shields.io/badge/Workshop-3D%E8%A7%92%E8%89%B2%E5%B7%A5%E5%9D%8A-ec4899.svg)](https://arongjun.github.io/VibePaw/workshop.html)

[English](README.en.md) · [在线试玩](https://arongjun.github.io/VibePaw/) · [🎨 3D 角色创意工坊](https://arongjun.github.io/VibePaw/workshop.html) · [下载安装包](https://github.com/Arongjun/VibePaw/releases) · [更新日志](CHANGELOG.md) · [社区讨论](https://github.com/Arongjun/VibePaw/discussions) · [安全策略](SECURITY.md)

</div>

---

## ✨ 实机演示

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-skins.webp" width="100%" alt="4 只 3D 桌面伴侣自由切换" /><br/>
      <sub><b>4 款原创 3D 宠物随心切换</b> · 迪莫 / 小黑 / 雪怪 / 帽兜娃娃</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-ai-privacy.webp" width="100%" alt="AI 进度气泡与密码隐私盾" /><br/>
      <sub><b>AI 编程气泡与隐私遮眼盾</b> · 工具完成提醒 / 密码框自动闭眼</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-menu.png" width="100%" alt="Control Center v2 独立控制中心" /><br/>
      <sub><b>不遮挡宠物的 Control Center v2</b> · 独立侧边弹窗 + 工坊角色切换</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-quota.png" width="100%" alt="纯本地 AI 额度规划桌面卡片" /><br/>
      <sub><b>AI 额度规划 & 置顶桌面卡片</b> · 纯本地只读防封 · 重置卡倒计时</sub>
    </td>
  </tr>
</table>

---

## 🎨 零代码 3D 角色创意工坊（可分享链接 & `.vibepaw-pet.json` 一键进桌面）

<div align="center">
  <a href="https://arongjun.github.io/VibePaw/workshop.html">
    <img src="assets/demo-workshop.png" width="100%" alt="VibePaw 3D Character Creative Workshop" />
  </a>
</div>

不懂 3D 建模和代码，也能像“捏脸 + 搭乐高”一样创造自己的专属桌面键盘宠！打开 **[VibePaw 3D 角色创意工坊](https://arongjun.github.io/VibePaw/workshop.html)**：
- **丰富参数化捏宠**：自由组合 **4 种体型骨架 + 8 种耳朵/头角 + 5 种眼神 + 5 种嘴型 + 6 种尾巴/背翼 + 7 款头饰 + 键鼠配色**，内置元气柴犬、樱花垂耳兔、像素机甲喵等 8 套精选预设与随机灵感生成器。
- **自由 3D 积木拼装**：在头部或身体锚点上自由添加 **球体 / 方块 / 胶囊 / 圆锥 / 圆环 / 星芒**，支持三轴缩放旋转与一键左右对称复制。
- **社交裂变与无感导入**：
  - **复制推广文案 + 分享链接**：生成的 `#pet=vp1...` 链接点开就能直接在浏览器敲键盘试玩好友作品；**整段复制微信/QQ文案**，打开桌面版 VibePaw → 更多工具 → **「粘贴工坊链接导入」**，自动识别短码立刻变身！
  - **炫耀海报 PNG & `.vibepaw-pet.json`**：导出自带开源署名与教程的 `1–3 KB` 轻量角色文件，直接**拖进桌面宠物窗口**即永久保存至本地工坊角色库，并同步推流到 OBS 直播间。

---

## 🧭 系统架构总览

```mermaid
flowchart LR
  subgraph Local["100% Pure-Local Inputs & Disk Readers"]
    Hooks["Global Key / Mouse Hook\n+ Password Shield Guard"]
    Quotas["Local Quota & Token Scanner\n(Codex / Antigravity / Claude / Devin / WorkBuddy / Trae)"]
    Workshop["3D Workshop Blueprints\n(.vibepaw-pet.json / vp1 Share Code)"]
  end

  Core["VibePaw Tauri + Rust Core"]

  Hooks --> Core
  Quotas --> Core
  Workshop --> Core

  Core --> Pet["3D Desktop Pet (Three.js)\nDimo / Cat / Snow / Doll / Custom"]
  Core --> Menu["Floating Control Center\n(Non-Occluding Side Popover)"]
  Core --> Widget["AI Quota Floating Widget\n(Top / Bottom Desktop Layer)"]
  Core --> Bridge["Local HTTP & MCP Bridge\n(127.0.0.1:27520 / OBS / 7 Tools)"]
```

---

## 🚀 核心功能

### 1. 纯代码 3D 桌面伴侣 + 实时键鼠联动
- **4 款内置 3D 角色 + 无限工坊原创角色**：全部由 Three.js 程序化构建，无需几十 MB 外部重模型文件，待机极低 GPU/CPU 占用。
- **全键位落点敲击与音效**：精准区分左/右爪按压键盘区与鼠标移动；点击脑袋/肚皮触发开心互动，长按拖动自由摆放，支持 `Shift+Cmd+H`（macOS）/ `Shift+Ctrl+H`（Windows）贴边躲猫猫与鼠标穿透。

### 2. AI 额度规划 & 桌面置顶卡片（100% 纯本地 · 零反代防封号）
- **绝对安全机制**：**零反代、零 OAuth 重放、零云端探测请求**，仅只读扫描本机已落盘的客户端状态、SQLite 与会话日志，从根源规避谷歌 Antigravity 等平台的反代封号风险（[查看 SECURITY.md](SECURITY.md)）。
- **今日宜用防浪费规划**：按「重置剩余时间 + 临期积分 / 重置卡过期倒计时」智能排序，支持悬浮置顶与贴合桌面底层自由切换。

| 支持工具 / 生态 | 本地数据源与识别能力 | 额度与倒计时机制 | 安全机制 |
| --- | --- | --- | --- |
| **Codex (OpenAI)** | `~/.codex/auth.json`、`global-state.sqlite`、`sessions/` | 实测 `rate_limits` % + 5h/7d 窗 + **官方重置卡次数/过期倒计时** + 多历史号 | 100% 纯本地只读 |
| **Antigravity (Google)** | `~/.gemini/antigravity`、`app_storage.json`、PB 状态 | 识别主号与多历史号 + **5h 滚动 Token 观测** + 手动校准（绝不伪造 %） | 零远程探测 · 防封保护 |
| **Claude Code** | `~/.claude/` 本地配置与会话日志 | 在线实例识别 + 今日真实 Token 统计 + 手动额度校准 | 100% 纯本地只读 |
| **Devin** | 本地状态与 Magpie `quotas.json` | 7 天窗口剩余 % + 余额明细 + 重置倒计时 | 100% 纯本地只读 |
| **WorkBuddy / Trae** | `~/.wb-switch`、Trae / Trae CN 本地配置 | 月度/加餐积分 + **临期积分过期倒计时** | 100% 纯本地只读 |
| **Cursor / Copilot / 豆包** | 本地配置 & Magpie 额度缓存复用 | 按需接入「本机发现」列表，不污染主面板 | 100% 纯本地只读 |

### 3. 今日 Vibe 战报弹窗 & MCP / OBS 协同
- **今日 Vibe 战报**：汇总今日真实击键与各 AI 工具实测 Token 消耗，先弹窗预览再保存高清长图，支持一键复制到 **QQ / 微信**。
- **内置 MCP Server（`--mcp`）& OBS 透明源**：暴露 `get_pet_state`、`pet_say`、`pet_react`、`set_ai_progress`、`switch_skin`、`set_privacy_shield` 与 **`get_ai_quotas`**（脱敏纯本地额度摘要），以及 `http://127.0.0.1:27520/obs` 透明浏览器推流源。

---

## 📦 下载与安装

前往 **[GitHub Releases](https://github.com/Arongjun/VibePaw/releases)** 下载对应安装包：
- **macOS Apple Silicon (M1–M4)**: `VibePaw_*_aarch64.dmg`
- **macOS Intel**: `VibePaw_*_x86_64.dmg`
- **Windows 10 / 11 (x64)**: `VibePaw_*_x64-setup.exe`（简体中文向导，SmartScreen 提示点击 **更多信息 → 仍要运行**）

---

## 🛠️ 本地开发与验证

```bash
npm install
npm run dev        # 启动桌面端开发环境
npm run demo:sync  # 同步 src/ 运行时共享模块至 GitHub Pages (docs/)
npm run check      # JS 语法、SPDX 许可证头、docs/ 同步及版本号一致性校验
npm test           # 运行 npm run check + cargo test
```

---

## 📄 开源协议与社区

基于 **[GNU General Public License v3.0 (GPL-3.0-only)](LICENSE)** 开源 · 请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md)。欢迎在 [GitHub Discussions](https://github.com/Arongjun/VibePaw/discussions) 晒出你在创意工坊捏出的 3D 角色与分享链接！

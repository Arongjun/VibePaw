<div align="center">

<img src="src/logo.png" width="128" height="128" alt="VibePaw Logo" />

# VibePaw（桌面键盘宠）

**陪你 Vibe Coding 的轻量 3D 桌面键盘宠 & AI 编程协同伴侣**

支持 **macOS（Apple Silicon / Intel）** 与 **Windows 10/11** · Tauri v2 + Three.js · 纯本地防封号 AI 额度规划 · MCP 接入 · OBS 直播透明推流

[![CI](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml/badge.svg)](https://github.com/Arongjun/VibePaw/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?color=4f8eff&label=Release)](https://github.com/Arongjun/VibePaw/releases)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载与安装)
[![Live Demo](https://img.shields.io/badge/Playground-%E5%9C%A8%E7%BA%BF%E8%AF%95%E7%8E%A9-34d399.svg)](https://arongjun.github.io/VibePaw/)

[English](README.en.md) · [在线试玩](https://arongjun.github.io/VibePaw/) · [下载安装包](https://github.com/Arongjun/VibePaw/releases) · [更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [安全策略](SECURITY.md)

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
      <img src="assets/demo-menu.png" width="100%" alt="Control Center v2 右键控制中心" /><br/>
      <sub><b>Control Center v2 菜单</b> · 4 宠网格切换、桌面额度贴纸与快捷开关</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-quota.png" width="100%" alt="纯本地 AI 额度规划桌面卡片" /><br/>
      <sub><b>AI 额度规划 & 置顶桌面卡片</b> · 纯本地只读防封 · 重置卡倒计时</sub>
    </td>
  </tr>
</table>

> 想先不安装直接体验 3D 宠物与配饰主题？打开 **[VibePaw 在线试玩广场](https://arongjun.github.io/VibePaw/)**，还可实时预览今日 Vibe 战报海报与 OBS 主题。

---

## 🚀 核心功能

### 1. 四款纯代码 3D 桌面伴侣 + 实时键鼠联动
- **迪莫（默认）/ 小黑 / 雪怪 / 帽兜娃娃**：全部采用 Three.js 程序化建模，无需加载任何大型外部模型文件，空闲待机极低 CPU/GPU 占用。
- **全局键鼠跟随**：实时响应全局键盘敲击落点（左/右爪精准按压对应键位、打字机 / 机械键盘 / 清脆声波音效可选）与鼠标指针移动。
- **精细交互动作**：点击宠物肚皮 / 头部触发开心互动，长按拖动自由停靠桌面角落；支持全局快捷键 `Shift+Cmd+H`（macOS）/ `Shift+Ctrl+H`（Windows）一键贴边躲猫猫，以及鼠标穿透模式。

### 2. AI 额度规划 & 桌面置顶卡片（100% 纯本地 · 零反代防封号）
- **绝对安全机制**：**零反代、零 OAuth 重放、零云端探测请求**，仅只读扫描本机已落盘的客户端状态、SQLite 与会话日志，从根源规避谷歌 Antigravity 等平台的反代封号风险（[查看安全策略](SECURITY.md)）。
- **今日宜用防浪费规划**：按「重置剩余时间 + 临期积分 / 重置卡过期倒计时」智能排序，自动给出今日优先消耗建议，支持置顶浮窗卡片常驻桌面。

| 支持工具 / 生态 | 本地数据源与识别能力 | 额度与倒计时机制 | 安全机制 |
| --- | --- | --- | --- |
| **Codex (OpenAI)** | `~/.codex/auth.json`、`global-state.sqlite`、`sessions/` | 实测 `rate_limits` 百分比 + 5h/7d 重置窗 + **官方重置卡次数/过期倒计时** + 多历史号 | 100% 纯本地只读 |
| **Antigravity (Google)** | `~/.gemini/antigravity`、`app_storage.json`、PB 状态 | 识别主号与多历史号 + **5h 滚动 Token 观测** + 手动校准（绝不伪造百分比） | 零远程探测 · 防封保护 |
| **Claude Code** | `~/.claude/` 本地配置与会话日志 | 在线实例识别 + 今日真实 Token 统计 + 手动额度校准 | 100% 纯本地只读 |
| **Devin** | 本地状态与 Magpie `quotas.json` | 7 天窗口剩余百分比 + 余额明细 + 重置倒计时 | 100% 纯本地只读 |
| **WorkBuddy / Trae** | `~/.wb-switch`、Trae / Trae CN 本地配置 | 月度积分、加餐积分与**临期积分过期倒计时** | 100% 纯本地只读 |
| **Cursor / Copilot / 豆包** | 本地配置 & Magpie 额度缓存复用 | 按需接入「本机发现」列表，不强行污染主面板 | 100% 纯本地只读 |

### 3. AI 编程协同（Claude Code / Codex / Antigravity / Devin / Trae）
- **本地零侵入状态监听**：自动感知各 AI 编程助手的 Thinking / Writing / Done 状态并在宠物头顶展示进度气泡。
- **密码框自动闭眼盾**：识别系统密码/隐私输入状态后立即让宠物遮眼（`shield`），并切断 SSE 键盘事件广播。
- **今日 Vibe 战报弹窗与社交分享**：聚合今日真实击键次数与各 AI 工具实测 Token 消耗，先弹窗预览完整战报，一键保存长图、在访达/资源管理器打开或直接分享至 **QQ / 微信**。

---

## 🤖 MCP Server 与本地 HTTP 接口（7 个内置工具）

VibePaw 内置 **stdio MCP Server** 与 **本地 HTTP Bridge（`http://127.0.0.1:27520`）**，可直接让 Claude Code / Codex / Cursor 等 Agent 在任务完成时驱动宠物反馈或读取脱敏后的本地 AI 额度规划。

### 接入配置（Claude / Codex / Cursor）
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
> Windows 用户将 `command` 替换为安装目录下的 `VibePaw.exe`（默认 `C:\Program Files\VibePaw\VibePaw.exe`）；也可运行 `npm run hook:claude` 一键安装 Claude Code Hooks。

### 7 个 MCP 工具一览

| 工具名 | 用途说明 |
| --- | --- |
| `get_pet_state` | 读取宠物当前皮肤、在线 AI 状态与快捷键状态 |
| `pet_say` | 让桌面宠物弹出气泡说话 |
| `pet_react` | 触发宠物情绪与动作反馈（`happy` / `celebrate` / `sleep` / `attention`） |
| `set_ai_progress` | 上报某个 AI 工具的实时执行进度（`working` / `done` / `waiting` / `idle`） |
| `switch_skin` | 一键切换 3D 宠物皮肤（`dimo` / `cat` / `snow` / `doll`） |
| `set_privacy_shield` | 控制密码遮眼盾（`shield`）或隐私脱敏模式（`privacy`） |
| `get_ai_quotas` | 读取纯本地脱敏 AI 订阅额度、重置卡倒计时与今日宜用建议 |

### 本地 HTTP & OBS 直播推流接口
桌面端启动后仅在 `127.0.0.1:27520` 暴露本地服务：
- **OBS 透明浏览器源**：`http://127.0.0.1:27520/`（实时接收 `/events` SSE 击键与主题变化，直接放入 OBS / B 站直播姬透明叠加层）。
- **状态快照**：`GET http://127.0.0.1:27520/api/state`
- **脱敏额度摘要**：`GET http://127.0.0.1:27520/api/quotas`（所有账号标识自动脱敏为 `us***@domain.com`，`pure_local: true`）
- **HTTP 调用 MCP 工具**：`POST http://127.0.0.1:27520/api/mcp`

---

## 📦 下载与安装

### 直接下载安装包
前往 **[GitHub Releases](https://github.com/Arongjun/VibePaw/releases)** 下载对应安装包：
- **macOS Apple Silicon (M1–M4)**: `VibePaw_*_aarch64.dmg`
- **macOS Intel**: `VibePaw_*_x86_64.dmg`
- **Windows 10 / 11 (x64)**: `VibePaw_*_x64-setup.exe`（简体中文向导，首次运行如遇 SmartScreen 提示点击 **更多信息 → 仍要运行**）

### Homebrew Cask（macOS）
```bash
brew install --cask --no-quarantine ./scripts/homebrew-cask.rb
```

---

## 🛠️ 本地开发与仓库校验

```bash
# 安装依赖
npm install

# 启动开发环境（前端 + Rust Tauri 桌面端）
npm run dev

# 同步 src/ 运行时共享文件到 GitHub Pages 试玩页 (docs/)
npm run demo:sync

# 运行完整仓库校验（JS 语法、SPDX 许可证头、docs/ 同步一致性、多清单版本号一致性）
npm run check

# 运行全部校验 + Rust 单元测试 (cargo test)
npm test
```

---

## 📄 开源协议

本项目基于 **[GNU General Public License v3.0 (GPL-3.0-only)](LICENSE)** 开源。请查看 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [SECURITY.md](SECURITY.md) 了解贡献规范与安全边界。

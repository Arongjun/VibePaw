<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="VibePaw Logo" />

# VibePaw · 陪你 Vibe Coding 的轻量 3D 桌面键盘宠

**常驻桌面右下角的 3D 机械键盘小宠物 · 实时跟手敲键 · AI 编程进度极简提醒**

[![Release](https://img.shields.io/github/v/release/Arongjun/VibePaw?style=flat-square&color=2563eb&label=最新版本)](https://github.com/Arongjun/VibePaw/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Arongjun/VibePaw/total?style=flat-square&color=10b981&label=总下载量)](https://github.com/Arongjun/VibePaw/releases)
[![Platform](https://img.shields.io/badge/平台-macOS%2010.15%2B%20%7C%20Windows%2010%2F11-64748b?style=flat-square)](https://github.com/Arongjun/VibePaw/releases)
[![Tech](https://img.shields.io/badge/技术栈-Tauri%20v2%20%2B%20Rust%20%2B%20Three.js-f59e0b?style=flat-square)](https://v2.tauri.app/)
[![License](https://img.shields.io/github/license/Arongjun/VibePaw?style=flat-square&color=8b5cf6&label=开源协议)](./LICENSE)

[立即下载安装包](https://github.com/Arongjun/VibePaw/releases/latest) · [功能亮点](#-为什么选择-vibepaw) · [AI 进度提醒](#-ai-对话进度极简提醒) · [本地构建](#-本地开发与构建)

<br/>

<img src="assets/demo.gif" width="760" alt="VibePaw 3D 桌面键盘宠实机效果演示" />

</div>

---

## ✨ 为什么选择 VibePaw？

写代码、Vibe Coding、聊天、摸鱼时，桌面右下角有一只陪你一起敲键盘的小宠物：你按哪个键它就敲哪边，鼠标移动它会跟着小幅挪动鼠标，闲下来还会打盹、伸懒腰、扑尾巴。

- **🎨 双 3D 宠物皮肤（零贴图、程序化着墨轮廓）**
  - **迪莫（默认）**：Q 版 3D 造型搭配「星光海蓝」机械键盘与鼠标，支持坐 / 站 / 走 / 趴睡 / 伸懒腰 / 扑尾巴 / 舔爪等连续变形待机小剧场；支持点击**耳朵、爪子、尾巴、身体、键盘、鼠标**触发专属反馈动作。
  - **小黑**：3D 黑猫与白袜爪，闲时揣手，打字律动跟手，随时可在菜单一键切换。
- **🤖 AI 编程助手进度极简提醒**
  - 原生 Rust 后台低频监听（mtime 缓存，空闲近零占用），支持 **Antigravity**、**WorkBuddy**、**Claude Code**、**ChatGPT (Codex)**、**Trae / Trae CN**、**豆包**、**豆包工作** 与自定义状态文件。
  - 全部空闲时**完全隐藏**，保持桌面干净；仅在 AI **运行中** 或 **已完成 / 待确认** 时在宠物上方浮出极简胶囊，点击直达对应 AI 工具并自动消红点。
- **⚡ 极致轻量与硬件自适应**
  - **Tauri v2 + Rust 原生引擎**：透明置顶、精准椭圆 + 胶囊轮廓命中穿透（鼠标不在宠物身上时完全穿透不挡操作）。
  - **高低配自适应渲染**：键盘 InstancedMesh + 字符图集批处理、动态稳帧调度（高配 60fps / 低配 40fps，待机/睡着自动降帧）；Windows 端全局钩子异步化 + 鼠标移动节流，高回报率鼠标下依然丝滑零卡顿。
- **🔒 隐私优先，不记录不上传**
  - 全局按键仅在本地内存用于驱动动画，松开即清；支持托盘/右键一键开启**「隐私模式」**隐藏键帽文字。
- **🚀 内置多镜像在线升级**
  - 基于 Tauri v2 Updater + Ed25519 签名校验，内置国内多镜像自动故障转移（`gh-proxy.com` / `ghfast.top` / `ghproxy.net` / GitHub 直连），独立居中更新弹窗带进度条与深浅色自适应。

---

## 📦 下载与安装

前往 **[GitHub Releases](https://github.com/Arongjun/VibePaw/releases/latest)** 下载对应平台安装包：

| 平台 | 安装包说明 | 首次运行提示 |
| :--- | :--- | :--- |
| **macOS** (Apple Silicon / Intel) | `.dmg`（拖拽安装）或 `.app.tar.gz` | 若系统提示输入权限，请在 **系统设置 → 隐私与安全性 → 输入监控** 中勾选 **VibePaw** 后重启 |
| **Windows 10 / 11** (x64) | `VibePaw_*_x64-setup.exe`（简体中文向导，默认安装到 `Program Files\VibePaw`） | 因暂无商业代码签名证书，首次下载若触发 Windows SmartScreen 拦截，点击 **更多信息 → 仍要运行** 即可 |

- **快捷控制**：右键宠物或点击状态栏 / 系统托盘图标，可切换宠物皮肤、开关键盘/隐私模式/AI 提醒/点击穿透、分档缩放（35%–200%）、一键回右下角、检查在线更新。
- **快捷退出**：`⇧⌘Q`（macOS）/ `Ctrl+Shift+Q`（Windows）。

---

## 🤖 AI 对话进度极简提醒

除了自动识别 **Antigravity**、**WorkBuddy**、**Claude Code**、**ChatGPT (Codex)**、**Trae / Trae CN**、**豆包**、**豆包工作** 外，也支持通过本地状态文件 `~/.config/vibepaw/ai-status.json`（兼容旧路径 `~/.config/keypet/ai-status.json`）接入任意自定义 Agent / Hook：

```json
{
  "name": "MyAgent",
  "state": "working",
  "detail": "正在生成代码..."
}
```

> `state` 支持 `"working"`（运行中）、`"attention"`（已完成 / 待确认）、`"idle"`（空闲隐藏）。

---

## 🛠 本地开发与构建

依赖环境：**Node.js 20+**、**Rust stable**。

```bash
npm install
npm run dev      # 启动桌面开发模式
npm run build    # 编译 Release 并生成离线安装包/更新包
```

<details>
<summary><b>📂 项目目录结构（点击展开）</b></summary>

```text
├── .github/workflows/release.yml   # macOS (arm64/x64) + Windows 自动构建与 GitHub Release 发布
├── scripts/package.mjs             # macOS DMG / ZIP 本地打包脚本
├── src/
│   ├── index.html                  # 主界面、极简 AI 悬浮胶囊、右键菜单
│   ├── updater.html / .css / .js   # 独立屏幕居中「软件更新」弹窗
│   ├── style.css                   # 毛玻璃胶囊与菜单样式
│   ├── app.js                      # 调度循环、AI 胶囊、自适应稳帧与穿透联动
│   ├── pet/
│   │   ├── live3d.js               # 3D 皮肤分发（默认迪莫）
│   │   ├── live3d-cat.js           # 小黑 3D 模型与动画
│   │   ├── live3d-dimo.js          # 迪莫 3D 放样模型、星光键盘与待机小剧场
│   │   └── skins.js                # 皮肤参数配置
│   └── vendor/three.module.js      # Three.js r160
└── src-tauri/
    ├── capabilities/default.json   # Tauri 权限配置
    ├── icons/                      # 各平台应用与托盘图标
    ├── tauri.conf.json             # VibePaw 应用、NSIS 安装器与在线升级配置
    └── src/
        ├── lib.rs                  # 窗口、命令、托盘菜单与联动
        ├── hit.rs                  # 实时椭圆 + 胶囊矩形穿透命中检测
        ├── keys.rs                 # 键码映射
        ├── input_mac.rs            # macOS CGEventTap 全局监听
        ├── input_win.rs            # Windows 低级钩子异步全局监听与节流
        ├── ai_monitor.rs           # 轻量本地 7 大 AI 工具对话进度监控
        └── updater.rs              # Tauri v2 在线升级与安全外链
```

</details>

---

## 📄 开源协议

本项目采用 **[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)** 开源协议。欢迎 Star ⭐ 与提交 PR！

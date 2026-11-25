<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="84" alt="KeyPet Logo" />
</p>

# KeyPet · 轻量 3D 桌面键盘宠

一只常驻在桌面右下角的轻量 3D 键盘宠：你敲键盘，它就在桌面上跟着打字、摇摆、摸鼠标；闲下来会自娱自乐、打盹；支持 **AI 对话进度极简提示** 与 **GitHub Releases 在线升级**。

支持 **macOS 10.15+**（Apple Silicon / Intel）与 **Windows 10/11**。透明置顶、精细轮廓命中穿透、常驻内存低。

---

## 核心特性

- **双 3D 宠物皮肤（零图贴、程序化着墨轮廓与自适应渲染优化）**
  - **小黑**：3D 黑猫与白袜爪，闲时揣手，打字律动跟手。
  - **迪莫**：参照洛克王国迪莫重绘的 Q 版 3D 造型与「星光海蓝」机械键盘，支持坐、站、走、趴睡、伸懒腰、扑尾巴、舔爪等连续变形待机小剧场；支持点击耳朵、爪子、尾巴、身体、键盘与鼠标的专属反馈动作。
  - **高低配自适应**：内置硬件性能检测与动态稳帧调度（高配 60fps / 低配 40fps、键盘 InstancedMesh + 图集批处理、待机/睡着自动降帧），高性能和低性能电脑都能流畅运行。
- **AI 对话进度极简提醒**
  - 轻量原生 Rust 后台监听（低频 mtime 缓存检测，空闲近零 CPU/内存，可在菜单一键开关），支持：
    - **Antigravity**
    - **WorkBuddy**
    - **Claude Code**
    - **ChatGPT (Codex)**
    - **Trae / Trae CN**
    - 可选本地状态文件 `~/.config/keypet/ai-status.json`（便于接入自定义 Hook）
  - 全部空闲时界面完全隐藏，保持桌面干净；仅在 AI **运行中** 或 **已完成/待确认** 时在宠物上方浮出极简状态胶囊，点击直达对应 AI 工具并自动消红点。
- **升级后的菜单与系统托盘**
  - 右键宠物或点击状态栏（macOS 原生单色模板图标）/ 托盘图标即可切换宠物、开关键盘/隐私模式/AI 提醒/点击穿透、分档缩放（35%–200%）、回右下角、检查在线更新或跳转 GitHub。
- **内置在线升级**
  - 基于 Tauri v2 Updater + Ed25519 签名验证与国内多镜像加速故障转移（`gh-proxy.com` / `ghfast.top` / `ghproxy.net` / 直连），菜单与浮窗进度联动，macOS 下载后自动打开拖拽安装界面，Windows 静默升级。
- **隐私与低占用**
  - 全局按键仅在本地内存用于驱动动画与气泡，松开即清，不记录不上传；支持一键开启「隐私模式」隐藏键帽文字；鼠标不在宠物身上时窗口完全穿透。

---

## 安装与使用

前往 [Releases](https://github.com/Arongjun/KeyPet/releases) 下载对应平台安装包：

- **macOS**：安装 `.dmg` 或解压 `.app.tar.gz`，首次运行若系统提示请在 **系统设置 → 隐私与安全性 → 输入监控** 中勾选 **KeyPet** 后重启。
- **Windows**：运行 `KeyPet_*_x64-setup.exe` 安装即可（默认安装到 `Program Files\KeyPet`，可自定义盘符路径；因暂未配置商业代码签名证书，首次下载若触发 Windows SmartScreen 拦截，点击 **更多信息 → 仍要运行** 即可）。
- 快捷退出：`⇧⌘Q`（macOS）/ `Ctrl+Shift+Q`（Windows）。

---

## 本地开发与构建

依赖：Node.js 20+、Rust stable。

```bash
npm install
npm run dev      # 启动桌面开发模式
npm run build    # 编译 Release 并生成离线安装包/更新包
```

### 发布新版本

仓库已配置 `.github/workflows/release.yml`。推送 `v*` 标签后 GitHub Actions 会自动构建 macOS（arm64 / x64）与 Windows 安装包，签名并生成 `latest.json` 发布到 GitHub Releases：

```bash
git tag v1.1.0 && git push origin v1.1.0
```

> 若在 GitHub Actions 启用自动签名升级包，请在仓库 `Settings → Secrets and variables → Actions` 配置 `TAURI_SIGNING_PRIVATE_KEY`（对应 `src-tauri/tauri.conf.json` 中的 `pubkey`）。

---

## 目录结构

```text
├── .github/workflows/release.yml   # 多平台构建与 GitHub Release 自动发布
├── scripts/package.mjs             # macOS DMG / ZIP 本地打包脚本
├── src/
│   ├── index.html                  # 主界面、极简 AI 悬浮胶囊、升级右键菜单
│   ├── style.css                   # 毛玻璃胶囊与菜单样式
│   ├── app.js                      # 调度循环、AI 胶囊/更新状态、穿透命中联动
│   ├── pet/
│   │   ├── live3d.js               # 3D 皮肤分发
│   │   ├── live3d-cat.js           # 小黑 3D 模型与动画
│   │   ├── live3d-dimo.js          # 迪莫 3D 放样模型、星光键盘与待机小剧场
│   │   └── skins.js                # 皮肤参数配置
│   └── vendor/three.module.js      # Three.js r160
└── src-tauri/
    ├── capabilities/default.json   # Tauri 权限配置
    ├── icons/                      # 各尺寸应用与托盘图标
    ├── tauri.conf.json             # KeyPet 应用与在线升级配置
    └── src/
        ├── lib.rs                  # 窗口、命令、托盘菜单与联动
        ├── hit.rs                  # 实时椭圆+胶囊矩形穿透命中检测
        ├── keys.rs                 # 键码映射
        ├── input_mac.rs            # macOS CGEventTap 全局监听
        ├── input_win.rs            # Windows 低级钩子全局监听
        ├── ai_monitor.rs           # 轻量本地 5 大 AI 工具对话进度监控
        └── updater.rs              # Tauri v2 在线升级与安全外链
```

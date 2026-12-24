# Changelog / 更新日志

All notable changes to **VibePaw** are documented in this file.

## [2.1.5] - 2026-12-24

### 中文

- **修复 Windows 端「今日战报」切换风格/换算/刷新时窗口消失无法实时切换的问题**：
  - 修正兄弟窗口 Z 序梯队（`settings-center < main < vibe-card < pet-menu < pet-fan`）并仅抬升可见窗口，彻底解决 Windows 上刷新战报时设置中心被置顶反盖战报窗的问题；
  - 战报窗内实时切换海报风格（黑曜典藏 / 纸感画廊）、换句换算与刷新不再重设 DWM 无边框属性、不强制居中、不重排 Z 序，改用轻量定向修订号通知 + `get_vibe_card_payload` 拉取与兜底轮询，且临时 PNG 原子写盘避免剪贴板占用报错。
- **修复桌面小跟班在鼠标静止时变瘪、挤成一团与无休止撞晕打转的问题**：
  - 将「保龄球撞晕旋转」严格限定为玩家主动拎起甩飞、弹弓蓄力发射或喷嚏冲击，普通散步/陪睡永不再相互撞飞转圈；
  - 陪睡围圈升级为保序防重叠分槽排布并柔化入睡扁度（移除重复压扁缩放），静止后各小跟班圆润饱满、舒展安睡；空闲超过 12s 暂停自动打喷嚏。
- **开箱体验与默认开关优化**：
  - 新装默认开启 **满屏桌面小跟班（跟随当前角色自动变身）**、**窗口种草（若老用户已开冬日飘雪则启动自动礼让）**、**机械键盘音包（温润木轴）** 与 **头顶云朵下班/喝水/起身提醒**（已保存关闭状态的老用户保持原有偏好）；
  - 加固 **AI 对话提醒** 的设置中心开关同步、启动唤醒重试与损坏配置自愈，托盘项更名为「AI 进度提醒」防误点关闭，并修复设置中心「暖心陪伴模式」分段选项值不匹配问题；
  - 移除会干扰工作的「AI 完工自动放 6 发图标礼炮」自动触发项（保留手动按需燃放烟花秀与安静的窗台自动浇花）。

### English

- **Fix Windows Vibe Card Window Disappearing / Failing to Live-Switch:**
  - Orders sibling window raising bottom-up (`settings-center < main < vibe-card < pet-menu < pet-fan`) and skips hidden windows so refreshing the report card never lets Settings Center jump above `vibe-card` on Windows.
  - Performs in-window theme/angle/refresh updates in place without re-applying frameless DWM attributes, recentering, or shuffling Z-order; switches from global large base64 event broadcast to a targeted revision signal + IPC pull with polling fallback, and writes temporary PNGs atomically to avoid Windows file-lock errors.
- **Calm Stationary-Mouse Companion Balls (No Flattening, Crowding, or Endless Spinning):**
  - Gates bowling knockdowns and dizzy spins strictly behind active user flings, slingshots, or explicit sneezes; adds order-preserving non-overlapping sleep flank slots, removes duplicate sleep squash, softens sleep deformation, and disables auto-sneeze while idle.
- **Out-of-the-Box Defaults & AI Reminder Polish:**
  - Enables Companion Balls (`style: "auto"`), Window Gardener (yielding on startup if Winter Snow is already enabled), Mechanical Keyboard SFX, and gentle Cloud Reminders (offwork / water / stand-up) by default for fresh installs while preserving existing user opt-outs.
  - Hardens AI monitor startup sync with retry & corrupt-pref recovery, fixes the Settings Center AI switch initial default and `encourage` mode option values, clarifies the tray menu label, and removes the intrusive AI-completion auto-fireworks salvo option (retaining manual fireworks and quiet auto-watering).

## [2.1.4] - 2026-12-22

### 中文

- **彻底根治部分电脑出现多个桌宠（多开重复实例）的问题**：
  - **Windows 升级「内核级会话命名互斥量 + 文件锁」双保险**：启动第一时间通过 `CreateMutexW("Local\\VibePaw.SingleInstance.v1")` + `WaitForSingleObject` 抢占登录会话互斥量（并将提权冲突 `ERROR_ACCESS_DENIED` 严格判为已有实例），彻底堵住不同安装路径、环境变量差异/缺失、管理员提权与锁文件被清理导致的重复拉起；同时修复 `fs2` 在 Windows 返回 `ERROR_LOCK_VIOLATION (33)` 时未能匹配冲突错误码、导致二次点击不唤醒且 `--relaunch` 不等待的缺陷。
  - **macOS / Unix 收敛唯一锁路径并增加 `(dev, ino)` 校验**：macOS 不再受 `XDG_RUNTIME_DIR` 干扰，访达、LaunchAgent、Spotlight 与终端/IDE 启动全部统一锁至 `$HOME/.vibepaw/vibepaw-instance-v1/instance.lock`（彻底移除含 PID 的兜底目录），并在 `flock` 后核验 `(dev, ino)` 杜绝删文件重建导致的锁分裂。
  - **二次打开清晰唤醒反馈**：重复的 `--autostart` 自启静默退出不抢焦点；用户再次双击图标时，已在运行的桌宠自动从贴边/隐藏/休眠状态唤回置顶，欢快跳起并弹出「我在这里呀~ VibePaw 已在运行中，不会重复多开」提示气泡。

### English

- **Eliminate Duplicate Desktop Pet Instances Across Windows & macOS:**
  - **Windows Session-Scoped Kernel Named Mutex + File Lock:** Acquires `Local\VibePaw.SingleInstance.v1` via `CreateMutexW` + `WaitForSingleObject` (treating `ERROR_ACCESS_DENIED` as contended by an elevated primary) to prevent duplicate instances across install folders, missing/differing `LOCALAPPDATA`, UAC elevation boundaries, and deleted lock files. Fixes Windows `fs2` contention detection for `ERROR_LOCK_VIOLATION` (`os error 33`) so handoff and `--relaunch` waiting work reliably.
  - **macOS / Unix Canonical Lock Directory & `(dev, ino)` Verification:** Ignores `XDG_RUNTIME_DIR` on macOS so Finder, LaunchAgent, Spotlight, and terminal launches always converge on `$HOME/.vibepaw/vibepaw-instance-v1/instance.lock`, removes PID-suffixed fallback paths, and verifies `(dev, ino)` after `flock`.
  - **Friendly Secondary-Launch Wake Feedback:** Silently ignores duplicate `--autostart` launches; manual re-launches restore and focus the running pet with a cheerful hop and reminder bubble.

## [2.1.3] - 2026-12-22

### 中文

- **最大化软件与全屏应用自动隐身三覆层（彻底杜绝遮挡 AutoCAD / IDE / 浏览器底栏按钮）**：
  - 新增统一全屏与最大化工作区检测（兼容 Windows 最大化 DWM `-8px` 隐形边框与 macOS 最大化）：开启「看剧与全屏免打扰」（默认开启）时，只要屏幕存在铺满工作区的最大化软件或真全屏应用，**桌面小球、窗台花园、冬日飘雪（含副屏镜像）**自动隐藏并进入 0 Hz 零显存休眠，**主桌宠仅在真全屏视频/游戏时隐藏**，日常办公软件最大化时依然陪伴不遮挡底部状态栏。
  - 若同时开启**光标拖尾**与冬日飘雪，最大化软件时仅暂停并清空雪景、保留光标拖尾正常工作；真全屏时一并隐藏。切换设置中心「始终显示」可随时按需保留全部装饰层。
  - **窗台花园二次底栏避让**：即使是非最大化分屏窗口（如右半屏 `Win+→`），只要窗口覆盖右下角任务栏/程序坞边缘，窗台花园同样自动收起穿透，不再落到右下角盖住软件按钮。
- **修复窗台园丁猫在小窗口/缩窗时越界走到窗口外的问题**：
  - 从桌面底栏切回窗口、或将宽窗口拖窄/缩放时，立即清理旧底栏巡逻目标并同步重算/钳制当前园艺任务 `targetX`，同时在 `_stepJob()` 每帧步进与 `_updateCat()` 主循环建立硬性窗台边界不变量；
  - `getLedgeBand()` 升级为按窗口可见区域与当前猫缩放（`catScale`）自适应留边，极窄或贴边窗口下小猫也稳稳停在窗沿之内零越界。

### English

- **Auto-Hide Companion Balls, Window Gardener, and Winter Snow on Maximized & Fullscreen Apps:**
  - Adds unified maximized-work-area and true-fullscreen detection (`has_maximized_or_fullscreen_app`, supporting Windows DWM `-8px` maximized frames and macOS zoomed windows). When Do-Not-Disturb is enabled (default), maximized apps (AutoCAD, IDEs, browsers) automatically hide Companion Balls, Window Gardener, and Winter Snow (including secondary display mirror) at 0 Hz / `0×0` canvas so bottom status bars and buttons are never obstructed, while the main desktop pet stays visible and hides only for true fullscreen video/games.
  - Preserves Cursor Trail on maximized apps when paired with Winter Snow (pausing and clearing snow only, while hiding both on true fullscreen).
  - Adds bottom-right floor-strip occlusion suppression (`_isFloorStripOccluded`) in Window Gardener so right-half snapped windows also never get bottom-right fallback grass over their status bars.
- **Keep Window Gardener Cat Strictly Inside Small, Narrow, or Resized Windows:**
  - Clears stale dock-patrol jobs on window re-attachment, translates and clamps active job `targetX` on resize/drag, enforces per-step and main-loop `[catMinX, catMaxX]` ledge invariants, and adapts ledge margins to visible on-screen window bounds and `catScale`.

## [2.1.2] - 2026-12-22

### 中文

- **跨平台深度内存瘦身（零画质与零功能妥协）**：
  - **Windows WebView2 渲染进程池瘦身**：启动阶段自动为同源 `tauri.localhost` 窗口注入 `--renderer-process-limit=2` 并关闭 SmartScreen、Translate、MediaRouter、Autofill、SpellCheck、BFCache 等冗余浏览器后台服务与缓存上限，大幅减少多覆层并发下的 `msedgewebview2.exe` 重复开销（Windows 端预计降低 300–500MB）。
  - **窗台花园 & 桌面小跟班升级「动态包围盒画布」**：将全屏 4K 2D 画布改为仅包裹活跃窗台/小猫/小黑球/菜单区域的自适应画布（64px 桶量化 + 3 秒滞后收缩），单层显存直降 85–92%，全屏看视频或隐藏时自动 `0×0` 释放并彻底停表。
  - **主宠与辅助窗口资源及时回收**：主窗 `#stage` 2D 叠加层平时按需懒分配、2D 小黑非核心大动作图集 LRU 收紧至 2 张 / 18 秒、指针工坊隐藏或切包立即归零 200+ 离屏缓存画布、大设置页/指针工坊闲置热缓存缩短至 20s / 15s 自动释放。
- **窗台花园 60–120Hz 零延迟拖动跟随 + 修复最大化窗口遮挡关闭按钮**：
  - 复用单窗 `live_frame`（<0.1ms）与 Windows `DragWake`（`EVENT_OBJECT_LOCATIONCHANGE` 事件唤醒）替代原 280ms 全量窗口轮询，拖动任意软件窗口时花草、蝴蝶与草帽园丁猫丝滑贴窗跟动，空闲时反倒降至 360ms 更省电。
  - 凡最大化、贴顶分屏（`Win+←/→`）或被上层最大化窗口遮挡的窗台均不再往顶部标题栏种草，自动优雅回落至任务栏 / Dock 顶沿；同时严格收束窗沿与顶部 36px 标题栏安全区鼠标穿透，彻底杜绝遮挡或拦截最小化/最大化/关闭按钮（`— □ ×`）。
- **大设置中心与鼠标指针美化工坊「零闪烁」首帧显窗**：
  - 新建窗口先保持隐藏，等壁纸、Logo、初始状态与 17 态指针首帧画布全部解码绘毕后再由前端主动通知 Rust 显窗（附 650ms 兜底），彻底消除开窗瞬间的空白骨架闪烁，并支持两页壁纸双向实时同步。

### English

- **Cross-Platform Memory & GPU Footprint Reduction (Zero Visual or Feature Compromise):**
  - **Windows WebView2 Renderer Pooling & Slim Flags:** Configures `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` at startup (`--renderer-process-limit=2`, disabling unused browser subsystems such as SmartScreen, Translate, MediaRouter, Autofill, SpellCheck, and BFCache, plus 10 MB cache caps) while keeping hardware GPU acceleration, WebGL, and Canvas2D intact.
  - **Dynamic Bounding-Box Canvas Viewports for Window Gardener & Companion Overlays:** Replaces permanent full-screen 4K Canvas2D backing stores with quantized hysteresis viewports tightly enclosing active ledges, cats, buddies, particles, and menus (cutting overlay GPU memory by 85–92% and freeing buffers to `0×0` when hidden or in fullscreen).
  - **Tighter Idle Asset & Auxiliary Window Reclamation:** Lazy-allocates the main `#stage` 2D overlay canvas, tightens 2D Xiaohei dynamic spritesheet LRU (`maxDynamic: 2, idleMs: 18s`), explicitly zeroes Cursor Studio's offscreen frame-cache canvases on hide/switch, and retires idle Settings Center / Cursor Studio WebViews after 20s / 15s.
- **60–120 Hz Zero-Lag Window Gardener Drag Tracking & Maximized Titlebar Safety:**
  - Upgrades Window Gardener from 280 ms full window enumeration to single-window `live_frame` + Windows `DragWake` (`EVENT_OBJECT_LOCATIONCHANGE`) incremental `window_shift` updates at 60–120 Hz while dropping idle scans to 360 ms.
  - Maximized, top-snapped, and occluded windows no longer receive titlebar-invading top grass; the garden gracefully relocates to the taskbar/Dock floor and enforces strict click-through across window frames and the top 36 px caption-button zone (`— □ ×`).
- **Zero-Flash First-Paint Reveal for Settings Center & Cursor Studio:**
  - Creates both glassmorphic windows hidden and reveals them only after wallpaper/logo decoding, initial state, and first-frame cursor canvases finish painting (with a 650 ms failsafe), plus bi-directional live wallpaper sync between both windows.

## [2.1.1] - 2026-12-22

### 中文

- **彻底解锁 Windows 角色缩放下限（突破系统 40% 最小窗口宽度限制，实测支持 20%–200%）**：当 Windows 10/11 / WebView2 将透明主窗口宽度夹紧在系统最小宽度（约 224px / 40%）时，渲染舞台与底层物理/逻辑像素命中测试现按用户目标缩放 `min(fitScale, targetScale)` 居中缩放，外围透明留白保持 100% 鼠标穿透，支持在 Windows 上丝滑缩至 20% 迷你尺寸且点击/拖拽精准对齐。
- **鼠标指针美化工坊全面升级为大设置中心同款毛玻璃无边框视觉**：移除旧版白条系统标题栏与暖黄边框，改为无边框圆角悬浮毛玻璃窗口；与大设置中心实时共享壁纸、明暗主题、卡片透明度与模糊度，新增顶部悬浮标题胶囊、`‹ ›` 快捷换壁纸、`👁 赏图` 与自定义窗控按钮，同步重绘 17 态预览卡片、尺寸调节栏与桌面拖尾设置区。
- **包含 v2.1.0 全部新特性**：按具体模型精准折算美元（`$` / `≈ ¥`）账单与实测模型速率（`avg / peak tok/s`）、免 API Key 本机 Agent 模型指纹检测实验室（Antigravity 反重力 `agy` / Codex / Grok / Claude Code / Gemini CLI + 离线粘贴分析 + 自定义中转测速）、窗台花园（Window Gardener）与软件图标烟花秀（Icon Fireworks）。

### English

- **Unlock True 20%–200% Pet Scaling on Windows (Past the ~40% Win32 Window Width Floor):** When Windows 10/11 or WebView2 clamps the main transparent HWND width to the system minimum (~224px / 40%), both the canvas/3D stage layout (`computeStageLayout`) and Rust physical/logical hit-testing (`hit.rs`) now honor `min(fitScale, targetScale)` centered at the bottom while keeping outer margins 100% click-through.
- **Settings-Center Glassmorphic Redesign for Cursor Studio:** Replaces the legacy native OS titlebar and warm-cream layout in Cursor Studio with a frameless rounded glass window synced in real time with Settings Center's wallpaper, light/dark theme, card opacity/blur, quick wallpaper switcher, Admire mode (`👁`), and unified emerald pill controls across the hero preview, desktop trail settings, and 17-state grid.
- **Includes all v2.1.0 highlights:** Per-model USD cost (`$` / `≈ ¥`) & measured model speed (`avg / peak tok/s`), Zero-API-Key Local Agent Model Fingerprint Lab (Antigravity `agy`, Codex, Grok, Claude Code, Gemini CLI + offline paste analysis + custom relay SSE probe), Window Gardener, and App Icon Fireworks.

## [2.1.0] - 2026-12-22

### 中文

- **按模型折算美元（`$` / `≈ ¥`）账单与实测模型速率（`avg / peak tok/s`）**：Token 分类账单升级为按各具体模型公开 API 单价精准计费（覆盖 Claude Opus 5.5/4.6/4 / Sonnet / Haiku、GPT-6/Terra/5/Codex/4o、Gemini Pro/Flash/Neon/Carbon、DeepSeek、Grok、Qwen/Kimi/GLM/MiniMax 与本地 Ollama），并区分 Claude 缓存读写成本、统计缓存省下金额；同时补齐 Claude Code、Codex、Antigravity、Orca、Grok CLI 全引擎真实耗时回填，在账单页、模型明细与战报分享图中直观展示每个模型的花费与 `avg / peak tok/s` 速率。
- **免 API Key 模型指纹与速率检测实验室**：在设置中心「AI 陪伴与账单 → 🔬 模型指纹检测」中提供三种方式——默认**免密钥直测本机已登录 Agent**（原生支持 **Antigravity 反重力 `agy` 并自动读取可用模型**、**Codex CLI**、**Grok CLI**、**Claude Code**、**Gemini CLI**），在隔离只读临时目录发送 1 轮无工具确定性对话微探针，实时测绘 TTFT 首字延迟、真实流式 `tok/s`、返回模型 ID 与 5 项精确推理/代码指纹；同时支持「粘贴对话回复离线分析」与「自定义中转 API SSE 探针」（SSRF 防护、密钥零持久化）。
- **窗口种草 · 窗台花园（Window Gardener）与软件图标烟花秀（Icon Fireworks）**：跨平台（macOS + Windows）内置窗台花园覆层（草帽园丁猫沿桌面窗口顶边与底栏种草浇花、捉蝴蝶与圣诞草帽套装，开源自 `buyicxp/window-gardener` MIT）与软件图标烟花秀（纯本机只读提取应用图标，支持置顶/桌面双层、WebAudio 合成烟花音效、自定义夜空祝福语、AI 完工礼炮与播完自动销毁零占用）。
- **大设置中心全局梳理与更紧凑的默认桌宠尺寸**：将全部玩法与旧独立弹窗统一整合进 **4 大语义分组 · 7 页**大设置中心，新增桌面装饰 2×2 总览与「冬日飘雪 ↔ 窗台花园」智能互斥及确定性覆层 Z-order 排序；桌宠默认尺寸调优为更紧凑不挡屏的 `45%`（最小支持 `20%`），并可靠持久化用户自选缩放比例。

### English

- **Per-Model USD Cost (`$` / `≈ ¥`) Ledger & Measured Model Speed (`avg / peak tok/s`):** Upgrades local Token Analytics from a flat rate to per-model API pricing (Claude Opus/Sonnet/Haiku, GPT-6/Terra/5/Codex/4o, Gemini Pro/Flash/Neon/Carbon, DeepSeek, Grok, Qwen/Kimi/GLM/MiniMax, local Ollama), distinguishing Claude cache reads vs cache writes and calculating cache savings; adds weighted average & peak `tok/s` speed tracking across Antigravity, Orca, Claude Code, Codex, and Grok CLI in Settings Center and Vibe Cards.
- **Zero-API-Key Model Fingerprint & Live Speed Lab:** Adds a dedicated lab under *AI Companion & Billing → Model Fingerprint* featuring three modes: default **Zero-Key Local Agent Direct Probing** (auto-discovering native Antigravity `agy` with live model list, Codex CLI, Grok CLI, Claude Code, and Gemini CLI in an isolated read-only tempdir for real TTFT, `tok/s`, returned model ID, and a 5-check deterministic reasoning/code probe), **Offline Paste-Reply Analysis** for any GUI/web AI, and an SSRF-hardened **Custom Relay API SSE Probe**.
- **Window Gardener & App Icon Fireworks (macOS + Windows):** Integrates the cross-platform Window Gardener overlay (straw-hat gardener cat growing mossy window-top flowers and butterflies, MIT-licensed from `buyicxp/window-gardener`) and clean-room App Icon Fireworks (read-only local app icon extraction, topmost/desktop layer toggle, procedural WebAudio fireworks, sky blessings, optional AI-done celebration, and automatic zero-idle cleanup).
- **Unified Settings Center IA & Compact Default Pet Scale:** Consolidates all controls into a clean 4-group / 7-tab Settings Center (retiring legacy popups) with a 2×2 Desktop Decor overview, smart Snow ↔ Gardener mutual exclusion, deterministic overlay Z-ordering, and a sleeker `45%` default pet scale (`20%` minimum) with durable scale persistence.

## [2.0.1] - 2026-12-21

### 中文

- **安装包大幅瘦身（`74 MB → ~18 MB`）且 100% 原始画质零损失**：主包内置 2D 小黑核心常驻姿态、眨眼追视、65% 机械键盘敲击、青绳拖拽、收成球与全部音效（离线开箱即用）；35 组 `4K~7K` 超大高阶动作原图（`55.9 MB` 原始无损 PNG，逐像素零重编码）改为通过 `dl.vibepaw.app` 官方专线后台静默拉取、逐文件 SHA-256 校验落盘，且跨版本升级直接复用本地缓存无需重复下载。
- **大设置中心原画包状态管理**：在设置中心「外观与角色」与「系统与关于」新增轻量原画扩展包状态胶囊，实时显示后台同步进度、本地缓存占用，并支持弱网一键重试与按需清理缓存。
- **新版 macOS「输入监控」自动重入列与引导升级**：修复升级后清理失效 TCC 记录因同进程缓存导致 VibePaw 未自动重新出现在「输入监控」列表的问题（改为拉起干净短子进程重新登记）；同步更新引导页以适配新版 macOS 系统设置左下角 `「+」` 添加流程。

### English

- **Slimmer Installer (`74 MB → ~18 MB`) with 100% Original Lossless Artwork:** Bundles core 2D Xiaohei poses, gaze/blink, 65% mechanical keyboard typing, rope drag, ball mode, and audio for full offline readiness, while syncing the 35 large `4K–7K` extended action sheets (`55.9 MB` untouched original PNGs) silently in the background via `dl.vibepaw.app` with per-file SHA-256 verification and cross-update local cache reuse.
- **Settings Center HD Pack Capsule:** Displays non-intrusive sync progress, local cache status, one-click retry, and cache cleanup in Settings Center.
- **Modern macOS Input Monitoring Re-Registration & "+" Guide:** Spawns a fresh short-lived child probe after `tccutil reset` so macOS `tccd` re-lists VibePaw in Input Monitoring immediately, and updates the permission guide for modern macOS System Settings (`+` button workflow instead of Finder drag-and-drop).

## [2.0.0] - 2026-12-21

### 中文

- **2D / 3D 双引擎与原汁原味 2D 小黑**：正式区分 2D 手绘与 3D 软胶角色体系；2D 小黑完整支持 65% 机械键盘与双爪和弦敲击、青色布绳拎起拖拽、360° 泳圈空翻登场、缩成小黑球、撸猫手蓄力蹦伙伴及 15+ 组高阶手绘动作（按需加载 + 45 秒闲置纹理自动回收），并同步接入「小黑 · 暗夜新月」17 态动态指针与星月拖尾。
- **全角色专属桌面小跟班与进化舞台动效**：新增全屏穿透桌面小跟班陪伴层（支持弹弓发射、叠高高、保龄球、围圈睡觉、窗沿停靠与右键扇形菜单），8 大内置角色全部拥有圆润专属伴宠（小黑球、水豚噜噜「橘子怪」、圣诞奶蛙「奶豆」、乌萨奇「奶油兔团」、Hello Kitty「蝴蝶结喵团」、轻松熊「蜂蜜熊团」、迪莫「星光小灵」）；所有 3D 与自定义角色同步获得 360° 空翻/伸懒腰开场与撸猫手蓄力等舞台特技，拖拽保持原生 WebGL 零延迟落稳。
- **独立环绕扇形右键菜单与大视野设置中心**：重构为不遮挡角色的环绕圆弧贴纸扇形菜单（`pet-fan`）与磨砂玻璃双栏大设置中心（`settings-center`），所有角色的交互、外观、声音与性能配置统一收敛。
- **角色自适应非矩形 AI 提醒 HUD 与本地 Token 账单**：AI 进度气泡升级为三套真矢量非矩形形态（「手绘云朵」「随角色变形轮廓」「零框浮字」），支持开始醒目 → 思考自动半透明淡化 → 完成/待确认重新高亮；新增 Antigravity 真实步骤测速、7 日分工具/分类型（输入/缓存/输出）Token 账单页与今日战况海报 Token 分类展示。
- **全屏看视频免打扰、录屏始终出镜与双平台极致优化**：统一三态「看剧免打扰」（默认看全屏视频自动隐藏，录屏软件始终可采集出镜，也可手动关闭在全屏下常驻）；全面优化 macOS 与 Windows 双平台性能（`Path2D` 与渐变缓存、闲置 `0 Hz` 休眠、全屏采样去重、消除 Windows 11 无边框透明弹窗灰边）。

### English

- **Dual 2D / 3D Pet Engines & Authentic 2D Xiaohei:** Cleanly separates 2D hand-drawn and 3D plush pet engines. 2D Xiaohei brings a 65% mechanical keyboard with two-paw chord typing, cyan cloth-rope dragging, 360° swim-ring entrance, ball mode, squish-charge petting to pop out buddies, and 15+ on-demand sprite sheets with 45s LRU texture eviction, paired with the 17-state Moon Cat animated cursor pack and moon trail.
- **Full-Screen Desktop Companions & Universal Stage FX:** Adds a click-through full-screen companion overlay (slingshot, tower stack, bowling, sleep circle, window perching, and radial fan menu) with round species-matched companions for every built-in character (Xiaohei Ball, Lulu's Orange Monster, Naiwa's Naidou, Usagi Bunny Mochi, Kitty Bow Mochi, Rilakkuma Honey Bear, Dimo Star Sprite), plus 360° entrance choreography and petting FX across all 3D and custom pets with lag-free WebGL dragging.
- **Radial Fan Context Menu & Large Settings Center:** Introduces a non-occluding arc sticker context menu (`pet-fan`) and a two-column glassmorphic Settings Center (`settings-center`) unifying per-character and global preferences.
- **Character-Adaptive Non-Rectangular AI HUD & Local Token Ledger:** Replaces the rectangular AI notification box with three SVG silhouettes (Hand-Drawn Cloud, Character-Adaptive Silhouette, Zero-Box Whisper) featuring start/completion prominence and smooth mid-task translucency, accurate Antigravity tok/s estimation, a 7-day per-tool Input/Cache/Output Token Ledger, and share-card token breakdowns.
- **Fullscreen Video Auto-Hide, Screen-Recording Visibility & Mac/Win Optimization:** Unifies fullscreen video auto-hide with Quiet Watch mode while keeping pets visible to screen recorders (`NSWindowSharingReadOnly` / `WDA_NONE`); delivers `Path2D`/gradient caching, `0 Hz` idle sleep, deduplicated fullscreen sampling, and borderless Windows 11 DWM popup polish.

## [1.9.11] - 2026-12-20

### 中文

- **运行稳定性**：加入单实例交接、渲染器心跳看门狗、显示器热插拔恢复和快捷键回退，降低窗口卡死、重复启动与多屏切换异常。
- **小黑 · 2D**：新增独立 Canvas2D 黑猫桌宠，保留原有 3D 小黑，支持键盘敲击、眨眼、注视、抚摸、睡眠和桌面命中测试。
- **桌面工具**：新增本地随手记，并修复存储失败时的状态回滚。改进雪景虚拟显示器过滤和本地 DMG 打包流程。

### English

- **Runtime reliability:** Adds single-instance handoff, renderer heartbeat watchdog, display hot-plug recovery, and shortcut fallback for safer launches and multi-display use.
- **Xiaohei 2D:** Adds an independent Canvas2D black-cat desktop pet while keeping the original 3D Xiaohei. It supports typing, blinking, gaze, petting, sleep, and native hit testing.
- **Desktop tooling:** Adds local quick notes with rollback-safe persistence, improves virtual-display snow filtering, and makes local DMG packaging reliable.

## [1.9.10] - 2026-12-18

### 中文

- **Windows 自动贴边**：修复拖动桌宠时，轮廓已越过屏幕外侧边缘，松手却不探头的问题。往屏幕里拖出后恢复全脸并留在松手位置，透明窗口边和双屏内侧接缝不会吸过去。菜单里的手动贴边仍可用。

### English

- **Windows edge peeking:** Restores automatic peeking when an outward drag crosses the outer screen edge. Drag back in to restore the whole face and leave the pet where you release it. Transparent margins and interior monitor seams do not pull the pet back; manual peeking remains available from the menu.

## [1.9.9] - 2026-12-18

### 中文

- **雪球工坊新增两款小游戏**：在「冬日飘雪 → 玩雪 → 雪球工坊 → 桌面小游戏」选择「雪球保龄球」或「雪球合成」。三球挑战击倒三个雪人，或让同级雪球相撞升级到第八级。每次主动开启 15 秒，切换、Esc、关闭或失焦后归还普通点按。原有叠雪人进度不受影响。
- **Kitty 星杖**：更亮的星尖与实际点击点对齐，丝带特效不会盖住尖端；保留原造型和其他主题。
- **Windows 贴边探头**：真正贴边仍可探头并轻微遮挡；向内拖出就恢复正常姿态，松手不再吸回。透明窗框、屏幕接缝和单独的任务栏不再误触发横向停靠。
- **鼠标右键**：可以右击看得到的头、身体或四肢打开桌宠菜单，不用找键盘。隐藏键盘和透明背景不拦普通点按。
- **桌宠手势**：短按在松手时只反馈一次。轻拖松手在原地落稳，不挪动窗口；快速拖动、取消及减少动态效果模式不播放落稳动画。雪球工坊选完帽子立即归还桌面点按。

### English

- **Two new Snowball Workshop games:** Open Winter Snow → Play → Snowball Workshop. Knock down three snowmen in three throws or merge matching snowballs to level eight. Start each 15-second session yourself. Switching, Escape, closing or focus loss restores normal clicks; snowman-stacking progress stays intact.
- **Kitty's wand:** A brighter tip marks the actual click point without the ribbon covering it. Other cursor themes and the original artwork are unchanged.
- **Windows edge peeking:** A pet still peeks at a true screen edge and can tuck slightly behind it. Dragging inward clears the crop before release, and releasing no longer snaps the pet back. Transparent window margins, monitor seams and the taskbar alone don't trigger lateral docking.
- **Right-click menu:** Right-click the visible head, body, or limbs to open the pet menu without aiming for the keyboard. Hidden keys and transparent areas do not intercept ordinary clicks.
- **Pet gestures:** Short presses react once on release. Slow drags settle in place without moving the window; fast drags, cancellation and reduced motion skip the animation. Picking a snowman hat restores normal desktop clicks immediately.

## [1.9.8] - 2026-12-16

### 中文

- **Mac 安装**：打开 DMG 后把 VibePaw 拖入「应用程序」即可安装，再从那里打开。没有新增系统权限。
- **动态指针**：导出遇到完全透明的帧时停止应用，保留现有指针，避免换肤后指针不可见。

- **Windows 窗沿与任务栏积雪**：拖动时用 Windows 的实际窗口位置更新雪沿；积雪临时被前方窗口挡住时，只隐藏遮挡范围，移开可见原有雪。任务栏雪、铲雪车和雪屑不越过前面的软件窗口。不同机器上的纵向跟随仍可能有延迟。
- **Windows 左键玩雪**：修复桌面刚获得焦点时，第一下按住拖动容易漏掉的问题。可在已积雪、未遮挡的底部任务栏上沿滚雪球、抬起和叠雪人；鼠标划过不会自己滚，普通窗口点击还是正常点击。
- **在线计数可选**：新安装默认关闭，不弹首启授权。本地「今日战况」照常使用。可识别的旧设置未选择过时，最多提示两次；后台满 72 小时只标记到期，打开偏好才显示补提醒。暂不开启不联网，选「不再提醒」或设为关闭后不会自动重开。
- **官网统计的口径**：按宠物展示参与统计的在线会话估算，不是全部用户数或独立用户数。

### English

- **Mac installation:** Drag VibePaw into Applications from the DMG, then open it there. No new system permissions are needed.
- **Animated cursors:** Reject an export with an empty frame without replacing the existing cursor, helping prevent an invisible pointer after changing themes.

- **Windows window and taskbar snow:** Snow uses Windows’ measured window position while dragging. Temporary cover hides only the obstructed portion; the original pile returns when revealed. Taskbar snow and plows stay behind apps. Some systems may still show vertical-follow delay.
- **Windows snow play:** Restores a first held drag after the desktop takes focus. Roll, lift, and stack on the exposed snowy edge of a supported bottom taskbar; hovering does not roll snow, and normal app clicks still pass through.
- **Optional online counting:** Off on fresh installs without a startup permission prompt. Local daily activity still works. Recognized unfinished older settings get at most two reminders, at least 72 hours apart. Reaching the interval in the background only marks it due; a follow-up appears in Preferences. Declining permanently or turning it off does not enroll you.
- **Website count:** Estimates participating online sessions by pet type, not all users or unique people.

## [1.9.7] - 2026-12-15

### 中文

- **外接显示器飘雪**：默认关闭。扩展桌面后，可在「冬日飘雪 → 设置」开启一块外接显示器的独立飘雪和积雪。副屏不抢鼠标、无音效，玩雪和手动节庆仍在主场景运行。
- **Mac 程序坞圆角**：上沿的松雪贴着左右圆角自然滑落；地面积雪向两侧底部露空的圆角平滑收薄，中间仍被程序坞遮住，不盖图标。
- **Windows 冬日飘雪**：任务栏上方的积雪不盖住前面的窗口。拖动窗口时，雪沿跟随更紧；静止窗沿积满后，厚薄不一，边缘会自然落下一点粉雪。
- **全屏播放**：识别浏览器无边框全屏，暂停该屏的雪景和玩雪。退出后，同一场景的积雪继续保留，不从头开始。退出应用不保存桌面雪堆。
- **光标特效**：修复 Windows 把零面积工具窗口误当成全屏窗口，导致已开启的拖尾和主题点击特效不显示。原生光标主题和特效仍可分别开关。
- **冬日菜单与节庆**：面板跟随桌宠主题配色，窄窗口不再裁掉玩法提示。雪橇新增可选的 2 分钟间隔，原有设置不变；礼物更可靠地落在有空位的位置，小剧场会适应更窄的桌面空位。
- **Mac 自动更新**：应用内更新成功后，等待旧进程退出再打开新版。仍从系统正常入口启动，不改动系统授权。

### English

- **Snow on an external display:** Off by default. Enable independent snowfall and accumulation on one additional display in Winter Snow Settings. This view is silent and click-through; interactive snow play and manual events stay on the main snow display.
- **Rounded Mac Dock edges:** Powder slides along both upper shoulders. Ground snow tapers into the exposed lower corners without covering the center of the Dock or its icons.
- **Winter snow on Windows:** Taskbar snow no longer covers windows in front of it. Snow follows a dragged window more closely; accumulated snow develops an uneven edge and occasionally sheds a small amount of powder.
- **Fullscreen playback:** Detects borderless browser fullscreen and pauses the snow scene and input on that display. Exiting fullscreen preserves piles in the running session. Piles are not saved when the app quits.
- **Cursor effects:** Fixes a Windows fullscreen false positive caused by zero-area helper windows that could suppress enabled trails and themed click effects. Native cursor themes and desktop effects remain separately configurable.
- **Winter controls and events:** The panel uses the selected pet theme and no longer clips play hints in narrow windows. The sleigh can optionally run every two minutes without overwriting existing preferences. Gifts land more reliably, and the snowbank theater fits smaller clear areas.
- **Mac updates:** After a successful in-app update, the new version opens only after the old process exits. Launch respects the normal system authorization rules.

## [1.9.6] - 2026-12-15

### 中文

- **冬日飘雪面板**：用「飘雪、玩雪、装饰、设置」四页整理常用功能，高级选项按需展开。
- **雪岸小剧场**：六位角色轮换演四场小戏。可以手动观看，也会在合适的桌面空档自动播放短版；正在玩雪或没有安全空位时会跳过。工坊计时结束后可以手动观看，不会清掉原进度。
- **驯鹿雪橇**：保留手动召唤。新配置默认五分钟一趟，之前保存的间隔不变。普通载人航班最多投一批礼物，圣诞夜邮仍独立运行。
- **左键玩雪**：修复 macOS 刚移入积雪就点击时容易漏触发的问题。暂停雪球工坊后可以继续自由滚雪，回到工坊时保留进度。有积雪的底部 Dock／任务栏上沿可直接按左键拖动，不用先开启限时模式。需要现有鼠标监听；不拦截原生点击，系统仍可能响应桌面拖选。侧置、自动隐藏或无法确认的底栏仍用限时入口。
- **主题点击特效**：七套光标的桌面短按按主题显示效果，例如噜噜的橘汁、奶蛙杖尖掉落的糖果，以及 Kitty 星杖尖的丝带蝴蝶结。拖动和长按不触发短按特效；完整角色动作可在光标工坊体验。

### English

- **Winter snow controls:** Four tabs separate snowfall, play, decorations, and settings. Advanced controls expand on demand.
- **Snowbank theater:** Six characters rotate through four short scenes. Start a show manually or catch a shorter automatic performance when there is room. Automatic shows skip busy or obstructed areas. Timed-out workshops no longer block manual shows or lose their progress.
- **Reindeer sleigh:** Manual launch is still available. New settings default to five minutes; saved intervals are preserved. A regular Santa flight now drops at most one batch of gifts, separate from Christmas Night Mail.
- **Snow play:** Fixes missed clicks when entering snow and pressing quickly on macOS. Pause the workshop to roll snow freely, then resume without losing your progress. When snow builds up on the top edge of a bottom Dock or taskbar, hold the left mouse button and drag without starting timed mode. This uses existing mouse monitoring and lets clicks pass through, so dragging may also select desktop items. Use timed mode for side-mounted, auto-hidden, or unconfirmed bars.
- **Themed clicks:** Seven cursor themes now give short desktop clicks distinct effects, such as Lulu's orange splash, Santa Naiwa's candy, and Kitty's ribbon bow. Holding and dragging do not fire short-click effects. Full character reactions are available in the Cursor Workshop.

## [1.9.5] - 2026-12-15

### 中文

- **冬日飘雪**：窗口收窄或最小化时，失去支撑的雪会掉下来。连续触发「暴雪爆发」后也为落雪保留空间。圆角窗口的雪沿随弧面变薄；macOS 程序坞圆角不明确时，松雪从边缘滑落。
- **窗沿落雪**：摇动窗口时，积雪会以松散的雪屑和细粉飘落。手动滚雪球和堆雪人的玩法不受影响。
- **雪球工坊**：按住左键在绿雪道上滚雪，松开后再抓起雪球，拖到金星处叠放。堆好三层就能选帽子。只移动鼠标不会滚雪。
- **圣诞夜邮**：点「出发」看驯鹿把小屋送上雪沿，摇一摇窗口，灯光会接力亮起。窗沿彩灯改为单独开关，默认只挂在桌面顶部。
- **光标和内存**：修复部分桌面上拖尾与点击涟漪不显示的问题。Windows 在雪景隐藏时释放画布缓冲；圣诞奶蛙建模减少临时对象，造型不变。

### English

- **Winter snow:** Snow falls from a window when it shrinks or minimizes, even after repeated blizzards. Snow tapers on rounded window edges. Where the macOS Dock outline is uncertain, loose flakes slide off the ends.
- **Loose snow:** Shake a window to scatter small tufts and powder from the ledge. This visual change leaves rolling snowballs and building snowmen untouched.
- **Snowball Workshop:** Hold the left mouse button to roll snow along the green lane. Release, pick up the ball, and drop it on the gold star. Stack three balls to choose a hat. Hovering alone no longer rolls snow.
- **Christmas Night Mail:** Start a delivery to see reindeer bring tiny houses to snowy ledges. Shake a window to pass the glow along. Window lights are now optional; by default, only the desktop’s top edge is lit.
- **Cursor effects and memory:** Restores missing trails and click ripples on affected desktops. Windows releases canvas buffers while the snow scene is hidden. Santa Naiwa’s model uses fewer temporary objects without changing its shape.

## [1.9.4] - 2026-12-14

### 中文

- **7 套原生动态光标恢复流畅可见动画与眨眼（macOS + Windows）**：修复全部 7 套 17 态原生光标 8 帧导出动作幅度过小，以及其中 6 套眨眼没有触发的问题。原有 7 套造型、道具指针与热点锁死全部保留。全 952 帧四边零裁边。关掉软件后，系统原生指针依然清晰灵动。
- **新增可选「桌面全局光标拖尾 + 点击涟漪」双端开关**：光标工坊新增暖纸控制卡。桌面拖尾与点击涟漪都默认关闭，按需开启。7 套角色自动匹配预烘焙粒子与星环配色。零新增系统权限。鼠标静止 500ms 后自动停帧，绘制占用为 0%。系统安全输入、隐私模式、密码框、锁屏与全屏会自动隐身并清空画布。
- **彻底修复 Windows 指针备份报错，并新增暖纸「指针恢复手记」**：统一 Windows 指针 8 态实时检测与前端中文状态胶囊，修补 guard 误清有效备份的隐患，并支持 v1.9.1 及更早的三文件旧版备份安全迁移。新增 90 秒一次性令牌二次确认的「改用 Windows 内置指针」，以及一键打开系统指针设置。光标工坊同时补齐全页暖咖暗色模式，不再停在原始英文报错里。

### English

- **Seven native animated cursors regain a visible motion and a blink (macOS + Windows)**: Fixes the undersized 8-frame export on every 17-state native cursor, and the blink that never fired on six of the seven packs. All seven original looks, prop pointers, and locked hotspots stay intact. All 952 frames stay clear of every edge. After you quit, the system-native cursors remain crisp and lively.
- **Optional desktop-wide cursor trail and click ripple, switched on each platform**: The Cursor Workshop adds a warm-paper control card. The desktop trail and the click ripple both start off, and turn on only when you choose them. All seven characters match their pre-baked particle and star-ring colors automatically. No new system permission is added. After the pointer rests for 500 ms, drawing stops and the idle cost is 0%. Secure input, privacy mode, password fields, the lock screen, and fullscreen hide the effect and clear the canvas.
- **Windows pointer-backup errors are fixed, with a warm-paper Pointer Recovery Journal**: Windows pointer state is now one live check across eight states, shown in Chinese status capsules. The guard no longer clears a backup that is still valid, and backups from v1.9.1 and earlier migrate safely from the old three-file layout. "Use the built-in Windows pointers" asks for a second confirmation with a one-time 90-second token, and one click opens system pointer settings. The Cursor Workshop also gains a full-page warm-coffee dark mode, so the old English error dead-end is gone.

## [1.9.3] - 2026-12-14

### 中文

- **7 套 × 17 态原生动态光标与光标工坊互动升级**：全部 7 款内置角色（水豚噜噜、圣诞奶蛙、迪莫、乌萨奇、Hello Kitty、轻松熊、小黑）配齐 17 态原生动态光标。新增光标工坊互动试玩区。菜单与官网同步显示 7 套动态光标，并兼容旧版 5 套 Windows 恢复备份。
- **圣诞奶蛙 V7 体验定版与向上/向右追视增强**：整合圣诞奶蛙 V7 造型与帽尖落雪彩蛋，增强抬头、右转与右上方指针追视。指针停住约 3.5 秒后平滑回到待机，打字与密码捂眼仍然优先。
- **拖窗逐段抖雪与桌面交互优化**：单次快拖不再清空积雪；快速左右往返约 0.63 秒逐段脱落积雪。飘雪面板新增桌面图标留白选项，并同步优化双平台快捷键提示与窗口遮挡、缩放。
- **本地「键鼠自检」与官网下载防回退**：控制中心顶部新增「试一下」键鼠自检，零新增系统权限，绝不记录或上传键名，隐私与密码护盾保持保护。官网与工坊在镜像滞后时清晰显示「镜像待同步」，绝不把 GitHub 官方安装包降级。
- **Windows 底层安全与稳定性加固**：`safe_fs` 改为真实卷 GUID 根逐段句柄锚定，并兼容 verbatim 盘符，防止高祖先 junction 越界建目录。`token_stats` 优化 Windows SHA-256 预算，`input_win` 升级支持 UIA2。

### English

- **Seven packs × 17 native animated cursor states, plus a more interactive Cursor Workshop**: All seven built-in characters (Capybara Lulu, Santa Naiwa, Dimo, Usagi, Hello Kitty, Rilakkuma, and Xiaohei) now ship a full 17-state native animated cursor. Adds an interactive try-it area in the Cursor Workshop. The menu and website both show all seven animated packs, and Windows restore still accepts a backup from the previous five packs.
- **Santa Naiwa V7 experience lock-in, with stronger upward and rightward gaze**: Brings in the Santa Naiwa V7 look and the hat-tip snowfall easter egg, and strengthens looking up, turning right, and tracking a pointer toward the upper right. After the pointer rests for about 3.5 seconds, the pet eases back to idle. Typing and the password eye-cover still take priority.
- **Segmented snow-shed while dragging windows, and desktop interaction polish**: One quick drag no longer clears the snowbank. Fast left-right passes of about 0.63 seconds shed accumulated snow in segments. The snow panel adds a desktop-icon margin option, and both platforms get clearer shortcut hints plus window occlusion and scaling fixes.
- **Local keyboard-and-mouse self-check, and downloads that never roll back**: The Control Center header adds a "Try it" input self-check. It requests no new system permissions, never records or uploads key names, and stays behind the privacy and password shields. When a mirror lags, the website and Workshop show "Mirror syncing" (「镜像待同步」) and never downgrade the official GitHub installer.
- **Windows low-level security and stability hardening**: `safe_fs` now anchors directory creation to per-segment handles on the real volume GUID root and accepts verbatim drive prefixes, so a high ancestor junction cannot escape and create directories outside the root. `token_stats` tightens the Windows SHA-256 budget, and `input_win` adds UIA2 support.

## [1.9.2] - 2026-12-13

### 中文

- **圣诞奶蛙专属 17 态动态鼠标光标与暖奶油红绒自适应配色**：新增第 5 套 17 态动态光标，桌面指针工作室与官网 60fps 光标实验室同步可用。双窗主题升级为「暖奶油手账 × 复古圣诞红绒」，其余 6 款内置角色配色保持不变。
- **Windows 10 / Windows 11 深度适配与安全加固**：补齐 Windows 10 2004+ / Windows 11 录屏隐藏雪花（`WDA_EXCLUDEFROMCAPTURE`，并以 build 19041 为门槛，避免旧系统出现黑框）；修复 175% 分数 DPI 下的雪景几何；去掉 Windows 11 圆角边框并适配多屏底部任务栏；用 NTFS 句柄锚定 `.ani` 光标的原子恢复，并加上断电持久化屏障；固定 NSIS 模板以保护跨账户安装；Windows 键名隐私改为 Fail-Closed。
- **冬日飘雪面板吸顶顶栏**：标题栏与 `[×]` 按钮在滚动全程保持吸顶、随时可点。移除底部来源仓库标注，并随安装包附带 `THIRD_PARTY_NOTICES.md`。
- **桌面音效与 AI 测速体验升级**：重塑可听的暖木敲击音效。开启时即播放三音风铃，菜单保持展开，慢恢复防止重入。AI 测速全面切换为诚实 6 态协议，配合 5 工具校准与增量偏移读取。
- **角色展示排序优化**：水豚噜噜置于第 1 位，圣诞奶蛙置于第 2 位，黑猫「小黑」移至末尾。老用户当前选中的角色保持不变。

### English

- **Santa Naiwa's exclusive 17-state animated cursor and warm cream × vintage red-velvet theme**: Adds a fifth 17-state animated cursor pack in the desktop Pointer Studio and the website's 60fps cursor lab. Both windows now use the "warm cream journal × vintage Christmas red velvet" theme, while the other six built-in characters keep their existing palettes.
- **Deep Windows 10 / Windows 11 adaptation and security hardening**: Hides snow from capture on Windows 10 2004+ and Windows 11 with `WDA_EXCLUDEFROMCAPTURE`, gated at build 19041 so older systems do not show a black frame. Fixes snow geometry at 175% fractional DPI, removes Windows 11 rounded borders, and adapts to bottom taskbars across multiple monitors. Restores `.ani` cursors atomically through an NTFS handle anchor with a power-loss persistence barrier, pins the NSIS template for cross-account protection, and fails closed on Windows key-name privacy.
- **Sticky header on the winter snow panel**: The title bar and `[×]` button stay pinned and clickable for the whole scroll. The footer source-repository credit is removed, and `THIRD_PARTY_NOTICES.md` ships with the package.
- **Desktop sound and AI speed-test experience**: Rebuilds an audible warm-wood click. Enabling it plays a three-note chime, keeps the menu open, and uses a slow restore to prevent re-entry. AI speed tests now use an honest 6-state protocol, five-tool calibration, and incremental offset reads.
- **Character gallery order**: Capybara Lulu is first, Santa Naiwa is second, and the black cat Xiaohei moves to the end. A returning user's currently selected character stays unchanged.

## [1.9.1] - 2026-12-13

### 中文

- **冬日飘雪 v2 完全重写**：消除闪屏，截屏默认能捕捉到飘雪，雪花按桌面窗口真实 `zOrder` 被遮挡。修复 macOS 原生 KVO 崩溃和满屏飘雪贴顶的问题（`layer=26` / `Y=0`），稳态 CPU 占用从约 72% 降到不足 2%。
- **圣诞奶蛙 1:1 像素叠图精雕**：仅在打字时平滑显出键盘，持续移动鼠标才短暂显出鼠标。光标移向左侧时，还原原版 1:1 侧身瞟向用户的神态。桌面端、官网和文档统一采用「圣诞奶蛙」。
- **全栈 P0/P1 稳定性与安全加固**：
  - 消除托盘 AB-BA 死锁。AI 监控在冷启动或禁用时默认不启动采集；跨进程写入不再丢失宠物库数据，覆盖确认强绑定到精确的宠物 ID。
  - 保护工坊草稿，桌面提醒不再遮挡桌宠，优化 8 款 3D 桌宠（含自创桌宠）在 125% 缩放下的性能。
  - 安装脚本独立从 GitHub 获取权威 SHA-256 摘要并校验安装包，安装失败可原子回滚。Claude Hook 保留用户编辑过的指纹和自定义钩子，`--dry-run` 不输出敏感设置或命令正文。
  - 下载续传严格校验 `If-Range` 并保留 `416` 响应及 `Content-Range`；发布工作流彻底移除遗留 R2 任务。

### English

- **Winter Snow v2, rebuilt from scratch**: Eliminates flicker, makes snow visible in screenshots by default, and respects the desktop's actual window `zOrder` for occlusion. Fixes the native macOS KVO crash and full-screen snow getting stuck at the top (`layer=26` / `Y=0`). Steady-state CPU usage drops from about 72% to under 2%.
- **Santa Naiwa, refined against a 1:1 pixel overlay**: The keyboard fades in only while typing, and the mouse appears briefly only after sustained pointer movement. Moving the pointer left restores the original pixel-matched sideways glance. The desktop app, website, and docs now consistently use the Santa Naiwa name.
- **Full-stack P0/P1 stability and security hardening**:
  - Eliminates the tray's AB-BA deadlock. AI monitoring fails closed at cold start or when disabled. Concurrent processes no longer lose pet library data, and overwrite confirmation is bound to the exact pet ID.
  - Protects Workshop drafts, keeps all desktop notifications clear of the pet, and improves performance at 125% scaling across all eight 3D pet renderers, including custom pets.
  - The installer independently verifies SHA-256 digests from GitHub and rolls back atomically on failure. Claude Hook preserves edited fingerprints and custom hooks; `--dry-run` redacts sensitive settings and command contents.
  - Resumed downloads validate `If-Range` and preserve `416` responses and `Content-Range`. The release workflow no longer contains any legacy R2 jobs.

## [1.9.0] - 2026-12-12

### Added
- **全新 3D「圣诞奶蛙（Santa Naiwa）」桌宠**：替换原帽兜娃娃。老用户配置自动无感迁移。标志性 3/4 侧身扶肚攥礼袋，目光瞟向用户。紧凑键盘零遮挡鼠标。全动作与暖圣诞纸感配色已适配。
- **全新「圣诞飘雪与桌面互动特效」跨平台精华版**：改编自 MIT 开源项目 [SnowTale](https://github.com/zeyu-snowtale/SnowTale)（Copyright (c) 2026 Shi Yike. Copyright (c) 2026 SnowTale Contributors）。支持 macOS 与 Windows 三层暖夜飘雪、零辅助功能权限的多窗口 / Dock / 任务栏积雪与拖拽晃落、悬停滚雪球堆雪人、4 套圣诞彩灯、落礼圣诞树、4 款涂装铲雪车、驯鹿雪橇派礼。0 KB 纯合成轻柔铃声默认静音。功能默认关闭，全屏自动隐身并省电降帧。

## [1.8.2] - 2026-12-11

### Added
- **Cursor（Grok Build）与 Grok CLI 实时 AI 对话提示与 Token 统计**：Cursor / Grok Build 桌面端使用只读 VFS 直读预验的 WAL 句柄，以 SHM `mxFrame` 锚定一致快照，并通过 `SQLITE_LIMIT_LENGTH` 限制读取长度，不锁库、不读取凭据。`cursor-agent` / Grok CLI 支持空闲、思考、执行、待确认拍板、已完成五态；Grok CLI 接入今日 Token 统计与实时 `tok/s`。桌面暖纸气泡、全部 12/12 个监控子项及深浅两色战报卡同步支持。

### Fixed & Hardened
- **默认桌宠改为水豚噜噜**：在启动统计和提示写入存储前识别新旧安装，修复新装空存储被误判为老用户而回落迪莫的问题。新装及无效配置从首帧展示水豚噜噜，未知或自创宠的战报回退暖琥珀纸感配色，冷启动不闪烁；老用户手动选择的迪莫持久化配置不被覆盖。
- **CI 稳定性加固**：修复 Windows 和 macOS 桥接服务满载返回 `503` 后的断连测试，消除 `ConnectionReset` / `ConnectionAborted` 导致的偶发失败。

## [1.8.1] - 2026-12-11

### Fixed & Improved
- **鼠标美化光标彻底去除多余白边**：移除外圈 24 方向纯白贴纸垫底，将直 Alpha 全透明像素的 RGB 归零，深色和中色背景不再出现白边或白晕。完整保留水豚噜噜 / 轻松熊 / Hello Kitty / 乌萨奇 4 套主题的原有造型、墨线轮廓、内部白色细节、4×17 热点与 8 帧动画，桌面端与官网光标实验室同步生效。
- **官网与 3D 工坊视觉与布局体验打磨**：修复工坊滚屏时卡片重叠及左栏留白，左右栏底部像素级齐平；重新设计首页与广场的「在线陪伴」暖纸卡片和 9 大物种骨架亮点展示。

## [1.8.0] - 2026-12-10

### Added
- **3D 创意工坊新增 9 大真实物种雕塑骨架（`bodyArchetype`）**：经典猫、水豚吐司、微笑柴犬、梨形垂耳兔、胖墩小熊、锯齿背脊肉翼幼龙、无耳立体扁嘴蛋形胖鸭、分叉鳍尾云鲸、复古 CRT 发光屏小机甲。每种都有独立轮廓，不再是单一猫壳换色。
- **0 元 [3D 工坊分享广场](https://vibepaw.app/plaza) 正式上线**：由 `api.vibepaw.app` 提供服务，使用单个共享离屏 WebGL2 渲染器生成缩略图，并用 IndexedDB 缓存。确认后可一键发布，输入 `VP-XXXXXX` 领养码可先安全预览再领养；AI Agent [`SKILL.md`](https://vibepaw.app/SKILL.md) 同步支持 9 大物种创作。
- **官网与桌面端上线匿名全球陪伴大盘**：首次暖纸告知经确认并保存后才发送心跳；桌面菜单可一键关闭，写盘失败会明确提示并可重试。公开大盘展示估算活跃陪伴会话，不把它当作人数或设备数。

### Fixed & Security
- **安全边界与稳定性增强**：单 Worker 软预算触发时暂停 API 写入，活跃会话续报防抖，修复 Windows CI 的 CRLF 测试兼容问题，并补齐 v1.7.0 文档同步。

## [1.7.0] - 2026-12-09

### Added
- **AI Agent 声明式 3D 捏宠协议（Blueprint Schema）** (`src/pet/pet-blueprint.js`, `src/pet/live3d-custom.js`, `src/pet/theme-kit.js`, `tests/{pet-blueprint.test.mjs,cross-layer-p1-schema.test.mjs}`):
  - 为外部 AI Agent 提供纯 JSON 声明式捏宠协议：16 款盲盒基底体型、10 色语义色板、6 类语义贴片（`chest-heart` 胸前小爱心 / `cheek-stars` 双颊小星贴 / `forehead-gem` 额头星芒宝石 / `floating-orbs` 双侧浮空光球 / `eyebrow-dots` 豆豆萌眉 / `mini-ribbon` 头顶迷你星环）与 6 个积木锚点，零基础即可一句话捏出 3D 手办级自创桌宠。
  - 内置 6 条防翻车硬护栏（头身比例与体型数值钳制、配件/耳朵/眼镜/口罩 4 组穿模互斥自动消解、头部积木面部保护区、积木防悬浮径向包络、潮玩配色柔化、描边与眼睛对比度兜底），配合脏标记（dirty-flag）无闪烁热更新管线与 2× 确定性手办快照 API，跨 Rust / JS / SKILL 三层 schema 严格对齐。

### Added & Security
- **默认关闭的安全双模 HTTP/Stdio 捏宠 MCP 与通用 Agent 接入** (`src-tauri/src/{mcp.rs,bridge.rs,custom_pets.rs,lib.rs}`, `SKILL.md`, `docs/SKILL.md`, `src/{app.js,pet-menu.js,index.html,pet-menu.html}`, `tests/agent-mcp-skill.test.mjs`):
  - **Streamable HTTP MCP（`POST /mcp`）+ REST v1（`/api/v1/*`）第三方 Agent 通道**：出厂默认关闭，开启时生成独立 256-bit OS CSPRNG 鉴权令牌（写入本机 `api.curl`）；仅暴露 7 项纯捏宠工具，零暴露文件系统、Shell、隐私护盾与 AI 额度等高危指令面。
  - **Stdio `vibepaw --mcp` 本地开发者通道**：面向本机开发者的 14 工具通道（7 项桌面陪伴工具 + 7 项捏宠工具），不向第三方 Agent 承诺。
  - 配套官网 `vibepaw.app/SKILL.md` 通用 Agent 接入文档，兼容豆包 / WorkBuddy / Claude Code / Codex / Cursor / OpenClaw，并提供本地无密钥能力发现文件 `agent-discovery.json`。
- **桌面端安全交互闭环** (`src-tauri/src/{custom_pets.rs,bridge.rs,safe_fs.rs,lib.rs}`, `src/{app.js,pet-menu.js}`, `tests/{agent-malicious-corpus.test.mjs,cross-layer-p1-schema.test.mjs}`):
  - 所有 Agent 捏宠请求默认纯 `preview` 预览零落盘；覆盖已有宠物与微调操作必须经 `main` 主窗口非模态桌面确认，确认后的覆盖与 patch 保留撤销快照（新建自创宠直接入库，不保留撤销快照）；自创宠存满 48 只即返回 409，绝不自动淘汰旧宠。
  - Agent 入站事件采用一次性待取队列，密钥零经事件通道传输；文件系统层全面加固：Unix 侧 `openat`/`renameat` 防 TOCTOU，Windows 侧 `CreateFileW` 后立即防护临时文件、句柄级重解析点（reparse point）检测、原子写入 no-clobber 与 RAII 清理，并引入 `DeadlineReader` 与 authoritative `agent-api.json` 提交顺序。
- **全 8 款角色「AI 托腮思考」姿态与 24.5Hz 纯 Web Audio 摸头呼噜** (`src/pet/live3d-{dimo,cat,doll,usagi,hellokitty,rilakkuma,capybara,custom}.js`, `src/sfx.js`, `tests/ai-thinking-pose.test.mjs`):
  - 全部 7 款内置角色 + 工坊自创角色新增 `aiThinking` 托腮思考姿态与思考气泡可见性控制，捏宠 / AI 处理中时自然托腮。
  - 全新 24.5Hz 纯 Web Audio 合成的摸头呼噜音效（零音频资源文件），摸头安抚即时触发温暖呼噜反馈。

## [1.6.14] - 2026-12-09

### Improved
- **桌面端弹出菜单「给 VibePaw 点个 Star」一级入口外置** (`src/{pet-menu.html,index.html,style.css}`, `src-tauri/src/lib.rs`, `tests/pet-theme.test.mjs`):
  - 将「给 VibePaw 点个 Star」从「偏好与工具」折叠抽屉移至桌面弹出菜单一级主界面（32px 轻巧单行，支持全 7 款内置角色及自创宠自适应暖纸感配色、抽屉内去重、菜单窗口高度自适应零裁切）。

## [1.6.13] - 2026-12-09

### Added & Improved
- **macOS「输入监控」重授权体验升级** (`src-tauri/src/input_mac.rs`, `src/{perm-guide.html,perm-guide.js,perm-guide-ui.js}`, `tests/perm-guide-ui.test.mjs`):
  - 新增暖奶油手账三态权限引导卡（首次安装 / 覆盖更新后重授权 / 授权成功自动生效），支持用户显式点击一键清理失效旧 TCC 条目并直达系统设置，授权后自动识别并平滑重启生效，启动检测严格只读零副作用。
- **自动更新全链路可靠性修复与边缘缓存源码升级** (`src-tauri/src/updater.rs`, `src-tauri/tauri.conf.json`, `src/{updater.js,updater-scheduler.js}`, `scripts/finalize-latest-json.mjs`, `workers/vibepaw-dl/worker.js`, `.github/workflows/release.yml`):
  - 修复多源更新检测短路问题，改为全候选多源择优，新增启动延迟 + 4 小时定时 + 休眠唤醒 + 断网恢复自动轮询与结构化错误提示；启用 `requireSignedVersion` 强验签、草稿发版待 `latest.json` 校验通过后原子转正式发布，并同步升级 `dl.vibepaw.app` 边缘缓存 Worker 源码。
- **桌面端弹出菜单极简瘦身 (-45.5%)、零打扰开机自启引导与水豚噜噜眼部优化** (`src/{pet-menu.html,pet-menu.js,autostart-nudge.js,pet/live3d-capybara.js}`, `docs/assets/pets/`, `tests/{autostart-nudge.test.mjs,capybara-eye-shader.test.mjs}`):
  - 重构桌面端弹出控制中心为 2×2 快捷瓷砖 + 5 格紧凑开关条 + 可折叠抽屉，高度大幅精简 **-45.5%**；新增两处零打扰适时开机自启轻提示；优化水豚噜噜柔和上眼线去除下眼圈黑影并刷新官网角色肖像。
- **AI 状态提示框彻底稳态防抖与全角色暖纸感双窗自适应主题** (`src/{hud-layout.js,pet-theme.js,app.js,pet-menu.js,style.css}`, `tests/{hud-layout.test.mjs,pet-theme.test.mjs}`):
  - 移除 `render()` 内逐帧追踪 3D 头顶坐标的 HUD 重排，改为基于角色静态轮廓与贴边状态的稳态锚点，并锁定双行卡片宽高、`tabular-nums` 速率徽章与单行省略截断，达成全速率与长短标题下 `Δx/Δy/Δw/Δh = 0px` 零抖动。
  - 为全部 7 款内置角色（水豚噜噜、小黑、迪莫、帽兜娃娃、乌萨奇、Hello Kitty、轻松熊）及 3D 工坊自创角色配备浅色手账纸面（明度 ≥ 93%、WCAG AAA 主墨 / AA 次墨与 CTA 对比度门禁），主窗口气泡与独立弹出菜单无缝同步配色。

### Security
- **全面安全加固** (`src-tauri/src/lib.rs`, `src-tauri/src/input_mac.rs`, `src-tauri/capabilities/default.json`, `src/app.js`):
  - 为菜单与托盘内部事件全面启用 256-bit 主窗口独占令牌鉴权，严格收口次级窗口 `capabilities/default.json` 最小权限边界（禁止非主窗口调用进程重启或自启动权限），并为本地状态文件引入防符号链接校验与 `0600` 原子写入。

## [1.6.12] - 2026-12-09

### Fixed & Improved
- **Capybara Lulu 贴边躲猫猫与肩臂连接底层彻底打磨** (`src/pet/live3d-capybara.js`, `docs/pet/live3d-capybara.js`, `tests/capybara-edge-peek.test.mjs`):
  - 消除肩部亚体素细缝（`kb=0.062` / `kw=0.135` + 肩带拉普拉斯平滑）、臂根倒锥与肩顶凹陷台阶，贴边躲猫猫与日常姿态肩臂过渡更圆润自然。
  - 全模式达成 `FLIP = 0`、`headPen = 0`、`torsoPen = 0` 与 `wristRoll = 0`，新增 4816 顶点 Surface Nets 自动化防回归门禁，确保桌面日常姿态零回归。
- **VibePaw 官网（`vibepaw.app`）重构与下载区极简收口** (`docs/{index.html,demo.css,demo.js,workshop.html,workshop.js,download-helper.js}`):
  - 将分散在 4 处的 22 个下载控件四合一收拢为底部单张 OS 分段 Tab 卡（桌面高度 `-65.8%`、移动 `-71.6%`），内嵌默认折叠的 macOS 一行免隔离直装与豆包电脑版 / WorkBuddy AI 一句话安装抽屉。
  - 中部全面升级为 7 款 3D 手办画廊 + 网页内 60fps 实时 17 态动态光标实验室 + 2×2 互动 Bento 墙（真实密码框捂眼、三态桌角 AI HUD、贴边躲猫猫、内嵌双主题 960×600 今日战报 0 弹窗）+ 4 款盲盒 3D 捏宠直达展架。

## [1.6.11] - 2026-12-08

### Fixed & Hardened
- **Canonical macOS Ad-Hoc Bundle Codesign, CI Verification Gate & MCP Path Fix** (`src-tauri/tauri.conf.json`, `.github/workflows/release.yml`, `README.md`, `README.en.md`, `scripts/homebrew-cask.rb`):
  - Enabled explicit Tauri bundle ad-hoc signing (`bundle.macOS.signingIdentity = "-"`, `APPLE_SIGNING_IDENTITY: ${{ secrets.APPLE_SIGNING_IDENTITY || '-' }}`) so both Apple Silicon (`aarch64`) and Intel (`x86_64`) `.dmg` and updater `.app.tar.gz` bundles ship with a complete bundle seal (`Identifier=com.arong.vibepaw`, `Sealed Resources version=2`, and `Contents/_CodeSignature/CodeResources`), eliminating the legacy `code has no resources` malformed linker half-signature and unsigned Intel bundle defect while improving macOS Input Monitoring permission stability.
  - Added a strict `Verify macOS bundle codesign gate` CI step in `.github/workflows/release.yml` that mounts every generated `.dmg` and extracts every `.app.tar.gz` to assert `codesign --verify --deep --strict`, `Identifier=com.arong.vibepaw`, `Sealed Resources version=2`, and `CodeResources` before publishing any release artifact.
  - Corrected the macOS MCP binary path casing across `README.md`, `README.en.md`, and `scripts/homebrew-cask.rb` to `/Applications/VibePaw.app/Contents/MacOS/vibepaw`.

### Added & Improved
- **Zero-Dependency Quarantine-Free macOS One-Line Installer (`https://vibepaw.app/install.sh`)** (`docs/install.sh`, `docs/_headers`, `scripts/check.mjs`, `tests/install-sh.test.mjs`):
  - Launched a pure POSIX `sh` installer (`curl -fsSL https://vibepaw.app/install.sh | sh`) that auto-detects Apple Silicon and Intel Macs (including Rosetta `sysctl.proc_translated` correction so arm64 Macs running x86_64 shells still receive the native `aarch64` build), fetches the latest `dl.vibepaw.app` release manifest with strict URL allowlist validation and built-in fallback, installs cleanly into `/Applications/VibePaw.app`, strips quarantine attributes via `/usr/bin/xattr -cr`, and launches VibePaw without triggering the macOS "damaged" dialog.
  - Configured `/install.sh` with `Content-Type: text/plain; charset=utf-8` and `Cache-Control: public, max-age=0, must-revalidate` in `docs/_headers`, and wired POSIX syntax, version parity, and 4 `--dry-run` regression tests into `scripts/check.mjs` and `tests/install-sh.test.mjs`.
- **Dual-Channel Direct CDN + GitHub Releases Download Experience Across Website & README** (`docs/{index.html,workshop.html,demo.js,demo.css,workshop.js,download-helper.js}`, `README.md`, `README.en.md`, `scripts/check.mjs`, `tests/download-helper.test.mjs`):
  - Upgraded the `vibepaw.app` hero, Workshop modal, three-platform download cards (macOS Apple Silicon, macOS Intel, Windows x64), and bilingual README download tables to display side-by-side **Direct CDN (`dl.vibepaw.app`, proxy-free)** and **GitHub Releases** exact versioned download links with 0ms built-in fallback parity and automated `check.mjs` enforcement.
  - Added a dedicated macOS quick-install & quarantine-unlock banner on `vibepaw.app/#downloads` with one-click copy buttons for `curl -fsSL https://vibepaw.app/install.sh | sh` and `xattr -cr /Applications/VibePaw.app`.

## [1.6.10] - 2026-12-08

### Improved
- **Warm Stationery Desktop AI/Orca Floating HUD & Cohesive Notification Family** (`src/{style.css,ai-tools.js,app.js,pet-menu.js}`):
  - Replaced dark cold-teal/navy HUD cards, monospace rate frames, and high-saturation equalizer bars with a warm cream paper stationery sticker aesthetic (`rgba(255, 252, 245, 0.96)` → `rgba(252, 244, 230, 0.94)`, soft caramel-oat borders, gentle warm cocoa shadows, and subtle sticker rim glow) that floats clearly and naturally on both light wallpapers and dark IDEs (VS Code / Orca dark windows).
  - Upgraded the explicit `body.resolved-dark` branch to warm latte-cocoa (`#2D231C` with warm almond borders and cream ink `#F8EFE2`), softened all 10 AI tool status dots to low-saturation macaron tones (Orca sage-pine `#569f87`, Antigravity caramel-peach `#df9a57`, Claude terracotta `#d47e63`, etc.), redesigned rate chips into rounded sans-serif warm almond/tangerine capsules with soft bouncing dots, added a soft apricot `待拍板` badge for pending-decision attention cards, and harmonized encouragement bubbles, update toasts, permission tips, and drop hints while preserving `HUD_HEADROOM` zero-occlusion and multi-card stacking.
- **End-to-End Warm Collectible Visual Harmony Across GitHub Storefront** (`assets/download-{macos,windows,web}-{zh,en}.svg`, `assets/{vibepaw-hero.png,vibepaw-hero.en.png,showcase-companion-hud.png}`):
  - Redrew all 6 bilingual README download button SVGs in warm stationery keycap style (deep caramel-cocoa macOS primary button, warm milk-paper Windows card, soft honey-tangerine browser-play card with Capybara tangerine & craft sparkle icon) with zero hardcoded version strings and crisp light/dark GitHub legibility.
  - Updated the floating HUD bubbles inside the bilingual hero banners and companion showcase PNG to match the new warm cream desktop HUD while maintaining version-free static artwork.

## [1.6.9] - 2026-12-08

### Added & Improved
- **Capybara Lulu Organic Non-Uniform Pacing Director & Seamless Sleep Handoff** (`src/pet/live3d-capybara.js`, `docs/pet/live3d-capybara.js`, `src/app.js`, `tests/capybara-pacing.test.mjs`, `package.json`):
  - Introduced `createCapybaraPacingDirector` (`CAPY_PACING_CONFIG`), a 4-tier progressive idle pacing director: zero spontaneous distractions during active typing/mousing/interaction and a 12–18.5s quiet post-input buffer, gentle light-idle micro-motions (subtle ear flicks & glances), restrained medium-idle acts (`balance`, `stretch`, `peek_mouse`, `swing`, `wave_hi`) with heavy-tailed non-uniform cooldowns (`13.5–58s`, `0%` consecutive repeats, natural CV ≥ 0.28), unhurried deep-idle lounge poses (`21–49s` dwell), and seamless `270s` sleep handoff (`live.sleepIdleSec`) that preserves compatible lounge poses without jarring posture snaps.
  - Unified blinking onto a single organic biological clock with occasional natural double-blinks, made `zen_sit` drowsy nods organically variable (`5.2–9.6s`), and integrated smart tangerine awareness (`hasTangerine`) so `balance` (tangerine balancing) is automatically skipped or smoothly exited whenever headwear hides the native tangerine.
  - Fixed a runtime `ReferenceError` / lexical shadowing bug in AI waiting-wave reminders by renaming the conflicting `waveGoal` bindings to `waveTarget` and `wavePawGoal`.
  - Added `tests/capybara-pacing.test.mjs` (5 comprehensive tests wired into `npm run check`) covering 10-minute office timelines, pure awake idle diversity, graceful interruption & sleep handoff, biological blink/nod timing, and tangerine-hidden `balance` exclusion.
- **Smart Native Headwear Replacement Without Stacking Across 3D Pets** (`src/pet/{theme-kit,live3d-capybara,live3d-hellokitty,live3d-doll}.js`, `docs/pet/`, `tests/plush-arm-pose.test.mjs`):
  - Added `resolveHeadwearState` and per-type anchor overrides (`resolveAccessoryAnchor`, `anchor.byType`, `onAccessoryChange`) in `theme-kit.js`: Capybara Lulu automatically stows its native tangerine and re-anchors crowns, headphones, and halos flush onto the smooth skull crown (while preserving the tangerine with zero collision when wearing a visor); Hello Kitty automatically stows its red bow under headphones and crowns to eliminate clipping (keeping the bow for halos and visors); Hoodie Doll refines hood anchor alignment for clean headwear seating.
  - Added headwear unit tests to `tests/plush-arm-pose.test.mjs` verifying native replacement rules, visibility callbacks, and lowered crown anchors.
- **Warm Paper Editorial Gallery Website & Version-Free GitHub Storefront** (`docs/{index.html,demo.css,demo.js,workshop.html,workshop.css,workshop.js,og-cover.png,workshop-preview.png}`, `README.md`, `README.en.md`, `assets/`):
  - Redesigned `vibepaw.app` and the 3D Pet Workshop into a warm paper editorial figurine-gallery aesthetic with an immediate above-the-fold 2x Retina live 3D interactive stage, clean headwear replacement feedback, and refreshed version-free static preview artwork across `docs/` and `assets/` for zero-maintenance releases.

## [1.6.8] - 2026-12-08

### Fixed & Improved
- **Capybara Lulu Monotonic Single-Origin Pointer Gaze & Centered Upright Mousing Gesture** (`src/pet/live3d-capybara.js`, `docs/pet/live3d-capybara.js`, `src/app.js`, `tests/capybara-mouse.test.mjs`, `package.json`):
  - Replaced mixed desktop `pointer` + `screenPtr` gaze blending with a strictly monotonic single-origin desktop pointer follow curve (`CAPY_FOLLOW_PARAMS`, `evalCapybaraFollowX`, `resolveCapybaraPointerCoords`, `computeCapybaraFollowTargets`), eliminating mid-screen head/eye reversal and fighting across bottom-right, center, and bottom-left docks (`0` reversals across a 1440×900 sweep, exact `0.00°` at pet center, `+19.3°`–`+24.2°` clear rightward gaze near the right edge) while retaining symmetric `screenPtr` fallback exclusively for OBS browser-source mode.
  - Restored a centered, 100% upright standing posture during mousing (`squatAmt = 0`, `waistBend = 0`, `pelvisPitch = 0`, `rootDrop = 0`, symmetric `|shiftX| <= 0.10`) paired with a natural short-arm slightly-raised left-hand gesture toward the mouse (`computeCapybaraMouseGestureGoal`, `armRatioL <= 1.12x`), synchronized cursor sway, crisp downward click press + warm-orange mouse highlight, smooth ~820ms idle release, balanced keyboard-mouse spacing (`+12.2px` rest / `+8.9px` max-slide), and seamless right-hand keystroke routing while mousing (plus `S.menuOpen` guards in `src/app.js` so menu clicks never trigger false mousing).
  - Added automated regression unit tests (`tests/capybara-mouse.test.mjs`, wired into `npm run check`) asserting zero-reversal 1440×900 fullscreen monotonicity across three docks, desktop `screenPtr` isolation, upright posture invariants, short-arm ratio bounds, keyboard-mouse gap clearance, and idle release timing.

## [1.6.7] - 2026-12-08

### Added
- **Cross-Platform Silent Launch at Login (macOS LaunchAgent & Windows Run)** (`src-tauri/src/{autostart.rs,lib.rs,ai_quota.rs,vibe_widget.rs}`, `src-tauri/{Cargo.toml,Cargo.lock,tauri.conf.json,nsis-hooks.nsh,capabilities/default.json}`, `src/{autostart-ui.js,app.js,index.html,pet-menu.html,pet-menu.js,style.css}`, `tests/autostart-ui.test.mjs`):
  - Integrated `tauri-plugin-autostart` (opt-in, disabled by default) using macOS `LaunchAgent` (`~/Library/LaunchAgents/VibePaw.plist`) and Windows per-user `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` with a `--autostart` silent boot flag.
  - Added silent-boot modal/focus suppression so automatic login launches never pop up permission guides, updater windows, daily greeting bubbles, or steal foreground focus when restoring desktop cards, while releasing suppression immediately on user interaction.
  - Added executable-path safety guards that block enabling autostart from mounted macOS `.dmg` volumes (`/Volumes/`), Gatekeeper `AppTranslocation` paths, or Windows temp directories (`\Temp\`) with friendly localized inline guidance.
  - Live-synced the real OS autostart state (including `launchctl` disabled verification on macOS and Windows StartupApproved checks) bidirectionally across Control Center and the native system tray menu, plus added an ASCII Windows NSIS post-uninstall hook (`src-tauri/nsis-hooks.nsh`) that cleans up autostart registry entries on full uninstall while preserving them across in-place updates.
- **Orca AI Conversation Progress, Needs-You Alerts, Local Token Stats & Per-Tool Monitor Toggles** (`src-tauri/src/{ai_monitor.rs,token_stats.rs,lib.rs}`, `src/{ai-tools.js,app.js,index.html,pet-menu.html,pet-menu.js,style.css,vibe-card.js,vibe-widget.js}`, `docs/vibe-card.js`, `tests/ai-tools.test.mjs`):
  - Added on-demand, pure-local read-only `probe_orca` monitoring for Orca multi-agent conversations, detecting active work progress, pending approvals / decision-gate ("needs you") waves, and completion cheers with a dedicated teal brand accent pill and native tray focus item.
  - Added local Orca `agy-sessions` daily token and real-time `tok/s` aggregation into Today's Vibe Widget and 960×600 HD Report Posters, automatically deduplicating Orca-managed sessions against Antigravity so usage is never double-counted.
  - Added a collapsible **监控子项 (Per-Tool AI Monitor Toggles)** grid in Control Center covering all 10 supported AI assistants (Orca, Antigravity, Claude Code, Codex, WorkBuddy, Trae, Devin, DeepSeek Harness, 豆包, 豆包工作), persisted locally and synced to the Rust monitor backend via `set_ai_monitor_enabled(..., disabled_tools)`.

## [1.6.6] - 2026-12-08

### Improved
- **Capybara Lulu 3D Motion, Retina HD Clarity & Desk Mouse Spacing Across All 3D Pets** (`src/pet/{live3d-capybara,live3d-cat,live3d-custom,live3d-dimo,live3d-doll,live3d-hellokitty,live3d-rilakkuma,live3d-usagi,theme-kit}.js`, `src/app.js`, `src-tauri/src/input_mac.rs`, `docs/pet/`):
  - Upgraded Capybara Lulu to 100% symmetric left/right mouse-follow by blending local stage pointer and normalized screen coordinates (`screenPtr`), ensuring balanced gaze and head rotation even when docked at the bottom-right corner or used in OBS overlay mode.
  - Replaced `setTimeout`-layered frame pacing with native vsync-aligned `requestAnimationFrame`, fixed-substep spring integration, unified `now` timestamps, and raised macOS global pointer sampling (`input_mac.rs`) from 24ms to 16ms (~60Hz) for fluid 60fps transitions and rapid typing/mousing recovery.
  - Locked crisp 2x Retina DPR (`syncWebGLViewSize`) and MSAA for compact window scales (`w <= 380`), sculpted crisp high-contrast 3D keycaps, and removed the vinyl rim outline on Capybara Lulu for a soft, clean studio figurine silhouette.
  - Narrowed Capybara Lulu's keyboard and increased desk mouse-to-keyboard clearance across all 7 built-in 3D pets (Capybara Lulu, Dimo, Kuro, Rilakkuma, Usagi, Hello Kitty, and Hoodie Doll) and Workshop custom pets so the sculpted mouse sits cleanly beside the keyboard without crowding or edge clipping.
- **Zero-Occlusion Top HUD Headroom, Pet Bubble Solver & Stacked AI Rate Cards** (`src/hud-layout.js`, `src/app.js`, `src/style.css`, `docs/demo.css`, `src-tauri/src/{hit.rs,lib.rs}`, `src-tauri/tauri.conf.json`, `tests/hud-layout.test.mjs`):
  - Reserved a transparent, click-through top HUD headroom (`HUD_HEADROOM = 116`) above the bottom-anchored 560×520 3D stage, synchronized across frontend layout and Rust hit-testing (`hit.rs`) for both logical and Windows physical multi-DPI coordinates.
  - Added a pure-function HUD layout solver (`src/hud-layout.js`) that anchors encouragement and status bubbles strictly above each pet's safe top contour (accounting for Capybara's tangerine, tall ears, crowns, headphones, halos, and Workshop headwear) while automatically stacking the AI status bar above active bubbles with zero overlap.
  - Redesigned AI status pills (`.ai-pill`) into adaptive two-row glass cards when throughput (`tok/s`) or multi-task/long status text is displayed, keeping tool name + rate badge on the header row and full-width AI status detail below with zero crowding.

### Fixed & Hardened
- **Release Supply-Chain & Documentation Hardening** (`.github/workflows/release.yml`, `scripts/finalize-latest-json.mjs`, `tests/finalize-latest-json.test.mjs`, `CHANGELOG.md`, `README.md`, `README.en.md`, `docs/`):
  - Pinned all 11 third-party GitHub Actions references in `.github/workflows/release.yml` to immutable 40-char commit SHAs with `persist-credentials: false` and minimal per-job permissions, and added real Ed25519 Minisign signature verification against `src-tauri/tauri.conf.json`'s embedded updater public key in `finalize-latest-json`.
  - Corrected factual pet roster and documentation drifts across release notes and project docs.

## [1.6.5] - 2026-12-08

### Improved
- **Capybara Lulu (水豚噜噜) 3D Sculpt & Full-Pose Polish** (`src/pet/live3d-capybara.js`, `docs/pet/live3d-capybara.js`):
  - Pixel-aligned full-body proportions to the studio IP reference: natural sloping shoulders, free-standing plush arms with live torso contact shadows, rounded thumb-bud mitten hands, calibrated orange snout gradient and finer smile line, tilted almond eyes with steel-blue iris and oval pupil, tilted hollow leaf ears, top tangerine proportions, seamless matte orange shorts with square flat crotch and waistband lip, flared flat feet, and diagonal head-cast chest shading.
  - Refined full-pose articulation and shader details: native one-piece GPU cubic Bezier password-shield arms, torso shoulder skin retention when arms lift (no see-through gap) with double-sided body shading, unified mitten hands across cheer/grab/idle poses, kick-leg waist masking, flat closed-eye lids without lens-ring artifacts, and removed the mismatched sleep `Zzz` effect during the half-lidded `keyboard_knight` lounge pose.
- **Anti-Stretch Arm Clamping & Curved Plush Elbows Across 6 Built-In 3D Pets & Workshop Custom Pets** (`src/pet/{live3d-capybara,live3d-cat,live3d-custom,live3d-dimo,live3d-hellokitty,live3d-rilakkuma,live3d-usagi,theme-kit}.js`, `tests/plush-arm-pose.test.mjs`):
  - Constrained maximum reach and introduced natural bent-elbow plush arm arcs during mousing and typing across 6 built-in 3D pets (Capybara Lulu, Kuro, Dimo, Rilakkuma, Usagi, and Hello Kitty; excluding unchanged Hoodie Doll) and Workshop custom pets, eliminating rubber-arm stretching artifacts.

### Fixed
- **Deterministic Multi-Platform Release `latest.json` Merge** (`.github/workflows/release.yml`):
  - Added a post-matrix `finalize-latest-json` job (`needs: [release]`, chained before `sync-r2`) that downloads the actual Release asset list and `.sig` signature files, deterministically merges and strictly validates all 6 required updater keys (`darwin-aarch64`, `darwin-aarch64-app`, `darwin-x86_64`, `darwin-x86_64-app`, `windows-x86_64`, `windows-x86_64-nsis`), and uploads the complete `latest.json` via `gh release upload --clobber` to eliminate parallel matrix overwrite races.

## [1.6.4] - 2026-12-07

### Added
- **Gentle Encouragement Engine (暖心鼓励激励引擎)** (`src/encourage-engine.js`, `src/{app.js,pet-menu.html,pet-menu.js,style.css}`, `tests/encourage-engine.test.mjs`):
  - Added 4 cozy desktop companion scenarios with character-specific dialogue pools (Capybara Lulu, Rilakkuma, Usagi, Hello Kitty, and others): AI completion celebration bubbles, daily keystroke/speed milestone cheers, gentle 50-minute focus hydration reminders, and persona greetings / petting-combo easter eggs.
  - Built zero-interruption silence gates that never pop up during password eye-covering, privacy mode, OBS overlay mode, or high-speed burst typing.
  - Added Control Center controls for a 3-mode **暖心鼓励** switch (Gentle On / AI Finish Only / Off) and an independent **久坐喝水提醒** toggle.
- **Daily Report & Office Companion Upgrades** (`src/{vibe-card.js,vibe-widget.js,vibe-widget.html}`, `src-tauri/src/{token_stats.rs,ai_monitor.rs,vibe_widget.rs}`, `tests/vibe-card.test.mjs`):
  - Added daily mouse click count, cumulative focus minutes, and companion streak days, automatically adapting titles for everyday office/writing sessions when no AI coding activity is present.
  - Added word-count conversion angles and inline AI output `tok/s` metrics.
- **Official `vibepaw.app` Website & `dl.vibepaw.app` Edge Update Route** (`src-tauri/src/{updater.rs,lib.rs}`, `src-tauri/tauri.conf.json`, `.github/workflows/release.yml`, `docs/{download-helper.js,index.html,workshop.html,demo.js,workshop.js,_headers,robots.txt,sitemap.xml}`, `tests/download-helper.test.mjs`):
  - Upgraded tray entry links, 3D Workshop share short-links (`vibepaw.app/workshop`), and report posters to `vibepaw.app` with 100% backward compatibility for legacy GitHub Pages share links and allowlists, plus UA-based smart CDN download detection on the website.
  - Prioritized direct `dl.vibepaw.app` Cloudflare R2 edge updates in the in-app updater with seamless 3-second fallback to existing mirror/GitHub routes, and automated R2 release asset mirroring in the release workflow.
- **3D Workshop Parts, Mobile UX & Desktop Import** (`src/pet/{live3d-custom.js,pet-blueprint.js}`, `docs/{workshop.html,workshop.js,workshop.css}`, `tests/pet-blueprint.test.mjs`):
  - Expanded 3D creator presets, headwear/eyewear/outfit parts, mobile touch ergonomics, and 1-click desktop import via share URL or `.vibepaw-pet.json`.

### Improved
- **Brand Positioning, Docs & Detail Polish** (`README.md`, `README.en.md`, `llms.txt`, `SECURITY.md`, `assets/vibepaw-hero*.svg`, `assets/workshop-showcase*.svg`, `docs/`):
  - Unified website, bilingual READMEs, and animated SVG showcases around the **3D Desktop Companion for Work & Coding** positioning, and fixed 5 documentation drifts including Capybara Lulu default-pet docs and first-frame alignment.

## [1.6.3] - 2026-12-07

### Fixed
- **Windows False-Positive Privacy Shield (Eye-Covering)** (`src-tauri/src/{focus_policy.rs,input_win.rs}`):
  - Refactored Windows focus protection into a 3-state `FocusDecision` (`Allow`, `SuppressKeyQuietly`, `Shield`) with explicit `FocusCheckKind` (`Poll`, `NonTextKey`, `TextKeyDown`), so idle background polls, window switches (`Alt+Tab`), transient UIA lookup errors, and multiline `RichEdit` controls no longer falsely trigger visual eye-covering when not typing a password, while keeping real password inputs and cold-start Electron/WebView2 password keystrokes fully shielded.
- **3D Eye-Covering Head-Up Clipping & Hand Details Across All 8 Pets** (`src/pet/{theme-kit.js,live3d-*.js}`, `tests/plush-arm-pose.test.mjs`):
  - Fixed short-arm sight-ray clamping on upward head pitches (`direction.y` lowered to `[-0.45, 0.7]`), lifted raised-arm `renderOrder` (`10/11`) above facial overlays with a gentle view-space Z bias (`0.045 * uCover`) to eliminate elbow outline notches, disabled `lookUpLift` torso lean during shielding, and faded Usagi/Rilakkuma `pawEdge` double-border smear on cover.
  - Pulled Capybara Lulu's cover plane forward (`HEAD_RZ + 0.14`) clear of its snout and tightened its rim highlight to preserve sculpted 3-finger hand details; isolated Hoodie Doll's raised sleeves with `stencilRef = 5` to remove cuff outline slashes; tuned Kuro's paw height and Dimo/Custom Pet lift responsiveness.

### Improved
- **Control Center & Tray Menu UX** (`src/{pet-menu.html,pet-menu.js,index.html,app.js,skin-picker.js,style.css}`, `src-tauri/src/lib.rs`, `tests/skin-picker.test.mjs`):
  - Promoted **检查更新 (Check for Updates)** out of "更多工具" to top level in both the Control Center / right-click menu (plus clickable header version pill) and the native macOS status bar / Windows tray menu.
  - Capped the character picker to a compact **2-row (6-slot)** grid with an inline `更多 +N ▾` expand toggle (always keeping the active built-in or custom pet visible) and an internally scrollable expanded list (`max-height: 204px`) with a pinned collapse bar.
  - Deduplicated overlapping `AI 额度规划` vs `AI 额度组件` entries in both the Control Center and native tray menu, preserving each widget's saved always-on-top/desktop layer preference and eliminating the 2px overflow scrollbar on Windows.

## [1.6.2] - 2026-12-07

### Fixed
- **Windows 11 Cursor Apply & Restore `0x80070006` (`ERROR_INVALID_HANDLE`) Error** (`src-tauri/src/cursor_theme.rs`):
  - Fixed `SystemParametersInfoW(SPI_SETCURSORS, ...)` failing with `句柄无效。 (0x80070006)` on Windows 11 by omitting `SPIF_UPDATEINIFILE` (using `SPIF_SENDCHANGE` with a `0`-flag fallback), because `SPI_SETCURSORS` reloads cursors from the registry rather than persisting a parameter back to the user profile.
  - Switched Windows cursor slot writes under `HKCU\Control Panel\Cursors` to `REG_EXPAND_SZ` to match Windows' native schema (ensuring clean `%SystemRoot%\cursors\...` expansion on restore) and deferred deleting backup files until after the cursor reload succeeds.
  - Added a Windows regression unit test asserting `SPI_SETCURSORS_BROADCAST_FLAGS` never includes `SPIF_UPDATEINIFILE`.

## [1.6.1] - 2026-12-07

### Added & Improved
- **Capybara Lulu (水豚噜噜) Articulated Typing & Idle Lounge Theater** (`src/pet/live3d-capybara.js`):
  - Overhauled typing crouch posture with articulated waist/knees and enhanced hand contrast.
  - Added idle lounge theater animations, sleep Zzz / snore bubbles, and smooth 60fps transition pacing.
- **Hardened Password Privacy Shield, OBS Delivery & Windows Input Pipeline** (`src-tauri/src/{bridge.rs,focus_policy.rs,input_win.rs,input_mac.rs,mcp.rs}`, `src/app.js`, `tests/windows-privacy/`):
  - Scoped OBS browser source credentials and preserved shield/privacy independence across reconnects, skin switches, and MCP actions.
  - Paired physical keydown/keyup events across shield and privacy boundaries on both macOS and Windows so releasing a key held during protected input never leaks its key label.
  - Refined Windows UI Automation focus privacy: guards WinForms, Edge, and cold-starting Electron password fields while preventing false eye-covering during normal web browsing, VS Code/IDE coding, terminals, and games; decoupled mouse hit-testing from UIA onto its own worker thread and prevented stuck 3D keycaps across focus/shield changes.
  - Added automated Windows desktop privacy regression fixtures (`tests/windows-privacy/`) and cross-platform focus policy unit tests (`focus_policy.rs`).
- **Eye-Covering Poses & Seamless Hand Outlines Across All Built-In Pets & Workshop** (`src/pet/{theme-kit.js,live3d-*.js}`, `tests/plush-arm-pose.test.mjs`):
  - Reworked eye-covering arcs and hand silhouettes across Dimo, Usagi, Hello Kitty, Rilakkuma, Hoodie Doll, Capybara Lulu, Kuro, and Workshop custom pets (including shared stencil outlines `stencilRef = 5`, elbow/chin clearance, and adaptive soft-contrast contours for pastel/dark custom palettes).

### Fixed
- **Windows Path & External URL Hardening** (`src-tauri/src/{ai_quota.rs,updater.rs,lib.rs}`):
  - Switched Windows external browser launches to native `ShellExecuteW`, preserved unreadable quota stores for recovery, and hardened Windows `USERPROFILE`/`APPDATA` matching.
  - Cleaned up legacy removed skin references and kept `src/` ↔ `docs/` assets synchronized.

## [1.6.0] - 2026-12-04

### Added
- **Capybara Lulu (水豚噜噜) 3D Keyboard & Mouse Pet + Default Pet for Fresh Installs** (`src/pet/live3d-capybara.js`, `src/cursor/capybara-renderer.js`, `src/app.js`, `src-tauri/src/{bridge.rs,lib.rs,mcp.rs}`, `docs/demo.js`):
  - Added the 8th built-in 3D keyboard & mouse pet **Capybara Lulu (水豚噜噜)** with a yuzu-on-head sculpted figurine, custom citrus keyboard & mouse rig, 6-track symmetric 8-pet Control Center layout, and full MCP / OBS / Daily Vibe Report support.
  - Set **Capybara Lulu (`capybara`)** as the default pet for brand-new installations and Online Playground visitors while guaranteeing **existing upgraded users keep their original pet untouched** (both users with a saved `vibepaw.skin` and legacy users who remained on the previous `dimo` default).
- **Sculpted Designer 3D Mice Across All 9 Pet Engines** (`src/pet/theme-kit.js`, `src/pet/live3d-*.js`):
  - Replaced the generic mouse mesh with character-specific sculpted 3D mice tailored to all 8 built-in pets and Workshop custom pets.
- **True 3D Screen-Edge Cling & Peek Across All 9 Pets** (`src/pet/theme-kit.js`, `src/pet/live3d-*.js`, `src/app.js`, `src/style.css`, `docs/demo.{js,css}`):
  - Replaced legacy 2D CSS edge tilting with genuine 3D screen-edge clinging and peeking physics, paired with smooth typing wake-up and 3D spring keyboard/mouse reveal.
- **Redesigned 4 × 17-State Animated Cursor Packs** (`src/cursor/{cursor-kit,capybara-renderer,rilakkuma-renderer,hellokitty-renderer,usagi-renderer,cursor-packs}.js`):
  - Completely redesigned all 4 IP cursor packs (**Capybara Lulu, Rilakkuma, Hello Kitty, Usagi**) with cohesive sticker aesthetics, lively 8-frame animations, and pixel-aligned hotspots.

### Fixed & Changed
- **Fixed GitHub Star Prompt Ellipsis Truncation** (`src/style.css`, `src/app.js`):
  - Converted `#update-toast` to a responsive two-group flex layout (`.ut-head` + `.ut-actions`) that stays single-line on wide windows and wraps cleanly onto two centered rows on narrow pet scales (`0.5x–0.8x`) with zero ellipsis clipping.
- **Fixed AI Refresh Wake-Up Flicker** (`src-tauri/src/ai_monitor.rs`, `src/app.js`):
  - Eliminated unnecessary wake/flicker cycles during periodic AI monitor refreshes.
- **Removed Standalone `.ani` Pack Export** (`src/cursor-studio.{html,css,js}`, `src/cursor/{pack-builder,usagi-renderer}.js`, `src-tauri/src/{cursor_theme.rs,lib.rs}`):
  - Simplified Cursor Studio by removing the user-facing "导出 .ani 包" button, Tauri command, and `install.inf` export while retaining native Windows `.ani` compilation for 1-click system apply.

## [1.5.3] - 2026-12-04

### Fixed
- **Windows Native Real-Time Cursor Sizing & Anti-Reset Protection** (`src-tauri/src/cursor_theme.rs`, `src-tauri/src/lib.rs`, `src/cursor/pack-builder.js`):
  - Fixed Windows ignoring cursor size selections (`48px` / `64px` / `84px`): now updates `HKCU\Control Panel\Cursors\CursorBaseSize`, syncs `HKCU\Software\Microsoft\Accessibility\CursorSize`, invokes `SystemParametersInfoW(0x2029)` (`SPI_SETMOUSECURSORSIZE`) + `SPI_SETCURSORS` live without requiring sign-out, and renders crisp HiDPI `.ani` bitmaps matching the monitor's DPI scale factor.
  - Backs up the user's original Windows `CursorBaseSize` and `Accessibility\CursorSize` alongside original cursor slots and restores both cleanly on one-click Reset.
  - Added a zero-CPU kernel-blocking Windows Registry Guard (`RegNotifyChangeKeyValue` on `HKCU\Control Panel\Cursors`) so even if the user adjusts the pointer size slider in Windows Settings (which normally wipes custom cursors back to default Aero pointers), VibePaw automatically restores all 17 animated `.ani` cursors at the user's newly chosen size.

### Added
- **Live One-Tap Cursor Resizing & 32–112px Precision Slider** (`src/cursor/cursor-packs.js`, `src/cursor-studio.{html,css,js}`):
  - Added `超小 36px` preset alongside `小 48px` / `中 64px` / `大 84px` plus a continuous `32–112px` precision slider on both macOS and Windows.
  - Changing cursor size while a pack is already active now re-applies immediately in real time (with serialized rapid-click queuing) instead of requiring a manual second click on "一键应用指针".

## [1.5.2] - 2026-12-03

### Added
- **Smooth Edge-Peek Typing Wake-Up & 3D Spring Keyboard/Mouse Transition** (`src/pet/theme-kit.js`, `src/pet/live3d-*.js`, `src/app.js`, `src/style.css`, `docs/demo.{js,css}`):
  - When a pet is resting in Edge-Peek standby (`peekSide = left | right`) and the user starts typing (with Show Keyboard enabled), the pet now smoothly glides back onto the desktop (`0.44s cubic-bezier(.22, 1.08, .36, 1)`) and summons its 3D keyboard & mouse with a 2nd-order spring animation (bouncy ~3.4% settle, mouse following a beat behind) to type along in real time.
  - After 3.6 seconds of idle pause (deferring while hovering, dragging, or menu open), the 3D keyboard & mouse smoothly tilt and shrink away with critically-damped zero-bounce physics while the pet glides gently back into edge-peek standby (`0.56s cubic-bezier(.32, .72, 0, 1)`).
  - Wired across all 8 3D pet engines (`dimo`, `cat`, `snow`, `doll`, `usagi`, `hellokitty`, `rilakkuma`, `custom`, including Doll's 2-pass ear depth layer), kept at a full 60fps during transitions (`950ms` active window), and mirrored in the Online Playground.

## [1.5.1] - 2026-12-03

### Changed
- **Editorial Collector-Card Redesign Across All Cards & Control Center** (`src/vibe-card.js`, `src/vibe-card-win.{html,css}`, `src/vibe-widget.{html,css,js}`, `src/quota-widget.{css,js}`, `src/style.css`, `src/grain.png`):
  - Replaced AI-dashboard neon gradients, left glow stripes, and nested card clutter with a unified **Obsidian Collector (黑曜典藏)** & **Cotton Gallery (纸感画廊)** design system featuring tactile paper micro-grain, Swiss hairline typography, and character-matched color palettes across all 7 built-in 3D pets.
  - Upgraded the Daily Vibe Report left portrait with automatic tight alpha bounding-box cropping, centered studio lighting, grounded desk shelf shadows, collector edition nameplate, and a compact `GitHub · Arongjun/VibePaw ↗` colophon.
  - Unified the Desktop Vibe Card, Desktop AI Quota Card, Report Preview Window, and Right-Click Control Center across macOS and Windows.

### Performance
- **Zero-Visual-Compromise CPU & GPU Efficiency** (`src/grain.png`, `src/{vibe-widget,quota-widget}.{css,js}`, `src/app.js`):
  - Replaced runtime CSS SVG `<feTurbulence>` + `mix-blend-mode` overlays with a pre-baked 3 KB static `grain.png` repeating texture (zero compositor filter rasterization during drag/scroll).
  - Added render-signature memoization to `vibe-widget.js` and diff-guarded countdown updates to `quota-widget.js` while pausing both widget intervals when `document.hidden`.
  - Truly paused the main pet `requestAnimationFrame` / timer loop whenever `document.hidden` (e.g. Boss Key hide or display sleep), waking instantly on `visibilitychange`.

## [1.5.0] - 2026-12-03

### Added
- **Rilakkuma (轻松熊) 3D Keyboard & Mouse Pet + 17-State Animated Cursor Pack** (`src/pet/live3d-rilakkuma.js`, `src/cursor/rilakkuma-renderer.js`, `src/cursor/*`, `src-tauri/src/{lib.rs,mcp.rs,bridge.rs}`):
  - Handcrafted vinyl-toy **Rilakkuma** 3D keyboard & mouse rig (caramel-honey brown fur, sunny yellow inner ears, cream muzzle/belly, signature back zipper, warm honey keyboard & mouse) with Edge-Peek listening, zero-clipping password shield, MCP `switch_skin("rilakkuma")`, OBS, and Daily Vibe Report support.
  - Full 17-state animated **Rilakkuma** cursor pack (48/64/84px) with native macOS CoreGraphics & Windows `.ani` apply/restore and 1-click pet sync—expanding Cursor Studio to **3 coordinated IP packs (Rilakkuma, Hello Kitty, Usagi)** and **7 built-in 3D pets**.

### Changed
- **Brand Positioning Upgrade to "3D 桌面键鼠宠" (3D Desktop Keyboard & Mouse Pet)** (`README.md`, `README.en.md`, `docs/{index.html,demo.js,workshop.html,workshop.js}`, `src/{cursor-studio.*,vibe-card*,vibe-widget.html,pet/pet-blueprint.js}`, manifests & GitHub metadata):
  - Unified product messaging across the app, docs, online Playground, and repository to highlight both 3D keyboard/mouse pets and native 17-state animated cursor studio on macOS & Windows.
- **Symmetrical 7-Pet Control Center Layout** (`src/style.css`, `src-tauri/src/lib.rs`):
  - Styled the 7th pet slot in `.seg` to span cleanly across row 3 (`grid-column: 1 / -1`) and raised the popover auto-height clamp to `760px` across macOS and Windows.

## [1.4.2 – 1.4.4] - 2026-12-03

### Added
- **Gentle, Non-Intrusive GitHub Star Prompt** (`src/star-prompt.js`, `src/app.js`, `src/style.css`):
  - Subtle golden toast pill triggered only at quiet delight moments after authorization (Vibe Report, Cursor Studio apply, 66+ keys & pause, or multi-pet interaction); hard 2-time lifetime cap, 14-day cooldown, permanent dismissal on click.

### Fixed & Improved
- **macOS 1-Click Atomic In-Place Auto-Updater** (`src-tauri/src/updater.rs`):
  - Replaced manual DMG drag flow with APFS atomic bundle installation, `xattr -cr`, detached relaunch, and clean exit (`hard_quit`), eliminating Finder `"item is in use"` errors and non-occluding updater window layering.
- **Windows Full Parity & WebView2 Deadlock Resolution** (`src-tauri/src/{lib.rs,input_win.rs,hit.rs,vibe_widget.rs,ai_quota.rs,updater.rs}`, `src/{app.js,style.css,updater.js}`):
  - Converted secondary window openers to `async` / spawned tasks to fix Windows WebView2 deadlocks across Control Center, Updater, Cursor Studio, and Desktop Widgets; enabled left-click tray glass Control Center, HiDPI physical-pixel positioning/hit-testing, focus-grace blur guard, and zero console flashes (`CREATE_NO_WINDOW`).

## [1.4.1] - 2026-12-03

### Improved
- **Zero-Friction macOS Drag-to-Authorize Permission Guide** (`src-tauri/src/{input_mac.rs,lib.rs}`, `src/perm-guide.{html,js}`):
  - Clicking **「去授权（设置 + 访达）」** now automatically opens **System Settings → Input Monitoring** AND reveals & highlights `VibePaw.app` in **Finder** (`open -R`) so non-technical users can drag VibePaw straight into the list without hunting through folders or triggering extra Automation prompts.
  - Redesigned the side floating guide card (`352×292`, Light/Dark adaptive) with an animated visual drag diagram (`VibePaw ━━▶ 输入监控`) and explicit post-upgrade removal tip (`−` then drag back).
- **Live `CGEventTap` Auto-Retry & Proper Bundle ID Binding** (`src-tauri/src/input_mac.rs`, `scripts/package.mjs`):
  - Rebuilds `CGEventTap` automatically once macOS grants Input Monitoring instead of letting the tap thread exit permanently.
  - Binds `Info.plist` (`Identifier=com.arong.vibepaw`) during macOS ad-hoc packaging for reliable TCC recognition.
- **Plain-Language Doubao & WorkBuddy Quick-Start Prompts** (`README.md`, `README.en.md`, `docs/{index.html,demo.js}`):
  - Simplified onboarding copy to two short jargon-free sentences tailored for **豆包** and **WorkBuddy**.

## [1.4.0] - 2026-12-03

### Added
- **Two Brand-New Procedural 3D Keyboard Pets: Hello Kitty & Chiikawa Usagi** (`src/pet/{live3d-hellokitty.js,live3d-usagi.js}`, `src/pet/{live3d.js,skins.js,theme-kit.js}`, `src/vibe-card.js`, `docs/*`):
  - Handcrafted 3D **Hello Kitty** (classic red bow bounce, winking eyes, custom pink mechanical keyboard) and **Usagi (乌萨奇)** (YAHA! floppy ear physics, sparkle accents, butter-cream keyboard), bringing the built-in roster to **6 procedural 3D pets** plus unlimited 3D Workshop builds.
  - Full support for **Edge-Peek Curious Listening** (zero air-typing when tucked near screen edges), **Head-Anchored Zero-Clipping Password Shield**, MCP `switch_skin`, Daily Vibe Report posters, and the online Playground.
- **Animated Cursor Theme Studio (17-State Hello Kitty & Usagi Pointer Packs)** (`src-tauri/src/cursor_theme.rs`, `src/cursor-studio.{html,css,js}`, `src/cursor/*`):
  - Full 17-state animated cursor packs for **Hello Kitty** and **Usagi** in Small (48px), Medium (64px), and Large (84px) sizes with live interactive preview.
  - Supports 1-click apply & instant restore to system defaults on Windows/macOS and portable `.ani` cursor pack export, accessible from both the System Tray (`鼠标指针美化`) and Control Center v2.

### Improved
- **On-Demand 3D Skin Lazy Loading & Low-Tier GPU Adaptive Quality** (`src/pet/{live3d.js,live3d-cat.js,live3d-custom.js}`, `src/app.js`):
  - Switched `createLiveCat` to dynamic `import()` so only the active 3D pet engine is parsed and initialized at startup, cutting boot memory and idle GPU load; extended adaptive low-tier DPR/antialiasing scaling across Cat, Custom, Usagi, and Hello Kitty.
- **macOS Input Monitoring Resilience & Non-Occluding Permission Guide** (`src-tauri/src/input_mac.rs`, `src/perm-guide.{html,js}`):
  - Added macOS cursor-polling fallback (`poll_cursor_location`) and automatic `CGEventTap` re-enable recovery after timeout/secure-input pauses, plus a non-occluding side floating permission guide window with 1-click relaunch.
- **Control Center v2 3×2 Pet Selector**:
  - Updated the pet segmented switcher to a crisp 3×2 grid for all 6 built-in 3D pets alongside a prominent **鼠标指针美化** action row.

## [1.3.0] - 2026-12-02

### Added
- **Zero-Code 3D Pet Creative Workshop & Viral Sharing** (`src/pet/{pet-blueprint.js,live3d-custom.js}`, `docs/workshop.{html,css,js}`):
  - Visual browser builder for custom 3D typing pets (4 archetypes, 8 ears/horns, 5 eye expressions, 5 mouths, 6 tails/wings, 7 headwear items, custom keyboard palettes, and up to 16 mirrorable 3D geometric blocks).
  - Generates `#pet=vp1...` share URLs, showcase poster PNGs, and `1–3 KB` `.vibepaw-pet.json` files with 1-click desktop import via clipboard paste or drag-and-drop.
- **Dual Desktop Glass Cards (AI Quota + Today's Vibe Stats)** (`src-tauri/src/{ai_quota.rs,vibe_widget.rs}`, `src/{quota-widget,vibe-widget}.{html,css,js}`):
  - Unified Apple Sonoma Frost (Light) & Midnight Aurora (Dark) glass styling with automatic system Light/Dark sync, manual quick toggle, and persisted **65%–100% opacity slider**.
  - Added reliable native window dragging, macOS top-left widget avoidance, 1-click "Close All Desktop Cards", and horizontally scrollable AI Quota filter tabs (wheel, trackpad momentum, drag-scroll, and edge arrows).
- **6-Perspective Viral Vibe Achievements & Dual-Theme Daily Report** (`src/vibe-card.js`, `src/vibe-card-win.{html,css,js}`):
  - Auto-tiered & switchable multi-angle labor payoff conversions (《三体》 / 《小王子》 / 《哈利·波特》 / 《资治通鉴》 / Early Linux Kernel / Saved Workdays / Equivalent Compute & Coffee Payback / Human-AI Leverage) synced between the desktop Vibe Card (`1/6 ↻`) and the `960×600` Daily Report Poster.
  - Added Dark Aurora / Light Frost poster theme toggle and 1-click viral social share caption copy.
- **Edge-Peek Curious Listening Mode (Zero Air-Typing)** (`src/{app.js,style.css}`, `src/pet/live3d-*.js`):
  - When auto-snapped to a screen edge or when the keyboard is manually hidden, all 5 3D skins keep paws at rest instead of air-typing, leaning out gently with screen-center gaze, rhythmic head nods/tilts, perked ears, and happy tail sway.

### Changed
- **Control Center v2 & Native Tray Menu Redesign** (`src/pet-menu.{html,js}`, `src/style.css`, `src-tauri/src/lib.rs`):
  - Upgraded the non-occluding pet right-click popover with auto Light/Dark glass styling, Hero action rows, 2-column Desktop Card Bento tiles (platform-aware macOS/Windows labels), and pill size stepper; decluttered the system tray menu into 4 concise groups.
- **Doubao & DoubaoWork AI Progress Monitoring** (`src-tauri/src/ai_monitor.rs`):
  - Added local progress detection for Doubao / DoubaoWork alongside Claude Code, Codex, Antigravity, Devin, WorkBuddy, and Trae.

### Fixed
- **Zero-Clipping Password Eye-Cover Shield Across All 5 3D Pets** (`src/pet/live3d-{dimo,cat,snow,doll,custom}.js`):
  - Anchored password-shield paw targets dynamically in each character's `head` local space with paw-thickness and nose/collar clearance plus outward lift arcs, eliminating hand clipping on Dimo, Cat, Snow, Hoodie Doll, and Custom Workshop pets.
- **Cross-Platform CI & Stability** (`src-tauri/build.rs`, `src-tauri/src/ai_monitor.rs`):
  - Embedded Windows Common Controls v6 manifest for unit tests and eliminated flakiness in Devin probe lifecycle tests.

## [1.2.0] - 2026-11-28

### Added
- **Pure-Local AI Quota Planner & Desktop Widget** (`src-tauri/src/ai_quota.rs`, `src/quota-widget.{html,css,js}`):
  - Multi-account read-only local detection for **Codex** (`auth.json`, SQLite state, `rate_limits`, official reset cards), **Antigravity** (anti-ban local storage & 5h rolling session observation), **Claude Code**, **Devin**, **WorkBuddy**, **Trae / Trae CN**, **Cursor**, and **GitHub Copilot**, plus optional **Magpie** quota JSON reuse.
  - Urgency-sorted **"Today's Recommended Tool" (今日宜用防浪费规划)** banner and pinned floating desktop card (`Always-On-Top`, mini/compact toggle, dynamic provider & reset-card filter tabs).
- **7th MCP Tool & HTTP API** (`src-tauri/src/{mcp.rs,bridge.rs,ai_quota.rs}`):
  - Added `get_ai_quotas` stdio/HTTP MCP tool and `GET http://127.0.0.1:27520/api/quotas` endpoint returning masked-label, pure-local quota summaries.
- **Control Center v2 Right-Click Menu** (`src/{index.html,style.css,app.js}`):
  - Frosted glass compact/expanded dual-panel control center with 4-pet switcher grid, 1-click desktop quota card launcher, compact icon pills (keyboard/privacy/sound/click-through), edge peek, and scale controls.
- **Daily Vibe Card Share Modal & Extended Token Analytics** (`src-tauri/src/token_stats.rs`, `src/{vibe-card.js,vibe-card-win.*}`):
  - Preview-first modal popup with real daily keystroke + AI token breakdown, folder reveal, and QQ / WeChat direct share helpers.
- **Repo Engineering & CI Hygiene**:
  - Added `scripts/check.mjs` (JS syntax, SPDX header check, `src/` ↔ `docs/` parity, manifest version parity), `.github/workflows/ci.yml`, `SECURITY.md`, `CONTRIBUTING.md`, issue templates, and PR template.

### Changed
- Added **Hoodie Doll (`doll`)** and **Snowman (`snow`)** 3D procedural pets alongside **Dimo (`dimo`)** and **Black Cat (`cat`)**.
- Improved macOS build packaging via `diskutil image create` in `scripts/package.mjs`.

## [1.1.0] - 2026-04

### Changed
- Rebranded project from **KeyPet** to **VibePaw** with backward-compatible preference & state migration.
- Added MCP server (`vibepaw --mcp`) with 6 core pet/status/privacy tools, SSE OBS overlay streaming, Claude Code hook integration, and Theme Workshop (`theme-kit.js`).

## [1.0.0] - 2026-03

### Added
- Initial release of 3D desktop typing & mouse-tracking pet (`Dimo` & `Black Cat`) on Tauri v2 + Three.js.

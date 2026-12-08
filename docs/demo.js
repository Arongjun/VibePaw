// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { THEME_PRESETS, normalizeTheme, resolveHeadwearState, serializeTheme } from "./pet/theme-kit.js";
import { createSfxEngine } from "./sfx.js";
import { createStatsTracker, renderVibeCardDataUrl } from "./vibe-card.js";
import {
  BUILTIN_FALLBACK_MANIFEST,
  WEBSITE_URL,
  GITHUB_RELEASES_LATEST_URL,
  applyDownloadAnchor,
  detectPlatform,
  detectPlatformSync,
  fetchDownloadManifest,
  getDownloadCards,
  resolveDownloadPlan,
} from "./download-helper.js";

const stageWrap = document.getElementById("stage-wrap");
const canvas3d = document.getElementById("stage3d");
const canvas2d = document.getElementById("stage2d");
const ctx = canvas2d.getContext("2d", { alpha: true });

const aiPill = document.getElementById("ai-pill");
const aiPillDot = document.getElementById("ai-pill-dot");
const aiPillName = document.getElementById("ai-pill-name");
const aiPillRate = document.getElementById("ai-pill-rate");
const aiPillDetail = document.getElementById("ai-pill-detail");
const aiPillClose = document.getElementById("ai-pill-close");
const petBubble = document.getElementById("pet-bubble");
const pbSender = document.getElementById("pb-sender");
const pbText = document.getElementById("pb-text");
const stageCaption = document.getElementById("stage-caption");
const stageFallback = document.getElementById("stage-fallback");
const sfTitle = document.getElementById("sf-title");
const sfDesc = document.getElementById("sf-desc");
const sfRetry = document.getElementById("sf-retry");

const btnBg = document.getElementById("bg-btn");
const btnSfx = document.getElementById("btn-sfx");
const sfxLabel = document.getElementById("sfx-label");
const btnType = document.getElementById("btn-type");
const btnPetQuick = document.getElementById("btn-pet-quick");
const btnShield = document.getElementById("btn-shield");
const btnWait = document.getElementById("btn-wait");
const btnCelebrate = document.getElementById("btn-celebrate");
const btnBubble = document.getElementById("btn-bubble");
const btnPeek = document.getElementById("btn-peek");
const btnDressupToggle = document.getElementById("btn-dressup-toggle");
const dressupTray = document.getElementById("dressup-tray");
const btnCard = document.getElementById("btn-card");
const btnCardFeature = document.getElementById("btn-card-feature");

const stats = createStatsTracker();
const sfx = createSfxEngine();

const I18N = {
  zh: {
    navWorkshop: "3D 捏宠工坊",
    navDownload: "GitHub 下载",
    heroKicker: "macOS & Windows · 免费开源 GPL-3.0",
    heroTitle: "桌角那只，陪你认真工作的 3D 小搭子",
    heroSub: "敲键追鼠实时互动，进密码框自动捂眼；内置 7 款原创 3D 角色、17 态动态光标，以及零打扰的本地 AI 与 Orca 陪伴。",
    heroCtaDownload: "⬇ GitHub 官方下载",
    heroCtaDirect: "⚡ 国内优化直连",
    heroCtaWorkshop: "3D 捏宠工坊 ↗",
    heroMacQuickJump: "🍎 macOS 免隔离一行直装 ↓",
    heroDlHint: "默认优先 GitHub 官方源，国内无代理可直接点右侧「国内优化直连」免梯子下载",
    dlAllPlatforms: "全部下载通道",
    dlGithubBackup: "GitHub 下载",
    dlOtherPlatforms: "其他平台 / GitHub Releases",
    dlOtherPrefix: "其他平台：",
    dlCopySite: "复制 vibepaw.app 到电脑下载",
    dlSiteCopied: "已复制 vibepaw.app",
    heroCue: "实时 3D 渲染舞台——晃动鼠标、敲击键盘，或轻点水豚头顶摸头试试。",
    toggleBgWarm: "暗色桌面",
    toggleBgDark: "暖白桌面",
    actSfxOff: "音效关",
    actSfxOn: "音效开",
    stageCaption: "敲键盘 · 移动鼠标 · 点击摸头",
    stageFallbackTitle: "3D 舞台暂时未能启动",
    stageFallbackDesc: "请刷新页面重试，或在浏览器设置中开启硬件加速 / WebGL 后体验实时 3D 水豚。",
    stageFallbackWebglTitle: "当前浏览器未开启 WebGL 3D 渲染",
    stageFallbackWebglDesc: "请在浏览器设置中开启「硬件加速 / WebGL」，或点击下方刷新页面重试。",
    stageFallbackRetry: "刷新重试",
    skinCapybara: "水豚噜噜",
    skinRilakkuma: "轻松熊",
    skinHelloKitty: "Hello Kitty",
    skinUsagi: "乌萨奇",
    skinDimo: "迪莫",
    skinDoll: "帽兜娃娃",
    skinCat: "小黑",
    actType: "模拟打字",
    actPet: "摸头撒花",
    actShield: "密码捂眼",
    actWait: "AI / Orca 卡片",
    actCelebrate: "完工欢呼",
    actBubble: "暖心气泡",
    actPeek: "贴边躲猫猫",
    actDressup: "配饰换装",
    actCard: "战报预览",
    wsTitle: "快速配饰与键鼠配色",
    wsExport: "导出配置",
    wsShare: "复制链接",
    wsShareCopied: "已复制链接",
    wsReset: "恢复原版",
    wsAcc: "3D 头饰",
    wsPresets: "桌搭主题",
    accNone: "无",
    accNoneCapybara: "原版小橘子",
    accReplacedPrefix: "已自动收起",
    accCrown: "小皇冠",
    accHeadphones: "头戴耳机",
    accHalo: "星光环",
    accVisor: "护目镜",
    cBoard: "底壳",
    cDeck: "内框",
    cKey: "键帽",
    cMod: "功能键",
    cAccent: "高亮键",
    cHit: "击键光",
    cAccCol: "头饰色",
    ex1Title: "七位桌角搭子，配四套 17 态原生动态光标",
    ex1Lead: "每位角色都拥有独立三维雕塑比例与实时键鼠手势。点选下方角色即可直接切换上方舞台，其中四款更附带完整 17 态动态鼠标指针。",
    rCapyNote: "头顶小橘子 · 柔雾无描边",
    rRilaNote: "焦糖蜂蜜 · 慵懒软萌",
    rKittyNote: "经典红蝴蝶结 · 温柔甜系",
    rUsagiNote: "奶黄蜜桃 · 元气长耳",
    rDimoNote: "光系星辉 · 经典伙伴",
    rDollNote: "冰系帽兜 · 软萌垂耳",
    rCatNote: "琥珀猫瞳 · 极简黑猫",
    tagCursor17: "17 态光标",
    ccKicker: "CURSOR STUDIO",
    ccTitle: "4 × 17 态系统级动态鼠标指针",
    ccDesc: "覆盖常规指针、手型链接、文本输入、等待加载、拖拽移动与全向缩放等 17 种系统状态。32–112px 实时无级缩放，macOS 与 Windows 一键生效并同步切换同款 3D 桌宠，随时一键恢复系统默认。",
    cs1: "常规指针",
    cs2: "链接手型",
    cs3: "文本输入",
    cs4: "加载动画",
    cs5: "窗口缩放",
    cs6: "抓取拖拽",
    csMore: "+11 态完整覆盖",
    ccSpec: "32–112px 尺寸调节 · 零修改系统核心文件 · 随时还原",
    ex2Title: "零基础 3D 捏宠工坊，捏完 1 秒放到桌面",
    ex2Lead: "不用学建模，也不用写提示词。在浏览器或手机里像挑盲盒一样搭配五官、穿搭和配色，复制链接或导出文件就能直接变成你的桌面小搭子。",
    ex2Body: "从 16 套官方盲盒预设起步，自由组合 6 种体型、14 种耳角、11 种眼眸、17 款头饰、8 款眼镜面饰、9 款穿搭与 10 套一键配色，还支持 24 块自由 3D 积木拼装与 360° 拖拽预览。",
    wsSpec1K: "盲盒预设",
    wsSpec1V: "16 套起点",
    wsSpec2K: "自由配件",
    wsSpec2V: "80+ 部件混搭",
    wsSpec3K: "跨端同步",
    wsSpec3V: "短链 1 秒导入",
    spotBtn: "进入 3D 捏宠工坊",
    ex3Title: "零打扰的日常办公，与纯本地 AI / Orca 陪伴",
    ex3Lead: "平时安安静静守在桌角，贴边躲猫猫不挡窗口；只在密码输入、需要你确认、或者漫长任务完工的那一刻，给出刚刚好的回应。",
    c1Title: "密码框零穿模捂眼 & 100% 本地只读",
    c1Desc: "macOS 接入系统 SecureInput、Windows 接入原生密码框焦点检测：一旦输入密码，监听立即熔断，3D 小搭子自然抬手捂眼。所有 AI 额度与状态扫描 100% 纯本地只读，零反代、零云端探测。",
    c2Title: "Orca / Claude / Codex 陪伴与多维战报",
    c2Desc: "同时关注 Orca、Claude Code、Codex、Antigravity 等 10+ AI 工具进度——需要你确认时轻挥手提醒，完工时举手欢呼。内置含手敲与 AI 输出字数明细的多维今日战报海报，一键生成保存。",
    c2Cta: "一键预览今日战报海报",
    c3Title: "开机静默自启 & 应用内原生自动升级",
    c3Desc: "Tauri 原生轻量桌面架构，低内存低占用；支持 macOS LaunchAgent 与 Windows 开机静默自启，开机后直接安静现身桌角。内置签名校验原生升级，新版本应用内一键平滑更新。",
    devSummaryTitle: "开发者与直播扩展",
    devSummarySub: "7 项 MCP 工具协议（Claude Code / Cursor / Codex）与 OBS 透明画布",
    mcpLabel: "MCP 配置（Claude Code / Cursor / Codex）",
    copyBtn: "复制 JSON",
    copiedBtn: "已复制",
    obsTitle: "OBS 透明源与自定义事件",
    obsDesc: "桌面版内置本地透明画布模式，无需绿幕抠像即可直接作为 OBS Browser Source 叠加到直播或录屏画面；接入 MCP 后，AI Agent 可直接让桌宠发送气泡消息、表达情绪或触发庆祝动效。",
    dlBandEyebrow: "全平台双通道 · GitHub 官方 & 国内优化直连",
    dlBannerTitle: "把这只 3D 小搭子请到你的桌角",
    dlBannerDesc: "免费开源（GPL-3.0）· 原生轻量不卡顿 · 默认优先 GitHub Releases 官方下载，并列提供 Cloudflare 边缘国内优化直连（免梯子）",
    dlMobileBarTip: "正在手机浏览？可一键复制官网网址或下方直链发到电脑下载",
    dlRecBadge: "推荐 · 当前设备",
    dlCardArmTitle: "macOS · Apple Silicon (M1–M4)",
    dlCardArmSub: "M 系列芯片原生构建 · 拖入应用或下方一行直装",
    dlCardIntelTitle: "macOS · Intel 芯片",
    dlCardIntelSub: "Intel 处理器 Mac 专用 · 同样支持一键自动更新",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "原生安装向导 · 附 17 态动态指针与托盘控制中心",
    dlCardMirror: "GitHub 官方源 · 支持国内免代理优化直连",
    dlCardGithubPrimary: "⬇ GitHub 官方下载",
    dlCardDirect: "⚡ 国内优化直连",
    dlCopyDirect: "复制直链",
    dlCopiedDirect: "已复制 ✓",
    dlMacGuideTitle: "macOS 一键免「已损坏」安装与解封提示",
    dlMacGuideWhy: "开源项目暂未购 Apple 年费公证，任选下方一种方式即可顺畅打开",
    dlMacTagA: "推荐",
    dlMacTagB: "手动 DMG",
    dlMacMethodATitle: "方式 A · 终端一行免隔离直装（零「已损坏」弹窗）",
    dlMacMethodADesc: "自动识别 M 芯片 / Intel 并从国内直连源下载安装、清除隔离属性并直接启动：",
    dlMacMethodBTitle: "方式 B · 拖入 .dmg 如提示「已损坏，无法打开」",
    dlMacMethodBDesc: "开源项目暂未购 Apple 年费公证，拖入「应用程序」后终端运行一行即可解封：",
    dlCopyCmd: "复制命令",
    dlCopiedCmd: "已复制 ✓",
    dlAiGuideTitle: "🤖 不会折腾？发给豆包 / WorkBuddy 等桌面 AI 一句话搞定安装与使用",
    dlAiGuideBadge: "豆包 · WorkBuddy · Claude Code · Codex",
    dlAiGuideDesc: "复制下方指令发给豆包工作版、WorkBuddy、Claude Code 或 Codex，AI 会自动帮你按系统选好下载源装完、解除 macOS 隔离并引导开启输入监控与桌宠玩法：",
    dlAiPromptText: "帮我下载安装并上手开源 3D 桌宠 VibePaw（官网 https://vibepaw.app ，安装与使用文档 https://vibepaw.app/llms.txt ）：Mac 直接运行 curl -fsSL https://vibepaw.app/install.sh | sh 自动免隔离装好并打开；Windows 优先从 GitHub Releases（若较慢则走 https://dl.vibepaw.app/latest/downloads.json 国内直连）下载安装包帮我运行，装好后一步步教我开权限、换角色和开 AI 陪伴气泡。",
    dlCopyAiPrompt: "复制指令",
    dlCopiedAiPrompt: "已复制 ✓",
    dlFootNote: "默认优先 GitHub Releases 官方源；国内优化直连由 Cloudflare 全球边缘加速（免梯子），产物哈希与官方完全一致 · 历史版本与更新日志：",
    dlFootGh: "GitHub Releases 全部版本 ↗",
    sponsorEyebrow: "☕ 支持独立开源",
    sponsorTitle: "请作者喝杯咖啡，给噜噜买颗小橘子 🍊",
    sponsorDesc: "VibePaw 永久免费开源、100% 纯本地运行、零云端付费服务。如果这只桌角小搭子陪你度过了开心的工作与写代码时光，欢迎随心赞赏支持持续打磨，或在 GitHub 点一颗 Star。",
    sponsorStar: "GitHub Star ↗",
    sponsorQrCaption: "微信扫一扫赞赏",
    footerWorkshop: "3D 角色创意工坊",
    footerDownloads: "全平台下载",
    cmTitle: "今日陪伴与 Vibe 战报预览",
    cmTip: "桌面版会自动汇总本机 Orca / Claude Code / Codex / Antigravity 今日真实 Token 并一键分享",
    cmThemeDark: "切换黑曜版",
    cmThemeLight: "切换画廊版",
    cmCopy: "复制图片",
    cmCopied: "已复制图片",
    cmSave: "保存战报 PNG",
  },
  en: {
    navWorkshop: "3D Workshop",
    navDownload: "Download",
    heroKicker: "macOS & Windows · Open Source GPL-3.0",
    heroTitle: "A quiet 3D companion for the corner of your desk.",
    heroSub: "Mirrors every keystroke and cursor sweep in real-time 3D, shields its eyes on password fields, and ships with 7 original pets, 17-state animated cursors, and local AI & Orca alerts.",
    heroCtaDownload: "⬇ GitHub Download",
    heroCtaDirect: "⚡ Direct CDN Mirror",
    heroCtaWorkshop: "3D Pet Workshop ↗",
    heroMacQuickJump: "🍎 macOS 1-line install ↓",
    heroDlHint: "Official GitHub Releases first — or use 'Direct CDN Mirror' on the right for proxy-free download",
    dlAllPlatforms: "All Downloads",
    dlGithubBackup: "GitHub Releases",
    dlOtherPlatforms: "Other platforms / GitHub Releases",
    dlOtherPrefix: "Other platforms:",
    dlCopySite: "Copy vibepaw.app for desktop",
    dlSiteCopied: "Copied vibepaw.app",
    heroCue: "Live WebGL stage — move your cursor, type a few keys, or click the capybara's head to pet.",
    toggleBgWarm: "Dark desk",
    toggleBgDark: "Warm desk",
    actSfxOff: "SFX off",
    actSfxOn: "SFX on",
    stageCaption: "Type keys · Move cursor · Click head to pet",
    stageFallbackTitle: "3D Stage Temporarily Unavailable",
    stageFallbackDesc: "Please refresh to retry, or enable Hardware Acceleration / WebGL in your browser settings.",
    stageFallbackWebglTitle: "WebGL 3D Context Unavailable",
    stageFallbackWebglDesc: "Please enable Hardware Acceleration / WebGL in your browser settings, or refresh to retry.",
    stageFallbackRetry: "Refresh & Retry",
    skinCapybara: "Capybara Lulu",
    skinRilakkuma: "Rilakkuma",
    skinHelloKitty: "Hello Kitty",
    skinUsagi: "Usagi",
    skinDimo: "Dimo",
    skinDoll: "Hoodie Doll",
    skinCat: "Kuro",
    actType: "Demo typing",
    actPet: "Head pet",
    actShield: "Password shield",
    actWait: "AI / Orca card",
    actCelebrate: "Done cheer",
    actBubble: "Cozy bubble",
    actPeek: "Edge peek",
    actDressup: "Accessories",
    actCard: "Daily report",
    wsTitle: "Quick accessories & desk palette",
    wsExport: "Export JSON",
    wsShare: "Copy link",
    wsShareCopied: "Link copied",
    wsReset: "Reset",
    wsAcc: "Headwear",
    wsPresets: "Desk themes",
    accNone: "None",
    accNoneCapybara: "Tangerine",
    accReplacedSuffix: " auto-hidden",
    accCrown: "Crown",
    accHeadphones: "Headphones",
    accHalo: "Halo",
    accVisor: "Visor",
    cBoard: "Case",
    cDeck: "Plate",
    cKey: "Keycaps",
    cMod: "Mods",
    cAccent: "Accent",
    cHit: "Glow",
    cAccCol: "Headwear",
    ex1Title: "Seven desk companions, plus four 17-state animated cursor packs.",
    ex1Lead: "Each character is sculpted with its own proportions and live keyboard/mouse gestures. Pick any companion below to preview on the stage above—four come with matched 17-state animated system cursors.",
    rCapyNote: "Signature tangerine · Soft rimless vinyl",
    rRilaNote: "Caramel honey · Cozy plush feel",
    rKittyNote: "Classic red bow · Crisp pastel",
    rUsagiNote: "Buttercream & peach · Lively ears",
    rDimoNote: "Starlight blue · Original mascot",
    rDollNote: "Ice hoodie · Gentle droopy ears",
    rCatNote: "Amber eyes · Minimalist black cat",
    tagCursor17: "17-State Cursor",
    ccKicker: "CURSOR STUDIO",
    ccTitle: "4 × 17-State Native Animated Cursors",
    ccDesc: "Covers all 17 system states including pointer, link hand, text beam, loading spinner, grab, and directional resize. Live 32–112px scaling for macOS and Windows with 1-click pet sync and instant restore to system defaults.",
    cs1: "Default pointer",
    cs2: "Link hand",
    cs3: "Text beam",
    cs4: "Loading spin",
    cs5: "Window resize",
    cs6: "Drag & grab",
    csMore: "+11 more states",
    ccSpec: "32–112px live sizing · Zero system file patching · Instant restore",
    ex2Title: "Zero-code 3D Workshop — sculpt in browser, drop onto desktop in 1 second.",
    ex2Lead: "No 3D modeling or prompts required. Mix proportions, ears, eyes, headwear, outfits, and curated palettes on desktop or mobile, then copy a short link or export directly into VibePaw.",
    ex2Body: "Start from 16 blind-box figurine presets and customize across 6 archetypes, 14 ear/horn styles, 11 eyes, 17 headwear items, 8 eyewear styles, 9 outfits, 10 one-click palettes, and up to 24 free-form 3D blocks with 360° orbit.",
    wsSpec1K: "Presets",
    wsSpec1V: "16 starting figurines",
    wsSpec2K: "Parts",
    wsSpec2V: "80+ mix & match",
    wsSpec3K: "Import",
    wsSpec3V: "1-second link sync",
    spotBtn: "Open 3D Pet Workshop",
    ex3Title: "Calm everyday companionship with pure-local AI & Orca awareness.",
    ex3Lead: "Stays quietly at the edge of your screen without breaking focus—stepping in only to cover its eyes on passwords, wave when an agent needs input, or cheer when a long run finishes.",
    c1Title: "Auto password eye-cover & 100% local read-only",
    c1Desc: "Hooks macOS Carbon SecureInput and native Windows password-field detection to halt key capture immediately while your pet shyly covers its eyes. All AI quota and progress checks stay strictly local read-only—zero proxies, zero cloud probes.",
    c2Title: "Orca, Claude Code, Codex & multi-angle daily reports",
    c2Desc: "Follows Orca, Claude Code, Codex, Antigravity, and 10+ AI coding tools with unobstructed dual-line glass cards—waving for confirmation, cheering on completion, and generating shareable daily posters with typed and AI word counts.",
    c2Cta: "Preview today's report poster",
    c3Title: "Silent launch at login & signed native auto-updates",
    c3Desc: "Built on lightweight native Tauri with minimal memory footprint. Supports macOS LaunchAgent and Windows silent autostart plus signed in-app upgrades so every new sculpture and polish lands effortlessly.",
    devSummaryTitle: "Developer & Streamer Extensions",
    devSummarySub: "7 MCP protocol tools (Claude Code / Cursor / Codex) and transparent OBS overlay",
    mcpLabel: "MCP Configuration (Claude Code / Cursor / Codex)",
    copyBtn: "Copy JSON",
    copiedBtn: "Copied",
    obsTitle: "OBS Transparent Source & Custom Events",
    obsDesc: "Includes a local transparent canvas mode ready for OBS Browser Source without chroma key. Connect MCP so AI agents can send pet bubbles, switch moods, or trigger celebratory hops directly from your workflow.",
    dlBandEyebrow: "Dual-Channel · GitHub Official & Direct CDN",
    dlBannerTitle: "Bring a quiet 3D companion to your desk.",
    dlBannerDesc: "Free & open-source (GPL-3.0) · Lightweight native app · Official GitHub Releases first, paired with a global Cloudflare edge direct mirror",
    dlMobileBarTip: "Browsing on mobile? Copy vibepaw.app or any direct installer link below for your computer.",
    dlRecBadge: "Recommended",
    dlCardArmTitle: "macOS · Apple Silicon (M1–M4)",
    dlCardArmSub: "Native Apple Silicon .dmg · Drag into Applications or 1-line install below",
    dlCardIntelTitle: "macOS · Intel",
    dlCardIntelSub: "Dedicated Intel Mac .dmg · Includes 1-click in-app updates",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "Native installer · Includes 17-state cursors & tray center",
    dlCardMirror: "Official GitHub Releases · Direct CDN mirror included",
    dlCardGithubPrimary: "⬇ GitHub Official",
    dlCardDirect: "⚡ Direct CDN",
    dlCopyDirect: "Copy link",
    dlCopiedDirect: "Copied ✓",
    dlMacGuideTitle: "macOS Quarantine-Free 1-Line Install & Unblock Tip",
    dlMacGuideWhy: "Open-source build without paid Apple notarization — either option below opens cleanly",
    dlMacTagA: "Recommended",
    dlMacTagB: "Manual DMG",
    dlMacMethodATitle: "Option A · 1-Line Terminal Install (Zero 'Damaged' Alert)",
    dlMacMethodADesc: "Auto-detects Apple Silicon / Intel, installs into /Applications, clears quarantine & launches:",
    dlMacMethodBTitle: "Option B · Dragged .dmg Shows 'App is Damaged'?",
    dlMacMethodBDesc: "After dragging VibePaw.app into Applications, run one command in Terminal to clear quarantine:",
    dlCopyCmd: "Copy",
    dlCopiedCmd: "Copied ✓",
    dlAiGuideTitle: "🤖 Prefer hands-free setup? Paste one line to your Desktop AI Assistant",
    dlAiGuideBadge: "Doubao · WorkBuddy · Claude Code · Codex",
    dlAiGuideDesc: "Copy the prompt below and send it to Doubao, WorkBuddy, Claude Code, or Codex — your AI will pick the right download source for your OS, clear macOS quarantine, and guide you through permissions & pet features:",
    dlAiPromptText: "Help me install and set up the open-source 3D desk pet VibePaw (https://vibepaw.app, guide: https://vibepaw.app/llms.txt): on macOS run curl -fsSL https://vibepaw.app/install.sh | sh; on Windows download the latest installer from GitHub Releases (or https://dl.vibepaw.app/latest/downloads.json mirror) and launch it, then walk me through permissions, switching pets, and AI companion bubbles.",
    dlCopyAiPrompt: "Copy Prompt",
    dlCopiedAiPrompt: "Copied ✓",
    dlFootNote: "Official GitHub Releases first; Cloudflare edge direct mirror matches release hashes identically · Changelog & older versions:",
    dlFootGh: "All GitHub Releases ↗",
    sponsorEyebrow: "☕ Support Indie Open Source",
    sponsorTitle: "Buy the Author a Coffee & Lulu a Tangerine 🍊",
    sponsorDesc: "VibePaw is forever free, open-source, and 100% local-first. If this cozy desk buddy brightened your workday, feel free to leave a small tip or star us on GitHub.",
    sponsorStar: "Star on GitHub ↗",
    sponsorQrCaption: "Scan with WeChat to Tip",
    footerWorkshop: "3D Pet Workshop",
    footerDownloads: "Downloads",
    cmTitle: "Daily Companion & Vibe Report Preview",
    cmTip: "Desktop app aggregates local Orca, Claude Code, Codex, and Antigravity token totals automatically",
    cmThemeDark: "Switch to Obsidian",
    cmThemeLight: "Switch to Gallery",
    cmCopy: "Copy Image",
    cmCopied: "Image Copied",
    cmSave: "Save Report PNG",
  },
};

const navVersionBadge = document.getElementById("nav-version-badge");
const navDownloadEl = document.getElementById("nav-download");
const heroDownloadEl = document.getElementById("hero-download");
const heroDirectDownloadEl = document.getElementById("hero-direct-download");
const heroDlHintEl = document.getElementById("hero-dl-hint");
const heroDlAltsEl = document.getElementById("hero-dl-alts");
const dlBandVerEl = document.getElementById("dl-band-ver");
const dlMobileBarEl = document.getElementById("dl-mobile-bar");
const dlMobileCopySiteBtn = document.getElementById("dl-mobile-copy-site");
const aiSetupPromptEl = document.getElementById("ai-setup-prompt");
const copyAiPromptBtn = document.getElementById("copy-ai-prompt");

const smartDl = {
  ready: false,
  platform: null,
  manifest: BUILTIN_FALLBACK_MANIFEST,
};

async function copyTextWithFallback(txt) {
  if (!txt) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, txt.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function renderAltLinks(container, plan) {
  if (!container) return;
  const dict = I18N[lang];
  const nodes = [];

  if (plan.copySiteOnMobile) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dl-alt-btn";
    btn.textContent = dict.dlCopySite;
    btn.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(WEBSITE_URL);
      if (ok) {
        btn.textContent = I18N[lang].dlSiteCopied;
        setTimeout(() => { btn.textContent = I18N[lang].dlCopySite; }, 1800);
      }
    });
    nodes.push(btn);
  }

  const alts = Array.isArray(plan.alternates) ? plan.alternates : [];
  if (alts.length > 0) {
    if (nodes.length > 0) {
      const sep = document.createElement("span");
      sep.className = "dl-alt-sep";
      sep.textContent = "·";
      nodes.push(sep);
    } else {
      const prefix = document.createElement("span");
      prefix.className = "dl-alt-prefix";
      prefix.textContent = dict.dlOtherPrefix;
      nodes.push(prefix);
    }
    alts.forEach((item, idx) => {
      if (idx > 0) {
        const sep = document.createElement("span");
        sep.className = "dl-alt-sep";
        sep.textContent = "·";
        nodes.push(sep);
      }
      const a = document.createElement("a");
      a.href = item.href;
      a.textContent = item.label;
      if (item.isAnchor || item.href.startsWith("#")) {
        // In-page anchor (#downloads): smooth scroll without blank tab
      } else if (item.isDirect) {
        a.rel = "noopener";
      } else {
        a.target = "_blank";
        a.rel = "noopener";
      }
      nodes.push(a);
    });
  } else {
    const a = document.createElement("a");
    a.href = GITHUB_RELEASES_LATEST_URL;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = dict.dlOtherPlatforms;
    nodes.push(a);
  }

  container.replaceChildren(...nodes);
}

function renderDownloadCards(plan) {
  const cards = getDownloadCards(smartDl.manifest);
  if (dlBandVerEl && plan.versionTag) {
    dlBandVerEl.textContent = plan.versionTag;
  }
  if (dlMobileBarEl) {
    dlMobileBarEl.hidden = !plan.copySiteOnMobile;
  }
  for (const item of cards) {
    const cardEl = document.querySelector(`[data-dl-card="${item.key}"]`);
    if (!cardEl) continue;
    const isRec = plan.recommendedCard === item.key;
    cardEl.classList.toggle("is-recommended", isRec);
    const ghLinkEl = cardEl.querySelector(`[data-dl-github="${item.key}"]`);
    if (ghLinkEl && item.githubHref) {
      ghLinkEl.href = item.githubHref;
      ghLinkEl.setAttribute("target", "_blank");
      ghLinkEl.setAttribute("rel", "noopener");
      ghLinkEl.classList.toggle("btn-accent", isRec);
      ghLinkEl.classList.toggle("btn-ink", !isRec);
    }
    const directLinkEl = cardEl.querySelector(`[data-dl-direct="${item.key}"]`);
    if (directLinkEl && item.directHref) {
      directLinkEl.href = item.directHref;
      directLinkEl.removeAttribute("target");
      directLinkEl.setAttribute("rel", "noopener");
    }
    const fileEl = cardEl.querySelector(`[data-dl-file="${item.key}"]`);
    if (fileEl && item.filename) {
      fileEl.textContent = item.filename;
    }
    const copyBtn = cardEl.querySelector(`[data-dl-copy="${item.key}"]`);
    if (copyBtn && item.directHref) {
      copyBtn.dataset.copyUrl = item.directHref;
    }
  }
}

document.querySelectorAll("[data-dl-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const url = btn.dataset.copyUrl || "";
    const ok = await copyTextWithFallback(url);
    if (!ok) return;
    const labelEl = btn.querySelector("span");
    btn.classList.add("is-copied");
    if (labelEl) labelEl.textContent = I18N[lang].dlCopiedDirect;
    clearTimeout(Number(btn.dataset.copyTimer || 0));
    const timer = setTimeout(() => {
      btn.classList.remove("is-copied");
      if (labelEl) labelEl.textContent = I18N[lang].dlCopyDirect;
    }, 1800);
    btn.dataset.copyTimer = String(timer);
  });
});

document.querySelectorAll("[data-cmd-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const cmd = btn.dataset.cmdCopy || "";
    const ok = await copyTextWithFallback(cmd);
    if (!ok) return;
    const labelEl = btn.querySelector("span");
    btn.classList.add("is-copied");
    if (labelEl) labelEl.textContent = I18N[lang].dlCopiedCmd;
    clearTimeout(Number(btn.dataset.copyTimer || 0));
    const timer = setTimeout(() => {
      btn.classList.remove("is-copied");
      if (labelEl) labelEl.textContent = I18N[lang].dlCopyCmd;
    }, 1800);
    btn.dataset.copyTimer = String(timer);
  });
});

copyAiPromptBtn?.addEventListener("click", async () => {
  const txt = (aiSetupPromptEl?.textContent || I18N[lang].dlAiPromptText || "").trim();
  const ok = await copyTextWithFallback(txt);
  if (!ok) return;
  const labelEl = copyAiPromptBtn.querySelector("span");
  copyAiPromptBtn.classList.add("is-copied");
  if (labelEl) labelEl.textContent = I18N[lang].dlCopiedAiPrompt;
  clearTimeout(Number(copyAiPromptBtn.dataset.copyTimer || 0));
  const timer = setTimeout(() => {
    copyAiPromptBtn.classList.remove("is-copied");
    if (labelEl) labelEl.textContent = I18N[lang].dlCopyAiPrompt;
  }, 1800);
  copyAiPromptBtn.dataset.copyTimer = String(timer);
});

dlMobileCopySiteBtn?.addEventListener("click", async () => {
  const ok = await copyTextWithFallback(WEBSITE_URL);
  if (!ok) return;
  dlMobileCopySiteBtn.textContent = I18N[lang].dlSiteCopied;
  setTimeout(() => { dlMobileCopySiteBtn.textContent = I18N[lang].dlCopySite; }, 1800);
});

function renderSmartDownload() {
  if (!smartDl.ready) return;
  const plan = resolveDownloadPlan(smartDl.platform, smartDl.manifest, lang);
  if (navVersionBadge && plan.versionTag) {
    navVersionBadge.textContent = plan.versionTag;
  }
  applyDownloadAnchor(navDownloadEl, plan, plan.navLabel);
  applyDownloadAnchor(heroDownloadEl, plan, plan.heroLabel);
  if (heroDirectDownloadEl && plan.secondaryHref) {
    applyDownloadAnchor(
      heroDirectDownloadEl,
      {
        href: plan.secondaryHref,
        isDirect: Boolean(plan.secondaryIsDirect),
        isAnchor: false,
      },
      plan.secondaryLabel,
    );
    heroDirectDownloadEl.classList.toggle("is-direct-mirror", Boolean(plan.secondaryIsDirect));
  }
  if (heroDlHintEl && plan.hintText) {
    heroDlHintEl.textContent = plan.hintText;
  }
  renderAltLinks(heroDlAltsEl, plan);
  renderDownloadCards(plan);
}

function initSmartDownload() {
  // 1. 0ms 立即生效：用内置双通道清单与同步平台检测渲染「GitHub 优先 + 国内优化直连」按钮和 3 张平台卡片
  smartDl.platform = detectPlatformSync();
  smartDl.manifest = BUILTIN_FALLBACK_MANIFEST;
  smartDl.ready = true;
  renderSmartDownload();

  // 2. 异步补充 Chromium High-Entropy Client Hints 精确区分 Apple Silicon vs Intel
  detectPlatform()
    .then((refinedPlatform) => {
      if (
        !smartDl.platform ||
        refinedPlatform.os !== smartDl.platform.os ||
        refinedPlatform.arch !== smartDl.platform.arch ||
        refinedPlatform.confidentArch !== smartDl.platform.confidentArch
      ) {
        smartDl.platform = refinedPlatform;
        renderSmartDownload();
      }
    })
    .catch(() => {});

  // 3. 后台静默拉取 downloads.json 热更新（6s 超时；断网或超时始终保持 BUILTIN_FALLBACK_MANIFEST 双通道可用）
  fetchDownloadManifest()
    .then((remoteManifest) => {
      if (remoteManifest) {
        smartDl.manifest = remoteManifest;
        renderSmartDownload();
      }
    })
    .catch(() => {});
}

let lang = /^en/i.test(navigator.language) ? "en" : "zh";
let posterThemeMode = "light";

function syncBgBtnLabel() {
  const span = btnBg?.querySelector("span");
  if (!span) return;
  const isDark = stageWrap.classList.contains("dark");
  span.textContent = isDark ? I18N[lang].toggleBgDark : I18N[lang].toggleBgWarm;
}

function syncCardThemeBtn() {
  const el = document.getElementById("cm-theme-btn");
  if (!el) return;
  el.textContent = posterThemeMode === "light" ? I18N[lang].cmThemeDark : I18N[lang].cmThemeLight;
}

function applyLang() {
  const dict = I18N[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (dict[k]) el.textContent = dict[k];
  });
  if (sfxLabel) sfxLabel.textContent = sfx.isEnabled() ? dict.actSfxOn : dict.actSfxOff;
  syncBgBtnLabel();
  syncCardThemeBtn();
  document.getElementById("lang-btn").textContent = lang === "zh" ? "EN" : "中文";
  renderPresetButtons();
  syncAccessoryHintUI();
  if (stageFallback && !stageFallback.hidden) {
    renderStageFallbackText(stageWrap?.dataset.stageError || "load");
  }
  if (!aiPill.hidden) renderAiCardState();
  renderSmartDownload();
}

let c3 = canvas3d;
let live = null;
const S = {
  t: 0,
  skinId: "capybara",
  shield: false,
  waiting: false,
  aiCardIdx: -1,
  peeking: false,
  peekPopped: false,
  peekHover: false,
  celebrateAt: 0,
  celebrateUntil: -1e9,
  petUntil: -1e9,
  petSide: -1,
  lastKeyAt: -1e9,
  lastMouse: -1e9,
  mouseDown: false,
  pointer: null,
  ptrAt: -1e9,
  lastClientX: null,
  lastClientY: null,
  hop: 0,
  sway: 0,
  swayV: 0,
  groove: 0,
  rhythmBeat: 0,
  rhythmSide: 1,
  hearts: [],
  stars: [],
  customTheme: null,
};

const AI_CARDS = [
  {
    name: "Orca",
    color: "#0ea5e9",
    attention: true,
    rateZh: "待确认",
    rateEn: "Needs you",
    detailZh: "Worker 任务已完成 · 等待你确认合并验收",
    detailEn: "Worker finished · Ready for your review",
  },
  {
    name: "Claude Code",
    color: "#e4681e",
    attention: false,
    rateZh: "142 tok/s",
    rateEn: "142 tok/s",
    detailZh: "运行中 · 正在校验 69 项单测与 3D 着色器",
    detailEn: "Working · Verifying 69 unit tests & shaders",
  },
  {
    name: "Codex",
    color: "#10b981",
    attention: false,
    rateZh: "98 tok/s",
    rateEn: "98 tok/s",
    detailZh: "执行中 · 生成今日多维工作战报海报",
    detailEn: "Running · Composing today's report poster",
  },
];

const BUBBLES = [
  {
    sender: "VibePaw",
    zh: "专注好久啦，喝口温水、活动下肩膀再继续吧。",
    en: "Great focus streak — take a sip of water and relax your shoulders.",
  },
  {
    sender: "Orca",
    zh: "并行任务全部通过校验，水豚噜噜为你鼓掌！",
    en: "All parallel checks passed — Capybara Lulu is cheering for you!",
  },
  {
    sender: "Claude Code",
    zh: "69 项单元测试全部绿灯，可以安心收尾啦。",
    en: "All 69 unit tests passed with zero warnings.",
  },
  {
    sender: "VibePaw",
    zh: "今天敲字的节奏超稳，给你比个心。",
    en: "Steady typing rhythm today — sending a quiet little cheer.",
  },
];
let bubbleIdx = 0;
let bubbleTimer = 0;

function renderAiCardState() {
  if (S.aiCardIdx < 0 || S.aiCardIdx >= AI_CARDS.length) {
    aiPill.hidden = true;
    S.waiting = false;
    btnWait.classList.remove("active");
    return;
  }
  const card = AI_CARDS[S.aiCardIdx];
  aiPillDot.style.background = card.color;
  aiPillName.textContent = card.name;
  aiPillRate.textContent = lang === "en" ? card.rateEn : card.rateZh;
  aiPillDetail.textContent = lang === "en" ? card.detailEn : card.detailZh;
  aiPill.classList.toggle("attention", !!card.attention);
  aiPill.hidden = false;
  S.waiting = !!card.attention;
  btnWait.classList.add("active");
}

function renderStageFallbackText(reason = "load") {
  const dict = I18N[lang];
  const isWebgl = reason === "webgl";
  if (sfTitle) sfTitle.textContent = isWebgl ? dict.stageFallbackWebglTitle : dict.stageFallbackTitle;
  if (sfDesc) sfDesc.textContent = isWebgl ? dict.stageFallbackWebglDesc : dict.stageFallbackDesc;
  if (sfRetry) sfRetry.textContent = dict.stageFallbackRetry;
}

function hideStageFallback() {
  if (stageFallback) stageFallback.hidden = true;
  if (stageWrap) {
    delete stageWrap.dataset.stageError;
    stageWrap.dataset.stageState = "ready";
  }
}

function showStageFallback(reason = "load") {
  if (stageWrap) {
    stageWrap.dataset.stageError = reason;
    stageWrap.dataset.stageState = "fallback";
  }
  renderStageFallbackText(reason);
  if (stageFallback) stageFallback.hidden = false;
}

if (sfRetry) {
  sfRetry.dataset.vpBound = "1";
  sfRetry.addEventListener("click", () => {
    const reason = stageWrap?.dataset.stageError || "load";
    if (reason === "webgl") {
      location.reload();
      return;
    }
    mountSkin(S.skinId);
  });
}

let mountGen = 0;
async function mountSkin(id) {
  if (!["dimo", "cat", "doll", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(id)) id = "capybara";
  const gen = ++mountGen;
  S.skinId = id;
  live?.dispose?.();
  live = null;
  const fresh = c3.cloneNode(false);
  c3.replaceWith(fresh);
  c3 = fresh;

  document.querySelectorAll(".skin-btn").forEach((b) => {
    const active = b.dataset.skin === id;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".roster-item[data-pick-skin]").forEach((b) => {
    b.classList.toggle("active", b.dataset.pickSkin === id);
  });

  let next = null;
  try {
    next = await createLiveCat(c3, id);
  } catch (err) {
    if (gen !== mountGen) return;
    console.warn("[vibepaw] Failed to initialize 3D stage:", id, err);
    showStageFallback("load");
    return;
  }
  if (gen !== mountGen) {
    next?.dispose?.();
    return;
  }
  if (!next) {
    console.warn("[vibepaw] WebGL context unavailable for skin:", id);
    showStageFallback("webgl");
    return;
  }
  live = next;
  hideStageFallback();
  c3.addEventListener(
    "webglcontextlost",
    (ev) => {
      ev.preventDefault();
      if (gen === mountGen) showStageFallback("webgl");
    },
    { once: true },
  );
  c3.addEventListener(
    "webglcontextrestored",
    () => {
      if (gen === mountGen) mountSkin(S.skinId);
    },
    { once: true },
  );
  // 强制开启 Retina 2x MSAA 高清挡位，确保官网模型与桌面版 v1.6.11 画质 100% 一致
  live?.setQuality?.("high");
  if (S.customTheme && live?.setTheme) live.setTheme(S.customTheme);
  syncAccessoryHintUI();
  resize2d();
}

function resize2d() {
  const r = stageWrap.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.round(r.width * dpr);
  const ph = Math.round(r.height * dpr);
  if (canvas2d.width !== pw || canvas2d.height !== ph) {
    canvas2d.width = pw;
    canvas2d.height = ph;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  live?.resize?.();
}

function spawnHearts(n = 3) {
  const p = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: stageWrap.clientHeight * 0.35 };
  for (let i = 0; i < n; i++) {
    S.hearts.push({ x: p.x + (Math.random() - 0.5) * 78, y: p.y - 6 + Math.random() * 18, t: 0, vy: -26 - Math.random() * 14 });
  }
}

function spawnStars(x, y, n = 6) {
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
    const spd = 28 + Math.random() * 44;
    S.stars.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 10, r: 3.4 + Math.random() * 2.1, rot: Math.random() * Math.PI, t: 0 });
  }
}

function showBubble(sender, text) {
  if (S.shield) return;
  clearTimeout(bubbleTimer);
  pbSender.textContent = sender;
  pbText.textContent = text;
  petBubble.hidden = false;
  bubbleTimer = setTimeout(() => { petBubble.hidden = true; }, 4800);
}

const CODE_MAP = {
  Space: "space", Enter: "ret", Backspace: "del", Tab: "tab", Escape: "esc",
  ShiftLeft: "shift", ShiftRight: "shift", Backquote: "`", Minus: "-", Equal: "=",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'",
  Comma: ",", Period: ".", Slash: "/",
};
function keyLabel(code) {
  if (CODE_MAP[code]) return CODE_MAP[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return "";
}

function tapKey(label) {
  if (!label || S.shield) return;
  stats.recordKey();
  if (sfx.isEnabled()) sfx.playKey(label);
  S.lastKeyAt = performance.now();
  if (S.peeking && !S.peekPopped) {
    S.rhythmBeat = Math.min(1, (S.rhythmBeat || 0) + 0.85);
    S.rhythmSide = -(S.rhythmSide || 1);
  }
  S.hop = Math.min(1, S.hop + 0.55);
  S.groove += 1.1;
  S.swayV += (Math.random() < 0.5 ? -1 : 1) * 1.4;
  live?.press?.(label);
  setTimeout(() => live?.release?.(label), 110);
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && cardModal && !cardModal.hidden) {
    cardModal.hidden = true;
    return;
  }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.repeat) return;
  const label = keyLabel(e.code);
  if (label) tapKey(label);
});

// 全视口平滑鼠标追踪 + v1.6.11 左手可爱轻抬呼应（居中直立、丝滑单调左右看光标）
window.addEventListener("mousemove", (e) => {
  const r = canvas2d.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  const stageInView = r.bottom > -80 && r.top < window.innerHeight + 80;
  if (!stageInView) return;

  const now = performance.now();
  const lx = e.clientX - r.left;
  const ly = e.clientY - r.top;
  S.pointer = { x: lx, y: ly };
  S.ptrAt = now;

  const dx = S.lastClientX === null ? 0 : e.clientX - S.lastClientX;
  const dy = S.lastClientY === null ? 0 : e.clientY - S.lastClientY;
  S.lastClientX = e.clientX;
  S.lastClientY = e.clientY;

  const inStageZone =
    lx >= -160 && lx <= r.width + 160 &&
    ly >= -100 && ly <= r.height + 120;
  if (inStageZone && Math.hypot(dx, dy) > 1.4 && now >= S.petUntil && !S.shield) {
    S.lastMouse = now;
  }

  S.peekHover =
    S.peeking &&
    !S.peekPopped &&
    lx >= r.width - 200 &&
    lx <= r.width + 8 &&
    ly >= 36 &&
    ly <= r.height - 24;
});

canvas2d.addEventListener("mouseleave", () => {
  S.peekHover = false;
});

function triggerHeadPet(side = -1) {
  S.shield = false;
  btnShield.classList.remove("active");
  S.mouseDown = false;
  S.petSide = side;
  S.petUntil = performance.now() + 1450;
  stats.recordPet();
  if (sfx.isEnabled()) sfx.playPet();
  spawnHearts(4);
  if (stageCaption) stageCaption.style.opacity = "0";
}

canvas2d.addEventListener("mousedown", (e) => {
  const r = canvas2d.getBoundingClientRect();
  const lx = e.clientX - r.left;
  const ly = e.clientY - r.top;
  const now = performance.now();
  S.pointer = { x: lx, y: ly };
  S.ptrAt = now;
  const hit = live?.hitTest?.(lx, ly);
  if (hit?.part === "head") {
    triggerHeadPet(hit.side || -1);
    return;
  }
  if (hit && hit.part !== "desk") {
    live?.poke?.(hit.part, hit.side, 1);
    spawnStars(lx, ly, 5);
    return;
  }
  // 点舞台或桌面区域：触发真实鼠标按压反馈（水豚左手利落下压呼应）
  S.mouseDown = true;
  S.lastMouse = now;
  if (stageCaption) stageCaption.style.opacity = "0";
});

window.addEventListener("mouseup", () => {
  S.mouseDown = false;
});
window.addEventListener("blur", () => {
  S.mouseDown = false;
});

document.querySelectorAll(".skin-btn").forEach((btn) => {
  btn.addEventListener("click", () => mountSkin(btn.dataset.skin));
});

document.querySelectorAll(".roster-item[data-pick-skin]").forEach((btn) => {
  btn.addEventListener("click", () => {
    mountSkin(btn.dataset.pickSkin);
    const rect = stageWrap.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight * 0.65) {
      document.getElementById("live-stage")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
});

btnBg.addEventListener("click", () => {
  stageWrap.classList.toggle("warm");
  stageWrap.classList.toggle("dark");
  syncBgBtnLabel();
});

btnSfx.addEventListener("click", () => {
  const next = !sfx.isEnabled();
  sfx.setEnabled(next);
  btnSfx.classList.toggle("active", next);
  btnSfx.setAttribute("aria-pressed", String(next));
  if (sfxLabel) sfxLabel.textContent = next ? I18N[lang].actSfxOn : I18N[lang].actSfxOff;
  if (next) sfx.playPet();
});

btnPetQuick?.addEventListener("click", () => {
  triggerHeadPet(Math.random() < 0.5 ? -1 : 1);
});

btnShield.addEventListener("click", () => {
  S.shield = !S.shield;
  btnShield.classList.toggle("active", S.shield);
  if (S.shield) {
    S.aiCardIdx = -1;
    renderAiCardState();
    petBubble.hidden = true;
  }
});

btnWait.addEventListener("click", () => {
  S.shield = false;
  btnShield.classList.remove("active");
  S.aiCardIdx = S.aiCardIdx + 1 >= AI_CARDS.length ? -1 : S.aiCardIdx + 1;
  renderAiCardState();
  if (S.waiting && sfx.isEnabled()) sfx.playAiWait();
});

aiPillClose.addEventListener("click", () => {
  S.aiCardIdx = -1;
  renderAiCardState();
});

btnCelebrate.addEventListener("click", () => {
  S.shield = false;
  btnShield.classList.remove("active");
  S.aiCardIdx = -1;
  renderAiCardState();
  const now = performance.now();
  S.celebrateAt = now;
  S.celebrateUntil = now + 1550;
  stats.recordAiDone("Orca");
  if (sfx.isEnabled()) sfx.playAiDone();
  spawnHearts(4);
  const hp = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: 120 };
  spawnStars(hp.x, hp.y - 8, 8);
});

btnBubble.addEventListener("click", () => {
  S.shield = false;
  btnShield.classList.remove("active");
  const item = BUBBLES[bubbleIdx++ % BUBBLES.length];
  showBubble(item.sender, lang === "en" ? item.en : item.zh);
  const hp = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: 120 };
  spawnStars(hp.x, hp.y - 8, 4);
});

let demoTypeTimer = 0;
btnType.addEventListener("click", () => {
  if (demoTypeTimer) {
    clearInterval(demoTypeTimer);
    demoTypeTimer = 0;
    btnType.classList.remove("active");
    return;
  }
  S.shield = false;
  btnShield.classList.remove("active");
  btnType.classList.add("active");
  const pool = ["a", "s", "d", "f", "j", "k", "l", "e", "r", "i", "o", "space", "ret"];
  let ticks = 0;
  demoTypeTimer = setInterval(() => {
    tapKey(pool[ticks % pool.length]);
    if (++ticks >= 16) {
      clearInterval(demoTypeTimer);
      demoTypeTimer = 0;
      btnType.classList.remove("active");
    }
  }, 125);
});

btnPeek.addEventListener("click", () => {
  S.peeking = !S.peeking;
  S.peekPopped = false;
  S.peekHover = false;
  btnPeek.classList.toggle("active", S.peeking);
  stageWrap.classList.toggle("peeking", S.peeking);
});

btnDressupToggle?.addEventListener("click", () => {
  const nextOpen = dressupTray.hidden;
  dressupTray.hidden = !nextOpen;
  btnDressupToggle.classList.toggle("active", nextOpen);
  btnDressupToggle.setAttribute("aria-expanded", String(nextOpen));
});

/* ---------------- 今日战报 PNG 预览弹窗 ---------------- */
const cardModal = document.getElementById("card-modal");
const cmImg = document.getElementById("cm-img");
const cmCopy = document.getElementById("cm-copy");
const cmDownload = document.getElementById("cm-download");
const cmThemeBtn = document.getElementById("cm-theme-btn");
let lastCardUrl = "";
let lastCardFilename = "VibePaw-Report.png";

function renderReportCardPreview() {
  renderSceneFrame(performance.now());
  const snap = stats.getSnapshot();
  const skinObj = SKINS.find((s) => s.id === S.skinId) || SKINS[6];
  const sampleUsage = {
    total_tokens: 21_640_000,
    input_tokens: 3_420_000,
    cache_tokens: 17_380_000,
    output_tokens: 840_000,
    total_turns: Math.max(14, snap.aiTotal),
    tools: [
      { id: "orca", name: "Orca", total_tokens: 9_620_000, turns: 6 },
      { id: "claude", name: "Claude Code", total_tokens: 6_840_000, turns: 4 },
      { id: "codex", name: "Codex", total_tokens: 3_180_000, turns: 2 },
      { id: "antigravity", name: "Antigravity", total_tokens: 2_000_000, turns: 2 },
    ],
  };
  lastCardUrl = renderVibeCardDataUrl({
    stats: snap,
    aiUsage: sampleUsage,
    skin: skinObj,
    petCanvas: c3,
    themeName: S.customTheme?.name || "",
    appVersion: "1.6.11",
    posterTheme: posterThemeMode,
  });
  lastCardFilename = `VibePaw-Report-${snap.date}.png`;
  cmImg.src = lastCardUrl;
  syncCardThemeBtn();
}

function openReportModal() {
  posterThemeMode = stageWrap.classList.contains("dark") ? "dark" : "light";
  renderReportCardPreview();
  cardModal.hidden = false;
}

btnCard?.addEventListener("click", openReportModal);
btnCardFeature?.addEventListener("click", openReportModal);
cmThemeBtn?.addEventListener("click", () => {
  posterThemeMode = posterThemeMode === "light" ? "dark" : "light";
  renderReportCardPreview();
});

document.getElementById("cm-close").addEventListener("click", () => {
  cardModal.hidden = true;
});
cardModal.addEventListener("click", (e) => {
  if (e.target === cardModal) cardModal.hidden = true;
});
cmDownload.addEventListener("click", () => {
  if (!lastCardUrl) return;
  const a = document.createElement("a");
  a.href = lastCardUrl;
  a.download = lastCardFilename;
  document.body.append(a);
  a.click();
  a.remove();
});
cmCopy.addEventListener("click", async () => {
  if (!lastCardUrl || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") return;
  try {
    const blob = await (await fetch(lastCardUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    cmCopy.textContent = I18N[lang].cmCopied;
    setTimeout(() => { cmCopy.textContent = I18N[lang].cmCopy; }, 1800);
  } catch {}
});

/* ---------------- 快速配饰与键鼠换装 ---------------- */
const wsPresetsEl = document.getElementById("ws-presets");
const wsAccEl = document.getElementById("ws-accessories");
const wsAccNoteEl = document.getElementById("ws-acc-note");
const cBoard = document.getElementById("c-board");
const cDeck = document.getElementById("c-deck");
const cKey = document.getElementById("c-key");
const cMod = document.getElementById("c-mod");
const cAccent = document.getElementById("c-accent");
const cHit = document.getElementById("c-hit");
const cAcc = document.getElementById("c-acc");

function currentDraftTheme() {
  return {
    format: "vibepaw-theme",
    version: 1,
    id: S.customTheme?.id || "custom",
    name: S.customTheme?.name || (lang === "en" ? "Workshop Custom" : "工坊定制"),
    skin: S.skinId,
    keyboard: {
      board: cBoard.value,
      deck: cDeck.value,
      key: cKey.value,
      mod: cMod.value,
      accent: cAccent.value,
      hit: cHit.value,
    },
    accessory: wsAccEl.querySelector(".ws-chip.active")?.dataset.acc || "none",
    accessoryColor: cAcc.value,
  };
}

function syncWorkshopControls(theme) {
  const presetId = theme?.id || "default";
  wsPresetsEl.querySelectorAll(".ws-chip").forEach((b) => b.classList.toggle("active", b.dataset.preset === presetId));
  const acc = theme?.accessory || "none";
  wsAccEl.querySelectorAll(".ws-chip").forEach((b) => b.classList.toggle("active", b.dataset.acc === acc));
  if (theme?.keyboard) {
    if (theme.keyboard.board) cBoard.value = theme.keyboard.board;
    if (theme.keyboard.deck) cDeck.value = theme.keyboard.deck;
    if (theme.keyboard.key) cKey.value = theme.keyboard.key;
    if (theme.keyboard.mod) cMod.value = theme.keyboard.mod;
    if (theme.keyboard.accent) cAccent.value = theme.keyboard.accent;
    if (theme.keyboard.hit) cHit.value = theme.keyboard.hit;
  }
  if (theme?.accessoryColor) cAcc.value = theme.accessoryColor;
}

function syncAccessoryHintUI() {
  const dict = I18N[lang];
  const noneBtn = wsAccEl?.querySelector('[data-acc="none"]');
  if (noneBtn) {
    noneBtn.textContent = S.skinId === "capybara" ? dict.accNoneCapybara : dict.accNone;
  }
  if (!wsAccNoteEl) return;
  const activeAcc = S.customTheme?.accessory || wsAccEl?.querySelector(".ws-chip.active")?.dataset.acc || "none";
  const hw = typeof resolveHeadwearState === "function"
    ? resolveHeadwearState(S.skinId, activeAcc)
    : { hideNative: false };
  if (hw?.hideNative) {
    wsAccNoteEl.textContent =
      lang === "en"
        ? `${hw.nativeLabelEn}${dict.accReplacedSuffix}`
        : `${dict.accReplacedPrefix}${hw.nativeLabelZh}`;
    wsAccNoteEl.hidden = false;
  } else {
    wsAccNoteEl.textContent = "";
    wsAccNoteEl.hidden = true;
  }
}

function applyWorkshopTheme(raw, syncInputs = true) {
  const norm = normalizeTheme(raw);
  S.customTheme = norm;
  live?.setTheme?.(norm);
  if (syncInputs) syncWorkshopControls(norm);
  syncAccessoryHintUI();
}

function renderPresetButtons() {
  wsPresetsEl.replaceChildren(
    ...THEME_PRESETS.map((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ws-chip${(S.customTheme?.id || "default") === p.id ? " active" : ""}`;
      btn.dataset.preset = p.id;
      btn.textContent = lang === "en" ? p.nameEn : p.name;
      btn.addEventListener("click", () => {
        if (p.id === "default") applyWorkshopTheme(null, true);
        else applyWorkshopTheme(p, true);
      });
      return btn;
    }),
  );
}

wsAccEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-acc]");
  if (!btn) return;
  wsAccEl.querySelectorAll(".ws-chip").forEach((b) => b.classList.toggle("active", b === btn));
  const draft = currentDraftTheme();
  draft.id = "custom";
  draft.name = lang === "en" ? "Workshop Custom" : "工坊定制";
  applyWorkshopTheme(draft, false);
  wsPresetsEl.querySelectorAll(".ws-chip").forEach((b) => b.classList.remove("active"));
});

[cBoard, cDeck, cKey, cMod, cAccent, cHit, cAcc].forEach((input) => {
  input.addEventListener("input", () => {
    const draft = currentDraftTheme();
    draft.id = "custom";
    draft.name = lang === "en" ? "Workshop Custom" : "工坊定制";
    applyWorkshopTheme(draft, false);
    wsPresetsEl.querySelectorAll(".ws-chip").forEach((b) => b.classList.remove("active"));
  });
});

document.getElementById("ws-reset").addEventListener("click", () => {
  applyWorkshopTheme(null, true);
  if (location.hash.startsWith("#vibe=")) {
    try { history.replaceState(null, "", location.pathname + location.search); } catch {}
  }
});

document.getElementById("ws-export").addEventListener("click", () => {
  const payload = serializeTheme(S.customTheme || currentDraftTheme(), S.skinId);
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(payload.id || "custom").replace(/[^a-z0-9_-]/gi, "-")}.vibepaw.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.getElementById("ws-share").addEventListener("click", async () => {
  const payload = serializeTheme(S.customTheme || currentDraftTheme(), S.skinId);
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  const encoded = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const shareUrl = `${WEBSITE_URL}/#vibe=${encoded}`;
  try { history.replaceState(null, "", `#vibe=${encoded}`); } catch {}
  try { await navigator.clipboard.writeText(shareUrl); } catch {}
  const btn = document.getElementById("ws-share");
  btn.textContent = I18N[lang].wsShareCopied;
  setTimeout(() => { btn.textContent = I18N[lang].wsShare; }, 1800);
});

function tryLoadHashTheme() {
  if (!location.hash.startsWith("#vibe=")) return null;
  try {
    let b64 = location.hash.slice(6).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

document.getElementById("lang-btn").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  applyLang();
});

document.getElementById("copy-mcp").addEventListener("click", async () => {
  const txt = document.getElementById("mcp-code").textContent;
  try { await navigator.clipboard.writeText(txt); } catch {}
  const btn = document.getElementById("copy-mcp");
  btn.textContent = I18N[lang].copiedBtn;
  setTimeout(() => { btn.textContent = I18N[lang].copyBtn; }, 1800);
});

function drawHeadBadge(kind) {
  const hp = live?.headPoint?.();
  if (!hp) return;
  const cx = hp.x + (["doll", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(S.skinId) ? 48 : 42);
  const cy = hp.y + 8;
  ctx.save();
  ctx.translate(cx, cy + Math.sin(S.t * 5.2) * 2.5);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.96)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 9.8, 0, Math.PI * 2);
  ctx.fillStyle = kind === "shield" ? "#1c1714" : "#e4681e";
  ctx.fill();
  if (kind === "shield") {
    ctx.strokeStyle = "#faf7f2";
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(0, -1.8, 2.8, Math.PI, 0, false);
    ctx.stroke();
    ctx.fillStyle = "#faf7f2";
    ctx.beginPath();
    ctx.roundRect(-4.2, -1.2, 8.4, 6.4, 1.8);
    ctx.fill();
  } else {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(-1.7, -5.2, 3.4, 6.6, 1.7);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 3.9, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function renderSceneFrame(now) {
  const w = stageWrap.clientWidth || 560;
  const h = stageWrap.clientHeight || 452;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas2d.width !== Math.round(w * dpr) || canvas2d.height !== Math.round(h * dpr)) {
    resize2d();
  }

  const kbVis = !S.peeking || S.peekPopped;
  const activeCard = S.aiCardIdx >= 0 ? AI_CARDS[S.aiCardIdx] : null;
  live?.frame?.({
    t: S.t,
    now,
    sleep: 0,
    close: 0,
    squint: 0,
    showKeyboard: kbVis,
    peekSide: kbVis ? null : "right",
    peekHover: !kbVis && !!S.peekHover,
    rhythmBeat: S.rhythmBeat || 0,
    rhythmSide: S.rhythmSide || 1,
    rhythmActive: !kbVis && now - (S.lastKeyAt || -1e9) < 1200,
    mouseDown: kbVis && S.mouseDown,
    lastMouse: kbVis ? S.lastMouse : -1e9,
    hop: S.hop,
    sway: S.sway,
    pointer: S.pointer && now - S.ptrAt < 4500 ? S.pointer : null,
    petting: now < S.petUntil,
    petSide: S.petSide,
    grabbed: false,
    shield: S.shield,
    ai: {
      workingCount: activeCard && !activeCard.attention ? 1 : 0,
      waitingCount: S.waiting ? 1 : 0,
      attentionCount: S.waiting ? 1 : 0,
      // 规避 live3d-capybara.js 内置 waveGoal 同名遮蔽（待 src 侧单独修复），保持官网 0 报错与流畅动画
      waiting: S.skinId === "capybara" ? false : S.waiting,
      celebrating: now < S.celebrateUntil,
      celebrateAt: S.celebrateAt,
    },
  });
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  S.t += dt;
  S.hop = Math.max(0, S.hop - dt * 11);
  S.rhythmBeat = (S.rhythmBeat || 0) * Math.exp(-dt * 7.5);
  if (S.rhythmBeat < 0.004) S.rhythmBeat = 0;
  S.swayV += (-S.sway * 110 - S.swayV * 15) * dt;
  S.sway = Math.max(-1, Math.min(1, S.sway + S.swayV * dt));

  const w = stageWrap.clientWidth || 560;
  const h = stageWrap.clientHeight || 452;
  renderSceneFrame(now);

  ctx.clearRect(0, 0, w, h);
  if (S.peeking && !S.peekPopped) {
    const cy = h * 0.525;
    const ry = h * 0.255;
    const alpha = S.peekHover ? 0.16 : 0.12;
    ctx.save();
    ctx.translate(w, cy);
    ctx.scale(18, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(28, 23, 20, ${alpha})`);
    g.addColorStop(0.55, `rgba(28, 23, 20, ${(alpha * 0.45).toFixed(3)})`);
    g.addColorStop(1, "rgba(28, 23, 20, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, Math.PI / 2, Math.PI * 1.5);
    ctx.fill();
    ctx.restore();
  }

  S.hearts = S.hearts.filter((p) => { p.t += dt * 1.1; p.y += p.vy * dt; p.x += Math.sin(p.t * 6) * 12 * dt; return p.t < 1; });
  S.stars = S.stars.filter((p) => { p.t += dt * 1.75; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 65 * dt; return p.t < 1; });

  for (const p of S.hearts) {
    ctx.save();
    ctx.globalAlpha = 1 - p.t;
    ctx.translate(p.x, p.y);
    ctx.scale(0.9 + p.t * 0.55, 0.9 + p.t * 0.55);
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-8, -2, -6, -9, 0, -4.4);
    ctx.bezierCurveTo(6, -9, 8, -2, 0, 5);
    ctx.fillStyle = "rgba(232, 108, 134, 0.94)";
    ctx.fill();
    ctx.restore();
  }
  for (const p of S.stars) {
    const r = p.r * (1 - p.t * 0.45);
    ctx.save();
    ctx.globalAlpha = 1 - p.t;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot + p.t * 1.4);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rr = i % 2 === 0 ? r : r * 0.36;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(244, 174, 52, 0.96)";
    ctx.fill();
    ctx.restore();
  }

  if (S.shield) drawHeadBadge("shield");
  else if (S.waiting) drawHeadBadge("wait");

  requestAnimationFrame(loop);
}

const hashTheme = tryLoadHashTheme();
applyLang();
initSmartDownload();
mountSkin(hashTheme?.skin || "capybara");
if (hashTheme) {
  applyWorkshopTheme(hashTheme, true);
  dressupTray.hidden = false;
  btnDressupToggle?.classList.add("active");
  btnDressupToggle?.setAttribute("aria-expanded", "true");
}
resize2d();
window.addEventListener("resize", resize2d);
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => resize2d()).observe(stageWrap);
}
requestAnimationFrame(loop);

window.__vibepawDemo = {
  getSkin: () => S.skinId,
  hasLive: () => !!live,
  getStats: () => live?.stats?.() || null,
  getDebug: () => live?.debugState?.() || null,
  getCanvasInfo: () => ({
    dpr: window.devicePixelRatio || 1,
    c3w: c3.width,
    c3h: c3.height,
    c3cw: c3.clientWidth,
    c3ch: c3.clientHeight,
    c2w: canvas2d.width,
    c2h: canvas2d.height,
  }),
};

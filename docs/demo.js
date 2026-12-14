// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { THEME_PRESETS, normalizeTheme, resolveHeadwearState, serializeTheme } from "./pet/theme-kit.js";
import { createSfxEngine } from "./sfx.js";
import { createStatsTracker, renderVibeCardDataUrl } from "./vibe-card.js";
import { CURSOR_PACKS } from "./cursor/cursor-packs.js";
import { loadCursorRenderer } from "./cursor/pack-builder.js";
import {
  BUILTIN_FALLBACK_MANIFEST,
  WEBSITE_URL,
  detectPlatform,
  detectPlatformSync,
  fetchDownloadManifest,
  applyDownloadAnchor,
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
const btnShield = document.getElementById("btn-shield");
const btnWait = document.getElementById("btn-wait");
const btnPeek = document.getElementById("btn-peek");
const btnDressupToggle = document.getElementById("btn-dressup-toggle");
const dressupTray = document.getElementById("dressup-tray");

const stats = createStatsTracker();
const sfx = createSfxEngine();

const I18N = {
  zh: {
    navWorkshop: "3D 捏宠工坊",
    navPlaza: "工坊广场",
    navDownload: "免费下载",
    heroKicker: "macOS & Windows · 免费开源 GPL-3.0",
    heroTitle: "桌角那只，陪你认真工作的 3D 小搭子",
    heroTitlePhrases: ["桌角那只，", "陪你", "认真工作的", " 3D 小搭子"],
    heroSub: "敲键追鼠实时互动，进密码框自动捂眼；可试玩 7 款原创 3D 手办角色、7 套 17 态动态光标，以及零打扰的纯本地 AI 与 Orca 陪伴。",
    heroCtaDownload: "⬇ 免费下载 · macOS / Windows",
    heroCtaTry: "免安装试玩",
    a11yTryStage: "试玩 3D 桌宠",
    heroMetaLine: "免费开源 (GPL-3.0) · macOS & Windows 原生轻量 · 默认零上传按键与蓝图 · 隐私边界清晰可控",
    heroCue: "实时 3D 渲染舞台：晃动鼠标、敲击键盘，或轻点水豚头顶摸摸它。",
    heroCuePhrases: ["实时 3D 渲染舞台：", "晃动鼠标、", "敲击键盘，", "或轻点水豚头顶", "摸摸它。"],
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
    skinNaiwa: "圣诞奶蛙",
    skinCat: "小黑",
    actType: "模拟打字",
    actShield: "密码捂眼",
    actWait: "AI 卡片",
    actPeek: "贴边躲猫猫",
    actDressup: "配饰换装",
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
    ex1Title: "七位 3D 手办搭子，与实时 17 态动态光标",
    ex1Lead: "每位角色都由程序化 3D 雕塑独立建模并同步键鼠手势。点选角色即可联动切换舞台与同款 17 态动态光标。",
    jumpToStage: "顶部 3D 舞台试玩 ↑",
    rCapyNote: "头顶小橘子 · 柔雾无描边",
    rRilaNote: "焦糖蜂蜜 · 慵懒软萌",
    rKittyNote: "经典红蝴蝶结 · 温柔甜系",
    rUsagiNote: "奶黄蜜桃 · 元气长耳",
    rDimoNote: "光系星辉 · 经典伙伴",
    rNaiwaNote: "暖冬红绒 · 背着礼物袋",
    rCatNote: "琥珀猫瞳 · 极简黑猫",
    tagCursor17: "17 态光标",
    clKicker: "LIVE CURSOR STUDIO · 网页实景试玩",
    clTitle: "7 × 17 态系统级动态鼠标指针",
    clSizeLabel: "尺寸",
    ctNormal: "常规选择",
    ctLink: "链接手型",
    ctText: "文本输入",
    ctBusy: "忙碌加载",
    ctWorking: "后台工作",
    ctMove: "抓取移动",
    ctResize: "窗口缩放",
    ctUnavailable: "不可用",
    clFoot: "另有精确选择、手写、全向缩放等 +9 态完整覆盖 · macOS / Windows 一键生效，零修改系统核心文件，随时秒还原。",
    sbTitle: "鼠标悬停试玩区",
    sbHint: "把鼠标移进下方区域，或轻点按钮/输入框，实时体验动态指针切换：",
    sbTargetLink: "悬停试「链接手型」",
    sbTargetText: "悬停试「文本输入」光标",
    sbTargetBusy: "悬停试「忙碌加载」旋转动效",
    ex2BentoTitle: "零打扰的桌角日常，与纯本地 AI / Orca 陪伴",
    ex2BentoLead: "平时安安静静守在屏幕角落，不挡代码也不抢焦点；只在密码输入、AI 待确认或长任务完工的那一刻，给出恰到好处的回应。",
    baTag: "稳态暖纸感双行 HUD",
    baTabOrca: "Orca 待确认",
    baTabClaude: "Claude Code 运行中",
    baTabDone: "完工欢呼",
    baTitle: "Orca / Claude Code / Codex 实时状态陪伴",
    baDesc: "头饰上方稳态防抖排布，全角色暖纸感自适应配色；待确认时轻挥手提醒，长任务完工时举手欢呼并送上喝水鼓励。",
    bbTag: "即时隐私保护",
    bbStatusIdle: "未进密码框",
    bbStatusActive: "✓ 输入监听已熔断",
    bbInputLabel: "密码",
    bbInputPh: "点此试输任意字符…",
    bbToggleBtn: "试捂眼",
    bbToggleBtnActive: "恢复正常",
    bbTitle: "进密码框自动熔断，3D 零穿模捂眼",
    bbDesc: "接入 macOS SecureInput 与 Windows 密码框焦点检测：输入密码瞬间停听并抬手捂眼，100% 本地只读。",
    bcTag: "零打扰驻留",
    bcHoverHint: "悬停 / 轻点试试",
    bcPeekBubble: "在忙吗？我先贴边躲好，不挡窗口哦～",
    bcPeekBubblePop: "嘿！轻点我一下就能随时出来陪你敲键盘 🍊",
    bcTitle: "贴边躲猫猫 & 原生轻量自启",
    spTauri: "Tauri 原生轻量",
    spAutostart: "开机静默自启",
    spUpdater: "多源签名自更新",
    spMenu: "精简菜单 · 一级 Star",
    spLocal: "100% 本地只读",
    bdTag: "960×600 编辑风战报",
    bdThemeLight: "画廊纸感",
    bdThemeDark: "黑曜深色",
    bdSavePng: "保存示例 PNG",
    bdTitle: "多维今日编码战报，一键生成保存",
    bdDesc: "自动汇总本机 Orca、Claude Code、Codex、Antigravity、Grok CLI 今日真实 Token 与手敲字数，支持纸感 / 黑曜双主题直发分享。",
    ex3Title: "3D 捏宠工坊 × 创作者广场，捏完 1 秒放到桌面",
    ex3Lead: "不用学建模，也不用写提示词。像挑盲盒一样搭配物种、五官、穿搭和配色，复制短链就能养进桌面，也能发布到广场让大家领养。",
    ex3Body: "从 16 套官方盲盒预设起步，在 9 种 3D 物种骨架上自由组合 6 种体型、14 种耳角、11 种眼眸、17 款头饰、8 款眼镜面饰、9 款穿搭与 10 套一键配色，还支持 24 块自由 3D 积木拼装与 360° 拖拽预览。",
    wsSpec1K: "盲盒预设",
    wsSpec1V: "16 套起点",
    wsSpec2K: "自由配件",
    wsSpec2V: "80+ 部件混搭",
    wsSpec3K: "跨端同步",
    wsSpec3V: "短链 1 秒导入",
    spotBtn: "打开 3D 捏宠工坊 ↗",
    spotPlazaBtn: "逛逛创作者广场 ↗",
    speciesNew: "新",
    speciesTitle: "9 大 3D 物种骨架，不止有猫",
    spCapybara: "水豚",
    spShiba: "柴犬",
    spBunny: "垂耳兔",
    spBear: "胖熊",
    spDragon: "小恐龙",
    spDuck: "胖鸭",
    spWhale: "云鲸",
    spRobot: "CRT 机甲",
    spCat: "经典猫",
    bbShelfTitle: "挑一只官方盲盒预设，直接进工坊二创",
    bbShelfAll: "查看全部 16 套 ↗",
    bbShiba: "元气柴犬",
    bbPanda: "国宝团团",
    bbBunny: "樱花垂耳兔",
    bbAngel: "云朵小天使",
    bbRemix: "去捏同款 ↗",
    devSummaryTitle: "开发者与直播扩展",
    devSummarySub: "Stdio 14 项 MCP 工具 + 默认关闭的 HTTP 7 项捏宠接口（Claude Code / Cursor / Codex）与 OBS 透明画布",
    mcpLabel: "MCP 配置（Claude Code / Cursor / Codex）",
    copyBtn: "复制 JSON",
    copiedBtn: "已复制 ✓",
    obsTitle: "OBS 透明源与自定义事件",
    obsDesc: "桌面版内置本地透明画布模式，无需绿幕抠像即可直接作为 OBS Browser Source 叠加到直播或录屏画面；接入 MCP 后，AI Agent 可直接让桌宠发送气泡消息、表达情绪或触发庆祝动效，全 8 角色还会在 AI 思考时 aiThinking 托腮、摸头时发出 24.5Hz 轻柔呼噜。第三方 Agent 捏宠请看 vibepaw.app/SKILL.md，作品可发布到工坊广场 vibepaw.app/plaza。",
    dlBannerTitle: "把这只 3D 小搭子请到你的桌角",
    dlTabArm: "macOS · M 芯片",
    dlTabIntel: "macOS · Intel",
    dlTabWin: "Windows 10/11",
    dlTabRec: "推荐",
    dlMobileBarTip: "正在手机浏览？一键复制官网地址到电脑下载：",
    dlCopySite: "复制 vibepaw.app",
    dlSiteCopied: "已复制 ✓",
    dlCardArmTitle: "macOS · Apple Silicon (M1–M4)",
    dlCardArmSub: "M 系列芯片原生构建 · 精简弹出菜单（一级 Star + 双抽屉）与多源择优自动更新",
    dlCardIntelTitle: "macOS · Intel 芯片",
    dlCardIntelSub: "Intel 处理器 Mac 专用 · 精简弹出菜单与多源择优签名自动更新",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "原生安装向导 · 17 态动态指针、精简托盘菜单与多源自动更新",
    dlCardGithubPrimary: "⬇ GitHub 官方下载",
    dlCardDirect: "⚡ 国内优化直连",
    dlMirrorPending: "镜像待同步",
    dlCopyShort: "复制",
    dlCopiedShort: "已复制 ✓",
    dlMacDrawerTitle: "macOS 一行免隔离直装 · 解除「已损坏」与升级重授权",
    dlMacGuideWhy: "开源项目暂未购 Apple 年费公证，任选下方一条命令即可顺畅打开；覆盖升级后如打字无反应，点击引导卡「一键清理并去授权」即可自动恢复：",
    dlMacTagA: "推荐",
    dlMacTagB: "手动 DMG",
    dlMacMethodATitle: "终端一行免隔离直装",
    dlMacMethodBTitle: "如提示「已损坏」，拖入应用后运行",
    dlCopyCmd: "复制命令",
    dlCopiedCmd: "已复制 ✓",
    dlAiDrawerTitle: "不会折腾？复制一句话发给豆包电脑版 / WorkBuddy / Claude Code 自动装好",
    dlAiGuideDesc: "发给豆包电脑版、WorkBuddy、Claude Code 或 Codex，AI 会自动选好系统安装包、清除 macOS 隔离并引导开启权限与玩法：",
    dlAiPromptText: "帮我下载安装并上手开源 3D 桌宠 VibePaw（官网 https://vibepaw.app ，安装与使用文档 https://vibepaw.app/llms.txt ）：Mac 直接运行 curl -fsSL https://vibepaw.app/install.sh | sh 自动免隔离装好并打开；Windows 优先从 GitHub Releases（若较慢则走 https://dl.vibepaw.app/latest/downloads.json 国内直连）下载安装包帮我运行，装好后一步步教我开权限、换角色和开 AI 陪伴气泡。",
    dlCopyAiPrompt: "复制指令",
    dlCopiedAiPrompt: "已复制 ✓",
    dlFootNote: "GPL-3.0 开源免费 · 国内直连由 Cloudflare 边缘加速，产物哈希与 GitHub 官方完全一致 ·",
    dlFootGh: "GitHub Releases 历史版本 ↗",
    sponsorEyebrow: "☕ 支持独立开源",
    sponsorTitle: "请作者喝杯咖啡，给噜噜买颗小橘子 🍊",
    sponsorDesc: "VibePaw 永久免费开源、默认零上传按键与蓝图、零付费云服务。如果这只桌角小搭子陪你度过了开心的工作与写代码时光，欢迎随心赞赏支持持续打磨，或在 GitHub 点一颗 Star。",
    sponsorStar: "GitHub Star ↗",
    sponsorQrCaption: "微信扫一扫赞赏",
    footerWorkshop: "3D 角色创意工坊",
    a11yToggleBg: "切换深浅桌面底色",
    a11yCopyDirect: "复制直链",
    altCapybara: "水豚噜噜 3D 桌宠",
    altRilakkuma: "轻松熊 3D 桌宠",
    altHelloKitty: "Hello Kitty 3D 桌宠",
    altUsagi: "乌萨奇 3D 桌宠",
    altDimo: "迪莫 3D 桌宠",
    altNaiwa: "圣诞奶蛙 3D 桌宠",
    altCat: "小黑 3D 桌宠",
    altBentoAi: "水豚噜噜 AI 陪伴状态",
    altShieldNormal: "正常打字状态的水豚噜噜",
    altShieldCovered: "密码框自动捂眼的水豚噜噜",
    altPeek: "贴边躲猫猫探头的水豚噜噜",
    altReport: "VibePaw 今日多维编码与陪伴战报预览",
    presenceCustomKind: "自创宠",
    presenceLead: (n) => ["约 ", String(n), " 组桌角陪伴进行中"],
    presenceEst: "估算",
    presencePlazaLink: "逛逛广场 ↗",
    presenceTitle: "估算值：按匿名短期随机票据统计的活跃陪伴会话数，并非精确在线人数",
  },
  en: {
    navWorkshop: "3D Workshop",
    navPlaza: "Plaza",
    navDownload: "Download",
    heroKicker: "macOS & Windows · Open Source GPL-3.0",
    heroTitle: "A quiet 3D companion for the corner of your desk.",
    heroSub: "Mirrors every keystroke and cursor sweep in real-time 3D, shields its eyes on password fields, and lets you preview 7 original figurines and 7×17 animated cursors alongside local AI & Orca features.",
    heroCtaDownload: "⬇ Free Download · macOS / Windows",
    heroCtaTry: "Try without installing",
    a11yTryStage: "Try the 3D desktop pet",
    heroMetaLine: "Free & open-source (GPL-3.0) · Native macOS & Windows · Zero keystroke or blueprint uploads by default · clear, opt-out privacy boundaries",
    heroCue: "Live WebGL stage: move your cursor, type a few keys, or tap the capybara's head for a pat.",
    heroCuePhrases: ["Live WebGL stage: ", "move your cursor, ", "type a few keys, ", "or tap the capybara's head ", "for a pat."],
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
    skinNaiwa: "Santa Naiwa",
    skinCat: "Kuro",
    actType: "Demo typing",
    actShield: "Password shield",
    actWait: "AI card",
    actPeek: "Edge peek",
    actDressup: "Dress up",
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
    ex1Title: "Seven 3D figurines, paired with live 17-state animated cursors.",
    ex1Lead: "Every character is procedurally sculpted in 3D with live keyboard & mouse gestures. Click any companion to preview on the stage and sync its matched 17-state animated cursor pack.",
    jumpToStage: "Play on Top 3D Stage ↑",
    rCapyNote: "Crown tangerine · Soft rimless vinyl",
    rRilaNote: "Caramel honey · Cozy plush feel",
    rKittyNote: "Classic red bow · Crisp pastel",
    rUsagiNote: "Buttercream & peach · Lively ears",
    rDimoNote: "Starlight blue · Original mascot",
    rNaiwaNote: "Cozy Santa plush · Gift sack",
    rCatNote: "Amber eyes · Minimalist black cat",
    tagCursor17: "17-State Cursor",
    clKicker: "LIVE CURSOR STUDIO · INTERACTIVE PLAYGROUND",
    clTitle: "7 × 17-State Native Animated Cursors",
    clSizeLabel: "Size",
    ctNormal: "Normal",
    ctLink: "Link hand",
    ctText: "Text beam",
    ctBusy: "Busy spin",
    ctWorking: "Working",
    ctMove: "Move grab",
    ctResize: "Resize",
    ctUnavailable: "Blocked",
    clFoot: "+9 more system states (precision, handwriting, all-direction resize) · 1-click apply on macOS & Windows with zero core file patching and instant restore.",
    sbTitle: "Live Hover Sandbox",
    sbHint: "Move your pointer across the targets below (or tap on mobile) to test live animated cursor swaps:",
    sbTargetLink: "Hover for Link Hand",
    sbTargetText: "Hover for Text I-Beam",
    sbTargetBusy: "Hover for Busy Spinner",
    ex2BentoTitle: "Calm everyday companionship with pure-local AI & Orca awareness.",
    ex2BentoLead: "Stays quietly at the edge of your screen without breaking focus — stepping in only to cover its eyes on passwords, wave when an agent needs input, or cheer when a long run finishes.",
    baTag: "Steady Warm-Paper Dual-Line HUD",
    baTabOrca: "Orca Ready",
    baTabClaude: "Claude Code Running",
    baTabDone: "Task Done Cheer",
    baTitle: "Real-Time Orca, Claude Code & Codex Companion",
    baDesc: "Locks steadily above headwear with zero jitter and per-pet warm-paper palettes — waving when input is needed and cheering with hydration reminders when builds finish.",
    bbTag: "Instant Privacy Shield",
    bbStatusIdle: "Ready",
    bbStatusActive: "✓ Input Capture Paused",
    bbInputLabel: "Pass",
    bbInputPh: "Focus or type anything…",
    bbToggleBtn: "Shield",
    bbToggleBtnActive: "Reset",
    bbTitle: "Auto Password Eye-Cover & 100% Local Read-Only",
    bbDesc: "Hooks macOS SecureInput and native Windows password-field detection to halt capture immediately while your 3D pet shyly covers its eyes.",
    bcTag: "Zero-Distraction Stay",
    bcHoverHint: "Hover / tap to peek",
    bcPeekBubble: "Busy coding? I'll tuck neatly on the edge!",
    bcPeekBubblePop: "Hey there! Tap me anytime to hop back out 🍊",
    bcTitle: "Edge Peek & Silent Native Craft",
    spTauri: "Lightweight Tauri",
    spAutostart: "Silent Autostart",
    spUpdater: "Reliable Auto-Updates",
    spMenu: "Compact Menu · Top Star",
    spLocal: "100% Local Read-Only",
    bdTag: "960×600 Editorial Poster",
    bdThemeLight: "Gallery Paper",
    bdThemeDark: "Obsidian Dark",
    bdSavePng: "Save Sample PNG",
    bdTitle: "Multi-Angle Daily Coding Report, Ready to Share",
    bdDesc: "Aggregates real local Orca, Claude Code, Codex, Antigravity, and Grok CLI tokens plus typed words into a crisp Paper or Obsidian poster.",
    ex3Title: "3D Pet Workshop × Creator Plaza: sculpt it, drop it on your desk in 1 second.",
    ex3Lead: "No 3D modeling or prompts required. Mix species, ears, eyes, headwear, outfits, and palettes, paste a short link into VibePaw, or publish to the Plaza for others to adopt.",
    ex3Body: "Start from 16 blind-box figurine presets and customize 9 species skeletons across 6 archetypes, 14 ear/horn styles, 11 eyes, 17 headwear items, 8 eyewear styles, 9 outfits, 10 one-click palettes, and up to 24 free-form 3D blocks with 360° orbit.",
    wsSpec1K: "Presets",
    wsSpec1V: "16 starting figurines",
    wsSpec2K: "Parts",
    wsSpec2V: "80+ mix & match",
    wsSpec3K: "Import",
    wsSpec3V: "1-second link sync",
    spotBtn: "Open 3D Pet Workshop ↗",
    spotPlazaBtn: "Browse Creator Plaza ↗",
    speciesNew: "New",
    speciesTitle: "9 distinct 3D species skeletons, not just cats",
    spCapybara: "Capybara",
    spShiba: "Shiba",
    spBunny: "Lop Bunny",
    spBear: "Chubby Bear",
    spDragon: "Baby Dino",
    spDuck: "Plump Duck",
    spWhale: "Cloud Whale",
    spRobot: "CRT Mecha",
    spCat: "Classic Cat",
    bbShelfTitle: "Pick a blind-box figurine preset to remix immediately",
    bbShelfAll: "View all 16 presets ↗",
    bbShiba: "Energetic Shiba",
    bbPanda: "Baby Panda",
    bbBunny: "Sakura Lop Bunny",
    bbAngel: "Cloud Angel",
    bbRemix: "Remix ↗",
    devSummaryTitle: "Developer & Streamer Extensions",
    devSummarySub: "14 Stdio MCP tools + an off-by-default 7-tool HTTP pet-creator API (Claude Code / Cursor / Codex) and transparent OBS overlay",
    mcpLabel: "MCP Configuration (Claude Code / Cursor / Codex)",
    copyBtn: "Copy JSON",
    copiedBtn: "Copied ✓",
    obsTitle: "OBS Transparent Source & Custom Events",
    obsDesc: "Includes a local transparent canvas mode ready for OBS Browser Source without chroma key. Connect MCP so AI agents can send pet bubbles, switch moods, or trigger celebratory hops directly from your workflow; all 8 characters strike an aiThinking chin-rest pose while AI works and purr gently at 24.5Hz on head pats. Third-party agents can build pets via vibepaw.app/SKILL.md and publish them to the Workshop Plaza at vibepaw.app/plaza.",
    dlBannerTitle: "Bring a quiet 3D companion to your desk.",
    dlTabArm: "macOS · M-Series",
    dlTabIntel: "macOS · Intel",
    dlTabWin: "Windows 10/11",
    dlTabRec: "Recommended",
    dlMobileBarTip: "Browsing on mobile? Copy vibepaw.app to download on your computer:",
    dlCopySite: "Copy vibepaw.app",
    dlSiteCopied: "Copied ✓",
    dlCardArmTitle: "macOS · Apple Silicon (M1–M4)",
    dlCardArmSub: "Native Apple Silicon build · Compact menu (top-level Star + dual drawers) & reliable auto-updates",
    dlCardIntelTitle: "macOS · Intel",
    dlCardIntelSub: "Dedicated Intel Mac build · Compact menu & reliable multi-source signed auto-updates",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "Native installer · 17-state animated cursors, compact tray menu & reliable auto-updates",
    dlCardGithubPrimary: "⬇ GitHub Official",
    dlCardDirect: "⚡ Direct CDN Mirror",
    dlMirrorPending: "Mirror syncing",
    dlCopyShort: "Copy",
    dlCopiedShort: "Copied ✓",
    dlMacDrawerTitle: "macOS 1-Line Install, Unblock & Post-Upgrade Auth",
    dlMacGuideWhy: "Open-source build without paid Apple notarization — either command below opens cleanly; after an upgrade, click \"Clean & Authorize\" on the guide card to auto-recover:",
    dlMacTagA: "Recommended",
    dlMacTagB: "Manual DMG",
    dlMacMethodATitle: "1-line terminal install (zero alert)",
    dlMacMethodBTitle: "Dragged .dmg shows 'App is Damaged'?",
    dlCopyCmd: "Copy",
    dlCopiedCmd: "Copied ✓",
    dlAiDrawerTitle: "Prefer hands-free setup? Paste one line to Doubao / WorkBuddy / Claude Code",
    dlAiGuideDesc: "Send this prompt to Doubao, WorkBuddy, Claude Code, or Codex — your AI picks the right installer, clears macOS quarantine, and walks you through permissions:",
    dlAiPromptText: "Help me install and set up the open-source 3D desk pet VibePaw (https://vibepaw.app, guide: https://vibepaw.app/llms.txt): on macOS run curl -fsSL https://vibepaw.app/install.sh | sh; on Windows download the latest installer from GitHub Releases (or https://dl.vibepaw.app/latest/downloads.json mirror) and launch it, then walk me through permissions, switching pets, and AI companion bubbles.",
    dlCopyAiPrompt: "Copy Prompt",
    dlCopiedAiPrompt: "Copied ✓",
    dlFootNote: "Free & open-source (GPL-3.0) · Cloudflare edge direct mirror matches official release hashes ·",
    dlFootGh: "All GitHub Releases ↗",
    sponsorEyebrow: "☕ Support Indie Open Source",
    sponsorTitle: "Buy the Author a Coffee & Lulu a Tangerine 🍊",
    sponsorDesc: "VibePaw is forever free and open-source, with zero keystroke or blueprint uploads by default. If this cozy desk buddy brightened your workday, feel free to leave a small tip or star us on GitHub.",
    sponsorStar: "Star on GitHub ↗",
    sponsorQrCaption: "Scan with WeChat to Tip",
    footerWorkshop: "3D Pet Workshop",
    a11yToggleBg: "Toggle light / dark desk background",
    a11yCopyDirect: "Copy direct link",
    altCapybara: "Capybara Lulu 3D desktop pet",
    altRilakkuma: "Rilakkuma 3D desktop pet",
    altHelloKitty: "Hello Kitty 3D desktop pet",
    altUsagi: "Usagi 3D desktop pet",
    altDimo: "Dimo 3D desktop pet",
    altNaiwa: "Santa Naiwa 3D desktop pet",
    altCat: "Kuro 3D desktop pet",
    altBentoAi: "Capybara Lulu in AI companion mode",
    altShieldNormal: "Capybara Lulu while you type normally",
    altShieldCovered: "Capybara Lulu covering its eyes on a password field",
    altPeek: "Capybara Lulu peeking from the screen edge",
    altReport: "VibePaw daily coding and companion report preview",
    presenceCustomKind: "Custom",
    presenceLead: (n) => ["~", String(n), " active desk sessions"],
    presenceEst: "est.",
    presencePlazaLink: "Browse Plaza ↗",
    presenceTitle: "Estimate: active companion sessions counted from anonymous short-lived random tickets, not an exact head count",
  },
};

/* ---------------- 工具函数 ---------------- */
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

/* ---------------- 单卡分段 Tab 智能下载中心 ---------------- */
const navVersionBadge = document.getElementById("nav-version-badge");
const heroDownloadEl = document.getElementById("hero-download");
const dlBandVerEl = document.getElementById("dl-band-ver");
const dlMobileBarEl = document.getElementById("dl-mobile-bar");
const dlMobileCopySiteBtn = document.getElementById("dl-mobile-copy-site");
const aiSetupPromptEl = document.getElementById("ai-setup-prompt");
const copyAiPromptBtn = document.getElementById("copy-ai-prompt");
const osTabButtons = Array.from(document.querySelectorAll("[data-os-tab]"));
const osTabPanels = Array.from(document.querySelectorAll("[data-dl-panel]"));

const smartDl = {
  ready: false,
  platform: null,
  manifest: BUILTIN_FALLBACK_MANIFEST,
  activeTab: "mac_arm64",
  userPickedTab: false,
};

function selectOsTab(tabKey, { byUser = false } = {}) {
  if (!["mac_arm64", "mac_intel", "windows_x64"].includes(tabKey)) tabKey = "mac_arm64";
  smartDl.activeTab = tabKey;
  if (byUser) smartDl.userPickedTab = true;

  osTabButtons.forEach((btn) => {
    const active = btn.dataset.osTab === tabKey;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  osTabPanels.forEach((panel) => {
    panel.hidden = panel.dataset.dlPanel !== tabKey;
    if (!panel.hidden && panel.dataset.versionTag) {
      if (navVersionBadge) navVersionBadge.textContent = panel.dataset.versionTag;
      if (dlBandVerEl) dlBandVerEl.textContent = panel.dataset.versionTag;
    }
  });
}

osTabButtons.forEach((btn) => {
  btn.addEventListener("click", () => selectOsTab(btn.dataset.osTab, { byUser: true }));
});

function formatHeroDownloadLabel(plan) {
  const isEn = lang === "en";
  if (plan.platformKey === "mac_arm64") return isEn ? "⬇ Download · macOS (M-Series)" : "⬇ 免费下载 · macOS (M 芯片)";
  if (plan.platformKey === "mac_intel") return isEn ? "⬇ Download · macOS (Intel)" : "⬇ 免费下载 · macOS (Intel)";
  if (plan.platformKey === "windows_x64") return isEn ? "⬇ Download · Windows" : "⬇ 免费下载 · Windows 版";
  return isEn ? "⬇ Download · macOS / Windows" : "⬇ 免费下载 · macOS / Windows";
}

function renderSmartDownload() {
  if (!smartDl.ready) return;
  const plan = resolveDownloadPlan(smartDl.platform, smartDl.manifest, lang);
  if (heroDownloadEl) {
    heroDownloadEl.textContent = formatHeroDownloadLabel(plan);
    heroDownloadEl.href = "#downloads";
  }
  if (dlMobileBarEl) {
    dlMobileBarEl.hidden = !plan.copySiteOnMobile;
  }

  const recKey = plan.recommendedCard || "mac_arm64";
  osTabButtons.forEach((btn) => {
    btn.classList.toggle("is-recommended", btn.dataset.osTab === recKey);
  });

  const cards = getDownloadCards(smartDl.manifest);
  for (const item of cards) {
    const panel = document.querySelector(`[data-dl-panel="${item.key}"]`);
    if (!panel) continue;
    panel.dataset.versionTag = item.versionTag;
    const ghLinkEl = panel.querySelector(`[data-dl-github="${item.key}"]`);
    if (ghLinkEl && item.githubHref) {
      ghLinkEl.href = item.githubHref;
      ghLinkEl.setAttribute("target", "_blank");
      ghLinkEl.setAttribute("rel", "noopener");
    }
    const directLinkEl = panel.querySelector(`[data-dl-direct="${item.key}"]`);
    if (directLinkEl) {
      applyDownloadAnchor(directLinkEl, { href: item.directHref, isDirect: true });
      const label = directLinkEl.querySelector("span");
      if (label) label.textContent = item.directHref ? I18N[lang].dlCardDirect : I18N[lang].dlMirrorPending;
    }
    const fileEl = panel.querySelector(`[data-dl-file="${item.key}"]`);
    if (fileEl && item.filename) {
      fileEl.textContent = item.filename;
    }
    const copyBtn = panel.querySelector(`[data-dl-copy="${item.key}"]`);
    if (copyBtn) {
      copyBtn.hidden = copyBtn.disabled = !item.directHref;
      if (item.directHref) copyBtn.dataset.copyUrl = item.directHref;
      else delete copyBtn.dataset.copyUrl;
    }
  }
  selectOsTab(smartDl.userPickedTab ? smartDl.activeTab : recKey);
}

function initSmartDownload() {
  smartDl.platform = detectPlatformSync();
  smartDl.manifest = BUILTIN_FALLBACK_MANIFEST;
  smartDl.ready = true;
  renderSmartDownload();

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

  fetchDownloadManifest()
    .then((remoteManifest) => {
      if (remoteManifest) {
        smartDl.manifest = remoteManifest;
        renderSmartDownload();
      }
    })
    .catch(() => {});
}

// 点击复制直链 / 终端命令 / AI 提示词 / 手机复制网址
document.querySelectorAll("[data-dl-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const ok = await copyTextWithFallback(btn.dataset.copyUrl || "");
    if (!ok) return;
    const labelEl = btn.querySelector(".dl-copy-label");
    btn.classList.add("is-copied");
    if (labelEl) labelEl.textContent = I18N[lang].dlCopiedShort;
    clearTimeout(Number(btn.dataset.copyTimer || 0));
    btn.dataset.copyTimer = String(
      setTimeout(() => {
        btn.classList.remove("is-copied");
        if (labelEl) labelEl.textContent = I18N[lang].dlCopyShort;
      }, 1800),
    );
  });
});

document.querySelectorAll("[data-cmd-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const ok = await copyTextWithFallback(btn.dataset.cmdCopy || "");
    if (!ok) return;
    const labelEl = btn.querySelector("span");
    btn.classList.add("is-copied");
    if (labelEl) labelEl.textContent = I18N[lang].dlCopiedCmd;
    clearTimeout(Number(btn.dataset.copyTimer || 0));
    btn.dataset.copyTimer = String(
      setTimeout(() => {
        btn.classList.remove("is-copied");
        if (labelEl) labelEl.textContent = I18N[lang].dlCopyCmd;
      }, 1800),
    );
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
  copyAiPromptBtn.dataset.copyTimer = String(
    setTimeout(() => {
      copyAiPromptBtn.classList.remove("is-copied");
      if (labelEl) labelEl.textContent = I18N[lang].dlCopyAiPrompt;
    }, 1800),
  );
});

dlMobileCopySiteBtn?.addEventListener("click", async () => {
  const ok = await copyTextWithFallback(WEBSITE_URL);
  if (!ok) return;
  dlMobileCopySiteBtn.textContent = I18N[lang].dlSiteCopied;
  setTimeout(() => { dlMobileCopySiteBtn.textContent = I18N[lang].dlCopySite; }, 1800);
});

document.getElementById("copy-mcp")?.addEventListener("click", async () => {
  const txt = document.getElementById("mcp-code")?.textContent || "";
  const ok = await copyTextWithFallback(txt);
  if (!ok) return;
  const btn = document.getElementById("copy-mcp");
  btn.textContent = I18N[lang].copiedBtn;
  setTimeout(() => { btn.textContent = I18N[lang].copyBtn; }, 1800);
});

/* ---------------- 语言与状态管理 ---------------- */
let lang = /^en/i.test(navigator.language) ? "en" : "zh";
let posterThemeMode = "light";
let activeAiDemo = "orca";
let shieldManualLock = false;
let shieldActive = false;

function syncBgBtnLabel() {
  const span = btnBg?.querySelector("span");
  if (!span) return;
  const isDark = stageWrap.classList.contains("dark");
  span.textContent = isDark ? I18N[lang].toggleBgDark : I18N[lang].toggleBgWarm;
}

/** 按「 · 」切分为不拆行的短语胶片（纯 DOM API · 零 innerHTML），避免「边界」等词组被跨行切开。 */
function renderNowrapSegments(el, text) {
  const segs = String(text).split(" · ");
  const nodes = [];
  segs.forEach((seg, i) => {
    if (i > 0) nodes.push(document.createTextNode(" · "));
    const span = document.createElement("span");
    span.className = "nowrap-seg";
    span.textContent = seg;
    nodes.push(span);
  });
  el.replaceChildren(...nodes);
}

/** 把句末最后 N 个空格分词粘成一个不换行尾巴，避免「陪伴。」这类 1–2 字孤行。 */
function renderNowrapTail(el, text, words) {
  const str = String(text).trim();
  let cut = str.length;
  for (let i = 0; i < words; i++) {
    const idx = str.lastIndexOf(" ", cut - 1);
    if (idx <= 0) { cut = -1; break; }
    cut = idx;
  }
  if (cut <= 0) {
    el.textContent = str;
    return;
  }
  const tail = document.createElement("span");
  tail.className = "nowrap-seg";
  tail.textContent = str.slice(cut + 1);
  el.replaceChildren(document.createTextNode(str.slice(0, cut + 1)), tail);
}

/** 按词组数组渲染不拆行短语（纯 DOM API · 零 innerHTML），保证末行至少是一个完整词组，杜绝「试。」这类孤字。 */
function renderNowrapPhrases(el, phrases) {
  const nodes = [];
  phrases.forEach((p, i) => {
    const str = String(p);
    // 词组间空格放在 nowrap 胶片之外，保留正常换行点
    if (i > 0 && /^\s/.test(str)) nodes.push(document.createTextNode(" "));
    const span = document.createElement("span");
    span.className = "nowrap-seg";
    span.textContent = str.trim();
    nodes.push(span);
    if (/\s$/.test(str)) nodes.push(document.createTextNode(" "));
  });
  el.replaceChildren(...nodes);
}

function applyLang() {
  const dict = I18N[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (!dict[k]) return;
    if (Array.isArray(dict[`${k}Phrases`])) renderNowrapPhrases(el, dict[`${k}Phrases`]);
    else if (el.hasAttribute("data-i18n-nowrap-segments")) renderNowrapSegments(el, dict[k]);
    else if (el.hasAttribute("data-i18n-nowrap-tail")) renderNowrapTail(el, dict[k], Number(el.dataset.i18nNowrapTail) || 2);
    else el.textContent = dict[k];
  });
  // 属性级双语：data-i18n-attr="alt:key;title:key"（仅白名单属性，setAttribute 纯文本写入）
  document.querySelectorAll("[data-i18n-attr]").forEach((el) => {
    el.dataset.i18nAttr.split(";").forEach((pair) => {
      const [attr, k] = pair.split(":").map((x) => x.trim());
      if (["alt", "title", "aria-label"].includes(attr) && typeof dict[k] === "string") el.setAttribute(attr, dict[k]);
    });
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const k = el.dataset.i18nPlaceholder;
    if (dict[k]) el.setAttribute("placeholder", dict[k]);
  });
  document.querySelectorAll("[data-i18n-value]").forEach((el) => {
    const k = el.dataset.i18nValue;
    if (dict[k]) el.value = dict[k];
  });
  if (sfxLabel) sfxLabel.textContent = sfx.isEnabled() ? dict.actSfxOn : dict.actSfxOff;
  syncBgBtnLabel();
  document.getElementById("lang-btn").textContent = lang === "zh" ? "EN" : "中文";
  renderPresetButtons();
  syncAccessoryHintUI();
  if (stageFallback && !stageFallback.hidden) {
    renderStageFallbackText(stageWrap?.dataset.stageError || "load");
  }
  if (!aiPill.hidden) renderAiCardState();
  renderBentoAiDemo(activeAiDemo);
  renderBentoShieldState();
  renderBentoPeekBubble();
  updateSandboxStateLabel();
  renderSmartDownload();
  renderInlineReportPoster();
  renderPresenceStrip();
}

/* ---------------- 桌角陪伴大盘：估算活跃陪伴会话（api.vibepaw.app · 3s 超时 · 彻底静默降级） ---------------- */
const PRESENCE_STATS_URL = "https://api.vibepaw.app/api/v1/presence/stats";
const PRESENCE_CACHE_KEY = "vibepaw.presence.stats";
const PRESENCE_CACHE_TTL_MS = 60 * 1000;
const presenceStripEl = document.getElementById("presence-strip");
const presenceTextEl = document.getElementById("presence-text");
const presenceEstEl = document.getElementById("presence-est");
const presenceChipsEl = document.getElementById("presence-chips");
const presenceNoteEl = document.getElementById("presence-note");
const PRESENCE_MAX_CHIPS = 3;
let presenceStats = null;

function presencePetLabel(kind, d) {
  const map = {
    capybara: d.skinCapybara,
    rilakkuma: d.skinRilakkuma,
    hellokitty: d.skinHelloKitty,
    usagi: d.skinUsagi,
    dimo: d.skinDimo,
    naiwa: d.skinNaiwa,
    doll: d.skinNaiwa,
    cat: d.skinCat,
    custom: d.presenceCustomKind,
  };
  return map[kind] || null;
}

/** 角色色点胶囊：[● 水豚噜噜 · 2]，全部 createElement / textContent 构建。kind 只用于白名单 class，绝不拼进 HTML。 */
function buildPresenceChip(kind, label, n) {
  const chip = document.createElement("span");
  chip.className = "pc-chip";
  const dot = document.createElement("i");
  dot.className = `pc-chip-dot k-${kind}`;
  dot.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "pc-chip-name";
  name.textContent = label;
  const sep = document.createElement("span");
  sep.className = "pc-chip-sep";
  sep.setAttribute("aria-hidden", "true");
  sep.textContent = "·";
  const num = document.createElement("span");
  num.className = "pc-chip-num";
  num.textContent = String(n);
  chip.append(dot, name, sep, num);
  return chip;
}

function renderPresenceStrip() {
  if (!presenceStripEl || !presenceTextEl) return;
  // 断网 / 超时 / 熔断 / onlineCount <= 0 → 彻底静默隐藏，绝不留尴尬 0 数字
  const total = presenceStats ? Math.floor(Number(presenceStats.onlineCount)) : 0;
  if (!presenceStats || presenceStats.degraded || !(total > 0)) {
    presenceStripEl.hidden = true;
    return;
  }
  const d = I18N[lang];
  const [pre, num, post] = d.presenceLead(total);
  const numEl = document.createElement("b");
  numEl.className = "pc-num";
  numEl.textContent = num;
  presenceTextEl.replaceChildren(document.createTextNode(pre), numEl, document.createTextNode(post));
  if (presenceEstEl) {
    presenceEstEl.textContent = d.presenceEst;
    presenceEstEl.title = d.presenceTitle;
  }
  const byPet = presenceStats.byPet && typeof presenceStats.byPet === "object" ? presenceStats.byPet : {};
  const chips = Object.entries(byPet)
    .map(([kind, n]) => [kind, presencePetLabel(kind, d), Math.floor(Number(n)) || 0])
    .filter(([, label, n]) => label && n > 0)
    .sort((a, b) => b[2] - a[2])
    .slice(0, PRESENCE_MAX_CHIPS)
    .map(([kind, label, n]) => buildPresenceChip(kind, label, n));
  if (presenceChipsEl) {
    presenceChipsEl.replaceChildren(...chips);
    presenceChipsEl.hidden = chips.length === 0;
  }
  if (presenceNoteEl) presenceNoteEl.textContent = d.presenceTitle;
  presenceStripEl.title = d.presenceTitle;
  presenceStripEl.hidden = false;
}

async function initPresenceStrip() {
  if (!presenceStripEl || !presenceTextEl) return;
  // 极简验收预览 hook：?presence_preview=1 注入示例数据，不影响默认行为
  if (new URLSearchParams(location.search).has("presence_preview")) {
    presenceStats = {
      onlineCount: 3,
      byPet: { capybara: 2, rilakkuma: 1 },
      degraded: false,
    };
    renderPresenceStrip();
    return;
  }
  try {
    const cached = JSON.parse(sessionStorage.getItem(PRESENCE_CACHE_KEY) || "null");
    if (cached && Date.now() - cached.t < PRESENCE_CACHE_TTL_MS) {
      presenceStats = cached.data;
      renderPresenceStrip();
      return;
    }
  } catch { /* sessionStorage 不可用直接走网络 */ }
  const ctl = new AbortController();
  const timeout = setTimeout(() => ctl.abort(), 3000);
  try {
    const res = await fetch(PRESENCE_STATS_URL, { signal: ctl.signal, cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || typeof data !== "object" || data.degraded) return;
    presenceStats = {
      onlineCount: Number(data.onlineCount) || 0,
      byPet: data.byPet && typeof data.byPet === "object" ? data.byPet : {},
      degraded: false,
    };
    try {
      sessionStorage.setItem(PRESENCE_CACHE_KEY, JSON.stringify({ t: Date.now(), data: presenceStats }));
    } catch { /* 缓存失败不影响展示 */ }
    renderPresenceStrip();
  } catch { /* 网络失败静默隐藏 */ }
  finally { clearTimeout(timeout); }
}

/* ---------------- 首屏实时 3D 舞台 ---------------- */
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
    celebrate: false,
    rateZh: "待确认",
    rateEn: "Needs you",
    detailZh: "Worker 任务已完成 · 等待你确认合并验收",
    detailEn: "Worker finished · Ready for your review",
  },
  {
    name: "Claude Code",
    color: "#e4681e",
    attention: false,
    celebrate: false,
    rateZh: "142 tok/s",
    rateEn: "142 tok/s",
    detailZh: "运行中 · 正在校验全部单测与 3D 着色器",
    detailEn: "Working · Verifying all unit tests & shaders",
  },
  {
    name: "Orca",
    color: "#2b8a57",
    attention: false,
    celebrate: true,
    rateZh: "已完工",
    rateEn: "Done",
    detailZh: "全部测试绿灯通过 · 噜噜为你举手欢呼！",
    detailEn: "All checks green · Lulu is cheering for you!",
  },
];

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

function showBubble(sender, text) {
  if (S.shield) return;
  clearTimeout(bubbleTimer);
  pbSender.textContent = sender;
  pbText.textContent = text;
  petBubble.hidden = false;
  bubbleTimer = setTimeout(() => { petBubble.hidden = true; }, 4800);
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
    if ((stageWrap?.dataset.stageError || "load") === "webgl") {
      location.reload();
      return;
    }
    mountSkin(S.skinId);
  });
}

let mountGen = 0;
async function mountSkin(id) {
  if (id === "doll" || id === "hoodie" || id === "santa_naiwa") id = "naiwa";
  if (!["dimo", "cat", "naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(id)) id = "capybara";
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
  document.querySelectorAll(".cast-card[data-pick-skin]").forEach((b) => {
    b.classList.toggle("active", b.dataset.pickSkin === id);
  });

  const cursorPack = CURSOR_PACKS.find((pack) => pack.petSkin === id);
  if (cursorPack) setCursorPack(cursorPack.id);
  renderInlineReportPoster();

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
    showStageFallback("webgl");
    return;
  }
  live = next;
  hideStageFallback();
  c3.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    if (gen === mountGen) showStageFallback("webgl");
  }, { once: true });
  c3.addEventListener("webglcontextrestored", () => {
    if (gen === mountGen) mountSkin(S.skinId);
  }, { once: true });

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
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.repeat) return;
  const label = keyLabel(e.code);
  if (label) tapKey(label);
});

window.addEventListener("mousemove", (e) => {
  const r = canvas2d.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  if (r.bottom <= -80 || r.top >= window.innerHeight + 80) return;

  const now = performance.now();
  const lx = e.clientX - r.left;
  const ly = e.clientY - r.top;
  S.pointer = { x: lx, y: ly };
  S.ptrAt = now;

  const dx = S.lastClientX === null ? 0 : e.clientX - S.lastClientX;
  const dy = S.lastClientY === null ? 0 : e.clientY - S.lastClientY;
  S.lastClientX = e.clientX;
  S.lastClientY = e.clientY;

  const inStageZone = lx >= -160 && lx <= r.width + 160 && ly >= -100 && ly <= r.height + 120;
  if (inStageZone && Math.hypot(dx, dy) > 1.4 && now >= S.petUntil && !S.shield) {
    S.lastMouse = now;
  }

  S.peekHover = S.peeking && !S.peekPopped && lx >= r.width - 200 && lx <= r.width + 8 && ly >= 36 && ly <= r.height - 24;
});

canvas2d.addEventListener("mouseleave", () => { S.peekHover = false; });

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
  S.mouseDown = true;
  S.lastMouse = now;
  if (stageCaption) stageCaption.style.opacity = "0";
});

window.addEventListener("mouseup", () => { S.mouseDown = false; });
window.addEventListener("blur", () => { S.mouseDown = false; });

document.querySelectorAll(".skin-btn").forEach((btn) => {
  btn.addEventListener("click", () => mountSkin(btn.dataset.skin));
});

// 展区 01 手办卡片点击：无缝联动顶部舞台与下方光标实验室，不突兀强行滚屏
document.querySelectorAll(".cast-card[data-pick-skin]").forEach((btn) => {
  btn.addEventListener("click", () => {
    mountSkin(btn.dataset.pickSkin);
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
  const activeCard = S.aiCardIdx >= 0 ? AI_CARDS[S.aiCardIdx] : null;
  if (activeCard?.celebrate) {
    const now = performance.now();
    S.celebrateAt = now;
    S.celebrateUntil = now + 1550;
    stats.recordAiDone("Orca");
    if (sfx.isEnabled()) sfx.playAiDone();
    spawnHearts(4);
    const hp = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: 120 };
    spawnStars(hp.x, hp.y - 8, 8);
    showBubble("VibePaw", lang === "en" ? "All checks green — take a sip of water 🍊" : "全部绿灯通过啦，喝口温水歇 1 分钟吧 🍊");
  } else if (S.waiting && sfx.isEnabled()) {
    sfx.playAiWait();
  }
});

aiPillClose.addEventListener("click", () => {
  S.aiCardIdx = -1;
  renderAiCardState();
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
  const hw = typeof resolveHeadwearState === "function" ? resolveHeadwearState(S.skinId, activeAcc) : { hideNative: false };
  if (hw?.hideNative) {
    wsAccNoteEl.textContent = lang === "en" ? `${hw.nativeLabelEn}${dict.accReplacedSuffix}` : `${dict.accReplacedPrefix}${hw.nativeLabelZh}`;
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
  await copyTextWithFallback(shareUrl);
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

/* ---------------- 展区 01：网页内 60fps 实时 17 态动态光标实验室 ---------------- */
const cursorLabEl = document.getElementById("cursor-lab");
const clPackButtons = Array.from(document.querySelectorAll("[data-cursor-pack]"));
const clSizeSlider = document.getElementById("cl-size-slider");
const clSizeVal = document.getElementById("cl-size-val");
const clTiles = Array.from(document.querySelectorAll("[data-cursor-tile]")).map((el) => {
  const canvas = el.querySelector(".cl-tile-canvas");
  return {
    el,
    stateId: el.dataset.cursorTile,
    canvas,
    ctx: canvas.getContext("2d", { alpha: true }),
  };
});
const cursorSandboxEl = document.getElementById("cursor-sandbox");
const sandboxCanvas = document.getElementById("sandbox-cursor-canvas");
const sandboxCtx = sandboxCanvas?.getContext("2d", { alpha: true });
const sandboxStateLabelEl = document.getElementById("cl-sb-state-label");

const CURSOR_STATE_I18N_KEY = {
  normal: "ctNormal",
  link: "ctLink",
  text: "ctText",
  busy: "ctBusy",
  working: "ctWorking",
  move: "ctMove",
  diagonal1: "ctResize",
  unavailable: "ctUnavailable",
};

const cursorLab = {
  packId: "capybara",
  sizePx: 64,
  drawFrame: null,
  inView: true,
  frameIdx: 0,
  lastFrameAt: 0,
  sandboxActive: false,
  sandboxState: "normal",
  sandboxX: 0,
  sandboxY: 0,
};

function getActiveCursorPack() {
  return CURSOR_PACKS.find((p) => p.id === cursorLab.packId) || CURSOR_PACKS[0];
}

function updateSandboxStateLabel() {
  if (!sandboxStateLabelEl) return;
  const key = CURSOR_STATE_I18N_KEY[cursorLab.sandboxState] || "ctNormal";
  sandboxStateLabelEl.textContent = I18N[lang][key] || I18N[lang].ctNormal;
}

function updateCursorTileVisualSizes() {
  const tileCssPx = Math.max(36, Math.min(76, Math.round(cursorLab.sizePx * 0.92)));
  for (const tile of clTiles) {
    tile.canvas.style.width = `${tileCssPx}px`;
    tile.canvas.style.height = `${tileCssPx}px`;
  }
  if (sandboxCanvas) {
    const sbPx = cursorLab.sizePx;
    sandboxCanvas.style.width = `${sbPx}px`;
    sandboxCanvas.style.height = `${sbPx}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const backing = Math.max(64, Math.round(sbPx * dpr));
    if (sandboxCanvas.width !== backing || sandboxCanvas.height !== backing) {
      sandboxCanvas.width = backing;
      sandboxCanvas.height = backing;
    }
  }
}

function renderCursorLabFrame(frameIdx) {
  if (!cursorLab.drawFrame) return;
  for (const tile of clTiles) {
    const px = tile.canvas.width;
    tile.ctx.clearRect(0, 0, px, px);
    cursorLab.drawFrame(tile.ctx, tile.stateId, frameIdx, px);
  }
  if (cursorLab.sandboxActive && sandboxCtx && sandboxCanvas) {
    const px = sandboxCanvas.width;
    sandboxCtx.clearRect(0, 0, px, px);
    cursorLab.drawFrame(sandboxCtx, cursorLab.sandboxState, frameIdx, px);
    positionSandboxCursor();
  }
}

function positionSandboxCursor() {
  if (!sandboxCanvas || !cursorLab.sandboxActive) return;
  const pack = getActiveCursorPack();
  const hs = pack.hotspots?.[cursorLab.sandboxState] || { hotX: 12, hotY: 10 };
  const scale = cursorLab.sizePx / 128;
  const x = cursorLab.sandboxX - hs.hotX * scale;
  const y = cursorLab.sandboxY - hs.hotY * scale;
  sandboxCanvas.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

let cursorLoadGen = 0;
async function setCursorPack(packId) {
  if (!CURSOR_PACKS.some((pack) => pack.id === packId)) packId = "capybara";
  cursorLab.packId = packId;
  cursorLab.drawFrame = null;
  cursorLab.sandboxActive = false;
  cursorSandboxEl?.classList.remove("is-custom-cursor");
  if (sandboxCanvas) sandboxCanvas.hidden = true;
  clPackButtons.forEach((btn) => {
    const active = btn.dataset.cursorPack === packId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const gen = ++cursorLoadGen;
  try {
    const fn = await loadCursorRenderer(packId);
    if (gen !== cursorLoadGen) return;
    cursorLab.drawFrame = fn;
    updateCursorTileVisualSizes();
    renderCursorLabFrame(cursorLab.frameIdx);
  } catch (err) {
    console.warn("[vibepaw] Cursor renderer load failed:", packId, err);
  }
}

clPackButtons.forEach((btn) => {
  btn.addEventListener("click", () => setCursorPack(btn.dataset.cursorPack));
});

clSizeSlider?.addEventListener("input", () => {
  cursorLab.sizePx = Number(clSizeSlider.value) || 64;
  if (clSizeVal) clSizeVal.textContent = `${cursorLab.sizePx}px`;
  updateCursorTileVisualSizes();
  renderCursorLabFrame(cursorLab.frameIdx);
});

if (cursorSandboxEl && sandboxCanvas) {
  const setSandboxZoneFromEvent = (e) => {
    if (!cursorLab.drawFrame) return;
    const rect = cursorSandboxEl.getBoundingClientRect();
    cursorLab.sandboxX = e.clientX - rect.left;
    cursorLab.sandboxY = e.clientY - rect.top;
    const zoneEl = e.target.closest?.("[data-cursor-zone]");
    const nextState = zoneEl?.dataset.cursorZone || "normal";
    const repaint = !cursorLab.sandboxActive || nextState !== cursorLab.sandboxState;
    if (nextState !== cursorLab.sandboxState) {
      cursorLab.sandboxState = nextState;
      cursorSandboxEl.dataset.sandboxState = nextState;
      updateSandboxStateLabel();
    }
    if (!cursorLab.sandboxActive) {
      cursorLab.sandboxActive = true;
      cursorSandboxEl.classList.add("is-custom-cursor");
      sandboxCanvas.hidden = false;
    }
    // Pointer motion only changes the position. Repaint the tiles on their
    // animation clock, not at the mouse sampling rate.
    if (repaint && sandboxCtx) {
      cursorLab.drawFrame(sandboxCtx, cursorLab.sandboxState, cursorLab.frameIdx, sandboxCanvas.width);
    }
    positionSandboxCursor();
  };

  cursorSandboxEl.addEventListener("mousemove", setSandboxZoneFromEvent);
  cursorSandboxEl.addEventListener("mouseleave", () => {
    cursorLab.sandboxActive = false;
    cursorSandboxEl.classList.remove("is-custom-cursor");
    sandboxCanvas.hidden = true;
    cursorLab.sandboxState = "normal";
    cursorSandboxEl.dataset.sandboxState = "normal";
    updateSandboxStateLabel();
  });
  // 移动端轻点目标也能直观切换预览光标状态
  cursorSandboxEl.querySelectorAll("[data-cursor-zone]").forEach((zoneEl) => {
    zoneEl.addEventListener("click", () => {
      const nextState = zoneEl.dataset.cursorZone || "normal";
      cursorLab.sandboxState = nextState;
      cursorSandboxEl.dataset.sandboxState = nextState;
      updateSandboxStateLabel();
      const sbRect = cursorSandboxEl.getBoundingClientRect();
      const zRect = zoneEl.getBoundingClientRect();
      cursorLab.sandboxX = zRect.right - sbRect.left - 24;
      cursorLab.sandboxY = zRect.top - sbRect.top + zRect.height * 0.5;
      cursorLab.sandboxActive = true;
      sandboxCanvas.hidden = false;
      renderCursorLabFrame(cursorLab.frameIdx);
    });
  });
}

if (typeof IntersectionObserver !== "undefined" && cursorLabEl) {
  new IntersectionObserver(
    (entries) => {
      cursorLab.inView = entries.some((e) => e.isIntersecting);
    },
    { rootMargin: "160px 0px" },
  ).observe(cursorLabEl);
}

/* ---------------- 展区 02：2×2 非对称交互 Bento 墙 ---------------- */
// Card A: AI / Orca 稳态暖纸感双行 HUD 状态切换
const bentoAiScene = document.getElementById("bento-ai-scene");
const bentoHudCard = document.getElementById("bento-hud-card");
const bentoHudDot = document.getElementById("bento-hud-dot");
const bentoHudName = document.getElementById("bento-hud-name");
const bentoHudRate = document.getElementById("bento-hud-rate");
const bentoHudDetail = document.getElementById("bento-hud-detail");
const bentoBubbleText = document.getElementById("bento-bubble-text");
const bentoAiPetImg = document.getElementById("bento-ai-pet-img");
const bentoAiTabs = Array.from(document.querySelectorAll("[data-ai-demo]"));

const BENTO_AI_STATES = {
  orca: {
    dot: "#0ea5e9",
    name: "Orca",
    rateZh: "待确认",
    rateEn: "Needs you",
    detailZh: "Worker 任务已完成 · 等待你确认合并验收",
    detailEn: "Worker finished · Ready for your merge approval",
    bubbleZh: "🍊 多智能体已完成构建与校验，等你拍板就能收工啦",
    bubbleEn: "🍊 Multi-agent build & checks passed — ready for your sign-off",
    img: "assets/pets/capybara.png",
    attention: true,
    done: false,
  },
  claude: {
    dot: "#e4681e",
    name: "Claude Code",
    rateZh: "142 tok/s",
    rateEn: "142 tok/s",
    detailZh: "运行中 · 正在重构官网 2×2 交互 Bento 展区",
    detailEn: "Working · Refactoring interactive Bento showcase",
    bubbleZh: "✨ 专注节奏超稳，噜噜在桌角安静陪你写代码",
    bubbleEn: "✨ Steady focus streak — Lulu is quietly coding beside you",
    img: "assets/pets/capybara.png",
    attention: false,
    done: false,
  },
  done: {
    dot: "#2b8a57",
    name: "Orca · Codex",
    rateZh: "已完工",
    rateEn: "All Green",
    detailZh: "全部单测绿灯通过 · 零报错构建完成",
    detailEn: "All unit tests passed · Clean build ready",
    bubbleZh: "🎉 太棒啦！又交付一轮，喝口温水歇 1 分钟吧 🍊",
    bubbleEn: "🎉 Awesome round! Grab a sip of water and stretch for a minute 🍊",
    img: "assets/pets/capybara-cheer.png",
    attention: false,
    done: true,
  },
};

function renderBentoAiDemo(key) {
  const st = BENTO_AI_STATES[key] || BENTO_AI_STATES.orca;
  activeAiDemo = key in BENTO_AI_STATES ? key : "orca";
  bentoAiTabs.forEach((btn) => {
    const active = btn.dataset.aiDemo === activeAiDemo;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  if (bentoHudDot) bentoHudDot.style.background = st.dot;
  if (bentoHudName) bentoHudName.textContent = st.name;
  if (bentoHudRate) bentoHudRate.textContent = lang === "en" ? st.rateEn : st.rateZh;
  if (bentoHudDetail) bentoHudDetail.textContent = lang === "en" ? st.detailEn : st.detailZh;
  if (bentoBubbleText) bentoBubbleText.textContent = lang === "en" ? st.bubbleEn : st.bubbleZh;
  if (bentoAiPetImg) bentoAiPetImg.src = st.img;
  bentoHudCard?.classList.toggle("is-attention", st.attention);
  bentoHudCard?.classList.toggle("is-done", st.done);
  bentoAiScene?.classList.toggle("is-cheering", st.done);
}

bentoAiTabs.forEach((btn) => {
  btn.addEventListener("click", () => renderBentoAiDemo(btn.dataset.aiDemo));
});

// Card B: 密码框瞬间捂眼护盾（真实可聚焦输入！）
const bentoShieldCard = document.getElementById("bento-card-shield");
const bentoShieldStatus = document.getElementById("bento-shield-status");
const bentoPwdInput = document.getElementById("bento-pwd-input");
const bentoShieldToggle = document.getElementById("bento-shield-toggle");
const bentoShieldNormal = document.getElementById("bento-shield-normal");
const bentoShieldCovered = document.getElementById("bento-shield-covered");

function renderBentoShieldState() {
  const dict = I18N[lang];
  bentoShieldCard?.classList.toggle("is-shielded", shieldActive);
  bentoShieldNormal?.classList.toggle("is-visible", !shieldActive);
  bentoShieldCovered?.classList.toggle("is-visible", shieldActive);
  if (bentoShieldStatus) {
    bentoShieldStatus.textContent = shieldActive ? dict.bbStatusActive : dict.bbStatusIdle;
  }
  if (bentoShieldToggle) {
    bentoShieldToggle.textContent = shieldActive ? dict.bbToggleBtnActive : dict.bbToggleBtn;
  }
}

function setBentoShieldDemo(active, manual = false) {
  shieldActive = Boolean(active);
  shieldManualLock = manual && shieldActive;
  renderBentoShieldState();
}

bentoPwdInput?.addEventListener("focus", () => {
  shieldActive = true;
  renderBentoShieldState();
});
bentoPwdInput?.addEventListener("input", () => {
  shieldActive = true;
  renderBentoShieldState();
});
bentoPwdInput?.addEventListener("blur", () => {
  if (!shieldManualLock && !bentoPwdInput.value) {
    shieldActive = false;
    renderBentoShieldState();
  }
});
bentoShieldToggle?.addEventListener("click", () => {
  if (shieldActive) {
    shieldManualLock = false;
    shieldActive = false;
    if (bentoPwdInput) bentoPwdInput.value = "";
  } else {
    shieldManualLock = true;
    shieldActive = true;
  }
  renderBentoShieldState();
});

// Card C: 贴边躲猫猫互动
const bentoPeekScene = document.getElementById("bento-peek-scene");
const bentoPeekBubble = document.getElementById("bento-peek-bubble");
let bentoPeekPopped = false;

function renderBentoPeekBubble() {
  if (!bentoPeekBubble) return;
  bentoPeekBubble.textContent = bentoPeekPopped ? I18N[lang].bcPeekBubblePop : I18N[lang].bcPeekBubble;
}

bentoPeekScene?.addEventListener("click", () => {
  bentoPeekPopped = !bentoPeekPopped;
  bentoPeekScene.classList.toggle("is-popped", bentoPeekPopped);
  bentoPeekScene.setAttribute("aria-pressed", String(bentoPeekPopped));
  renderBentoPeekBubble();
});
bentoPeekScene?.addEventListener("mouseenter", () => {
  if (bentoPeekBubble) bentoPeekBubble.textContent = I18N[lang].bcPeekBubblePop;
});
bentoPeekScene?.addEventListener("mouseleave", () => {
  if (!bentoPeekPopped && bentoPeekBubble) bentoPeekBubble.textContent = I18N[lang].bcPeekBubble;
});

// Card D: 直接内嵌每日编码战报（0 弹窗！）
const bentoReportImg = document.getElementById("bento-report-img");
const reportThemeLightBtn = document.getElementById("report-theme-light");
const reportThemeDarkBtn = document.getElementById("report-theme-dark");
const reportSaveBtn = document.getElementById("report-save-btn");

const reportPortraitCache = new Map();
let lastReportDataUrl = "";
let lastReportFilename = "VibePaw-Report.png";

function getPortraitImageForReport(skinId) {
  const src = `assets/pets/${skinId}.png`;
  let img = reportPortraitCache.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    img.addEventListener("load", () => {
      if (S.skinId === skinId) renderInlineReportPoster();
    }, { once: true });
    reportPortraitCache.set(src, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function renderInlineReportPoster() {
  if (!bentoReportImg) return;
  const snap = stats.getSnapshot();
  const skinObj = SKINS.find((s) => s.id === S.skinId) || SKINS.find((s) => s.id === "capybara") || SKINS[0];
  const petImg = getPortraitImageForReport(S.skinId) || c3;
  const sampleUsage = {
    total_tokens: 28_450_000,
    input_tokens: 3_420_000,
    cache_tokens: 24_190_000,
    output_tokens: 840_000,
    total_turns: Math.max(18, snap.aiTotal),
    tools: [
      { id: "orca", name: "Orca", total_tokens: 14_200_000, turns: 8 },
      { id: "claude", name: "Claude Code", total_tokens: 8_950_000, turns: 6 },
      { id: "codex", name: "Codex", total_tokens: 5_300_000, turns: 4 },
    ],
  };
  lastReportDataUrl = renderVibeCardDataUrl({
    stats: {
      ...snap,
      keys: Math.max(4860, snap.keys),
      petCount: Math.max(18, snap.petCount || 0),
    },
    aiUsage: sampleUsage,
    skin: skinObj,
    petCanvas: petImg,
    themeName: S.customTheme?.name || "",
    appVersion: "1.9.4",
    posterTheme: posterThemeMode,
  });
  lastReportFilename = `VibePaw-Report-${snap.date}.png`;
  bentoReportImg.src = lastReportDataUrl;
  reportThemeLightBtn?.classList.toggle("active", posterThemeMode === "light");
  reportThemeDarkBtn?.classList.toggle("active", posterThemeMode === "dark");
}

function setReportTheme(mode) {
  posterThemeMode = mode === "dark" ? "dark" : "light";
  renderInlineReportPoster();
}

reportThemeLightBtn?.addEventListener("click", () => setReportTheme("light"));
reportThemeDarkBtn?.addEventListener("click", () => setReportTheme("dark"));
reportSaveBtn?.addEventListener("click", () => {
  if (!lastReportDataUrl) renderInlineReportPoster();
  const a = document.createElement("a");
  a.href = lastReportDataUrl;
  a.download = lastReportFilename;
  document.body.append(a);
  a.click();
  a.remove();
});

/* ---------------- 语言切换 ---------------- */
document.getElementById("lang-btn").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  applyLang();
});

/* ---------------- 主渲染循环（3D 舞台 + 60fps 光标实验室节流同步） ---------------- */
function drawHeadBadge(kind) {
  const hp = live?.headPoint?.();
  if (!hp) return;
  const cx = hp.x + (["naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(S.skinId) ? 48 : 42);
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
  const h = stageWrap.clientHeight || 448;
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
      workingCount: activeCard && !activeCard.attention && !activeCard.celebrate ? 1 : 0,
      waitingCount: S.waiting ? 1 : 0,
      attentionCount: S.waiting ? 1 : 0,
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
  const h = stageWrap.clientHeight || 448;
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

  // 实时动态光标实验室按帧步进（仅在视口内渲染）
  if (cursorLab.inView && cursorLab.drawFrame && now - cursorLab.lastFrameAt >= 135) {
    cursorLab.lastFrameAt = now;
    cursorLab.frameIdx = (cursorLab.frameIdx + 1) % 8;
    renderCursorLabFrame(cursorLab.frameIdx);
  }

  requestAnimationFrame(loop);
}

const hashTheme = tryLoadHashTheme();
applyLang();
initSmartDownload();
setCursorPack("capybara");
mountSkin(hashTheme?.skin || "capybara");
if (hashTheme) {
  applyWorkshopTheme(hashTheme, true);
  dressupTray.hidden = false;
  btnDressupToggle?.classList.add("active");
  btnDressupToggle?.setAttribute("aria-expanded", "true");
}
resize2d();
initPresenceStrip();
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
  setLang: (nextLang) => {
    lang = nextLang === "en" ? "en" : "zh";
    applyLang();
  },
  selectOsTab: (k) => selectOsTab(k, { byUser: true }),
  setCursorPack,
  setAiDemo: (k) => renderBentoAiDemo(k),
  setShieldDemo: (active) => setBentoShieldDemo(active, true),
  setReportTheme,
  getCanvasInfo: () => ({
    dpr: window.devicePixelRatio || 1,
    c3w: c3.width,
    c3h: c3.height,
    c2w: canvas2d.width,
    c2h: canvas2d.height,
  }),
};

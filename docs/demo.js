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
    pageTitle: "VibePaw · 会陪你敲键盘的 3D 桌宠｜Windows 和 macOS",
    pageDescription: "七只 3D 桌宠跟着你敲键、看向鼠标，AI 任务结束时还能提醒你。在浏览器里换角色、试动态光标、捏自己的桌宠，免费下载 Windows 或 macOS 版。",
    navCursors: "动态光标",
    navFeatures: "桌面玩法",
    navStart: "上手指南",
    skipToDemo: "跳到桌宠试玩",
    guideTitle: "装好了，先试这三件事",
    guidePet: "换只桌宠",
    guidePetText: "右键桌宠，点选角色，再敲几下键盘。想换同款鼠标？在「指针美化」里单独应用。",
    guideAI: "等 AI 完工",
    guideAIText: "打开「AI 陪伴」，选择你正在使用的工具。在「暖心鼓励」里选「仅 AI 完工」，只收完工鼓励。",
    guideWinter: "让桌面下雪",
    guideWinterText: "打开「冬日飘雪」，等窗沿积起雪，晃一晃窗口。到「玩雪」里试试圣诞夜邮。外接屏飘雪默认关闭。",
    privacyTitle: "桌宠会上传我的输入吗？",
    privacyText: "按键和 AI 用量默认不上传。检查更新、发布或领养广场作品会联网。匿名在线统计需先确认提示，也可在设置里关闭。",
    privacyLink: "查看隐私说明",
    guideHelp: "反馈问题",
    mobileMenu: "导航",
    petHead: "摸摸头",
    navWorkshop: "捏宠工坊",
    navPlaza: "创作广场",
    navDownload: "下载",
    heroKicker: "免费开源 · 3D 互动桌宠",
    heroTitlePhrases: ["你敲一下，", "它也敲一下。"],
    heroTitle: "你敲一下，它也敲一下。",
    heroSub: "VibePaw 住在你的桌角。敲键盘，它跟着打字；挪鼠标，它顺着看。等 AI 忙完了，它还会提醒你。",
    heroCtaDownload: "下载桌面版",
    heroCtaTry: "试试打字",
    a11yTryStage: "试玩 3D 桌宠",
    heroMetaLine: "Windows 10 / 11 · macOS（M 系列与 Intel）",
    toggleBgWarm: "冬夜",
    toggleBgDark: "白天",
    actSfxOff: "声音关",
    actSfxOn: "声音开",
    stageCaption: "点点头顶，或敲几下键盘",
    stageFallbackTitle: "暂时无法启动 3D 试玩",
    stageFallbackDesc: "请检查网络后重试。你仍可浏览下方角色和下载桌面版。",
    stageFallbackWebglTitle: "3D 试玩需要 WebGL",
    stageFallbackWebglDesc: "请在浏览器中开启硬件加速后重试，或直接下载桌面版。",
    stageFallbackRetry: "重新加载",
    skinCapybara: "水豚噜噜",
    skinRilakkuma: "轻松熊",
    skinHelloKitty: "Hello Kitty",
    skinUsagi: "乌萨奇",
    skinDimo: "迪莫",
    skinNaiwa: "圣诞奶蛙",
    skinCat: "小黑",
    actType: "打字",
    actShield: "捂眼",
    actWait: "AI 提醒",
    actPeek: "探头",
    actDressup: "装扮",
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
    ex1Title: "选一只桌宠，配一套光标",
    ex1Lead: "点角色换装，下面的光标也会跟着换。想看它动起来，就回到上方试玩。",
    jumpToStage: "回到试玩 ↑",
    rCapyNote: "头顶小橘子 · 柔雾无描边",
    rRilaNote: "焦糖蜂蜜 · 慵懒软萌",
    rKittyNote: "经典红蝴蝶结 · 温柔甜系",
    rUsagiNote: "奶黄蜜桃 · 元气长耳",
    rDimoNote: "光系星辉 · 经典伙伴",
    rNaiwaNote: "暖冬红绒 · 背着礼物袋",
    rCatNote: "琥珀猫瞳 · 极简黑猫",
    tagCursor17: "17 态光标",
    clKicker: "浏览器试玩",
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
    clFoot: "这里展示 8 种状态。安装后，右键桌宠打开「指针美化」即可应用或还原系统光标。拖尾和点击特效需另外开启。",
    sbTitle: "在这里试试",
    sbHint: "把指针移到下面，或用手指点一下。",
    sbTargetLink: "链接",
    sbTargetText: "文本输入",
    sbTargetBusy: "忙碌加载",
    ex2BentoTitle: "你忙的时候，它在做什么？",
    ex2BentoLead: "点一点下面的示例，看看桌宠怎样响应任务和输入。数据为演示用，网页不会读取你的 AI 会话。",
    baTag: "AI 任务示例",
    baTabOrca: "Orca 待确认",
    baTabClaude: "Claude Code 运行中",
    baTabDone: "完工欢呼",
    baTitle: "需要你确认时，挥挥手",
    baDesc: "开启「AI 陪伴」后，桌宠从本机支持的工具读取任务状态。等你确认或任务完成时，看一眼桌角就知道。",
    bbTag: "密码框示例",
    bbStatusIdle: "等待聚焦",
    bbStatusActive: "模拟捂眼中",
    bbInputLabel: "示例",
    bbInputPh: "点一下，不用输入密码",
    bbToggleBtn: "捂眼",
    bbToggleBtnActive: "恢复",
    bbTitle: "识别到密码输入，先捂眼",
    bbDesc: "桌面版检测到系统安全输入或受支持的密码框时，会暂停按键反馈。部分应用可能无法识别，你也可以手动暂停监听。",
    bcTag: "贴边模式",
    bcHoverHint: "悬停 / 轻点试试",
    bcPeekBubble: "在忙吗？我先贴边躲好，不挡窗口哦～",
    bcPeekBubblePop: "嘿！轻点我一下就能随时出来陪你敲键盘 🍊",
    bcTitle: "桌面太挤？让它在边上探个头",
    spAutostart: "可选开机自启",
    spUpdater: "应用内更新",
    spMenu: "右键打开菜单",
    spLocal: "键鼠反馈在本机处理",
    bdTag: "今日战况 · 示例",
    bdThemeLight: "画廊纸感",
    bdThemeDark: "黑曜深色",
    bdSavePng: "保存示例 PNG",
    bdTitle: "一天敲了多少下？",
    bdDesc: "把按键次数和支持工具的用量汇成一张图。数据来自本机，分享前先看看预览。",
    ex3Title: "想养一只自己捏的？",
    ex3Lead: "从预设开始，换耳朵、挑配饰、试颜色。转一圈看看，满意了再带回桌面。",
    ex3Body: "工坊可以在手机上玩。把导入链接发到电脑，右键桌宠，在「偏好与工具」里选「导入自创宠」。你也可以把作品公开到广场。",
    wsSpec1K: "盲盒预设",
    wsSpec1V: "16 套起点",
    wsSpec2K: "自由配件",
    wsSpec2V: "80+ 部件混搭",
    wsSpec3K: "带回桌面",
    wsSpec3V: "链接或文件",
    spotBtn: "打开 3D 捏宠工坊 ↗",
    spotPlazaBtn: "逛逛创作者广场 ↗",
    speciesNew: "新",
    speciesTitle: "9 种基础造型",
    spCapybara: "水豚",
    spShiba: "柴犬",
    spBunny: "垂耳兔",
    spBear: "胖熊",
    spDragon: "小恐龙",
    spDuck: "胖鸭",
    spWhale: "云鲸",
    spRobot: "CRT 机甲",
    spCat: "经典猫",
    bbShelfTitle: "挑个喜欢的造型，接着捏",
    bbShelfAll: "查看全部 16 套 ↗",
    bbShiba: "元气柴犬",
    bbPanda: "国宝团团",
    bbBunny: "樱花垂耳兔",
    bbAngel: "云朵小天使",
    bbRemix: "去捏同款 ↗",
    devSummaryTitle: "MCP 与本机接口",
    devSummarySub: "可选 · 自创宠、桌宠事件与 OBS",
    mcpLabel: "macOS · MCP 配置示例",
    copyBtn: "复制 JSON",
    copiedBtn: "已复制 ✓",
    obsTitle: "创作工具与 OBS",
    obsDesc: "用 MCP 捏宠、触发冒泡和庆祝，或在 OBS 里显示透明桌宠。可选的本机 HTTP 接口默认关闭。",
    mcpSkillLink: "自创宠接口说明 ↗",
    mcpGuideLink: "Windows 与完整配置 ↗",
    dlBannerTitle: "下载 VibePaw",
    dlTabArm: "Mac · M 系列",
    dlTabIntel: "Mac · Intel",
    dlTabWin: "Windows",
    dlTabRec: "推荐",
    dlMobileBarTip: "这是电脑应用。在手机上可以试玩，复制网址后到电脑下载。",
    dlCopySite: "复制 vibepaw.app",
    dlSiteCopied: "已复制 ✓",
    dlCardArmTitle: "macOS · Apple 芯片",
    dlCardArmSub: "「关于本机」中显示 Apple M 系列芯片，选这个版本。打开 DMG，把应用拖入「应用程序」。",
    dlCardIntelTitle: "macOS · Intel 处理器",
    dlCardIntelSub: "「关于本机」中显示 Intel 处理器，选这个版本。打开 DMG，把应用拖入「应用程序」。",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "在「设置 → 系统 → 系统信息」确认系统类型为 x64。运行安装向导后，可从系统托盘打开菜单。",
    dlCardGithubPrimary: "GitHub 下载",
    dlCardDirect: "国内镜像",
    dlMirrorPending: "镜像待同步",
    dlCopyShort: "复制",
    dlCopiedShort: "已复制 ✓",
    dlMacDrawerTitle: "Mac：Homebrew 安装与首次打开",
    dlBrewTitle: "已有 Homebrew？",
    dlBrewNote: "同一条命令适用于 Apple 芯片和 Intel Mac，会自动选择安装包并核对 SHA-256。已通过 DMG 安装的用户不用重装。",
    dlBrewSource: "查看 VibePaw 的官方 Homebrew Tap ↗",
    dlCopyBrew: "复制命令",
    dlMacGuideWhy: "当前版本未经 Apple 公证。遇到安全警告，请先核对来源和 GitHub Releases 上的校验值；无法核实时请勿运行。需要全局打字联动时，按应用引导在「系统设置 → 隐私与安全性 → 输入监控」开启 VibePaw。",
    dlMacTagA: "可选",
    dlMacTagB: "验证 DMG",
    dlMacMethodATitle: "先下载并查看安装脚本",
    dlMacMethodBTitle: "查看 GitHub 发行文件和校验值",
    dlAiDrawerTitle: "让 AI 帮你选安装包",
    dlAiGuideDesc: "把这段话复制给你的助手，先看步骤，再决定是否安装。",
    dlAiPromptText: "帮我安装 VibePaw（Arongjun/VibePaw）。",
    dlAiGuideLink: "给助手看的安装指引 ↗",
    dlCopyAiPrompt: "复制指令",
    dlCopiedAiPrompt: "已复制 ✓",
    dlFootNote: "免费开源 · GitHub、国内镜像，Mac 另可用 Homebrew",
    guideFull: "完整使用与排障指南 ↗",
    dlFootGh: "GitHub Releases 历史版本 ↗",
    sponsorEyebrow: "☕ 支持独立开源",
    sponsorTitle: "给噜噜买颗小橘子",
    sponsorDesc: "喜欢和它一起工作？在 GitHub 点一颗星，或请作者喝杯咖啡，支持 VibePaw 继续更新。",
    sponsorStar: "GitHub Star ↗",
    sponsorQrCaption: "微信扫一扫赞赏",
    footerWorkshop: "3D 角色创意工坊",
    a11yToggleBg: "切换白天与冬夜背景",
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
    pageTitle: "VibePaw · An interactive 3D desktop pet for Windows and macOS",
    pageDescription: "Meet seven 3D pets that type along, follow your pointer and react when an AI task finishes. Try animated cursors or make your own pet. Free for Windows and macOS.",
    navCursors: "Cursors",
    navFeatures: "Desktop",
    navStart: "Quick start",
    skipToDemo: "Skip to live pet",
    guideTitle: "Three things to try after installing",
    guidePet: "Choose a pet",
    guidePetText: "Right-click the pet, pick a character and press a few keys. Apply a matching cursor separately in the pointer settings.",
    guideAI: "Catch a completed task",
    guideAIText: "Enable AI companion mode for your tool. In encouragement settings, choose the completion-only option to limit cheers to completed tasks.",
    guideWinter: "Let it snow",
    guideWinterText: "Turn on Winter Snow. Shake a snowy window or try the holiday mail run under Snow Play. Snow on an external display is off by default.",
    privacyTitle: "What leaves my computer?",
    privacyText: "Keystrokes and AI usage stay on your computer by default. Updates and publishing or adopting pets use the network. Anonymous presence starts only after acknowledgment and can be switched off.",
    privacyLink: "Read the privacy policy",
    guideHelp: "Report an issue",
    mobileMenu: "Menu",
    petHead: "Pat the pet",
    navWorkshop: "Workshop",
    navPlaza: "Plaza",
    navDownload: "Download",
    heroKicker: "Open source · 3D desktop pets",
    heroTitlePhrases: ["You type.", " It types too."],
    heroTitle: "You type. It types too.",
    heroSub: "VibePaw lives on your desktop. It taps along as you type, follows your pointer and gives you a nudge when your AI finishes a task.",
    heroCtaDownload: "Get the desktop app",
    heroCtaTry: "Try typing",
    a11yTryStage: "Try the 3D desktop pet",
    heroMetaLine: "Windows 10 / 11 · macOS (Apple silicon and Intel)",
    toggleBgWarm: "Winter",
    toggleBgDark: "Day",
    actSfxOff: "Muted",
    actSfxOn: "Sound on",
    stageCaption: "Tap a head or press a key",
    stageFallbackTitle: "3D preview unavailable",
    stageFallbackDesc: "Check your connection and retry. The gallery and downloads are still available.",
    stageFallbackWebglTitle: "The live preview needs WebGL",
    stageFallbackWebglDesc: "Enable graphics acceleration and reload, or download the desktop app.",
    stageFallbackRetry: "Reload",
    skinCapybara: "Capybara Lulu",
    skinRilakkuma: "Rilakkuma",
    skinHelloKitty: "Hello Kitty",
    skinUsagi: "Usagi",
    skinDimo: "Dimo",
    skinNaiwa: "Santa Naiwa",
    skinCat: "Kuro",
    actType: "Type",
    actShield: "Shield",
    actWait: "AI alerts",
    actPeek: "Peek",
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
    ex1Title: "Pick a pet and a matching cursor",
    ex1Lead: "Pick a pet to change both the live preview and the cursors below. Jump back to the stage to see it move.",
    jumpToStage: "Back to the stage ↑",
    rCapyNote: "Crown tangerine · Soft rimless vinyl",
    rRilaNote: "Caramel honey · Cozy plush feel",
    rKittyNote: "Classic red bow · Crisp pastel",
    rUsagiNote: "Buttercream & peach · Lively ears",
    rDimoNote: "Starlight blue · Original mascot",
    rNaiwaNote: "Cozy Santa plush · Gift sack",
    rCatNote: "Amber eyes · Minimalist black cat",
    tagCursor17: "17-State Cursor",
    clKicker: "In your browser",
    clTitle: "7 cursor themes, 17 states each",
    clSizeLabel: "Size",
    ctNormal: "Normal",
    ctLink: "Link hand",
    ctText: "Text beam",
    ctBusy: "Busy spin",
    ctWorking: "Working",
    ctMove: "Move grab",
    ctResize: "Resize",
    ctUnavailable: "Blocked",
    clFoot: "Try 8 states here. In the app, right-click the pet to apply or restore a pointer theme. Turn on trails and click effects separately.",
    sbTitle: "Try it here",
    sbHint: "Hover over a target or tap it.",
    sbTargetLink: "Link",
    sbTargetText: "Text",
    sbTargetBusy: "Loading",
    ex2BentoTitle: "While you work",
    ex2BentoLead: "Try the examples below. These are sample events and numbers, not your local AI sessions.",
    baTag: "Sample AI task",
    baTabOrca: "Orca Ready",
    baTabClaude: "Claude Code Running",
    baTabDone: "Task Done Cheer",
    baTitle: "A wave when you’re needed",
    baDesc: "Enable AI companion mode to follow supported tools on your computer. Look for a wave when a task needs input or a cheer when it’s done.",
    bbTag: "Password field demo",
    bbStatusIdle: "Ready",
    bbStatusActive: "Demo active",
    bbInputLabel: "Demo",
    bbInputPh: "Tap here. No password needed.",
    bbToggleBtn: "Shield",
    bbToggleBtnActive: "Reset",
    bbTitle: "Paws over eyes",
    bbDesc: "The app pauses key feedback when it detects secure input or a supported password field. Some apps may not signal this. You can pause input monitoring yourself.",
    bcTag: "Edge mode",
    bcHoverHint: "Hover / tap to peek",
    bcPeekBubble: "Busy coding? I'll tuck neatly on the edge!",
    bcPeekBubblePop: "Hey there! Tap me anytime to hop back out 🍊",
    bcTitle: "A little more elbow room",
    spAutostart: "Optional launch at login",
    spUpdater: "In-app updates",
    spMenu: "Right-click for the menu",
    spLocal: "Local input feedback",
    bdTag: "Daily report · Sample",
    bdThemeLight: "Gallery Paper",
    bdThemeDark: "Obsidian Dark",
    bdSavePng: "Save Sample PNG",
    bdTitle: "How many keys today?",
    bdDesc: "Save a snapshot of your keystroke counts and usage from supported tools. Preview it before sharing.",
    ex3Title: "Make one of your own",
    ex3Lead: "Pick a starting point, change the ears, add accessories and spin it around before bringing it home.",
    ex3Body: "Design on your phone and send the import link to your computer. Right-click the pet and use the custom pet import option under preferences. Sharing in the Plaza is optional.",
    wsSpec1K: "Presets",
    wsSpec1V: "16 starting figurines",
    wsSpec2K: "Parts",
    wsSpec2V: "80+ mix & match",
    wsSpec3K: "Import",
    wsSpec3V: "Link or file",
    spotBtn: "Open 3D Pet Workshop ↗",
    spotPlazaBtn: "Browse Creator Plaza ↗",
    speciesNew: "New",
    speciesTitle: "9 base shapes",
    spCapybara: "Capybara",
    spShiba: "Shiba",
    spBunny: "Lop Bunny",
    spBear: "Chubby Bear",
    spDragon: "Baby Dino",
    spDuck: "Plump Duck",
    spWhale: "Cloud Whale",
    spRobot: "CRT Mecha",
    spCat: "Classic Cat",
    bbShelfTitle: "Start from a preset",
    bbShelfAll: "View all 16 presets ↗",
    bbShiba: "Energetic Shiba",
    bbPanda: "Baby Panda",
    bbBunny: "Sakura Lop Bunny",
    bbAngel: "Cloud Angel",
    bbRemix: "Remix ↗",
    devSummaryTitle: "MCP & local integrations",
    devSummarySub: "Optional · Pet creation, desktop events and OBS",
    mcpLabel: "macOS · Sample MCP configuration",
    copyBtn: "Copy JSON",
    copiedBtn: "Copied ✓",
    obsTitle: "Creator tools & OBS",
    obsDesc: "Use MCP to create pets and trigger bubbles or celebrations, or display your pet on a transparent OBS source. The optional local HTTP API is off by default.",
    mcpSkillLink: "Pet creation API ↗",
    mcpGuideLink: "Windows & full setup ↗",
    dlBannerTitle: "Download VibePaw",
    dlTabArm: "Mac · M series",
    dlTabIntel: "Mac · Intel",
    dlTabWin: "Windows",
    dlTabRec: "Recommended",
    dlMobileBarTip: "Try it here on mobile, then copy the link to download on your computer.",
    dlCopySite: "Copy vibepaw.app",
    dlSiteCopied: "Copied ✓",
    dlCardArmTitle: "macOS · Apple silicon",
    dlCardArmSub: "Choose this if About This Mac lists an Apple M-series chip. Open the DMG and drag VibePaw into Applications.",
    dlCardIntelTitle: "macOS · Intel",
    dlCardIntelSub: "Choose this if About This Mac lists an Intel processor. Open the DMG and drag VibePaw into Applications.",
    dlCardWinTitle: "Windows 10 / 11 (x64)",
    dlCardWinSub: "Check for an x64 processor in Settings → System → About. Run the installer, then open the menu from the system tray.",
    dlCardGithubPrimary: "Download from GitHub",
    dlCardDirect: "Direct mirror",
    dlMirrorPending: "Mirror syncing",
    dlCopyShort: "Copy",
    dlCopiedShort: "Copied ✓",
    dlMacDrawerTitle: "Mac: Homebrew & first launch",
    dlBrewTitle: "Already use Homebrew?",
    dlBrewNote: "One command for Apple silicon and Intel Macs. Homebrew picks the right installer and checks its SHA-256. Already installed from a DMG? No need to reinstall.",
    dlBrewSource: "View VibePaw’s official Homebrew tap ↗",
    dlCopyBrew: "Copy command",
    dlMacGuideWhy: "This build is not notarized by Apple. If you see a security warning, check the source and the digest on GitHub Releases. Do not proceed if you cannot verify the file. For global typing feedback, follow the app’s instructions under System Settings → Privacy & Security → Input Monitoring.",
    dlMacTagA: "Optional",
    dlMacTagB: "Verify DMG",
    dlMacMethodATitle: "Download and inspect the installer script first",
    dlMacMethodBTitle: "Compare release files and digests on GitHub",
    dlAiDrawerTitle: "Ask an AI assistant for setup help",
    dlAiGuideDesc: "Paste this into your assistant. Review the steps before installing.",
    dlAiPromptText: "Help me install VibePaw (Arongjun/VibePaw).",
    dlAiGuideLink: "Installation guide for AI assistants ↗",
    dlCopyAiPrompt: "Copy Prompt",
    dlCopiedAiPrompt: "Copied ✓",
    dlFootNote: "Free and open source · GitHub, mirror or Homebrew on Mac",
    guideFull: "User guide & troubleshooting ↗",
    dlFootGh: "All GitHub Releases ↗",
    sponsorEyebrow: "☕ Support Indie Open Source",
    sponsorTitle: "A tangerine for Lulu",
    sponsorDesc: "If you enjoy the company, star VibePaw on GitHub or buy the developer a coffee to support future updates.",
    sponsorStar: "Star on GitHub ↗",
    sponsorQrCaption: "Scan with WeChat to Tip",
    footerWorkshop: "3D Pet Workshop",
    a11yToggleBg: "Switch daytime and winter backgrounds",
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
  const en = lang === "en";
  if (plan.platformKey === "windows_x64") return en ? "Get for Windows" : "下载 Windows 版";
  if (plan.platformKey.startsWith("mac_")) return en ? "Get for Mac" : "下载 Mac 版";
  return I18N[lang].heroCtaDownload;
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
    btn.classList.toggle("is-recommended", Boolean(plan.recommendedCard && smartDl.platform.confidentArch &&
      smartDl.platform.os !== "mobile" && !(smartDl.platform.os === "windows" && smartDl.platform.arch !== "x64") &&
      btn.dataset.osTab === recKey));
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
      // Use the same pinned release as this card, even after a partial manifest update.
      const digest = panel.querySelector(".dl-digest");
      digest.href = new URL(item.key + ".sha256", item.githubHref).href;
      digest.hidden = false;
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
  document.documentElement.classList.add("demo-ready");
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

const copyBrewBtn = document.getElementById("copy-brew-command");
copyBrewBtn?.addEventListener("click", async () => {
  const command = document.getElementById("dl-brew-command")?.textContent.trim();
  if (!command || !(await copyTextWithFallback(command))) return;
  const label = copyBrewBtn.querySelector("span");
  if (!label) return;
  copyBrewBtn.classList.add("is-copied");
  label.textContent = I18N[lang].dlCopiedShort;
  clearTimeout(Number(copyBrewBtn.dataset.copyTimer || 0));
  copyBrewBtn.dataset.copyTimer = String(setTimeout(() => {
    copyBrewBtn.classList.remove("is-copied");
    label.textContent = I18N[lang].dlCopyBrew;
  }, 1800));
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
const initialLang = new URLSearchParams(location.search).get("lang");
let lang = ["zh", "en"].includes(initialLang) ? initialLang : /^en/i.test(navigator.language) ? "en" : "zh";
try {
  const saved = sessionStorage.getItem("vibepaw.site.language");
  if (["zh", "en"].includes(initialLang)) sessionStorage.setItem("vibepaw.site.language", lang);
  else if (saved === "zh" || saved === "en") lang = saved;
} catch { /* Storage is optional. */ }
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
  document.title = dict.pageTitle;
  document.querySelector('meta[name="description"]').content = dict.pageDescription;
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  const userGuideUrl = `https://github.com/Arongjun/VibePaw/blob/main/guides/usage${lang === "en" ? ".en" : ""}.md`;
  document.querySelectorAll("#onboard-guide, #mcp-guide").forEach((link) => { link.href = userGuideUrl; });
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (!dict[k]) return;
    if (Array.isArray(dict[`${k}Phrases`])) renderNowrapPhrases(el, dict[`${k}Phrases`]);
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
  updateStageLabel();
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

function updateStageLabel() {
  const selected = document.querySelector(".skin-btn.active [data-i18n]");
  if (selected) document.getElementById("pet-name").textContent = selected.textContent;
}

let mountGen = 0;
async function mountSkin(id) {
  if (id === "doll" || id === "hoodie" || id === "santa_naiwa") id = "naiwa";
  if (!["dimo", "cat", "naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(id)) id = "capybara";
  const gen = ++mountGen;
  S.skinId = id;
  stageWrap.dataset.stageState = "loading";
  stageWrap.querySelector(".stage-poster").src = `assets/pets/${id}.png`;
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
  updateStageLabel();
  document.querySelectorAll(".cast-card[data-pick-skin]").forEach((b) => {
    b.classList.toggle("active", b.dataset.pickSkin === id);
    b.setAttribute("aria-pressed", String(b.dataset.pickSkin === id));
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
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing ||
      document.activeElement?.closest("input, textarea, select, [contenteditable], button, a, summary")) return;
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
  btnShield.setAttribute("aria-pressed", "false");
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

canvas2d.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) triggerHeadPet();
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
  btnShield.setAttribute("aria-pressed", String(S.shield));
  if (S.shield) {
    S.aiCardIdx = -1;
    renderAiCardState();
    petBubble.hidden = true;
  }
});

btnWait.addEventListener("click", () => {
  S.shield = false;
  btnShield.classList.remove("active");
  btnShield.setAttribute("aria-pressed", "false");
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
  btnShield.setAttribute("aria-pressed", "false");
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

// The CTA triggers the same two-second sequence as the live stage control.
document.querySelector(".hero-try-btn").addEventListener("click", () => {
  if (S.peeking) btnPeek.click();
  if (!demoTypeTimer) btnType.click();
});

btnPeek.addEventListener("click", () => {
  S.peeking = !S.peeking;
  S.peekPopped = false;
  S.peekHover = false;
  btnPeek.classList.toggle("active", S.peeking);
  btnPeek.setAttribute("aria-pressed", String(S.peeking));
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
  cursorLab.sandboxState = "normal";
  if (cursorSandboxEl) cursorSandboxEl.dataset.sandboxState = "normal";
  updateSandboxStateLabel();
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

  // A touchscreen synthesizes mouseleave after a tap. Keep the selected cursor visible.
  cursorSandboxEl.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") setSandboxZoneFromEvent(event);
  });
  cursorSandboxEl.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    cursorLab.sandboxActive = false;
    cursorSandboxEl.classList.remove("is-custom-cursor");
    sandboxCanvas.hidden = true;
    cursorLab.sandboxState = "normal";
    cursorSandboxEl.dataset.sandboxState = "normal";
    updateSandboxStateLabel();
  });
  // 移动端轻点目标也能直观切换预览光标状态
  cursorSandboxEl.querySelectorAll("[data-cursor-zone]").forEach((zoneEl) => {
    if (zoneEl.tagName !== "BUTTON") {
      zoneEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          zoneEl.click();
        }
      });
    }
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

bentoPeekScene?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    bentoPeekScene.click();
  }
});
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
    appVersion: "1.9.7",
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
  try { sessionStorage.setItem("vibepaw.site.language", lang); } catch { /* Storage is optional. */ }
  if (initialLang !== null) {
    const current = new URL(location.href);
    current.searchParams.set("lang", lang);
    history.replaceState(history.state, "", current);
  }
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
// Keep the cursor lab running independently without paying for an offscreen 3D pet.
let stageVisible = true;
if (typeof IntersectionObserver !== "undefined") {
  new IntersectionObserver(([entry]) => { stageVisible = entry.isIntersecting; },
    { rootMargin: "64px 0px" }).observe(stageWrap);
}

function loop(now) {
  if (stageVisible && live) drawStage(now);
  else last = now;

  if (cursorLab.inView && cursorLab.drawFrame && now - cursorLab.lastFrameAt >= 135) {
    cursorLab.lastFrameAt = now;
    cursorLab.frameIdx = (cursorLab.frameIdx + 1) % 8;
    renderCursorLabFrame(cursorLab.frameIdx);
  }
  requestAnimationFrame(loop);
}

function drawStage(now) {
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

}

const menu = document.getElementById("nav-menu");
const pages = document.getElementById("nav-pages");
function setMenu(open) {
  menu.setAttribute("aria-expanded", String(open));
  pages.classList.toggle("open", open);
}
menu.addEventListener("click", () => setMenu(!pages.classList.contains("open")));
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && pages.classList.contains("open")) {
    setMenu(false);
    menu.focus();
  }
});
document.addEventListener("focusin", (event) => {
  if (!menu.contains(event.target) && !pages.contains(event.target)) setMenu(false);
});

// Arrow-key activation mirrors pointer selection, including manual OS choice.
for (const list of document.querySelectorAll('[role="tablist"]')) {
  const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
  if (!tabs.length) continue;
  function syncTabIndex() {
    for (const tab of tabs) tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
  }
  new MutationObserver(syncTabIndex).observe(list, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
  syncTabIndex();
  list.addEventListener("keydown", (event) => {
    const index = tabs.indexOf(event.target);
    if (index === -1) return;
    const next = { Home: 0, End: tabs.length - 1, ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  });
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

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { THEME_PRESETS, normalizeTheme, serializeTheme } from "./pet/theme-kit.js";
import { createSfxEngine } from "./sfx.js";
import { createStatsTracker, renderVibeCardDataUrl } from "./vibe-card.js";
import {
  WEBSITE_URL,
  GITHUB_RELEASES_LATEST_URL,
  applyDownloadAnchor,
  detectPlatform,
  fetchDownloadManifest,
  resolveDownloadPlan,
} from "./download-helper.js";

const stageWrap = document.getElementById("stage-wrap");
const canvas3d = document.getElementById("stage3d");
const canvas2d = document.getElementById("stage2d");
const ctx = canvas2d.getContext("2d", { alpha: true });

const aiPill = document.getElementById("ai-pill");
const aiPillName = document.getElementById("ai-pill-name");
const aiPillDetail = document.getElementById("ai-pill-detail");
const aiPillClose = document.getElementById("ai-pill-close");
const petBubble = document.getElementById("pet-bubble");
const pbSender = document.getElementById("pb-sender");
const pbText = document.getElementById("pb-text");

const btnShield = document.getElementById("btn-shield");
const btnWait = document.getElementById("btn-wait");
const btnCelebrate = document.getElementById("btn-celebrate");
const btnBubble = document.getElementById("btn-bubble");
const btnStrike = document.getElementById("btn-strike");
const btnType = document.getElementById("btn-type");
const btnPeek = document.getElementById("btn-peek");
const btnSfx = document.getElementById("btn-sfx");
const btnCard = document.getElementById("btn-card");

const stats = createStatsTracker();
const sfx = createSfxEngine();

const I18N = {
  zh: {
    navWorkshop: "🎨 3D 角色创意工坊",
    navGithub: "GitHub ⭐",
    navDownload: "下载桌面版",
    heroEyebrow: "macOS / Windows 原生轻量桌面搭子 · 免费开源 GPL-3.0",
    heroTitle: "陪你工作与写代码的 3D 桌面陪伴搭子",
    heroSub: "3D 键鼠桌宠 · 17 态动态鼠标光标 · 零基础 3D 捏宠工坊 · 暖心办公/AI 激励 —— 敲键追鼠实时互动，输密码自动捂眼，附带纯本地 AI 额度卡片",
    heroCtaDownload: "⬇ 免费下载桌面版",
    heroCtaWorkshop: "🎨 进入 3D 角色创意工坊（从零捏新宠）",
    heroCtaRepo: "★ GitHub 源码",
    heroDlHint: "支持 macOS (Apple Silicon / Intel) 与 Windows 10/11 · 开源免费 GPL-3.0",
    dlOtherPlatforms: "其他平台 / GitHub Releases",
    dlOtherPrefix: "其他平台：",
    dlCopySite: "📋 复制 vibepaw.app 到电脑下载",
    dlSiteCopied: "✓ 已复制 vibepaw.app",
    dlBannerTitle: "🐾 立刻把 3D 桌面陪伴搭子请回你的电脑",
    dlBannerDesc: "免费开源（GPL-3.0）· 原生轻量不卡顿 · 自动识别 macOS (Apple Silicon / Intel) 与 Windows 10/11",
    stat1Val: "7+ 款 3D 桌宠",
    stat1: "水豚 · 轻松熊 · Kitty 等实时键鼠互动",
    stat2Val: "4×17 态动态光标",
    stat2: "macOS / Win 原生同款动画鼠标指针",
    stat3Val: "零基础 3D 捏宠",
    stat3: "16 套盲盒模板 · 手机电脑一键导桌宠",
    stat4Val: "暖心办公/AI 激励",
    stat4: "日常陪伴欢呼 · AI 完工提醒与战报",
    chromeTitle: "VibePaw Live 3D Interactive Stage — 试着敲击你的实体键盘！",
    skinDimo: "迪莫",
    skinDoll: "帽兜娃娃",
    skinUsagi: "乌萨奇",
    skinHelloKitty: "Hello Kitty",
    skinRilakkuma: "轻松熊",
    skinCapybara: "水豚噜噜",
    skinCat: "小黑",
    toggleBg: "切换深浅壁纸",
    hintTip: "💡 敲键盘 / 晃鼠标 / 点脑袋摸头 / 点耳朵尾巴",
    actShield: "🙈 输密码捂眼",
    actWait: "👋 AI 待确认提醒",
    actCelebrate: "🎉 AI 完成庆祝",
    actBubble: "💬 暖心/MCP 气泡",
    actStrike: "💢 敲太快罢工",
    actType: "⌨️ 模拟打字",
    actPeek: "👀 贴边躲猫猫",
    actSfxOff: "🔇 治愈音效: 关",
    actSfxOn: "🔊 治愈音效: 开",
    actCard: "📊 生成今日战报 PNG",
    wsTitle: "🎀 现有角色快速换装（配饰与键鼠配色）",
    wsSub: "为当前内置角色试戴 3D 头饰、调整键鼠配色，导出 .vibepaw.json 拖进桌面版生效；想从零捏新宠请进入下方「3D 角色创意工坊」",
    wsExport: "⬇ 导出 .vibepaw.json",
    wsShare: "🔗 复制分享链接",
    wsShareCopied: "✓ 分享链接已复制",
    wsReset: "↺ 恢复原版",
    wsPresets: "精选主题",
    wsAcc: "3D 头饰",
    accNone: "无",
    accHeadphones: "🎧 耳机",
    accVisor: "🕶️ 护目镜",
    accHalo: "✨ 星环",
    accCrown: "👑 皇冠",
    spotBadge: "✨ 独立创意工坊 · 从零捏新宠",
    spotTitle: "像搭乐高一样，从零捏出你的专属 3D 桌面陪伴搭子",
    spotDesc: "零 3D 建模与 AI 基础也能轻松捏出盲盒手办级桌面搭子！自由搭配 6 种体型、14 种耳角、11 种眼神、10 种嘴型、8 种花纹、17 款头饰、8 款眼镜面饰、9 款穿搭与 10 套一键审美配色，电脑/手机实时 360° 拖拽预览，复制短链或导出 .vibepaw-pet.json 一键导入桌面端！",
    spotLi1: "🎨 16 套盲盒预设模板 + 10 套一键审美配色 + 4 种手办质感",
    spotLi2: "📱 网页端 & 移动端深度适配：吸顶 3D 舞台 + 360° 拖拽旋转",
    spotLi3: "📦 一键复制导入链接或导出 .vibepaw-pet.json 秒变桌宠",
    spotBtn: "🚀 进入 3D 角色创意工坊（从零捏新宠）→",
    cmTitle: "📊 今日陪伴与 Vibe 战报预览",
    cmTip: "桌面版会自动汇总本机 Antigravity / Claude Code / Codex 今日 Token 消耗，并支持一键发微信 / QQ",
    cmCopy: "📋 复制图片",
    cmCopied: "✓ 已复制图片",
    cmSave: "⬇ 保存战报 PNG",
    cBoard: "底壳",
    cDeck: "内框",
    cKey: "键帽",
    cMod: "功能键",
    cAccent: "高亮键",
    cHit: "击键光",
    cAccCol: "头饰色",
    f1Title: "🐾 3D 键鼠互动与贴边陪伴",
    f1Desc: "内置水豚噜噜、轻松熊、Hello Kitty、乌萨奇等 7 款手办级 3D 萌宠，实时同步你的敲键节奏与鼠标轨迹；贴边躲猫猫自动收键盘，转头好奇倾听不挡工作画面。",
    f2Title: "🎀 4 套 17 态同款动态鼠标光标",
    f2Desc: "内置鼠标指针美化工坊，覆盖水豚噜噜、轻松熊、Hello Kitty、乌萨奇 4 套完整 17 态动态光标（32–112px 实时调节），macOS & Windows 一键生效并同步切换同款 3D 桌宠，随时恢复默认。",
    f3Title: "🎨 零基础 3D 捏宠创意工坊",
    f3Desc: "零 3D 与 AI 基础也能轻松创作盲盒手办级桌面搭子，电脑与手机 360° 实时拖拽预览，16 套模板与 10 套审美配色自由混搭，短链或文件 1 秒导入桌面。",
    f4Title: "✨ 暖心办公/AI 鼓励与完工欢呼",
    f4Desc: "日常工作摸头撒花、三态暖心鼓励与久坐提醒；搭配 AI 编程时自动在待确认招手、完工举手欢呼，内置含字数明细的多维（至多 7 维）今日成果战报海报一键晒图。",
    f5Title: "🔒 密码自动捂眼隐私护盾",
    f5Desc: "macOS 通过 Carbon SecureInput、Windows 通过原生密码框焦点检测：一旦焦点进入密码框，键盘监听瞬间熔断，3D 萌宠按头部姿态自动捂眼转身。",
    f6Title: "⚡ 纯本地防封 AI 额度与战况卡片",
    f6Desc: "明暗自适应双桌面磨砂卡片，100% 纯本地只读扫描 Orca / Codex / Claude Code / Antigravity 等 10+ AI 工具额度与官方重置卡倒计时，零反代、零云端探测。",
    promptTitle: "💬 不会折腾？发给豆包或 WorkBuddy 一句话搞定",
    copyPromptBtn: "📋 一键复制",
    copiedPromptBtn: "✓ 已复制",
    ptDoubao: "🫧 发给豆包",
    ptWorkbuddy: "🤝 发给 WorkBuddy（自动装）",
    mcpTitle: "🔌 开发者与直播扩展 · 7 项 MCP 工具（Claude Code / Cursor / Codex）& OBS 透明源",
    copyBtn: "复制配置 JSON",
    copiedBtn: "✓ 已复制",
    footerWorkshop: "3D 角色创意工坊",
    sponsorBtn: "☕ 赞赏支持",
    footerSponsor: "☕ 赞赏支持",
    sponsorTitle: "☕ 请作者喝杯咖啡 / 给噜噜买颗小橘子 🍊",
    sponsorSubtitle: "VibePaw 完全免费开源、纯本地零付费云服务。如果它陪你度过了开心的工作与编程时光，点一颗 ⭐ Star 或用微信扫一扫请作者喝杯咖啡，都是最大的鼓励。",
    sponsorCaption: "微信扫一扫 · 薛定谔的猫 的赞赏码",
    sponsorStarBtn: "⭐ 去 GitHub 点 Star",
    sponsorClose: "好的，继续试玩",
  },
  en: {
    navWorkshop: "🎨 3D Pet Workshop",
    navGithub: "GitHub ⭐",
    navDownload: "Download App",
    heroEyebrow: "Native macOS & Windows · Lightweight & Open Source (GPL-3.0)",
    heroTitle: "Your Cozy 3D Desktop Companion for Work & Coding",
    heroSub: "3D Keyboard & Mouse Pets · 17-State Animated Cursors · Zero-Code 3D Workshop · Gentle AI & Work Nudges — live key/mouse sync, auto password shield & pure-local AI quota cards",
    heroCtaDownload: "⬇ Download Desktop App",
    heroCtaWorkshop: "🎨 Open 3D Pet Workshop (Build from Scratch)",
    heroCtaRepo: "★ GitHub Repo",
    heroDlHint: "Supports macOS (Apple Silicon & Intel) and Windows 10/11 · Open Source GPL-3.0",
    dlOtherPlatforms: "Other platforms / GitHub Releases",
    dlOtherPrefix: "Other platforms:",
    dlCopySite: "📋 Copy vibepaw.app for Desktop",
    dlSiteCopied: "✓ Copied vibepaw.app",
    dlBannerTitle: "🐾 Bring Your 3D Desktop Companion Home",
    dlBannerDesc: "Free & open-source (GPL-3.0) · Lightweight native app · Auto-detects macOS (Apple Silicon / Intel) & Windows 10/11",
    stat1Val: "7+ 3D Pets",
    stat1: "Live key & mouse sync + edge-peek",
    stat2Val: "4×17 Cursors",
    stat2: "Animated macOS & Win cursor studio",
    stat3Val: "Zero-Code 3D",
    stat3: "16 presets · sculpt & import in 1 click",
    stat4Val: "Cozy Nudges",
    stat4: "Gentle work & AI cheers + daily reports",
    chromeTitle: "VibePaw Live 3D Interactive Stage — Type on your keyboard!",
    skinDimo: "Dimo",
    skinDoll: "Hoodie Doll",
    skinUsagi: "Usagi",
    skinHelloKitty: "Hello Kitty",
    skinRilakkuma: "Rilakkuma",
    skinCapybara: "Capybara Lulu",
    skinCat: "Kuro",
    toggleBg: "Toggle Theme",
    hintTip: "💡 Type keys · Move cursor · Click head to pet · Click ears/tail",
    actShield: "🙈 Password Shield",
    actWait: "👋 AI Waiting Wave",
    actCelebrate: "🎉 AI Done Cheer",
    actBubble: "💬 Cheer / MCP Bubble",
    actStrike: "💢 Strike Mood",
    actType: "⌨️ Demo Typing",
    actPeek: "👀 Edge-Peek",
    actSfxOff: "🔇 Healing SFX: Off",
    actSfxOn: "🔊 Healing SFX: On",
    actCard: "📊 Export Daily Card PNG",
    wsTitle: "🎀 Quick Dress-Up for Built-in Pets (Accessories & Desk Palette)",
    wsSub: "Try 3D headwear & custom keyboard/mouse palettes on the current built-in pet (.vibepaw.json). Want to build a brand-new pet from scratch? Open the 3D Pet Workshop below.",
    wsExport: "⬇ Export .vibepaw.json",
    wsShare: "🔗 Copy Share URL",
    wsShareCopied: "✓ Share URL Copied",
    wsReset: "↺ Reset Default",
    wsPresets: "Presets",
    wsAcc: "Headwear",
    accNone: "None",
    accHeadphones: "🎧 Headphones",
    accVisor: "🕶️ Visor",
    accHalo: "✨ Halo",
    accCrown: "👑 Crown",
    spotBadge: "✨ Full 3D Studio · Build from Scratch",
    spotTitle: "Build Your Own 3D Desktop Companion from Scratch",
    spotDesc: "Zero 3D or AI skills needed! Mix 6 archetypes, 14 ears/horns, 11 eyes, 10 mouths, 8 fur markings, 17 headwear items, 8 eyewear styles, 9 outfits, 10 curated palettes & 24 free-form blocks—with 360° drag orbit on desktop & mobile and 1-click desktop import.",
    spotLi1: "🎨 16 blind-box presets + 10 1-click palettes + 4 figurine finishes",
    spotLi2: "📱 Desktop & mobile studio with sticky 3D stage & 360° drag orbit",
    spotLi3: "📦 Copy import URL or export .vibepaw-pet.json straight into VibePaw",
    spotBtn: "🚀 Open 3D Pet Workshop (Build from Scratch) →",
    cmTitle: "📊 Daily Companion & Vibe Report Preview",
    cmTip: "Desktop app also scans local Antigravity / Claude Code / Codex tokens with 1-click WeChat / QQ sharing",
    cmCopy: "📋 Copy Image",
    cmCopied: "✓ Copied Image",
    cmSave: "⬇ Save Card PNG",
    cBoard: "Case",
    cDeck: "Plate",
    cKey: "Keycaps",
    cMod: "Mods",
    cAccent: "Accent",
    cHit: "Glow",
    cAccCol: "Accessory",
    f1Title: "🐾 3D Key & Mouse Sync + Edge-Peek",
    f1Desc: "7 figurine-grade 3D companions (Capybara Lulu, Rilakkuma, Hello Kitty, Usagi & more) mirror your typing and cursor live, or cling cleanly to screen edges without blocking work.",
    f2Title: "🎀 4 × 17-State Animated Cursor Studio",
    f2Desc: "Capybara Lulu, Rilakkuma, Hello Kitty, and Usagi 17-state animated cursor packs with live 32–112px sizing, 1-click native macOS & Windows apply, instant pet sync, and 1-click default restore.",
    f3Title: "🎨 Zero-Code 3D Character Workshop",
    f3Desc: "Zero 3D or AI skills needed—sculpt original figurine companions on desktop or mobile with 16 presets, 10 curated palettes, headwear, outfits & 3D blocks, then import in 1 click.",
    f4Title: "✨ Cozy Work & AI Nudges + Daily Reports",
    f4Desc: "Pet for hearts with 3-mode cheers & 50m break reminders; when coding with AI, your pet waves on approval, celebrates finishes, and exports multi-angle (up to 7-angle, incl. word count) daily report posters.",
    f5Title: "🔒 Auto Password Eye-Cover Privacy Shield",
    f5Desc: "macOS Carbon SecureInput & native Windows password-field detection instantly halt keystroke capture and turn your 3D pet shyly covering its eyes—zero key logging.",
    f6Title: "⚡ Pure-Local Anti-Ban AI Quota Cards",
    f6Desc: "Adaptive Light/Dark Sonoma-glass desktop cards read local configs for 10+ AI tools (Orca, Codex, Claude Code, Antigravity & more) with reset-card countdowns—zero proxies, zero cloud probes.",
    promptTitle: "💬 One-Sentence Setup via Doubao or WorkBuddy",
    copyPromptBtn: "📋 Copy",
    copiedPromptBtn: "✓ Copied",
    ptDoubao: "🫧 Send to Doubao",
    ptWorkbuddy: "🤝 Send to WorkBuddy (Auto-Install)",
    mcpTitle: "🔌 Developer & Streamer Extensions · 7 MCP Tools (Claude / Cursor / Codex) & OBS Overlay",
    copyBtn: "Copy MCP JSON",
    copiedBtn: "✓ Copied",
    footerWorkshop: "3D Pet Workshop",
    sponsorBtn: "☕ Support",
    footerSponsor: "☕ Support",
    sponsorTitle: "☕ Buy the Author a Coffee / Tangerine for Lulu 🍊",
    sponsorSubtitle: "VibePaw is completely free, open-source & pure-local with zero paid cloud services. If it brightened your work or coding hours, a ⭐ Star or a WeChat coffee tip means the world.",
    sponsorCaption: "Scan with WeChat · 薛定谔的猫's Sponsor QR",
    sponsorStarBtn: "⭐ Star on GitHub",
    sponsorClose: "Back to Playground",
  },
};

const navVersionBadge = document.getElementById("nav-version-badge");
const navDownloadEl = document.getElementById("nav-download");
const heroDownloadEl = document.getElementById("hero-download");
const bottomDownloadEl = document.getElementById("bottom-download");
const heroDlHintEl = document.getElementById("hero-dl-hint");
const heroDlAltsEl = document.getElementById("hero-dl-alts");
const bottomDlAltsEl = document.getElementById("bottom-dl-alts");

const smartDl = {
  ready: false,
  platform: null,
  manifest: null,
};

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
      try {
        await navigator.clipboard?.writeText?.(WEBSITE_URL);
        btn.textContent = dict.dlSiteCopied;
        setTimeout(() => { btn.textContent = I18N[lang].dlCopySite; }, 1800);
      } catch {}
    });
    nodes.push(btn);
  }

  const alts = Array.isArray(plan.alternates) ? plan.alternates : [];
  if (smartDl.manifest && alts.length > 0) {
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
      if (item.isDirect) {
        a.rel = "noopener";
      } else {
        a.target = "_blank";
        a.rel = "noopener";
      }
      nodes.push(a);
    });
  } else {
    if (nodes.length > 0) {
      const sep = document.createElement("span");
      sep.className = "dl-alt-sep";
      sep.textContent = "·";
      nodes.push(sep);
    }
    const a = document.createElement("a");
    a.href = GITHUB_RELEASES_LATEST_URL;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = dict.dlOtherPlatforms;
    nodes.push(a);
  }

  container.replaceChildren(...nodes);
}

function renderSmartDownload() {
  if (!smartDl.ready) return;
  const plan = resolveDownloadPlan(smartDl.platform, smartDl.manifest, lang);
  if (navVersionBadge && plan.versionTag) {
    navVersionBadge.textContent = plan.versionTag;
  }
  applyDownloadAnchor(navDownloadEl, plan, plan.navLabel);
  applyDownloadAnchor(heroDownloadEl, plan, plan.heroLabel);
  applyDownloadAnchor(bottomDownloadEl, plan, plan.heroLabel);
  if (heroDlHintEl && plan.hintText) {
    heroDlHintEl.textContent = plan.hintText;
  }
  renderAltLinks(heroDlAltsEl, plan);
  renderAltLinks(bottomDlAltsEl, plan);
}

async function initSmartDownload() {
  try {
    const [platform, manifest] = await Promise.all([
      detectPlatform(),
      fetchDownloadManifest(),
    ]);
    smartDl.platform = platform;
    smartDl.manifest = manifest;
    smartDl.ready = true;
    // R2 未上线时，桌面平台保持默认 HTML 状态避免闪烁；仅在清单就绪或移动端/Linux 需修正引导文案时更新 DOM
    if (manifest || platform.os === "mobile" || platform.os === "linux") {
      renderSmartDownload();
    }
  } catch {
    // 静默降级：保持默认 GitHub Releases 链接
  }
}

let lang = /^en/i.test(navigator.language) ? "en" : "zh";
function applyLang() {
  const dict = I18N[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (dict[k]) el.textContent = dict[k];
  });
  btnSfx.textContent = sfx.isEnabled() ? dict.actSfxOn : dict.actSfxOff;
  document.getElementById("lang-btn").textContent = lang === "zh" ? "EN" : "中文";
  renderPresetButtons();
  renderPromptPreview();
  renderSmartDownload();
}

let c3 = canvas3d;
let live = null;
const S = {
  t: 0,
  skinId: "capybara",
  shield: false,
  waiting: false,
  strike: false,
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
  hop: 0,
  sway: 0,
  swayV: 0,
  groove: 0,
  rhythmBeat: 0,
  rhythmSide: 1,
  hearts: [],
  stars: [],
  puffs: [],
  customTheme: null,
};

const BUBBLES = [
  { sender: "VibePaw", text: "专注好久啦，喝口水伸个懒腰再继续吧 ✨" },
  { sender: "Claude Code", text: "全部单测已通过，桌宠为你鼓掌 🎉" },
  { sender: "Devin", text: "PR #42 构建完毕，等你确认发布~" },
  { sender: "VibePaw", text: "今天敲字节奏超稳，给你比个心 💗" },
];
let bubbleIdx = 0;
let bubbleTimer = 0;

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
  document.querySelectorAll(".skin-btn").forEach((b) => b.classList.toggle("active", b.dataset.skin === id));
  const next = await createLiveCat(c3, id);
  if (gen !== mountGen) {
    next?.dispose?.();
    return;
  }
  live = next;
  if (S.customTheme && live?.setTheme) live.setTheme(S.customTheme);
}

function resize2d() {
  const r = stageWrap.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas2d.width = Math.round(r.width * dpr);
  canvas2d.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  live?.resize?.();
}

function spawnHearts(n = 3) {
  const p = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: stageWrap.clientHeight * 0.35 };
  for (let i = 0; i < n; i++) {
    S.hearts.push({ x: p.x + (Math.random() - 0.5) * 80, y: p.y - 6 + Math.random() * 18, t: 0, vy: -24 - Math.random() * 14 });
  }
}

function spawnStars(x, y, n = 6) {
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
    const spd = 28 + Math.random() * 44;
    S.stars.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 10, r: 3.6 + Math.random() * 2.2, rot: Math.random() * Math.PI, t: 0 });
  }
}

function showBubble(sender, text) {
  if (S.shield) return;
  clearTimeout(bubbleTimer);
  pbSender.textContent = sender;
  pbText.textContent = text;
  petBubble.hidden = false;
  bubbleTimer = setTimeout(() => { petBubble.hidden = true; }, 4500);
}

const CODE_MAP = { Space: "space", Enter: "ret", Backspace: "del", Tab: "tab", Escape: "esc", ShiftLeft: "shift", ShiftRight: "shift", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/" };
function keyLabel(code) {
  if (CODE_MAP[code]) return CODE_MAP[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return "";
}

let demoPeekTimer = 0;
function popDemoPeek(ms = 3200) {
  if (!S.peeking) return;
  clearTimeout(demoPeekTimer);
  S.peekPopped = true;
  stageWrap.classList.add("peek-popped");
  demoPeekTimer = setTimeout(() => {
    demoPeekTimer = 0;
    S.peekPopped = false;
    stageWrap.classList.remove("peek-popped");
  }, ms);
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
  if (e.key === "Escape") {
    if (sponsorModal && !sponsorModal.hidden) {
      sponsorModal.hidden = true;
      return;
    }
    if (cardModal && !cardModal.hidden) {
      cardModal.hidden = true;
      return;
    }
  }
  if (sponsorModal && !sponsorModal.hidden) return;
  if (e.repeat) return;
  const label = keyLabel(e.code);
  if (label) tapKey(label);
});

canvas2d.addEventListener("mousemove", (e) => {
  const r = canvas2d.getBoundingClientRect();
  S.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  S.ptrAt = performance.now();
  S.peekHover = S.peeking && !S.peekPopped && S.pointer.x >= r.width - 200 && S.pointer.x <= r.width + 8 && S.pointer.y >= 40 && S.pointer.y <= r.height - 30;
});
canvas2d.addEventListener("mouseleave", () => {
  S.peekHover = false;
});

canvas2d.addEventListener("mousedown", (e) => {
  const r = canvas2d.getBoundingClientRect();
  const lx = e.clientX - r.left;
  const ly = e.clientY - r.top;
  const hit = live?.hitTest?.(lx, ly);
  if (!hit) return;
  if (hit.part === "head") {
    S.strike = false;
    btnStrike.classList.remove("active");
    S.petSide = hit.side || -1;
    S.petUntil = performance.now() + 1400;
    stats.recordPet();
    if (sfx.isEnabled()) sfx.playPet();
    spawnHearts(3);
  } else {
    live?.poke?.(hit.part, hit.side, 1);
    spawnStars(lx, ly, 4);
  }
});

document.querySelectorAll(".skin-btn").forEach((btn) => {
  btn.addEventListener("click", () => mountSkin(btn.dataset.skin));
});

document.getElementById("bg-btn").addEventListener("click", () => {
  stageWrap.classList.toggle("dark");
  stageWrap.classList.toggle("light");
});

btnShield.addEventListener("click", () => {
  S.shield = !S.shield;
  btnShield.classList.toggle("active", S.shield);
  if (S.shield) { S.waiting = false; btnWait.classList.remove("active"); aiPill.hidden = true; petBubble.hidden = true; }
});

btnWait.addEventListener("click", () => {
  S.waiting = !S.waiting;
  if (S.waiting) {
    S.shield = false;
    btnShield.classList.remove("active");
    if (sfx.isEnabled()) sfx.playAiWait();
  }
  btnWait.classList.toggle("active", S.waiting);
  aiPill.hidden = !S.waiting;
  aiPillName.textContent = "Devin";
  aiPillDetail.textContent = lang === "en" ? "Confirm · Run cargo test?" : "待确认 · Run cargo test?";
});

aiPillClose.addEventListener("click", () => {
  S.waiting = false;
  btnWait.classList.remove("active");
  aiPill.hidden = true;
});

btnCelebrate.addEventListener("click", () => {
  S.shield = false; btnShield.classList.remove("active");
  S.waiting = false; btnWait.classList.remove("active"); aiPill.hidden = true;
  const now = performance.now();
  S.celebrateAt = now;
  S.celebrateUntil = now + 1500;
  stats.recordAiDone("Claude Code");
  if (sfx.isEnabled()) sfx.playAiDone();
  spawnHearts(4);
  const hp = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: 120 };
  spawnStars(hp.x, hp.y - 8, 8);
});

btnBubble.addEventListener("click", () => {
  S.shield = false; btnShield.classList.remove("active");
  const item = BUBBLES[bubbleIdx++ % BUBBLES.length];
  showBubble(item.sender, item.text);
  const hp = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: 120 };
  spawnStars(hp.x, hp.y - 8, 4);
});

btnStrike.addEventListener("click", () => {
  S.strike = !S.strike;
  btnStrike.classList.toggle("active", S.strike);
  if (S.strike) {
    stats.recordStrike();
    if (sfx.isEnabled()) sfx.playGrumpy();
  }
});

let demoTypeTimer = 0;
btnType.addEventListener("click", () => {
  if (demoTypeTimer) { clearInterval(demoTypeTimer); demoTypeTimer = 0; btnType.classList.remove("active"); return; }
  btnType.classList.add("active");
  const pool = ["a", "s", "d", "f", "j", "k", "l", "e", "r", "i", "o", "space", "ret"];
  let ticks = 0;
  demoTypeTimer = setInterval(() => {
    tapKey(pool[ticks % pool.length]);
    if (++ticks >= 16) { clearInterval(demoTypeTimer); demoTypeTimer = 0; btnType.classList.remove("active"); }
  }, 125);
});

btnPeek.addEventListener("click", () => {
  clearTimeout(demoPeekTimer);
  demoPeekTimer = 0;
  S.peeking = !S.peeking;
  S.peekPopped = false;
  S.peekHover = false;
  btnPeek.classList.toggle("active", S.peeking);
  stageWrap.classList.toggle("peeking", S.peeking);
  stageWrap.classList.remove("peek-popped");
});

btnSfx.addEventListener("click", () => {
  const next = !sfx.isEnabled();
  sfx.setEnabled(next);
  btnSfx.classList.toggle("active", next);
  btnSfx.textContent = next ? I18N[lang].actSfxOn : I18N[lang].actSfxOff;
  if (next) sfx.playPet();
});

const cardModal = document.getElementById("card-modal");
const cmImg = document.getElementById("cm-img");
const cmCopy = document.getElementById("cm-copy");
const cmDownload = document.getElementById("cm-download");
let lastCardUrl = "";
let lastCardFilename = "VibePaw-Report.png";

btnCard.addEventListener("click", () => {
  renderSceneFrame(performance.now());
  const snap = stats.getSnapshot();
  const skinObj = SKINS.find((s) => s.id === S.skinId) || SKINS[1];
  const sampleUsage = {
    total_tokens: 18_420_000,
    input_tokens: 3_120_000,
    cache_tokens: 14_580_000,
    output_tokens: 720_000,
    total_turns: Math.max(12, snap.aiTotal),
    tools: [
      { id: "antigravity", name: "Antigravity", total_tokens: 12_800_000, turns: 8 },
      { id: "claude", name: "Claude Code", total_tokens: 4_120_000, turns: 3 },
      { id: "codex", name: "Codex", total_tokens: 1_500_000, turns: 1 },
    ],
  };
  lastCardUrl = renderVibeCardDataUrl({
    stats: snap,
    aiUsage: sampleUsage,
    skin: skinObj,
    petCanvas: c3,
    themeName: S.customTheme?.name || "",
    appVersion: "1.6.7",
    posterTheme: stageWrap.classList.contains("light") ? "light" : "dark",
  });
  lastCardFilename = `VibePaw-Report-${snap.date}.png`;
  cmImg.src = lastCardUrl;
  cardModal.hidden = false;
});

document.getElementById("cm-close").addEventListener("click", () => {
  cardModal.hidden = true;
});
cardModal.addEventListener("click", (e) => {
  if (e.target === cardModal) cardModal.hidden = true;
});

const sponsorModal = document.getElementById("sponsor-modal");
const openSponsorModal = () => {
  if (sponsorModal) sponsorModal.hidden = false;
};
const closeSponsorModal = () => {
  if (sponsorModal) sponsorModal.hidden = true;
};
document.getElementById("banner-sponsor-btn")?.addEventListener("click", openSponsorModal);
document.getElementById("footer-sponsor-btn")?.addEventListener("click", openSponsorModal);
document.getElementById("sponsor-close-x")?.addEventListener("click", closeSponsorModal);
document.getElementById("sponsor-close-btn")?.addEventListener("click", closeSponsorModal);
sponsorModal?.addEventListener("click", (e) => {
  if (e.target === sponsorModal) closeSponsorModal();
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

/* ---------------- 在线捏宠配饰 & 配色工坊 ---------------- */
const wsPresetsEl = document.getElementById("ws-presets");
const wsAccEl = document.getElementById("ws-accessories");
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

function applyWorkshopTheme(raw, syncInputs = true) {
  const norm = normalizeTheme(raw);
  S.customTheme = norm;
  live?.setTheme?.(norm);
  if (syncInputs) syncWorkshopControls(norm);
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
        if (p.id === "default") {
          applyWorkshopTheme(null, true);
        } else {
          applyWorkshopTheme(p, true);
        }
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
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed;
  } catch {
    return null;
  }
}

document.getElementById("lang-btn").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  applyLang();
});

const USER_PROMPTS = {
  zh: {
    doubao: "教我装 Arongjun/VibePaw 的项目",
    workbuddy: "帮我装好并打开 Arongjun/VibePaw",
  },
  en: {
    doubao: "Show me how to install Arongjun/VibePaw",
    workbuddy: "Install and open Arongjun/VibePaw for me",
  },
};
let activePromptKey = "doubao";
const promptPreviewEl = document.getElementById("prompt-preview");
function renderPromptPreview() {
  if (!promptPreviewEl) return;
  const set = USER_PROMPTS[lang] || USER_PROMPTS.zh;
  promptPreviewEl.textContent = set[activePromptKey] || set.doubao;
  document.querySelectorAll(".prompt-tabs [data-prompt]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.prompt === activePromptKey);
  });
}
document.querySelectorAll(".prompt-tabs [data-prompt]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activePromptKey = btn.dataset.prompt || "doubao";
    renderPromptPreview();
  });
});
document.getElementById("copy-prompt")?.addEventListener("click", async () => {
  const txt = promptPreviewEl?.textContent || "";
  if (!txt) return;
  try { await navigator.clipboard.writeText(txt); } catch {}
  const btn = document.getElementById("copy-prompt");
  btn.textContent = I18N[lang].copiedPromptBtn;
  setTimeout(() => { btn.textContent = I18N[lang].copyPromptBtn; }, 2000);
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
  const cx = hp.x + (S.skinId === "doll" || S.skinId === "usagi" || S.skinId === "hellokitty" || S.skinId === "rilakkuma" || S.skinId === "capybara" ? 48 : 42);
  const cy = hp.y + 8;
  ctx.save();
  ctx.translate(cx, cy + Math.sin(S.t * 5.2) * 2.5);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 9.8, 0, Math.PI * 2);
  ctx.fillStyle = kind === "shield" ? "#3b82f6" : "#f59e0b";
  ctx.fill();
  if (kind === "shield") {
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, -1.8, 2.8, Math.PI, 0, false); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(-4.2, -1.2, 8.4, 6.4, 1.8); ctx.fill();
  } else {
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.roundRect(-1.8, -5.2, 3.6, 6.6, 1.8); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 3.9, 1.8, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function renderSceneFrame(now) {
  const w = stageWrap.clientWidth || 560;
  const h = stageWrap.clientHeight || 440;
  if (canvas2d.width !== Math.round(w * Math.min(2, window.devicePixelRatio || 1))) resize2d();

    const kbVis = !S.peeking || S.peekPopped;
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
    pointer: S.pointer && now - S.ptrAt < 4000 ? S.pointer : null,
    petting: now < S.petUntil,
    petSide: S.petSide,
    grabbed: false,
    shield: S.shield,
    moodDebug: S.strike ? "strike" : null,
    ai: { workingCount: 0, waitingCount: S.waiting ? 1 : 0, attentionCount: S.waiting ? 1 : 0, waiting: S.waiting, celebrating: now < S.celebrateUntil, celebrateAt: S.celebrateAt },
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
  const h = stageWrap.clientHeight || 440;
  renderSceneFrame(now);

  ctx.clearRect(0, 0, w, h);
  if (S.peeking && !S.peekPopped) {
    const cy = h * 0.525;
    const ry = h * 0.255;
    const alpha = S.peekHover ? 0.24 : 0.19;
    ctx.save();
    ctx.translate(w, cy);
    ctx.scale(18, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(15, 23, 42, ${alpha})`);
    g.addColorStop(0.55, `rgba(15, 23, 42, ${(alpha * 0.45).toFixed(3)})`);
    g.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, Math.PI / 2, Math.PI * 1.5);
    ctx.fill();
    ctx.restore();
    if ((S.rhythmBeat || 0) > 0.45) {
      const k = Math.min(1, Math.max(0, (S.rhythmBeat - 0.45) / 0.55));
      const sx = w - 12;
      const sy = h * 0.5;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${(k * 0.85).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (let i = -1; i <= 1; i++) {
        const ang = i * 0.42;
        const r0 = 5 + (1 - k) * 4;
        const r1 = 11 + (1 - k) * 6;
        ctx.beginPath();
        ctx.moveTo(sx - Math.cos(ang) * r0, sy + Math.sin(ang) * r0);
        ctx.lineTo(sx - Math.cos(ang) * r1, sy + Math.sin(ang) * r1);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  S.hearts = S.hearts.filter((p) => { p.t += dt * 1.1; p.y += p.vy * dt; p.x += Math.sin(p.t * 6) * 12 * dt; return p.t < 1; });
  S.stars = S.stars.filter((p) => { p.t += dt * 1.75; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 65 * dt; return p.t < 1; });

  for (const p of S.hearts) {
    ctx.save(); ctx.globalAlpha = 1 - p.t; ctx.translate(p.x, p.y); ctx.scale(0.9 + p.t * 0.6, 0.9 + p.t * 0.6);
    ctx.beginPath(); ctx.moveTo(0, 5); ctx.bezierCurveTo(-8, -2, -6, -9, 0, -4.4); ctx.bezierCurveTo(6, -9, 8, -2, 0, 5);
    ctx.fillStyle = "rgba(255,128,160,0.95)"; ctx.fill(); ctx.restore();
  }
  for (const p of S.stars) {
    const r = p.r * (1 - p.t * 0.45);
    ctx.save(); ctx.globalAlpha = 1 - p.t; ctx.translate(p.x, p.y); ctx.rotate(p.rot + p.t * 1.4); ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, rr = i % 2 === 0 ? r : r * 0.36; i === 0 ? ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath(); ctx.fillStyle = "rgba(255,212,72,0.98)"; ctx.fill(); ctx.restore();
  }
  if (S.shield) drawHeadBadge("shield");
  else if (S.waiting) drawHeadBadge("wait");

  requestAnimationFrame(loop);
}

const hashTheme = tryLoadHashTheme();
applyLang();
initSmartDownload();
mountSkin(hashTheme?.skin || "capybara");
if (hashTheme) applyWorkshopTheme(hashTheme, true);
resize2d();
window.addEventListener("resize", resize2d);
requestAnimationFrame(loop);

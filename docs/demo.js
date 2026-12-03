// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { THEME_PRESETS, normalizeTheme, serializeTheme } from "./pet/theme-kit.js";
import { createSfxEngine } from "./sfx.js";
import { createStatsTracker, renderVibeCardDataUrl } from "./vibe-card.js";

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
    heroEyebrow: "Tauri v2 + Rust 原生桌面引擎 · macOS / Windows · GPL-3.0 开源",
    heroTitle: "陪你 Vibe Coding 的轻量 3D 桌面键盘宠",
    heroSub: "直接敲击你电脑的键盘或点击宠物交互 —— 输密码自动捂眼护盾 · 纯本地防封 AI 额度规划 · 零代码 3D 角色工坊 · OBS 免抠像推流",
    heroCtaDownload: "⬇ 免费下载桌面版",
    heroCtaWorkshop: "🎨 进入 3D 角色创意工坊",
    heroCtaRepo: "★ GitHub 源码",
    stat1: "内置萌宠 + 无限工坊创作",
    stat2: "纯本地只读防封额度监控",
    stat3: "内置 MCP 协议联动 AI",
    stat4: "纯代码程序化 3D 零重模型",
    chromeTitle: "VibePaw Live 3D Interactive Stage — 试着敲击你的实体键盘！",
    skinDimo: "迪莫",
    skinDoll: "帽兜娃娃",
    skinUsagi: "乌萨奇",
    skinHelloKitty: "Hello Kitty",
    skinSnow: "雪怪",
    skinCat: "小黑",
    toggleBg: "切换深浅壁纸",
    hintTip: "💡 敲键盘 / 晃鼠标 / 点脑袋摸头 / 点耳朵尾巴",
    actShield: "🙈 输密码捂眼",
    actWait: "👋 AI 待确认提醒",
    actCelebrate: "🎉 AI 完成庆祝",
    actBubble: "💬 MCP 发气泡",
    actStrike: "💢 敲太快罢工",
    actType: "⌨️ 模拟打字",
    actPeek: "👀 贴边躲猫猫",
    actSfxOff: "🔇 治愈音效: 关",
    actSfxOn: "🔊 治愈音效: 开",
    actCard: "📊 生成今日战报 PNG",
    wsTitle: "🎨 在线捏宠配饰 & 配色工坊（.vibepaw.json）",
    wsSub: "支持在线试戴 3D 头饰与自定义键鼠配色，导出后直接拖进桌面版 VibePaw 立即生效",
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
    spotBadge: "✨ NEW · 零代码角色创造 & 裂变",
    spotTitle: "像搭乐高一样，捏出你的专属 3D 桌面键盘宠",
    spotDesc: "不会 3D 建模和编程也能玩转创作！自由搭配 4 种体型、8 种耳朵头角、5 种眼神嘴型与 16 块自由 3D 几何积木，生成炫耀海报 PNG 或 #pet=vp1... 短链，发给好友点开即可试玩，拖进桌面版 VibePaw 秒变你的桌宠！",
    spotLi1: "🎨 8 款高颜值预设灵感模板 + 一键左右镜像积木",
    spotLi2: "🚀 一键复制推广文案 / 微信 QQ 炫耀海报 PNG",
    spotLi3: "📦 复制短链或 .vibepaw-pet.json 拖进桌面立即变身",
    spotBtn: "🚀 立即进入 3D 角色创意工坊 →",
    cmTitle: "📊 今日 Vibe Coding 战报预览",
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
    f1Title: "🔒 输密码自动捂眼护盾",
    f1Desc: "macOS 通过 Carbon SecureInput、Windows 通过 ES_PASSWORD 焦点检测：一旦焦点进入密码框，键盘监控立即熔断，宠物自动捂眼转身。",
    f2Title: "🤖 VibePaw MCP Server & 9+ AI 监控",
    f2Desc: "内置 `--mcp` 标准协议服务（7 个工具含脱敏 `get_ai_quotas`），Claude Code / Devin / Cursor 可直接发气泡、触发庆祝或汇报进度。",
    f3Title: "🎥 OBS 原生零抠像透明直播源",
    f3Desc: "开机即在本地提供 `http://127.0.0.1:27520/obs` 透明浏览器源，一键复制放进 OBS / 直播伴侣即可实时镜像操作且自动同步密码防护。",
    f4Title: "⚡ 双桌面卡片 · 纯本地防封 AI 额度",
    f4Desc: "AI 额度规划 + 今日 Vibe 战况双桌面磨砂卡片，支持系统深浅色与透明度调节、滚轮横滑筛选及官方重置卡倒计时，100% 纯本地只读防封。",
    f5Title: "🎨 3D 角色工坊 & 无感导入",
    f5Desc: "浏览器直接捏脸拼积木，生成的 #pet=vp1... 短码粘贴整段微信/QQ文案即可自动解析导入桌面，或拖拽 .vibepaw-pet.json 永久收藏。",
    f6Title: "📊 6 维成果战报 & 贴边探头倾听",
    f6Desc: "6 种今日劳动成果换算与深浅双主题战报海报，一键复制晒图配文；贴边躲猫猫自动收键盘防空打字，转头好奇倾听敲键节奏。",
    promptTitle: "💬 不会配置？复制一句话发给豆包 / WorkBuddy / Claude 就能用",
    copyPromptBtn: "📋 一键复制提示词",
    copiedPromptBtn: "✓ 已复制，快去粘贴给 AI",
    ptDoubao: "🫧 豆包小白上手",
    ptWorkbuddy: "🤝 WorkBuddy / Cursor 一键装",
    ptClaude: "⚡ Claude / Codex 联动",
    ptWorkshop: "🎨 让 AI 帮我捏宠",
    ptShare: "📣 安利给朋友文案",
    mcpTitle: "🔌 10 秒接入 Claude Code / Cursor / Codex (MCP)",
    copyBtn: "复制配置 JSON",
    copiedBtn: "✓ 已复制",
    footerWorkshop: "3D 角色创意工坊",
  },
  en: {
    navWorkshop: "🎨 3D Pet Workshop",
    navGithub: "GitHub ⭐",
    navDownload: "Download App",
    heroEyebrow: "Tauri v2 + Rust Native Engine · macOS / Windows · GPL-3.0 Open Source",
    heroTitle: "Lightweight 3D Desktop Typing Pet & AI Coding Companion",
    heroSub: "Type on your real keyboard or interact live — Auto password eye-cover shield · Pure-local anti-ban AI quota planner · Zero-code 3D Workshop · Zero-chroma OBS source",
    heroCtaDownload: "⬇ Download Desktop App",
    heroCtaWorkshop: "🎨 Open 3D Pet Workshop",
    heroCtaRepo: "★ GitHub Repo",
    stat1: "Built-in Pets + Infinite Workshop",
    stat2: "Pure-Local Anti-Ban Quota Radar",
    stat3: "Built-in MCP Tools for Agents",
    stat4: "Procedural 3D, Zero Heavy Models",
    chromeTitle: "VibePaw Live 3D Interactive Stage — Type on your keyboard!",
    skinDimo: "Dimo",
    skinDoll: "Hoodie Doll",
    skinUsagi: "Usagi",
    skinHelloKitty: "Hello Kitty",
    skinSnow: "Snow",
    skinCat: "Kuro",
    toggleBg: "Toggle Theme",
    hintTip: "💡 Type keys · Move cursor · Click head to pet · Click ears/tail",
    actShield: "🙈 Password Shield",
    actWait: "👋 AI Waiting Wave",
    actCelebrate: "🎉 AI Done Cheer",
    actBubble: "💬 MCP Bubble",
    actStrike: "💢 Strike Mood",
    actType: "⌨️ Demo Typing",
    actPeek: "👀 Edge-Peek",
    actSfxOff: "🔇 Healing SFX: Off",
    actSfxOn: "🔊 Healing SFX: On",
    actCard: "📊 Export Daily Card PNG",
    wsTitle: "🎨 3D Accessory & Keyboard Workshop (.vibepaw.json)",
    wsSub: "Customize 3D headwear & keycap palettes online, then drag the exported .vibepaw.json onto desktop VibePaw",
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
    spotBadge: "✨ NEW · Zero-Code 3D Creation & Sharing",
    spotTitle: "Build Your Own 3D Desktop Pet Like Snapping Lego",
    spotDesc: "No 3D modeling or coding needed! Mix 4 archetypes, 8 ear/horn styles, 5 eye/mouth expressions, and up to 16 mirrored 3D geometry blocks. Export a share poster PNG, #pet=vp1... URL, or .vibepaw-pet.json to morph desktop VibePaw in one click.",
    spotLi1: "🎨 8 curated presets + 1-click symmetric 3D blocks",
    spotLi2: "🚀 Viral promo copy & shareable showcase PNG posters",
    spotLi3: "📦 Paste link or drag .vibepaw-pet.json right into VibePaw",
    spotBtn: "🚀 Launch 3D Character Workshop →",
    cmTitle: "📊 Daily Vibe Coding Report Preview",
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
    f1Title: "🔒 System Password Eye-Cover Guard",
    f1Desc: "macOS Carbon SecureInput & Windows ES_PASSWORD detection automatically cuts keystroke capture and turns the pet shyly covering its eyes.",
    f2Title: "🤖 VibePaw MCP Server & 9+ AI Monitors",
    f2Desc: "Built-in `--mcp` JSON-RPC server (7 tools including masked `get_ai_quotas`) lets Claude Code / Devin / Cursor push live bubbles & progress.",
    f3Title: "🎥 Zero-Chroma OBS Browser Overlay",
    f3Desc: "Built-in `http://127.0.0.1:27520/obs` transparent loopback source mirrors keystrokes, MCP bubbles, and password protection live in OBS.",
    f4Title: "⚡ Dual Desktop Cards · Anti-Ban Quota Radar",
    f4Desc: "Sonoma-glass AI Quota & Today's Vibe desktop cards with auto Light/Dark + opacity slider, scrollable filter tabs, and reset-card countdowns—100% local read-only.",
    f5Title: "🎨 3D Pet Workshop & Seamless Import",
    f5Desc: "Sculpt custom 3D companions in-browser and share `#pet=vp1...` links or `.vibepaw-pet.json` files that import straight into the desktop pet library.",
    f6Title: "📊 6-Angle Vibe Report & Edge-Peek Listening",
    f6Desc: "6 switchable labor payoff perspectives with Dark/Light PNG posters & 1-click social copy; edge-peek hides the keyboard and stops air-typing with curious head nods.",
    promptTitle: "💬 Zero-Config Prompts — Copy & Paste to Your AI Assistant",
    copyPromptBtn: "📋 Copy Prompt",
    copiedPromptBtn: "✓ Copied! Paste to AI",
    ptDoubao: "🫧 Doubao / ChatGPT Guide",
    ptWorkbuddy: "🤝 WorkBuddy / Cursor Auto-Setup",
    ptClaude: "⚡ Claude / Codex MCP",
    ptWorkshop: "🎨 AI Pet Designer",
    ptShare: "📣 Share With Friends",
    mcpTitle: "🔌 Connect Claude Code / Cursor / Codex via MCP",
    copyBtn: "Copy MCP JSON",
    copiedBtn: "✓ Copied",
    footerWorkshop: "3D Pet Workshop",
  },
};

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
}

let c3 = canvas3d;
let live = null;
const S = {
  t: 0,
  skinId: "dimo",
  shield: false,
  waiting: false,
  strike: false,
  peeking: false,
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
  { sender: "Claude Code", text: "全部单测已通过，桌宠为你鼓掌 🎉" },
  { sender: "Devin", text: "PR #42 构建完毕，等你确认发布~" },
  { sender: "DeepSeek Harness", text: "重构已完成，代码体积减小了 28%" },
  { sender: "Antigravity", text: "检测到新皮肤配饰已热加载完成 ✨" },
];
let bubbleIdx = 0;
let bubbleTimer = 0;

let mountGen = 0;
async function mountSkin(id) {
  if (!["dimo", "cat", "snow", "doll", "usagi", "hellokitty"].includes(id)) id = "dimo";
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

function tapKey(label) {
  if (!label || S.shield) return;
  stats.recordKey();
  if (sfx.isEnabled()) sfx.playKey(label);
  S.lastKeyAt = performance.now();
  if (S.peeking) {
    S.rhythmSide = -(S.rhythmSide || 1);
    S.rhythmBeat = Math.min(1, (S.rhythmBeat || 0) + 0.65);
    S.hop = Math.min(0.35, S.hop + 0.16);
    S.swayV += S.rhythmSide * 0.45;
    return;
  }
  S.hop = Math.min(1, S.hop + 0.55);
  S.groove += 1.1;
  S.swayV += (Math.random() < 0.5 ? -1 : 1) * 1.4;
  live?.press?.(label);
  setTimeout(() => live?.release?.(label), 110);
}

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  const label = keyLabel(e.code);
  if (label) tapKey(label);
});

canvas2d.addEventListener("mousemove", (e) => {
  const r = canvas2d.getBoundingClientRect();
  S.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  S.ptrAt = performance.now();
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
  S.peeking = !S.peeking;
  btnPeek.classList.toggle("active", S.peeking);
  stageWrap.classList.toggle("peeking", S.peeking);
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
    appVersion: "1.4.0",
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
  if (location.hash.startsWith("#vibe=")) history.replaceState(null, "", location.pathname + location.search);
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
  const shareUrl = `${location.origin}${location.pathname}#vibe=${encoded}`;
  history.replaceState(null, "", `#vibe=${encoded}`);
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
    doubao: "帮我查一下 GitHub 开源 3D 桌面键盘宠项目 https://github.com/Arongjun/VibePaw，根据我现在的电脑系统（Mac 苹果芯片 / Intel 或 Windows），一步步教我下载最新安装包、开启权限，并告诉我怎么打开桌面 AI 额度卡片、今日 Vibe 战报和输密码自动捂眼。",
    workbuddy: "帮我自动安装并配置开源 3D 桌面键盘宠 VibePaw（https://github.com/Arongjun/VibePaw）：1）识别我当前的系统架构，从 GitHub Releases 下载安装最新版 VibePaw；2）自动把 VibePaw 的 --mcp 服务接入当前 AI 工具的 MCP 配置；3）配置完成后调用 pet_say 让桌宠说一句“配置成功，主人今天一起 Vibe Coding 吧！”并触发庆祝动作。",
    claude: "帮我接入本机已安装的 VibePaw MCP Server（macOS 路径 /Applications/VibePaw.app/Contents/MacOS/VibePaw --mcp，Windows 路径 C:\\Program Files\\VibePaw\\VibePaw.exe --mcp）。以后每次开始长任务、等待我确认或跑完测试时，主动调用 VibePaw 的 set_ai_progress、pet_say 和 pet_react 让桌宠提醒我并欢呼庆祝。",
    workshop: "帮我设计一只专属的 VibePaw 3D 桌面键盘宠（在线工坊：https://arongjun.github.io/VibePaw/workshop.html），我想要一只【换成你的想法，比如：戴粉色耳机的白色布偶猫 / 戴墨镜的赛博柴犬】。请给我具体的外观配色与积木搭配方案，或直接生成 .vibepaw-pet.json 文件，并告诉我怎么拖进桌面版秒变新宠物。",
    share: "挖到一个超治愈的免费开源 3D 桌面键盘宠 VibePaw（Mac / Win 都能用）：打字时桌宠跟着敲机械键盘，贴边还能歪头听节奏，切到密码框自动害羞捂眼，还能把每天 AI 消耗的 Token 换算成「相当于多少本《三体》/ 估省几小时」贴在桌面上，甚至能像搭乐高一样零代码捏自己的 3D 桌宠！不用下载也能在浏览器直接试玩 👉 https://arongjun.github.io/VibePaw/",
  },
  en: {
    doubao: "Check out VibePaw (https://github.com/Arongjun/VibePaw) and walk me step-by-step through installing the right macOS or Windows release, granting input permission, and enabling the AI Quota desktop card, Today's Vibe report, and password eye-cover shield.",
    workbuddy: "Please install and configure VibePaw (https://github.com/Arongjun/VibePaw) on my computer: 1) Detect my OS/arch and install the latest GitHub Release; 2) Add VibePaw's --mcp server into my current AI client's MCP config; 3) Call pet_say (\"Ready to Vibe Code together!\") and trigger a celebrate reaction to verify it works.",
    claude: "Connect to my local VibePaw MCP server (/Applications/VibePaw.app/Contents/MacOS/VibePaw --mcp on macOS or C:\\Program Files\\VibePaw\\VibePaw.exe --mcp on Windows). Whenever you start a long task, need approval, or finish tests, call set_ai_progress, pet_say, and pet_react so my desktop pet reacts live.",
    workshop: "Design a custom 3D desktop typing pet for VibePaw's browser workshop (https://arongjun.github.io/VibePaw/workshop.html) inspired by [your idea, e.g. a pastel ragdoll cat with pink headphones]. Give me the palette/parts recipe or a .vibepaw-pet.json file and tell me how to drag it into the desktop app.",
    share: "Found a free open-source 3D desktop typing pet called VibePaw (macOS & Windows): your 3D buddy types along with you, shyly covers its eyes in password fields, turns daily AI tokens into fun book/workday milestones on a glass desktop card, and includes a no-code 3D Pet Workshop! Try it live in browser 👉 https://arongjun.github.io/VibePaw/",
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
  const cx = hp.x + (S.skinId === "snow" || S.skinId === "doll" || S.skinId === "usagi" || S.skinId === "hellokitty" ? 48 : 42);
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

  live?.frame?.({
    t: S.t,
    now,
    sleep: 0,
    close: 0,
    squint: 0,
    showKeyboard: !S.peeking,
    peekSide: S.peeking ? "right" : null,
    rhythmBeat: S.rhythmBeat || 0,
    rhythmSide: S.rhythmSide || 1,
    rhythmActive: S.peeking && now - (S.lastKeyAt || -1e9) < 1200,
    mouseDown: !S.peeking && S.mouseDown,
    lastMouse: S.peeking ? -1e9 : S.lastMouse,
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
mountSkin(hashTheme?.skin || "dimo");
if (hashTheme) applyWorkshopTheme(hashTheme, true);
resize2d();
window.addEventListener("resize", resize2d);
requestAnimationFrame(loop);

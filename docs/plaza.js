// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * plaza.js — VibePaw 3D 工坊广场画廊（暖奶油手账美学 · 中英双语 · 0 弹窗 · 零 innerHTML）
 *
 * 严格规则：全程只使用 createElement / textContent / append / replaceChildren，
 * 绝不使用 innerHTML / insertAdjacentHTML / outerHTML 等模板拼接 API。
 */

const API_BASE = "https://api.vibepaw.app";
const PAGE_LIMIT = 24;
const FETCH_TIMEOUT_MS = 3000;
const LIST_CACHE_TTL_MS = 60 * 1000;
const PLAZA_CODE_RE = /^VP-[A-Z0-9]{6}$/;

const I18N = {
  zh: {
    navWorkshop: "3D 捏宠工坊",
    navPlaza: "工坊广场",
    navDownload: "免费下载",
    plazaKicker: "VIBEPAW PLAZA · 创作者共享画廊",
    plazaTitle: "3D 工坊广场",
    plazaLead: "这里陈列着全球创作者在 3D 捏宠工坊里诞生的原创桌角搭子——每一只都有专属的 VP-XXXXXX 领养码。喜欢哪只，领回你的桌角吧。",
    plazaGoWorkshop: "去捏一只自己的 ↗",
    plazaGuideJump: "领养指引",
    searchPh: "搜索作品名或创作者…",
    sortPopular: "🔥 最热",
    sortLatest: "🕐 最新",
    searchLabel: "搜索广场作品", sortLabel: "排序", clearSearch: "清空搜索",
    statusEmpty: "没有找到匹配的作品", statusNone: "广场暂时没有作品",
    reportMissing: "作品已下架，举报未送达", reportLimited: "举报次数已达上限，请稍后再试",
    reportPaused: "举报服务暂时不可用", reportFailed: "举报未送达，请稍后重试",
    statusLoading: "正在从广场云端取回作品…",
    statusCount: (n) => `广场当前展出 ${n} 只原创 3D 桌宠`,
    statusSamples: "示例盲盒画廊（官方精选）",
    offlineNote: "暂时连不上广场，下面展示的是官方示例。你仍可以去工坊捏一只桌宠，再导出文件或复制导入链接。",
    byAuthor: (author) => `by ${author}`,
    aiBadge: (agent) => `× ${agent}`,
    statLikes: (n) => `❤ ${n}`,
    statAdopts: (n) => `🏠 已领养 ${n}`,
    btnLike: "❤ 点赞",
    btnLiked: "❤ 已点赞",
    btnCopyCode: "复制领养码",
    btnCodeCopied: "领养码已复制",
    codeCopied: "领养码已复制。到 VibePaw 桌面端选择「导入自创宠」。",
    codeCopyFailed: "无法自动复制，请选中卡片上的领养码手动复制。",
    blueprintLoading: "正在读取蓝图…",
    blueprintUnavailable: "暂时无法读取蓝图，请稍后重试。",
    blueprintCopyFailed: "浏览器未能复制蓝图，请允许剪贴板访问后重试。",
    btnCopyBp: "复制蓝图 JSON",
    btnBpCopied: "已复制 ✓",
    btnAdoptGuide: "领养指引",
    btnReport: "举报",
    reportAsk: "确认举报这只作品？匿名指纹去重，恶意刷举报无效。",
    reportConfirm: "确认举报",
    reportCancel: "取消",
    reportDone: "已收到举报，感谢守护广场 🍊",
    reportDup: "你已举报过该作品",
    thumbFallbackArch: "官方示例",
    guideTitle: "把喜欢的小家伙领回桌角",
    guideSub: "每张作品卡都可以复制 VP-XXXXXX 领养码或完整蓝图 JSON；3 步即可领养到免费开源的 VibePaw 桌面端。",
    g1Title: "复制领养码或蓝图 JSON",
    g1Desc: "在作品卡上点「复制领养码」，或直接「复制蓝图 JSON」拿到完整 v2 蓝图。",
    g2Title: "打开桌面端「导入自创宠」",
    g2Desc: "右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」→「📥 导入自创宠」，如未自动识别，再粘贴领养码或蓝图 JSON。",
    g3Title: "预览确认，即刻上桌",
    g3Desc: "使用领养码时，桌面端会先取回作品供你预览，确认后才领养；用蓝图 JSON 则可直接导入。",
    footerWorkshop: "3D 角色创意工坊",
    adoptHint: (code) => `已定位领养目标 ${code} —— 点「复制领养码」粘贴到桌面端即可领养`,
    adoptMiss: (code) => `广场里暂时没有找到 ${code}，它可能被创作者下架了`,
    netErrorToast: "广场云端暂时开小差了，先逛逛官方示例吧",
    presenceLead: (n) => ["此刻约 ", String(n), " 组桌角陪伴进行中"],
    presenceNote: "估算",
    presenceTitle: "估算值：按匿名短期随机票据统计的活跃陪伴会话数，并非精确在线人数",
  },
  en: {
    navWorkshop: "3D Workshop",
    navPlaza: "Plaza",
    navDownload: "Download",
    plazaKicker: "VIBEPAW PLAZA · COMMUNITY GALLERY",
    plazaTitle: "3D Pet Plaza",
    plazaLead: "A warm little gallery of original desk companions crafted by creators worldwide — each with a unique VP-XXXXXX adoption code. Find your favorite and take it home.",
    plazaGoWorkshop: "Create your own ↗",
    plazaGuideJump: "How to adopt",
    searchPh: "Search pets or creators…",
    sortPopular: "🔥 Popular",
    sortLatest: "🕐 Latest",
    searchLabel: "Search plaza pets", sortLabel: "Sort", clearSearch: "Clear search",
    statusEmpty: "No matching pets found", statusNone: "No pets on display yet",
    reportMissing: "Report not sent. This pet has been removed.", reportLimited: "Report limit reached. Try again later.",
    reportPaused: "Reporting is temporarily unavailable.", reportFailed: "Report not sent. Please try again.",
    statusLoading: "Fetching creations from the plaza…",
    statusCount: (n) => `${n} original 3D pets on display`,
    statusSamples: "Official sample blind-box gallery",
    offlineNote: "The Plaza is unavailable, so the gallery is showing sample pets. You can still build a pet in the Workshop, export its file or copy an import link.",
    byAuthor: (author) => `by ${author}`,
    aiBadge: (agent) => `× ${agent}`,
    statLikes: (n) => `❤ ${n}`,
    statAdopts: (n) => `🏠 ${n} adopted`,
    btnLike: "❤ Like",
    btnLiked: "❤ Liked",
    btnCopyCode: "Copy code",
    btnCodeCopied: "Code copied",
    codeCopied: "Code copied. Choose Import Custom Pet in VibePaw on desktop.",
    codeCopyFailed: "Could not copy automatically. Select the code on the card to copy it manually.",
    blueprintLoading: "Loading blueprint…",
    blueprintUnavailable: "Could not load the blueprint. Try again in a moment.",
    blueprintCopyFailed: "Could not copy the blueprint. Allow clipboard access and try again.",
    btnCopyBp: "Copy blueprint",
    btnBpCopied: "Copied ✓",
    btnAdoptGuide: "How to adopt",
    btnReport: "Report",
    reportAsk: "Report this pet? Anonymous fingerprint dedupe — spam reports won't count.",
    reportConfirm: "Confirm report",
    reportCancel: "Cancel",
    reportDone: "Report received — thanks for keeping the plaza cozy 🍊",
    reportDup: "You already reported this pet",
    thumbFallbackArch: "Official sample",
    guideTitle: "Bring a favorite home to your desk",
    guideSub: "Every card offers a VP-XXXXXX adoption code or the full blueprint JSON — three steps to adopt into the free, open-source VibePaw desktop pet.",
    g1Title: "Copy the code or blueprint JSON",
    g1Desc: "Hit \"Copy code\" on any card, or \"Copy blueprint\" for the full v2 blueprint.",
    g2Title: "Open \"Import Custom Pet\" on desktop",
    g2Desc: "Right-click your desktop pet (or left-click the tray icon on Windows), expand \"Preferences & Tools\" → \"📥 Import Custom Pet\", and paste the code or blueprint JSON if it isn’t detected automatically.",
    g3Title: "Preview, confirm, done",
    g3Desc: "An adoption code opens a preview so you can confirm before adopting; a blueprint JSON imports directly.",
    footerWorkshop: "3D Character Workshop",
    adoptHint: (code) => `Adoption target ${code} located — copy its code and paste it into the desktop importer`,
    adoptMiss: (code) => `${code} isn't in the plaza right now — it may have been removed by its creator`,
    netErrorToast: "The plaza cloud hiccuped — enjoy the official samples meanwhile",
    presenceLead: (n) => ["~", String(n), " active desk sessions right now"],
    presenceNote: "est.",
    presenceTitle: "Estimate: active companion sessions counted from anonymous short-lived random tickets, not an exact head count",
  },
};

/* @plaza-seeds:begin —— 广场 6 只种子作品（纯数据区块，tests/plaza-thumb-renderer.test.mjs 会抽取本区块
   并逐只用 normalizeAgentPetBlueprint 严格校验 0 errors / 0 warnings、互不雷同）。
   每只都是完整 v2 蓝图：耳型 / 眼嘴 / 头饰 / 面饰 / 穿搭 / 尾翼 / 花纹 / 贴片均与中英名一一对应。 */
const PLAZA_SEED_PETS = [
  {
    key: "beret-shiba",
    code: "VP-ARONG8", name: "元气贝雷柴", nameEn: "Beret Shiba",
    author: "阿荣", authorEn: "Arong", aiAgent: "Claude Code", likes: 128, adopts: 46,
    blueprint: {
      body: { bodyArchetype: "shiba", archetype: "chubby", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.08 },
      colors: { primary: "#dc9a52", secondary: "#f9efde", accent: "#b8642a", outline: "#3c2314", eye: "#1e140e", cheek: "#f08a72" },
      parts: {
        ears: "fox", earSize: 0.88, earSpread: 1.06, eyes: "round", mouth: "cat", blush: true, tail: "shiba",
        accessory: "beret", accessoryColor: "#8a4a26", facewear: "none", facewearColor: "#3c2314",
        outfit: "scarf", outfitColor: "#c8553a", pattern: "none", finish: "matte",
      },
      stamps: ["eyebrow-dots"],
      keyboard: { board: "#6e4224", deck: "#c98a52", key: "#fffaf0", mod: "#f6dcb4", accent: "#c8553a", hit: "#f6c445" },
    },
  },
  {
    key: "frost-bunny",
    code: "VP-TANG7Q", name: "糖霜垂耳兔", nameEn: "Frost Bunny",
    author: "桃桃", authorEn: "Taotao", aiAgent: "Claude Code", likes: 97, adopts: 33,
    blueprint: {
      body: { bodyArchetype: "bunny", archetype: "tall", headScale: 1.02, bodyScale: 0.96, chubbiness: 1.04 },
      colors: { primary: "#f6d2dc", secondary: "#fbeaed", accent: "#e0889e", outline: "#4a2232", eye: "#2a1420", cheek: "#f4849e" },
      parts: {
        ears: "lop", earSize: 1.1, earSpread: 1.08, eyes: "sparkle", mouth: "cat", blush: true, tail: "bunny",
        accessory: "bow", accessoryColor: "#e66a8c", facewear: "none", facewearColor: "#4a2232",
        outfit: "bell-collar", outfitColor: "#e0a03c", pattern: "heart-belly", finish: "vinyl",
      },
      stamps: [],
      keyboard: { board: "#7a3b58", deck: "#d68fae", key: "#fff6f8", mod: "#f8d6e2", accent: "#e66a8c", hit: "#f6c445" },
    },
  },
  {
    key: "debug-ducky",
    code: "VP-DUCK42", name: "Debug 小黄鸭", nameEn: "Debug Ducky",
    author: "Luna", authorEn: "Luna", aiAgent: "WorkBuddy", likes: 82, adopts: 28,
    blueprint: {
      body: { bodyArchetype: "duck", archetype: "chubby", headScale: 1.04, bodyScale: 1.04, chubbiness: 1.14 },
      colors: { primary: "#e3ca6f", secondary: "#f6eecd", accent: "#e8892e", outline: "#3f2a0c", eye: "#1c1917", cheek: "#f28a7a" },
      parts: {
        ears: "none", earSize: 1.0, earSpread: 1.0, eyes: "round", mouth: "beak", blush: true, tail: "none",
        accessory: "none", accessoryColor: "#e8892e", facewear: "none", facewearColor: "#1c1917",
        outfit: "bowtie", outfitColor: "#d8433a", pattern: "none", finish: "glossy",
      },
      stamps: [{ id: "cheek-stars", color: "#e8892e" }],
      keyboard: { board: "#6b4512", deck: "#b8862e", key: "#fffbea", mod: "#f8e7a6", accent: "#d8433a", hit: "#38bdf8" },
    },
  },
  {
    key: "jade-dragon",
    code: "VP-HULU33", name: "翡翠小龙宝", nameEn: "Jade Dragon",
    author: "阿灿", authorEn: "Acan", aiAgent: "手工创作", likes: 74, adopts: 25,
    blueprint: {
      body: { bodyArchetype: "dragon", archetype: "chubby", headScale: 1.06, bodyScale: 1.0, chubbiness: 1.1 },
      colors: { primary: "#7cc49a", secondary: "#f6efce", accent: "#e2832e", outline: "#123c2a", eye: "#0e2a1e", cheek: "#f09a6a" },
      parts: {
        ears: "dragon", earSize: 1.04, earSpread: 1.0, eyes: "sparkle", mouth: "fang", blush: true, tail: "dragon",
        accessory: "none", accessoryColor: "#e0aa3a", facewear: "none", facewearColor: "#123c2a",
        outfit: "scarf", outfitColor: "#d8743a", pattern: "none", finish: "vinyl",
      },
      stamps: [{ id: "forehead-gem", color: "#e0aa3a" }],
      keyboard: { board: "#1f4a36", deck: "#4f9a72", key: "#f4fbf2", mod: "#c8e6cc", accent: "#e0aa3a", hit: "#f2c75c" },
    },
  },
  {
    key: "cloud-whale",
    code: "VP-YUN99K", name: "云鲸小夜灯", nameEn: "Cloud Whale",
    author: "深蓝", authorEn: "Shenlan", aiAgent: "手工创作", likes: 66, adopts: 21,
    blueprint: {
      body: { bodyArchetype: "whale", archetype: "pear", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.12 },
      colors: { primary: "#a9c6e4", secondary: "#f6f1e6", accent: "#5c84b4", outline: "#1c2e48", eye: "#16243a", cheek: "#f4a2a8" },
      parts: {
        ears: "none", earSize: 1.0, earSpread: 1.0, eyes: "star", mouth: "open", blush: true, tail: "none",
        accessory: "halo", accessoryColor: "#f2c45c", facewear: "none", facewearColor: "#1c2e48",
        outfit: "none", outfitColor: "#5c84b4", pattern: "none", finish: "glossy",
      },
      stamps: [{ id: "floating-orbs", color: "#f2c45c" }],
      keyboard: { board: "#1e3a6e", deck: "#5c84b4", key: "#fbfaf6", mod: "#dbe6f4", accent: "#f2c45c", hit: "#9cc4ec" },
    },
  },
  {
    key: "retro-crt-bot",
    code: "VP-CRT8BT", name: "复古 CRT 小机甲", nameEn: "Retro CRT Bot",
    author: "小满", authorEn: "Xiaoman", aiAgent: "豆包", likes: 58, adopts: 18,
    blueprint: {
      body: { bodyArchetype: "robot", archetype: "cube", headScale: 1.04, bodyScale: 0.98, chubbiness: 0.98 },
      colors: { primary: "#c9c2b2", secondary: "#f2ede2", accent: "#e0703a", outline: "#24201c", eye: "#2a2420", cheek: "#f4a07a" },
      parts: {
        ears: "none", earSize: 1.0, earSpread: 1.0, eyes: "round", mouth: "smile", blush: true, tail: "none",
        accessory: "none", accessoryColor: "#e0703a", facewear: "none", facewearColor: "#24201c",
        outfit: "tie", outfitColor: "#3f6fb0", pattern: "none", finish: "matte",
      },
      stamps: [{ id: "chest-heart", color: "#e0703a" }],
      keyboard: { board: "#3a342c", deck: "#8a8170", key: "#f7f3ea", mod: "#ddd5c4", accent: "#e0703a", hit: "#7ef0c8" },
    },
  },
];
/* @plaza-seeds:end */

function seedBlueprintOf(seed, author) {
  return {
    format: "vibepaw-pet",
    version: 2,
    id: `seed-${seed.key}`,
    name: seed.name,
    author,
    ...structuredClone(seed.blueprint),
  };
}

// 官方示例盲盒画廊（云端兜底展示：6 只完整潮玩蓝图 · 可复制蓝图 JSON · 无领养码）
const OFFICIAL_SAMPLES = PLAZA_SEED_PETS.map((s) => ({
  name: s.name,
  nameEn: s.nameEn,
  author: "VibePaw Studio",
  aiAgent: "",
  archetype: s.blueprint.body.bodyArchetype,
  likes: s.likes,
  adopts: s.adopts,
  blueprint: seedBlueprintOf(s, "VibePaw Studio"),
}));

/* 验收预览 hook：?plaza_preview=1 时用带完整 VP-XXXXXX 领养码与 Author × AI Agent
   的 mock 数据渲染真实卡片路径（不影响默认行为，绝不写入 sessionStorage 缓存）。 */
const PREVIEW_PETS = PLAZA_SEED_PETS.map((s) => ({
  code: s.code,
  name: s.name,
  nameEn: s.nameEn,
  author: s.author,
  authorEn: s.authorEn,
  aiAgent: s.aiAgent,
  archetype: s.blueprint.body.bodyArchetype,
  likes: s.likes,
  adopts: s.adopts,
  blueprint: seedBlueprintOf(s, s.author),
}));

/* 英文态徽章本地化：常见中文 Agent / 创作方式标签映射为英文，保证英文画廊零中英混杂。 */
const AGENT_LABEL_EN = {
  "手工创作": "Handcrafted",
  "手工": "Handcrafted",
  "豆包": "Doubao",
  "通义千问": "Qwen",
  "通义灵码": "Lingma",
  "文心一言": "ERNIE Bot",
  "腾讯元宝": "Yuanbao",
  "智谱清言": "ChatGLM",
  "月之暗面": "Kimi",
};

function localizedName(pet) {
  return lang === "en" ? pet.nameEn || pet.name : pet.name;
}

function localizedAuthor(pet) {
  const author = pet.author || "VibePaw";
  if (lang !== "en") return author;
  if (pet.authorEn) return pet.authorEn;
  return author;
}

function localizedAgent(agent) {
  const raw = typeof agent === "string" ? agent.trim() : "";
  if (lang !== "en") return raw;
  return AGENT_LABEL_EN[raw] || raw;
}

const urlParams = new URLSearchParams(location.search);
const urlLang = urlParams.get("lang");
const plazaPreview = urlParams.get("plaza_preview") === "1";
let lang = urlLang === "en" || urlLang === "zh" ? urlLang : (/^en/i.test(navigator.language) ? "en" : "zh");
try {
  const saved = sessionStorage.getItem("vibepaw.site.language");
  if (["zh", "en"].includes(urlLang)) sessionStorage.setItem("vibepaw.site.language", lang);
  else if (saved === "zh" || saved === "en") lang = saved;
} catch { /* Storage is optional. */ }
let sort = "popular";
let pets = [];
function readLiked() {
  try {
    const codes = JSON.parse(sessionStorage.getItem("vibepaw.plaza.liked") || "[]");
    if (Array.isArray(codes)) return new Set(codes.filter(code => typeof code === "string" && PLAZA_CODE_RE.test(code)));
  } catch { /* blocked or damaged session storage */ }
  return new Set();
}
const likedCodes = readLiked();
const openReports = new Set();
const reporting = new Set();
const zhTitle = document.title;
let targetCode = "";
let statusKey = "statusLoading";
let statusArg;
let toastKey = "";
let thumbRendererPromise = null;

const dict = () => I18N[lang];
const $ = (id) => document.getElementById(id);
const galleryEl = $("plaza-gallery");
const statusEl = $("plaza-status");
const offlineEl = $("plaza-offline");
const toastEl = $("ws-toast");
let toastTimer = 0;

function setStatus(key, arg) {
  statusKey = key;
  statusArg = arg;
  const label = dict()[key];
  statusEl.textContent = typeof label === "function" ? label(arg) : label;
  $("plaza-clear").hidden = key !== "statusEmpty";
}

function showToast(key) {
  toastKey = key;
  if (!toastEl) return;
  toastEl.textContent = dict()[key];
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastKey = "";
    toastEl.textContent = "";
  }, 3600);
}

/** 把文案中的 VP-XXXXXX 包进不换行胶片（纯 DOM API · 零 innerHTML），杜绝「VP-」/「XXXXXX」跨行裂开。 */
const VP_CODE_TOKEN_RE = /(VP-[A-Z0-9]{6})/;
function renderTextWithVpCodes(el, text) {
  if (!VP_CODE_TOKEN_RE.test(text)) {
    el.textContent = text;
    return;
  }
  const nodes = text.split(VP_CODE_TOKEN_RE).filter(Boolean).map((part) => {
    if (!VP_CODE_TOKEN_RE.test(part)) return document.createTextNode(part);
    const code = document.createElement("span");
    code.className = "vp-code-inline";
    code.textContent = part;
    return code;
  });
  el.replaceChildren(...nodes);
}

function applyI18n() {
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const val = dict()[key];
    if (typeof val === "string") renderTextWithVpCodes(el, val);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    const val = dict()[key];
    if (typeof val === "string") el.setAttribute("placeholder", val);
  });
  document.title = lang === "en" ? "VibePaw 3D Pet Plaza" : zhTitle;
  document.querySelectorAll("[data-i18n-label]").forEach(el => el.setAttribute("aria-label", dict()[el.dataset.i18nLabel]));
  setStatus(statusKey, statusArg);
  if (toastKey && toastEl) toastEl.textContent = dict()[toastKey];
  const langBtn = $("lang-btn");
  if (langBtn) langBtn.textContent = lang === "zh" ? "EN" : "中文";
  renderPlazaPresence();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const previousFocus = document.activeElement;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    previousFocus?.focus({ preventScroll: true });
    return ok;
  }
}

function fetchWithTimeout(url, options = {}, ctl = new AbortController()) {
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...options, signal: ctl.signal }).finally(() => clearTimeout(t));
}

/* ---------- 桌角陪伴大盘：估算活跃陪伴会话（与首页同源 · 3s 超时 · 失败彻底静默隐藏） ---------- */
const PRESENCE_STATS_URL = `${API_BASE}/api/v1/presence/stats`;
const PRESENCE_CACHE_KEY = "vibepaw.presence.stats";
const PRESENCE_CACHE_TTL_MS = 60 * 1000;
let presenceCount = 0;

function renderPlazaPresence() {
  const strip = $("plaza-presence");
  const textEl = $("plaza-presence-text");
  const noteEl = $("plaza-presence-note");
  if (!strip || !textEl || !noteEl) return;
  if (!(presenceCount > 0)) {
    strip.hidden = true;
    return;
  }
  // 纯 DOM 构建：文本节点 + <b> 等宽焦糖数字，零 innerHTML
  const [pre, num, post] = dict().presenceLead(presenceCount);
  const numEl = document.createElement("b");
  numEl.className = "pp-num";
  numEl.textContent = num;
  textEl.replaceChildren(document.createTextNode(pre), numEl, document.createTextNode(post));
  noteEl.textContent = dict().presenceNote;
  noteEl.title = dict().presenceTitle;
  const srEl = $("plaza-presence-sr");
  if (srEl) srEl.textContent = dict().presenceTitle;
  strip.title = dict().presenceTitle;
  strip.hidden = false;
}

async function initPlazaPresence() {
  if (plazaPreview) {
    presenceCount = 3;
    renderPlazaPresence();
    return;
  }
  try {
    const cached = JSON.parse(sessionStorage.getItem(PRESENCE_CACHE_KEY) || "null");
    if (cached && Date.now() - cached.t < PRESENCE_CACHE_TTL_MS && cached.data && !cached.data.degraded) {
      presenceCount = Math.floor(Number(cached.data.onlineCount)) || 0;
      renderPlazaPresence();
      return;
    }
  } catch { /* sessionStorage 不可用直接走网络 */ }
  try {
    const res = await fetchWithTimeout(PRESENCE_STATS_URL, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || typeof data !== "object" || data.degraded) return;
    presenceCount = Math.floor(Number(data.onlineCount)) || 0;
    try {
      sessionStorage.setItem(PRESENCE_CACHE_KEY, JSON.stringify({
        t: Date.now(),
        data: { onlineCount: presenceCount, byPet: data.byPet && typeof data.byPet === "object" ? data.byPet : {}, degraded: false },
      }));
    } catch { /* 缓存失败不影响展示 */ }
    renderPlazaPresence();
  } catch { /* 网络失败静默隐藏 */ }
}

/* ---------- 3D 缩略图槽位：单共享离屏 WebGL2 + IndexedDB 缩略图引擎（Track A） ----------
 * 整页只创建 1 个 createPlazaThumbRenderer() 实例（=1 个 WebGL2 上下文）。每张卡片先挂暖纸占位，
 * 进入视口后由 observeCard 懒渲染，onReady 拿到 512×512（256 CSS px × 2x）dataUrl 后挂成 <img>。
 * 云端列表接口不带蓝图：卡片进入视口时才按领养码拉取详情，再交给渲染器。 */

const THUMB_CSS_SIZE = 256;
const THUMB_DPR = 2;
let thumbRenderer = null;
let thumbRendererFailed = false;
let blueprintObserver = null;
const pendingBlueprintFetch = new Map();
const thumbUnobservers = new Set();

async function getThumbRenderer() {
  if (!thumbRendererPromise) {
    thumbRendererPromise = import("./pet/plaza-thumb-renderer.js")
      .then((mod) => {
        if (typeof mod.createPlazaThumbRenderer !== "function") throw new Error("missing createPlazaThumbRenderer");
        thumbRenderer = mod.createPlazaThumbRenderer({ size: THUMB_CSS_SIZE, dpr: THUMB_DPR });
        return thumbRenderer;
      })
      .catch(() => {
        thumbRendererFailed = true;
        return null;
      });
  }
  return thumbRendererPromise;
}

function buildFallbackThumb(pet) {
  const wrap = document.createElement("div");
  wrap.className = "pet-thumb-fallback";

  const dots = document.createElement("div");
  dots.className = "pf-dots";
  const colors = pet.blueprint?.colors || pet.colors || {};
  for (const c of [colors.primary, colors.secondary, colors.accent]) {
    const dot = document.createElement("span");
    dot.className = "pf-dot";
    if (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)) dot.style.background = c;
    dots.appendChild(dot);
  }
  wrap.appendChild(dots);

  const name = document.createElement("span");
  name.className = "pf-name";
  name.textContent = localizedName(pet);
  wrap.appendChild(name);

  const arch = document.createElement("span");
  arch.className = "pf-arch";
  arch.textContent = pet.archetype || pet.blueprint?.body?.archetype || dict().thumbFallbackArch;
  wrap.appendChild(arch);
  return wrap;
}

function attachThumbImage(thumbEl, pet, result) {
  if (!result || typeof result.dataUrl !== "string" || !result.dataUrl.startsWith("data:image/")) return;
  const img = document.createElement("img");
  img.className = "pet-thumb-img";
  img.decoding = "async";
  img.alt = localizedName(pet);
  img.width = THUMB_CSS_SIZE;
  img.height = THUMB_CSS_SIZE;
  img.src = result.dataUrl;
  thumbEl.dataset.thumbSource = result.source || "";
  thumbEl.dataset.thumbPx = String(result.width || "");
  thumbEl.replaceChildren(img);
}

function observeWithRenderer(thumbEl, pet) {
  getThumbRenderer().then((renderer) => {
    if (!renderer || !thumbEl.isConnected) return;
    const unobserve = renderer.observeCard(thumbEl, {
      id: pet.code || pet.blueprint?.id || pet.name,
      contentHash: pet.contentHash || "",
      blueprint: pet.blueprint,
      onReady: (result) => {
        thumbUnobservers.delete(unobserve);
        if (thumbEl.isConnected) attachThumbImage(thumbEl, pet, result);
      },
      onError: () => { thumbUnobservers.delete(unobserve); },
    });
    thumbUnobservers.add(unobserve);
  });
}

async function fetchBlueprintFor(pet) {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${pet.code}`);
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    const blueprint = body?.pet?.blueprint;
    if (blueprint && typeof blueprint === "object") {
      pet.blueprint = blueprint;
      if (body.pet.contentHash) pet.contentHash = body.pet.contentHash;
      return blueprint;
    }
  } catch { /* 网络失败保留暖纸占位 */ }
  return null;
}

function ensureBlueprintObserver() {
  if (blueprintObserver || typeof IntersectionObserver !== "function") return blueprintObserver;
  blueprintObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const pet = pendingBlueprintFetch.get(entry.target);
      if (!pet) continue;
      pendingBlueprintFetch.delete(entry.target);
      blueprintObserver.unobserve(entry.target);
      const thumbEl = entry.target;
      fetchBlueprintFor(pet).then((bp) => {
        if (bp && thumbEl.isConnected) observeWithRenderer(thumbEl, pet);
      });
    }
  }, { rootMargin: "200px" });
  return blueprintObserver;
}

function mountThumb(thumbEl, pet) {
  thumbEl.replaceChildren(buildFallbackThumb(pet));
  if (pet.blueprint) {
    observeWithRenderer(thumbEl, pet);
    return;
  }
  if (!PLAZA_CODE_RE.test(pet.code || "")) return;
  const obs = ensureBlueprintObserver();
  if (obs) {
    pendingBlueprintFetch.set(thumbEl, pet);
    obs.observe(thumbEl);
  } else {
    fetchBlueprintFor(pet).then((bp) => { if (bp) observeWithRenderer(thumbEl, pet); });
  }
}

function releaseThumbObservers() {
  for (const unobserve of thumbUnobservers) {
    try { unobserve(); } catch { /* ignore */ }
  }
  thumbUnobservers.clear();
  if (blueprintObserver) {
    for (const el of pendingBlueprintFetch.keys()) blueprintObserver.unobserve(el);
  }
  pendingBlueprintFetch.clear();
}

if (plazaPreview) {
  // 验收钩子：仅 ?plaza_preview=1 暴露只读统计，供 Headless 实测断言 contextsCreated === 1。
  window.__vibepawPlazaThumbStats = () => (thumbRenderer ? thumbRenderer.getStats() : null);
}

/* ---------- 作品卡（纯 DOM API · 零 innerHTML） ---------- */

function persistLiked() {
  try { sessionStorage.setItem("vibepaw.plaza.liked", JSON.stringify([...likedCodes])); } catch { /* in-memory only */ }
}

function setText(el, value) {
  el.textContent = value;
  return el;
}

function reportResult(res, data) {
  if (res.ok && data?.ok === true) return data.deduplicated ? "reportDup" : "reportDone";
  return ({ 404: "reportMissing", 429: "reportLimited", 503: "reportPaused" })[res.status] || "reportFailed";
}

function buildPetCard(pet) {
  const d = dict();
  const card = document.createElement("article");
  card.className = "pet-card";
  card.setAttribute("role", "listitem");
  card.dataset.code = pet.code || "";
  if (targetCode && pet.code === targetCode) card.classList.add("adopt-target");

  const thumb = document.createElement("div");
  thumb.className = "pet-thumb";
  card.appendChild(thumb);
  mountThumb(thumb, pet);

  const body = document.createElement("div");
  body.className = "pet-card-body";
  card.appendChild(body);

  const titleRow = document.createElement("div");
  titleRow.className = "pet-card-title";
  const nameEl = setText(document.createElement("strong"), localizedName(pet));
  titleRow.appendChild(nameEl);
  const hasCode = PLAZA_CODE_RE.test(pet.code || "");
  if (hasCode) {
    const codeLabel = setText(document.createElement("code"), pet.code);
    codeLabel.className = "pet-code-label";
    titleRow.appendChild(codeLabel);
  }
  body.appendChild(titleRow);

  const byline = document.createElement("div");
  byline.className = "pet-card-byline";
  const authorEl = setText(document.createElement("span"), d.byAuthor(localizedAuthor(pet)));
  byline.appendChild(authorEl);
  if (pet.aiAgent) {
    byline.appendChild(setText(document.createElement("span"), ""));
    const sep = byline.lastChild;
    sep.className = "byline-sep";
    sep.textContent = "·";
    const badge = document.createElement("span");
    badge.className = "ai-badge";
    badge.textContent = d.aiBadge(localizedAgent(pet.aiAgent));
    byline.appendChild(badge);
  }
  body.appendChild(byline);

  const stats = document.createElement("div");
  stats.className = "pet-card-stats";
  const likeStat = setText(document.createElement("span"), d.statLikes(Number(pet.likes) || 0));
  const adoptStat = setText(document.createElement("span"), d.statAdopts(Number(pet.adopts) || 0));
  stats.appendChild(likeStat);
  stats.appendChild(adoptStat);
  body.appendChild(stats);

  // 领养是主操作；无领养码的本地示例可直接复制蓝图。
  const actions = document.createElement("div");
  actions.className = "pet-card-actions";
  body.appendChild(actions);
  const mainRow = document.createElement("div");
  mainRow.className = "pca-main";
  const subRow = document.createElement("div");
  subRow.className = "pca-sub";
  actions.append(mainRow, subRow);

  if (hasCode) {
    const adoptBtn = document.createElement("button");
    adoptBtn.type = "button";
    adoptBtn.className = "card-btn primary pca-adopt";
    adoptBtn.textContent = d.btnCopyCode;
    let resetTimer = 0;
    adoptBtn.addEventListener("click", async () => {
      if (adoptBtn.hasAttribute("aria-disabled")) return;
      clearTimeout(resetTimer);
      adoptBtn.setAttribute("aria-disabled", "true");
      try {
        const ok = await copyText(pet.code);
        adoptBtn.textContent = ok ? d.btnCodeCopied : d.btnCopyCode;
        showToast(ok ? "codeCopied" : "codeCopyFailed");
        resetTimer = setTimeout(() => { adoptBtn.textContent = d.btnCopyCode; }, 1800);
      } finally {
        adoptBtn.removeAttribute("aria-disabled");
      }
    });
    mainRow.appendChild(adoptBtn);

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = "card-btn" + (likedCodes.has(pet.code) ? " liked" : "");
    likeBtn.textContent = likedCodes.has(pet.code) ? d.btnLiked : d.btnLike;
    likeBtn.addEventListener("click", async () => {
      likeBtn.disabled = true;
      try {
        const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${pet.code}/like`, { method: "POST" });
        const body = await res.json().catch(() => ({}));
        if (res.ok) {
          pet.likes = Number(body.likes) || pet.likes;
          likeStat.textContent = d.statLikes(pet.likes);
          likedCodes.add(pet.code);
          persistLiked();
          likeBtn.classList.add("liked");
          likeBtn.textContent = d.btnLiked;
        }
      } catch { /* 网络失败静默保留 */ }
      likeBtn.disabled = false;
    });
    mainRow.appendChild(likeBtn);
  }

  // 复制蓝图 JSON：云端作品按需拉取；离线示例卡内嵌最小蓝图直接可复制。
  if (hasCode || pet.blueprint) {
    const copyBpBtn = document.createElement("button");
    copyBpBtn.type = "button";
    copyBpBtn.className = hasCode ? "card-btn" : "card-btn primary";
    copyBpBtn.textContent = d.btnCopyBp;
    let resetTimer = 0;
    copyBpBtn.addEventListener("click", async () => {
      if (copyBpBtn.hasAttribute("aria-disabled")) return;
      clearTimeout(resetTimer);
      copyBpBtn.setAttribute("aria-disabled", "true");
      if (!pet.blueprint) copyBpBtn.textContent = d.blueprintLoading;
      try {
        const blueprint = pet.blueprint || (hasCode ? await fetchBlueprintFor(pet) : null);
        if (!blueprint) {
          showToast("blueprintUnavailable");
          copyBpBtn.textContent = d.btnCopyBp;
          return;
        }
        const ok = await copyText(JSON.stringify(blueprint, null, 2));
        copyBpBtn.textContent = ok ? d.btnBpCopied : d.btnCopyBp;
        if (ok) resetTimer = setTimeout(() => { copyBpBtn.textContent = d.btnCopyBp; }, 1800);
        else showToast("blueprintCopyFailed");
      } finally {
        copyBpBtn.removeAttribute("aria-disabled");
      }
    });
    mainRow.appendChild(copyBpBtn);
  }

  // 领养指引对所有卡片可见（含离线示例兜底卡）。
  const guideBtn = document.createElement("a");
  guideBtn.className = "card-link";
  guideBtn.href = "#adopt-guide";
  guideBtn.textContent = d.btnAdoptGuide;
  subRow.appendChild(guideBtn);

  if (hasCode) {
    const reportBtn = document.createElement("button");
    reportBtn.type = "button";
    reportBtn.className = "card-link";
    reportBtn.textContent = d.btnReport;
    const openReport = () => {
      openReports.add(pet.code);
      if (body.querySelector(".report-strip")) return;
      const strip = document.createElement("div");
      strip.className = "report-strip";
      strip.appendChild(setText(document.createElement("span"), d.reportAsk));
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "rs-confirm";
      yes.textContent = d.reportConfirm;
      const no = document.createElement("button");
      no.type = "button";
      no.className = "rs-cancel";
      no.textContent = d.reportCancel;
      no.addEventListener("click", () => {
        openReports.delete(pet.code);
        strip.remove();
      });
      yes.disabled = reporting.has(pet.code);
      yes.addEventListener("click", async () => {
        reporting.add(pet.code);
        yes.disabled = true;
        try {
          const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${pet.code}/report`, { method: "POST" });
          const rb = await res.json().catch(() => ({}));
          showToast(reportResult(res, rb));
        } catch {
          showToast("reportFailed");
        }
        reporting.delete(pet.code);
        openReports.delete(pet.code);
        galleryEl.querySelector(`.pet-card[data-code="${CSS.escape(String(pet.code))}"] .report-strip`)?.remove();
      });
      strip.appendChild(yes);
      strip.appendChild(no);
      body.appendChild(strip);
    };
    reportBtn.addEventListener("click", openReport);
    if (openReports.has(pet.code)) openReport();
    const dot = document.createElement("span");
    dot.className = "pca-dot";
    dot.setAttribute("aria-hidden", "true");
    dot.textContent = "·";
    subRow.append(dot, reportBtn);
  }
  if (!mainRow.childElementCount) mainRow.remove();

  return card;
}

/* ---------- 列表加载 ---------- */

function renderGallery() {
  releaseThumbObservers();
  galleryEl.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const pet of pets) frag.appendChild(buildPetCard(pet));
  galleryEl.appendChild(frag);
}

let generation = 0;
let activeRequest = null;
let searchTimer = 0;

function invalidateList() {
  clearTimeout(searchTimer);
  activeRequest?.abort();
  activeRequest = null;
  targetCode = "";
  galleryEl.querySelector(".adopt-target")?.classList.remove("adopt-target");
  offlineEl.hidden = true;
  setStatus("statusLoading");
  return ++generation;
}

function displayList(list, total, q) {
  pets = list;
  offlineEl.hidden = true;
  setStatus(list.length ? "statusCount" : q ? "statusEmpty" : "statusNone", total);
  renderGallery();
}

async function loadPlaza({ useCache = true, focus = false } = {}) {
  const id = invalidateList();
  const ctl = activeRequest = new AbortController();
  const q = $("plaza-q").value.trim();
  const cacheKey = `vibepaw.plaza.list.${sort}.${q}`;
  let result = plazaPreview ? { pets: PREVIEW_PETS, total: PREVIEW_PETS.length } : null;
  if (!result && useCache) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (cached && Date.now() - cached.t < LIST_CACHE_TTL_MS && validList(cached.pets)) result = cached;
    } catch { /* use network */ }
  }
  if (!result) {
    try {
      const url = `${API_BASE}/api/v1/plaza/pets?sort=${sort}&limit=${PAGE_LIMIT}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
      const res = await fetchWithTimeout(url, {}, ctl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (id !== generation) return;
      if (body?.ok === false || !validList(body?.pets)) throw new Error("Invalid list");
      result = { t: Date.now(), total: Number(body.total) || body.pets.length, pets: body.pets };
      try { sessionStorage.setItem(cacheKey, JSON.stringify(result)); } catch { /* read-only cache */ }
    } catch {
      if (id !== generation) return;
      pets = OFFICIAL_SAMPLES;
      offlineEl.hidden = false;
      setStatus("statusSamples");
      renderGallery();
      return;
    }
  }
  displayList(result.pets, result.total, q);
  if (focus) await focusAdoptTarget(id, ctl);
}

function validList(list) {
  return Array.isArray(list) && list.every(pet => pet && typeof pet === "object" && typeof pet.name === "string");
}

async function focusAdoptTarget(id, ctl) {
  const code = urlParams.get("adopt");
  if (!code || !PLAZA_CODE_RE.test(code)) return;
  if (!pets.some(pet => pet.code === code)) {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${code}`, {}, ctl);
      if (id !== generation) return;
      if (res.status === 404) return setStatus("adoptMiss", code);
      if (!res.ok) throw new Error("Lookup failed");
      const body = await res.json();
      if (id !== generation) return;
      if (body?.pet?.code !== code) throw new Error("Invalid adoption target");
      pets = [body.pet, ...pets];
      renderGallery();
    } catch {
      if (id === generation) setStatus("netErrorToast");
      return;
    }
  }
  targetCode = code;
  const card = galleryEl.querySelector(`.pet-card[data-code="${code}"]`);
  card?.classList.add("adopt-target");
  card?.scrollIntoView({ behavior: "smooth", block: "center" });
  setStatus("adoptHint", code);
}

/* ---------- wiring ---------- */

$("lang-btn").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  try { sessionStorage.setItem("vibepaw.site.language", lang); } catch { /* Storage is optional. */ }
  if (urlLang !== null) {
    const current = new URL(location.href);
    current.searchParams.set("lang", lang);
    history.replaceState(history.state, "", current);
  }
  applyI18n();
  renderGallery();
});

$("sort-popular").addEventListener("click", () => {
  if (sort === "popular") return;
  sort = "popular";
  $("sort-popular").classList.add("active");
  $("sort-latest").classList.remove("active");
  loadPlaza();
});
$("sort-latest").addEventListener("click", () => {
  if (sort === "latest") return;
  sort = "latest";
  $("sort-latest").classList.add("active");
  $("sort-popular").classList.remove("active");
  loadPlaza();
});

$("plaza-clear").addEventListener("click", () => {
  $("plaza-q").value = "";
  $("plaza-q").focus();
  loadPlaza();
});
$("plaza-q").addEventListener("input", () => {
  invalidateList();
  searchTimer = setTimeout(() => loadPlaza({ useCache: false }), 350);
});

applyI18n();
loadPlaza({ focus: true });
initPlazaPresence();

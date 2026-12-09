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
    statusLoading: "正在从广场云端取回作品…",
    statusCount: (n) => `广场当前展出 ${n} 只原创 3D 桌宠`,
    statusSamples: "示例盲盒画廊（官方精选）",
    offlineNote: "广场云端暂时还没睡醒（api.vibepaw.app 待部署或网络开小差）——先逛逛下方的官方示例盲盒画廊，捏完自己的作品也可以一键导出或复制导入链接。",
    byAuthor: (author) => `by ${author}`,
    aiBadge: (agent) => `× ${agent}`,
    statLikes: (n) => `❤ ${n}`,
    statAdopts: (n) => `🏠 已领养 ${n}`,
    btnLike: "❤ 点赞",
    btnLiked: "❤ 已点赞",
    btnCopyCode: "复制领养码",
    btnCodeCopied: "已复制 ✓",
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
    g2Desc: "右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」→「📥 导入自创宠」，粘贴 VP-XXXXXX 领养码。",
    g3Title: "预览确认，即刻上桌",
    g3Desc: "桌面端会自动拉取并在预览确认条里展示这只小家伙，点头后它就正式入住你的桌角啦。",
    footerWorkshop: "3D 角色创意工坊",
    adoptHint: (code) => `已定位领养目标 ${code} —— 点「复制领养码」粘贴到桌面端即可领养`,
    adoptMiss: (code) => `广场里暂时没有找到 ${code}，它可能被创作者下架了`,
    netErrorToast: "广场云端暂时开小差了，先逛逛官方示例吧",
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
    statusLoading: "Fetching creations from the plaza…",
    statusCount: (n) => `${n} original 3D pets on display`,
    statusSamples: "Official sample blind-box gallery",
    offlineNote: "The plaza cloud is still napping (api.vibepaw.app isn't deployed yet, or the network hiccuped) — browse the official sample gallery below, or export / copy an import link for your own creation anytime.",
    byAuthor: (author) => `by ${author}`,
    aiBadge: (agent) => `× ${agent}`,
    statLikes: (n) => `❤ ${n}`,
    statAdopts: (n) => `🏠 ${n} adopted`,
    btnLike: "❤ Like",
    btnLiked: "❤ Liked",
    btnCopyCode: "Copy code",
    btnCodeCopied: "Copied ✓",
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
    g2Desc: "Right-click your desktop pet (or left-click the tray icon on Windows), expand \"Preferences & Tools\" → \"📥 Import Custom Pet\", and paste the VP-XXXXXX code.",
    g3Title: "Preview, confirm, done",
    g3Desc: "The desktop app fetches it into a non-modal preview bar — confirm once and your new companion moves in.",
    footerWorkshop: "3D Character Workshop",
    adoptHint: (code) => `Adoption target ${code} located — copy its code and paste it into the desktop importer`,
    adoptMiss: (code) => `${code} isn't in the plaza right now — it may have been removed by its creator`,
    netErrorToast: "The plaza cloud hiccuped — enjoy the official samples meanwhile",
  },
};

// 官方示例盲盒画廊（云端兜底展示：元数据 + 最小配色 + 可复制蓝图，无领养码）
function sampleBlueprintOf(s) {
  return {
    format: "vibepaw-pet",
    version: 2,
    id: `sample-${s.archetype}-${(s.nameEn || s.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: s.name,
    author: s.author,
    body: { archetype: s.archetype, headScale: 1.0, bodyScale: 1.0, chubbiness: 1.05 },
    colors: {
      primary: s.colors.primary,
      secondary: s.colors.secondary,
      accent: s.colors.accent,
      outline: "#4a4038",
      eye: "#38302c",
      cheek: "#f0b8a4",
    },
    parts: { ears: "cat", earSize: 1, earSpread: 1, eyes: "round", mouth: "cat", blush: true, tail: "cat" },
    blocks: [],
    keyboard: null,
  };
}

const OFFICIAL_SAMPLES = [
  { name: "元气柴犬", nameEn: "Shiba Spirit", author: "VibePaw Studio", aiAgent: "", archetype: "chubby", colors: { primary: "#f2a04c", secondary: "#fff3e0", accent: "#e4681e" }, likes: 86, adopts: 34 },
  { name: "国宝团团", nameEn: "Panda Bao", author: "VibePaw Studio", aiAgent: "", archetype: "chubby", colors: { primary: "#3b3b3b", secondary: "#faf7f2", accent: "#7fbf7f" }, likes: 74, adopts: 29 },
  { name: "抹茶小熊", nameEn: "Matcha Bear", author: "VibePaw Studio", aiAgent: "", archetype: "plush", colors: { primary: "#9dbb7d", secondary: "#f3efe2", accent: "#5c7a45" }, likes: 61, adopts: 21 },
  { name: "樱花垂耳兔", nameEn: "Sakura Bunny", author: "VibePaw Studio", aiAgent: "", archetype: "tall", colors: { primary: "#f7c5d3", secondary: "#fff4f7", accent: "#e88aa5" }, likes: 58, adopts: 19 },
  { name: "云朵小天使", nameEn: "Cloud Angel", author: "VibePaw Studio", aiAgent: "", archetype: "pear", colors: { primary: "#f7f2ea", secondary: "#ffffff", accent: "#f0c46c" }, likes: 52, adopts: 17 },
  { name: "巫师小猫", nameEn: "Witch Kitty", author: "VibePaw Studio", aiAgent: "", archetype: "cat", colors: { primary: "#4a3f55", secondary: "#e9e2f2", accent: "#a98fd0" }, likes: 47, adopts: 15 },
].map((s) => ({ ...s, blueprint: sampleBlueprintOf(s) }));

/* 验收预览 hook：?plaza_preview=1 时用带完整 VP-XXXXXX 领养码与 Author × AI Agent
   的 mock 数据渲染真实卡片路径（不影响默认行为，绝不写入 sessionStorage 缓存）。 */
const PREVIEW_PETS = [
  { code: "VP-ARONG8", name: "橘光柴柴", nameEn: "Amber Shiba", author: "阿荣", aiAgent: "Claude Code", archetype: "chubby", colors: { primary: "#f2a04c", secondary: "#fff3e0", accent: "#e4681e" }, likes: 128, adopts: 46 },
  { code: "VP-XMDB66", name: "糯米团子", nameEn: "Mochi Bun", author: "小满", aiAgent: "豆包", archetype: "plush", colors: { primary: "#f2d8c9", secondary: "#fff9f4", accent: "#d98a6b" }, likes: 97, adopts: 33 },
  { code: "VP-MOCHA5", name: "摩卡小熊猫", nameEn: "Mocha Panda", author: "Luna", aiAgent: "WorkBuddy", archetype: "chubby", colors: { primary: "#8d6e5b", secondary: "#f3ece4", accent: "#5f7d52" }, likes: 82, adopts: 28 },
  { code: "VP-HULU33", name: "葫芦小龙", nameEn: "Hulu Dragon", author: "阿灿", aiAgent: "手工创作", archetype: "tall", colors: { primary: "#7fbf7f", secondary: "#f0f7ec", accent: "#3f7d3f" }, likes: 74, adopts: 25 },
  { code: "VP-TANG7Q", name: "糖霜垂耳兔", nameEn: "Frost Bunny", author: "桃桃", aiAgent: "Claude Code", archetype: "tall", colors: { primary: "#f7c5d3", secondary: "#fff4f7", accent: "#e88aa5" }, likes: 66, adopts: 21 },
  { code: "VP-YUN99K", name: "云鲸小夜灯", nameEn: "Cloud Whale", author: "深蓝", aiAgent: "手工创作", archetype: "pear", colors: { primary: "#a8c8e8", secondary: "#f4f8fd", accent: "#5f87b8" }, likes: 58, adopts: 18 },
].map((s) => ({ ...s, blueprint: sampleBlueprintOf(s) }));

const urlParams = new URLSearchParams(location.search);
const urlLang = urlParams.get("lang");
const plazaPreview = urlParams.get("plaza_preview") === "1";
let lang = urlLang === "en" || urlLang === "zh" ? urlLang : (/^en/i.test(navigator.language) ? "en" : "zh");
let sort = "popular";
let pets = [];
let likedCodes = new Set(JSON.parse(sessionStorage.getItem("vibepaw.plaza.liked") || "[]"));
let thumbRendererPromise = null;

const dict = () => I18N[lang];
const $ = (id) => document.getElementById(id);
const galleryEl = $("plaza-gallery");
const statusEl = $("plaza-status");
const offlineEl = $("plaza-offline");
const toastEl = $("ws-toast");
let toastTimer = 0;

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

function applyI18n() {
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const val = dict()[key];
    if (typeof val === "string") el.textContent = val;
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    const val = dict()[key];
    if (typeof val === "string") el.setAttribute("placeholder", val);
  });
  const langBtn = $("lang-btn");
  if (langBtn) langBtn.textContent = lang === "zh" ? "EN" : "中文";
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function fetchWithTimeout(url, options = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...options, signal: ctl.signal }).finally(() => clearTimeout(t));
}

/* ---------- 3D 缩略图槽位：动态加载 plaza-thumb-renderer，失败时降级手账预览卡 ---------- */

async function getThumbRenderer() {
  if (!thumbRendererPromise) {
    thumbRendererPromise = import("./pet/plaza-thumb-renderer.js")
      .then((mod) => {
        const render = mod.renderPlazaThumb || mod.renderPetThumb || mod.renderThumb || mod.default;
        return typeof render === "function" ? render : null;
      })
      .catch(() => null);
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
  name.textContent = lang === "en" ? pet.nameEn || pet.name : pet.name;
  wrap.appendChild(name);

  const arch = document.createElement("span");
  arch.className = "pf-arch";
  arch.textContent = pet.archetype || pet.blueprint?.body?.archetype || dict().thumbFallbackArch;
  wrap.appendChild(arch);
  return wrap;
}

async function mountThumb(thumbEl, pet) {
  const blueprint = pet.blueprint || null;
  if (blueprint) {
    const render = await getThumbRenderer();
    if (render) {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 504;
        canvas.height = 378;
        const result = render(canvas, blueprint, { dpr: 2 });
        if (result && typeof result.then === "function") await result;
        thumbEl.replaceChildren(canvas);
        return;
      } catch {
        /* fall through to warm fallback */
      }
    }
  }
  thumbEl.replaceChildren(buildFallbackThumb(pet));
}

/* ---------- 作品卡（纯 DOM API · 零 innerHTML） ---------- */

function persistLiked() {
  sessionStorage.setItem("vibepaw.plaza.liked", JSON.stringify([...likedCodes]));
}

function setText(el, value) {
  el.textContent = value;
  return el;
}

function buildPetCard(pet) {
  const d = dict();
  const card = document.createElement("article");
  card.className = "pet-card";
  card.setAttribute("role", "listitem");
  card.dataset.code = pet.code || "";

  const thumb = document.createElement("div");
  thumb.className = "pet-thumb";
  card.appendChild(thumb);
  mountThumb(thumb, pet);

  const body = document.createElement("div");
  body.className = "pet-card-body";
  card.appendChild(body);

  const titleRow = document.createElement("div");
  titleRow.className = "pet-card-title";
  const nameEl = setText(document.createElement("strong"), lang === "en" ? pet.nameEn || pet.name : pet.name);
  titleRow.appendChild(nameEl);
  if (PLAZA_CODE_RE.test(pet.code || "")) {
    const codeChip = document.createElement("button");
    codeChip.type = "button";
    codeChip.className = "pet-code-chip";
    codeChip.textContent = pet.code;
    codeChip.title = d.btnCopyCode;
    codeChip.addEventListener("click", async () => {
      const ok = await copyText(pet.code);
      codeChip.textContent = ok ? d.btnCodeCopied : pet.code;
      setTimeout(() => { codeChip.textContent = pet.code; }, 1800);
    });
    titleRow.appendChild(codeChip);
  }
  body.appendChild(titleRow);

  const byline = document.createElement("div");
  byline.className = "pet-card-byline";
  const authorEl = setText(document.createElement("span"), d.byAuthor(pet.author || "VibePaw"));
  byline.appendChild(authorEl);
  if (pet.aiAgent) {
    byline.appendChild(setText(document.createElement("span"), ""));
    const sep = byline.lastChild;
    sep.className = "byline-sep";
    sep.textContent = "·";
    const badge = document.createElement("span");
    badge.className = "ai-badge";
    badge.textContent = d.aiBadge(pet.aiAgent);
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

  const actions = document.createElement("div");
  actions.className = "pet-card-actions";
  body.appendChild(actions);

  const hasCode = PLAZA_CODE_RE.test(pet.code || "");
  if (hasCode) {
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
    actions.appendChild(likeBtn);
  }

  // 复制蓝图 JSON：云端作品按需拉取；离线示例卡内嵌最小蓝图直接可复制。
  if (hasCode || pet.blueprint) {
    const copyBpBtn = document.createElement("button");
    copyBpBtn.type = "button";
    copyBpBtn.className = "card-btn";
    copyBpBtn.textContent = d.btnCopyBp;
    copyBpBtn.addEventListener("click", async () => {
      let blueprint = pet.blueprint;
      if (!blueprint && hasCode) {
        try {
          const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${pet.code}`);
          const body = await res.json().catch(() => ({}));
          blueprint = body?.pet?.blueprint || null;
          if (blueprint) pet.blueprint = blueprint;
        } catch { /* fallthrough */ }
      }
      const ok = blueprint ? await copyText(JSON.stringify(blueprint, null, 2)) : false;
      copyBpBtn.textContent = ok ? d.btnBpCopied : d.btnCopyBp;
      setTimeout(() => { copyBpBtn.textContent = d.btnCopyBp; }, 1800);
    });
    actions.appendChild(copyBpBtn);
  }

  // 领养指引对所有卡片可见（含离线示例兜底卡）。
  const guideBtn = document.createElement("a");
  guideBtn.className = "card-btn";
  guideBtn.href = "#adopt-guide";
  guideBtn.textContent = d.btnAdoptGuide;
  actions.appendChild(guideBtn);

  if (hasCode) {
    const reportBtn = document.createElement("button");
    reportBtn.type = "button";
    reportBtn.className = "card-btn";
    reportBtn.textContent = d.btnReport;
    reportBtn.addEventListener("click", () => {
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
      no.addEventListener("click", () => strip.remove());
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        try {
          const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${pet.code}/report`, { method: "POST" });
          const rb = await res.json().catch(() => ({}));
          showToast(res.ok && rb.deduplicated ? d.reportDup : d.reportDone);
        } catch {
          showToast(d.netErrorToast);
        }
        strip.remove();
      });
      strip.appendChild(yes);
      strip.appendChild(no);
      body.appendChild(strip);
    });
    actions.appendChild(reportBtn);
  }

  return card;
}

/* ---------- 列表加载 ---------- */

function renderGallery() {
  galleryEl.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const pet of pets) frag.appendChild(buildPetCard(pet));
  galleryEl.appendChild(frag);
}

function showSamples() {
  pets = OFFICIAL_SAMPLES;
  offlineEl.hidden = false;
  statusEl.textContent = dict().statusSamples;
  renderGallery();
}

async function loadPlaza({ useCache = true } = {}) {
  if (plazaPreview) {
    pets = PREVIEW_PETS;
    offlineEl.hidden = true;
    statusEl.textContent = dict().statusCount(pets.length);
    renderGallery();
    return;
  }

  const q = $("plaza-q").value.trim();
  const cacheKey = `vibepaw.plaza.list.${sort}.${q}`;
  if (useCache) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (cached && Date.now() - cached.t < LIST_CACHE_TTL_MS && Array.isArray(cached.pets)) {
        pets = cached.pets;
        offlineEl.hidden = true;
        statusEl.textContent = dict().statusCount(cached.total);
        renderGallery();
        return;
      }
    } catch { /* ignore */ }
  }

  statusEl.textContent = dict().statusLoading;
  try {
    const url = `${API_BASE}/api/v1/plaza/pets?sort=${sort}&limit=${PAGE_LIMIT}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const list = Array.isArray(body.pets) ? body.pets : [];
    if (list.length === 0) {
      showSamples();
      return;
    }
    pets = list;
    offlineEl.hidden = true;
    statusEl.textContent = dict().statusCount(Number(body.total) || list.length);
    sessionStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), total: Number(body.total) || list.length, pets: list }));
    renderGallery();
  } catch {
    showSamples();
  }
}

async function focusAdoptTarget() {
  const params = new URLSearchParams(location.search);
  const code = params.get("adopt");
  if (!code || !PLAZA_CODE_RE.test(code)) return;

  let card = galleryEl.querySelector(`.pet-card[data-code="${code}"]`);
  if (!card) {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/api/v1/plaza/pets/${code}`);
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body?.pet) {
          pets = [body.pet, ...pets];
          renderGallery();
          card = galleryEl.querySelector(`.pet-card[data-code="${code}"]`);
        }
      }
    } catch { /* fallthrough */ }
  }
  if (card) {
    card.classList.add("adopt-target");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    statusEl.textContent = dict().adoptHint(code);
  } else {
    statusEl.textContent = dict().adoptMiss(code);
  }
}

/* ---------- wiring ---------- */

$("lang-btn").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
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

let searchTimer = 0;
$("plaza-q").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadPlaza({ useCache: false }), 350);
});

applyI18n();
loadPlaza().then(() => focusAdoptTarget());

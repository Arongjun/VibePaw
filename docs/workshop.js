// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { createCustomLive } from "./pet/live3d-custom.js";
import { THEME_PRESETS } from "./pet/theme-kit.js";
import {
  DEFAULT_BLUEPRINT,
  PET_PRESETS,
  WORKSHOP_PUBLIC_URL,
  REPO_PUBLIC_URL,
  normalizePetBlueprint,
  serializePetBlueprint,
  buildWorkshopShareUrl,
  buildViralShareCopy,
  decodePetInput,
  ARCHETYPES,
  EAR_STYLES,
  EYE_STYLES,
  MOUTH_STYLES,
  TAIL_STYLES,
  WORKSHOP_ACCESSORIES,
  BLOCK_SHAPES,
} from "./pet/pet-blueprint.js";
import { createSfxEngine } from "./sfx.js";

const stageWrap = document.getElementById("stage-wrap");
const canvas3d = document.getElementById("stage3d");
const canvas2d = document.getElementById("stage2d");
const ctx2d = canvas2d.getContext("2d", { alpha: true });
const sharedBanner = document.getElementById("shared-banner");
const sbTitle = document.getElementById("sb-title");
const tagName = document.getElementById("tag-pet-name");
const tagAuthor = document.getElementById("tag-pet-author");
const wsToast = document.getElementById("ws-toast");
const sfx = createSfxEngine();

const SHAPE_NAMES = { sphere: "球体", box: "方块", capsule: "胶囊", cone: "圆锥", torus: "圆环", star: "星芒" };
const ARCH_LABELS = { chubby: "圆润团子", cat: "经典猫型", tall: "修长软萌", cube: "方块机甲" };

const WS_I18N = {
  zh: {
    wsNavBadge: "🎨 3D 角色创意工坊",
    navPlayground: "在线试玩广场",
    navDownload: "免费下载桌面版",
    sbPill: "好友作品直达",
    sbSub: "直接在左侧敲键盘即可互动；点击右侧复制链接，粘贴到免费开源的 VibePaw 桌面端即可立刻养在桌面上！",
    sbCopyImport: "🔗 复制桌面导入链接",
    sbGetApp: "⬇ 获取 VibePaw",
    orbLabel: "视角旋转",
    viewFront: "正面",
    viewSide: "侧面",
    viewBack: "背面",
    toggleBg: "切换亮/暗背景",
    stageTip: "💡 直接敲击键盘打字 / 晃鼠标对视 / 点脑袋摸头互动",
    actType: "⌨️ 模拟打字",
    actPet: "💗 摸头",
    actShield: "🙈 输密码捂眼",
    actCheer: "🎉 AI 庆祝",
    actRandom: "🎲 随机灵感",
    shareTitle: "🚀 一键分享 & 放进 VibePaw 桌面软件",
    shareSub: "普通用户无需懂代码：复制链接到微信/QQ，或直接把 .vibepaw-pet.json 拖进桌面宠物",
    btnCopyPromo: "🚀 复制推广文案+链接",
    btnCopyUrl: "🔗 仅复制链接",
    btnPoster: "🖼️ 生成炫耀海报",
    btnExport: "⬇ 导出 .vibepaw-pet.json",
    btnImport: "📂 导入/二创",
    tabPresets: "灵感预设",
    tabBody: "体型部件",
    tabColors: "配色键鼠",
    tabBlocks: "3D 积木",
    presetNote: "点选任意官方灵感模板作为起点，再自由调整五官、配色与 3D 积木拼装：",
    fName: "角色名称",
    fAuthor: "创作者署名",
    fArch: "基础体型",
    archChubby: "🍙 圆润团子",
    archCat: "🐱 经典猫咪",
    archTall: "🐰 修长软萌",
    archCube: "🤖 方块机甲",
    sHead: "头部大小",
    sBody: "身体大小",
    sChubby: "圆润度",
    fEars: "耳朵 / 头角",
    earCat: "🐱 猫耳",
    earBunny: "🐰 竖兔耳",
    earLop: "🐶 垂耳",
    earBear: "🐻 熊耳",
    earFox: "🦊 狐耳",
    earHorns: "😈 恶魔角",
    earAntenna: "📡 呆毛天线",
    noneLabel: "无",
    sEarSize: "耳角大小",
    sEarSpread: "耳角间距",
    fFace: "眼睛与表情",
    eyeRound: "圆豆眼",
    eyeStar: "✨ 星星眼",
    eyeHappy: "⌒ 笑眼",
    eyeVisor: "🕶️ 机甲目镜",
    eyeSleepy: "😴 慵懒眼",
    mCat: ":3 猫嘴",
    mSmile: "◡ 微笑",
    mOpen: "😮 开心张嘴",
    mBeak: "🐤 小尖喙",
    mFlat: "😐 一字口",
    fBlush: "元气腮红",
    fTail: "尾巴 / 背翼",
    tailCat: "长猫尾",
    tailFox: "蓬松狐尾",
    tailBunny: "圆绒球",
    tailDevil: "恶魔尾",
    tailWings: "👼 小翅膀",
    fAcc: "头饰配饰",
    accHeadphones: "🎧 耳机",
    accVisor: "🕶️ 护目镜",
    accHalo: "✨ 光环",
    accCrown: "👑 皇冠",
    accBow: "🎀 蝴蝶结",
    accBeret: "🧢 贝雷帽",
    cCharTitle: "角色身体配色",
    cPrimary: "主毛色",
    cSecondary: "肚皮/面罩",
    cAccent: "耳内/点缀",
    cOutline: "描边色",
    cEye: "眼眸色",
    cCheek: "腮红色",
    cAccCol: "头饰色",
    cKbPresetTitle: "键鼠桌搭预设",
    cKbCustomTitle: "键盘自定义调色",
    kBoard: "底壳",
    kDeck: "内框",
    kKey: "键帽",
    kMod: "功能键",
    kAccent: "高亮键",
    kHit: "击键光",
    blkNote: "像搭乐高一样在头部或身体添加自由 3D 几何积木（最多 16 个），支持一键左右镜像对称！",
    addSphere: "+ 球体",
    addBox: "+ 方块",
    addCapsule: "+ 胶囊",
    addCone: "+ 圆锥",
    addTorus: "+ 圆环",
    addStar: "+ 星芒",
    biMirror: "🪞 对称复制",
    biDel: "删除",
    biAttach: "挂载部位",
    optHead: "跟随头部",
    optBody: "跟随身体",
    biColor: "积木颜色",
    biX: "位置 X",
    biY: "位置 Y",
    biZ: "位置 Z",
    biSX: "缩放 X",
    biSY: "缩放 Y",
    biSZ: "缩放 Z",
    biRZ: "旋转 Z",
    pmTitle: "🖼️ 原创 3D 角色炫耀海报",
    pmTip: "海报附带作品名、VibePaw 开源下载地址与工坊网址，发群里即可吸引好友试玩！",
    pmCopy: "📋 复制海报图片",
    pmDownload: "⬇ 下载海报 PNG",
    imTitle: "📂 导入角色文件或粘贴分享文案",
    imNote: "粘贴好友发来的整段微信/QQ分享文案、#pet=vp1... 链接、vp1... 短码，或直接选择 .vibepaw-pet.json 文件：",
    imPick: "📁 选择 .vibepaw-pet.json 文件",
    imApply: "立即加载角色",
  },
  en: {
    wsNavBadge: "🎨 3D Character Workshop",
    navPlayground: "Live Playground",
    navDownload: "Download App",
    sbPill: "Shared Pet Ready",
    sbSub: "Type right on the stage to interact; copy the import URL and paste it into open-source desktop VibePaw!",
    sbCopyImport: "🔗 Copy Desktop Import URL",
    sbGetApp: "⬇ Get VibePaw App",
    orbLabel: "Orbit",
    viewFront: "Front",
    viewSide: "Side",
    viewBack: "Back",
    toggleBg: "Toggle Backdrop",
    stageTip: "💡 Type keys · Move cursor · Click head to pet",
    actType: "⌨️ Demo Typing",
    actPet: "💗 Pet Head",
    actShield: "🙈 Privacy Shield",
    actCheer: "🎉 AI Cheer",
    actRandom: "🎲 Randomize",
    shareTitle: "🚀 Share & Import Into Desktop VibePaw",
    shareSub: "No coding required: share URL to chat or drag .vibepaw-pet.json onto your desktop pet",
    btnCopyPromo: "🚀 Copy Share Copy + URL",
    btnCopyUrl: "🔗 Copy URL Only",
    btnPoster: "🖼️ Generate Poster PNG",
    btnExport: "⬇ Export .vibepaw-pet.json",
    btnImport: "📂 Import / Remix",
    tabPresets: "Presets",
    tabBody: "Body & Parts",
    tabColors: "Palette",
    tabBlocks: "3D Blocks",
    presetNote: "Pick any curated template as a starting point, then customize parts, palette & 3D blocks:",
    fName: "Pet Name",
    fAuthor: "Creator",
    fArch: "Archetype",
    archChubby: "🍙 Chubby",
    archCat: "🐱 Classic Cat",
    archTall: "🐰 Tall Bunny",
    archCube: "🤖 Cube Mecha",
    sHead: "Head Scale",
    sBody: "Body Scale",
    sChubby: "Chubbiness",
    fEars: "Ears & Horns",
    earCat: "🐱 Cat",
    earBunny: "🐰 Bunny",
    earLop: "🐶 Lop",
    earBear: "🐻 Bear",
    earFox: "🦊 Fox",
    earHorns: "😈 Horns",
    earAntenna: "📡 Antenna",
    noneLabel: "None",
    sEarSize: "Ear Size",
    sEarSpread: "Ear Spread",
    fFace: "Eyes & Mouth",
    eyeRound: "Round",
    eyeStar: "✨ Starry",
    eyeHappy: "⌒ Happy",
    eyeVisor: "🕶️ Visor",
    eyeSleepy: "😴 Sleepy",
    mCat: ":3 Kitty",
    mSmile: "◡ Smile",
    mOpen: "😮 Open",
    mBeak: "🐤 Beak",
    mFlat: "😐 Flat",
    fBlush: "Rosy Blush",
    fTail: "Tail & Wings",
    tailCat: "Cat Tail",
    tailFox: "Fluffy Fox",
    tailBunny: "Puff Ball",
    tailDevil: "Devil Tail",
    tailWings: "👼 Mini Wings",
    fAcc: "Headwear",
    accHeadphones: "🎧 Headphones",
    accVisor: "🕶️ Visor",
    accHalo: "✨ Halo",
    accCrown: "👑 Crown",
    accBow: "🎀 Ribbon Bow",
    accBeret: "🧢 Beret",
    cCharTitle: "Character Colors",
    cPrimary: "Primary",
    cSecondary: "Belly/Mask",
    cAccent: "Accent",
    cOutline: "Outline",
    cEye: "Eyes",
    cCheek: "Blush",
    cAccCol: "Accessory",
    cKbPresetTitle: "Desk Theme Presets",
    cKbCustomTitle: "Custom Keyboard Palette",
    kBoard: "Case",
    kDeck: "Plate",
    kKey: "Keycaps",
    kMod: "Mods",
    kAccent: "Accent",
    kHit: "Glow",
    blkNote: "Snap up to 16 free-form 3D blocks onto head or body with 1-click X-axis symmetry!",
    addSphere: "+ Sphere",
    addBox: "+ Box",
    addCapsule: "+ Capsule",
    addCone: "+ Cone",
    addTorus: "+ Torus",
    addStar: "+ Star",
    biMirror: "🪞 Mirror X",
    biDel: "Delete",
    biAttach: "Attach To",
    optHead: "Head",
    optBody: "Body",
    biColor: "Block Color",
    biX: "Pos X",
    biY: "Pos Y",
    biZ: "Pos Z",
    biSX: "Scale X",
    biSY: "Scale Y",
    biSZ: "Scale Z",
    biRZ: "Rot Z",
    pmTitle: "🖼️ 3D Character Showcase Poster",
    pmTip: "Includes pet title, VibePaw download link & Workshop URL—ready for social chat!",
    pmCopy: "📋 Copy Poster",
    pmDownload: "⬇ Save Poster PNG",
    imTitle: "📂 Import Character File or Share Text",
    imNote: "Paste full chat share text, #pet=vp1... URL, vp1... code, or pick a .vibepaw-pet.json file:",
    imPick: "📁 Choose .vibepaw-pet.json",
    imApply: "Load Pet",
  },
};

const logoImg = new Image();
logoImg.src = "logo.png";

let lang = /^en/i.test(navigator.language) ? "en" : "zh";
function applyWorkshopLang() {
  const dict = WS_I18N[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (dict[k]) el.textContent = dict[k];
  });
  document.getElementById("ws-lang").textContent = lang === "zh" ? "EN" : "中文";
}
let bp = normalizePetBlueprint(PET_PRESETS[0]);
let activeBlkId = null;
let toastTimer = 0;

const S = {
  t: 0,
  shield: false,
  celebrateUntil: -1e9,
  petUntil: -1e9,
  petSide: -1,
  lastKeyAt: -1e9,
  lastMouse: -1e9,
  mouseDown: false,
  pointer: null,
  hop: 0,
  sway: 0,
  hearts: [],
  stars: [],
};

const live = createCustomLive(canvas3d, bp);

function showToast(msg) {
  wsToast.textContent = msg;
  wsToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { wsToast.hidden = true; }, 2800);
}

async function copyText(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    return false;
  }
}

function syncUrlHash() {
  try {
    const url = buildWorkshopShareUrl(bp, location.href);
    history.replaceState(null, "", url.slice(url.indexOf("#")));
  } catch {}
}

function applyBlueprint(next, { keepSelection = true, updateUrl = true } = {}) {
  bp = normalizePetBlueprint(next);
  live?.setBlueprint?.(bp);
  if (!keepSelection || !bp.blocks.some((b) => b.id === activeBlkId)) {
    activeBlkId = bp.blocks[0]?.id || null;
  }
  tagName.textContent = bp.name;
  tagAuthor.textContent = `by ${bp.author}`;
  syncEditorUI();
  if (updateUrl) syncUrlHash();
}

function resize2d() {
  const r = stageWrap.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas2d.width = Math.round(r.width * dpr);
  canvas2d.height = Math.round(r.height * dpr);
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  live?.resize?.();
}

function spawnHearts(n = 3) {
  const p = live?.headPoint?.() || { x: stageWrap.clientWidth * 0.5, y: stageWrap.clientHeight * 0.36 };
  for (let i = 0; i < n; i++) {
    S.hearts.push({ x: p.x + (Math.random() - 0.5) * 76, y: p.y + Math.random() * 16, t: 0, vy: -24 - Math.random() * 14 });
  }
}

function spawnStars(x, y, n = 6) {
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
    const sp = 28 + Math.random() * 44;
    S.stars.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 10, r: 3.4 + Math.random() * 2, t: 0 });
  }
}

/* ---------------- 左侧预览交互 ---------------- */
const orbitSlider = document.getElementById("orbit-slider");
function setOrbitDeg(deg) {
  const d = Math.max(-180, Math.min(180, Number(deg) || 0));
  orbitSlider.value = String(d);
  live?.setOrbitAngle?.((d * Math.PI) / 180);
  document.querySelectorAll(".orb-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.deg) === d));
}
orbitSlider.addEventListener("input", () => setOrbitDeg(orbitSlider.value));
document.querySelectorAll(".orb-btn").forEach((b) => b.addEventListener("click", () => setOrbitDeg(b.dataset.deg)));

document.getElementById("stage-bg-btn").addEventListener("click", () => {
  stageWrap.classList.toggle("light");
  stageWrap.classList.toggle("dark");
});

const CODE_MAP = { Space: "space", Enter: "ret", Backspace: "del", Tab: "tab", Escape: "esc", ShiftLeft: "shift", ShiftRight: "shift" };
function codeToLabel(code) {
  if (CODE_MAP[code]) return CODE_MAP[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return "";
}

window.addEventListener("keydown", (e) => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const lbl = codeToLabel(e.code);
  if (!lbl) return;
  S.lastKeyAt = performance.now();
  S.hop = Math.min(1, S.hop + 0.5);
  live?.press?.(lbl);
});
window.addEventListener("keyup", (e) => {
  const lbl = codeToLabel(e.code);
  if (lbl) live?.release?.(lbl);
});

stageWrap.addEventListener("mousemove", (e) => {
  const r = stageWrap.getBoundingClientRect();
  S.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  S.lastMouse = performance.now();
});
stageWrap.addEventListener("mousedown", (e) => {
  const r = stageWrap.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  S.petUntil = performance.now() + 900;
  S.petSide = x < r.width / 2 ? -1 : 1;
  spawnHearts(3);
  spawnStars(x, y, 5);
  live?.poke?.("body");
});

document.getElementById("act-type").addEventListener("click", async () => {
  const keys = ["v", "i", "b", "e", "p", "a", "w", "space"];
  for (const k of keys) {
    S.lastKeyAt = performance.now();
    S.hop = 0.6;
    live?.press?.(k);
    await new Promise((r) => setTimeout(r, 95));
    live?.release?.(k);
  }
});
document.getElementById("act-pet").addEventListener("click", () => {
  S.petUntil = performance.now() + 1200;
  spawnHearts(4);
});
document.getElementById("act-shield").addEventListener("click", (e) => {
  S.shield = !S.shield;
  e.currentTarget.classList.toggle("active", S.shield);
});
document.getElementById("act-cheer").addEventListener("click", () => {
  S.celebrateUntil = performance.now() + 1400;
  spawnHearts(5);
  spawnStars(stageWrap.clientWidth * 0.5, stageWrap.clientHeight * 0.32, 8);
});
document.getElementById("act-random").addEventListener("click", () => {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const hues = ["#f7c873", "#ffd9e8", "#95c48d", "#bae6fd", "#ddd6fe", "#fde047", "#fda4af", "#334155"];
  const pri = pick(hues);
  const accs = ["#ef4444", "#38bdf8", "#f97316", "#ec4899", "#22c55e", "#eab308"];
  applyBlueprint({
    ...bp,
    id: `rand-${Date.now().toString(36)}`,
    name: `灵感${pick(["团子", "星灵", "奶泡", "酷猫", "布丁", "云朵"])}`,
    body: {
      archetype: pick(ARCHETYPES),
      headScale: +(0.9 + Math.random() * 0.25).toFixed(2),
      bodyScale: +(0.88 + Math.random() * 0.24).toFixed(2),
      chubbiness: +(0.92 + Math.random() * 0.28).toFixed(2),
    },
    colors: {
      ...bp.colors,
      primary: pri,
      accent: pick(accs),
    },
    parts: {
      ...bp.parts,
      ears: pick(EAR_STYLES),
      eyes: pick(EYE_STYLES),
      mouth: pick(MOUTH_STYLES),
      tail: pick(TAIL_STYLES),
      accessory: pick(WORKSHOP_ACCESSORIES),
      accessoryColor: pick(accs),
    },
  });
  showToast("已为你生成随机灵感造型！");
});

/* ---------------- 右侧编辑器双向绑定 ---------------- */
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  });
});

function renderPresetGrid() {
  const grid = document.getElementById("preset-grid");
  grid.replaceChildren(
    ...PET_PRESETS.map((p) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `preset-card${bp.id === p.id ? " active" : ""}`;
      card.innerHTML = `<div class="pc-top"><strong>${p.name}</strong><span class="pc-swatches"><i style="background:${p.colors.primary}"></i><i style="background:${p.colors.accent}"></i></span></div><small>${ARCH_LABELS[p.body.archetype] || p.body.archetype} · ${p.blocks?.length || 0} 积木</small>`;
      card.addEventListener("click", () => applyBlueprint(structuredClone(p)));
      return card;
    }),
  );
}

function renderKbPresets() {
  const wrap = document.getElementById("kb-presets");
  wrap.replaceChildren(
    ...THEME_PRESETS.map((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = t.name;
      b.addEventListener("click", () => {
        applyBlueprint({ ...bp, keyboard: t.keyboard ? { ...t.keyboard } : null });
      });
      return b;
    }),
  );
}

function renderBlockList() {
  const list = document.getElementById("blk-list");
  const insp = document.getElementById("blk-inspector");
  if (!bp.blocks.length) {
    list.innerHTML = `<div class="panel-note">暂无积木，点上方按钮添加 3D 几何部件拼装吧！</div>`;
    insp.hidden = true;
    return;
  }
  list.replaceChildren(
    ...bp.blocks.map((b, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `blk-item${b.id === activeBlkId ? " active" : ""}`;
      btn.innerHTML = `<span><i class="blk-dot" style="background:${b.color}"></i>#${i + 1} ${SHAPE_NAMES[b.shape] || b.shape}</span><small>${b.attach === "body" ? "身体" : "头部"}</small>`;
      btn.addEventListener("click", () => {
        activeBlkId = b.id;
        renderBlockList();
      });
      return btn;
    }),
  );
  const cur = bp.blocks.find((b) => b.id === activeBlkId) || bp.blocks[0];
  activeBlkId = cur.id;
  insp.hidden = false;
  document.getElementById("bi-title").textContent = `编辑 ${SHAPE_NAMES[cur.shape] || cur.shape}`;
  document.getElementById("bi-attach").value = cur.attach;
  document.getElementById("bi-color").value = cur.color;
  for (const [k, outId] of [["x", "bo-x"], ["y", "bo-y"], ["z", "bo-z"], ["sx", "bo-sx"], ["sy", "bo-sy"], ["sz", "bo-sz"], ["rz", "bo-rz"]]) {
    document.getElementById(`bi-${k}`).value = String(cur[k]);
    document.getElementById(outId).textContent = Number(cur[k]).toFixed(2);
  }
}

function syncEditorUI() {
  renderPresetGrid();
  document.getElementById("in-name").value = bp.name;
  document.getElementById("in-author").value = bp.author;
  document.querySelectorAll("#arch-chips [data-arch]").forEach((b) => b.classList.toggle("active", b.dataset.arch === bp.body.archetype));
  for (const [id, out, val] of [
    ["in-head-scale", "out-head-scale", bp.body.headScale],
    ["in-body-scale", "out-body-scale", bp.body.bodyScale],
    ["in-chubby", "out-chubby", bp.body.chubbiness],
    ["in-ear-size", "out-ear-size", bp.parts.earSize],
    ["in-ear-spread", "out-ear-spread", bp.parts.earSpread],
  ]) {
    document.getElementById(id).value = String(val);
    document.getElementById(out).textContent = `${val.toFixed(2)}×`;
  }
  document.querySelectorAll("#ear-chips [data-ear]").forEach((b) => b.classList.toggle("active", b.dataset.ear === bp.parts.ears));
  document.querySelectorAll("#eye-chips [data-eye]").forEach((b) => b.classList.toggle("active", b.dataset.eye === bp.parts.eyes));
  document.querySelectorAll("#mouth-chips [data-mouth]").forEach((b) => b.classList.toggle("active", b.dataset.mouth === bp.parts.mouth));
  document.getElementById("in-blush").checked = !!bp.parts.blush;
  document.querySelectorAll("#tail-chips [data-tail]").forEach((b) => b.classList.toggle("active", b.dataset.tail === bp.parts.tail));
  document.querySelectorAll("#acc-chips [data-acc]").forEach((b) => b.classList.toggle("active", b.dataset.acc === bp.parts.accessory));

  for (const [id, val] of [
    ["c-primary", bp.colors.primary],
    ["c-secondary", bp.colors.secondary],
    ["c-accent", bp.colors.accent],
    ["c-outline", bp.colors.outline],
    ["c-eye", bp.colors.eye],
    ["c-cheek", bp.colors.cheek],
    ["c-acc", bp.parts.accessoryColor],
  ]) {
    document.getElementById(id).value = val;
  }
  const kb = bp.keyboard || {};
  document.getElementById("k-board").value = kb.board || "#233963";
  document.getElementById("k-deck").value = kb.deck || "#335087";
  document.getElementById("k-key").value = kb.key || "#f7f8fc";
  document.getElementById("k-mod").value = kb.mod || "#c8defa";
  document.getElementById("k-accent").value = kb.accent || "#ffdd57";
  document.getElementById("k-hit").value = kb.hit || "#7ce3ff";
  renderBlockList();
}

// 表单事件监听
document.getElementById("in-name").addEventListener("input", (e) => applyBlueprint({ ...bp, name: e.target.value }));
document.getElementById("in-author").addEventListener("input", (e) => applyBlueprint({ ...bp, author: e.target.value }));
document.getElementById("arch-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-arch]");
  if (b) applyBlueprint({ ...bp, body: { ...bp.body, archetype: b.dataset.arch } });
});
for (const [id, key] of [["in-head-scale", "headScale"], ["in-body-scale", "bodyScale"], ["in-chubby", "chubbiness"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, body: { ...bp.body, [key]: Number(e.target.value) } }));
}
document.getElementById("ear-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ear]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, ears: b.dataset.ear } });
});
for (const [id, key] of [["in-ear-size", "earSize"], ["in-ear-spread", "earSpread"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, [key]: Number(e.target.value) } }));
}
document.getElementById("eye-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-eye]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, eyes: b.dataset.eye } });
});
document.getElementById("mouth-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mouth]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, mouth: b.dataset.mouth } });
});
document.getElementById("in-blush").addEventListener("change", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, blush: e.target.checked } }));
document.getElementById("tail-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tail]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, tail: b.dataset.tail } });
});
document.getElementById("acc-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-acc]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, accessory: b.dataset.acc } });
});
for (const [id, key] of [["c-primary", "primary"], ["c-secondary", "secondary"], ["c-accent", "accent"], ["c-outline", "outline"], ["c-eye", "eye"], ["c-cheek", "cheek"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, colors: { ...bp.colors, [key]: e.target.value } }));
}
document.getElementById("c-acc").addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, accessoryColor: e.target.value } }));
for (const [id, key] of [["k-board", "board"], ["k-deck", "deck"], ["k-key", "key"], ["k-mod", "mod"], ["k-accent", "accent"], ["k-hit", "hit"]]) {
  document.getElementById(id).addEventListener("input", (e) => {
    const kb = bp.keyboard || { board: "#233963", deck: "#335087", key: "#f7f8fc", mod: "#c8defa", accent: "#ffdd57", hit: "#7ce3ff" };
    applyBlueprint({ ...bp, keyboard: { ...kb, [key]: e.target.value } });
  });
}

// 3D 积木编辑
document.querySelector(".blk-add-bar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-add-blk]");
  if (!b) return;
  if (bp.blocks.length >= 16) return showToast("最多支持拼装 16 个 3D 积木哦");
  const newBlk = {
    id: `blk-${Date.now().toString(36)}`,
    attach: "head",
    shape: b.dataset.addBlk,
    x: 0,
    y: 0.72,
    z: 0.08,
    sx: 0.16,
    sy: 0.16,
    sz: 0.16,
    rx: 0,
    ry: 0,
    rz: 0,
    color: bp.colors.accent,
  };
  activeBlkId = newBlk.id;
  applyBlueprint({ ...bp, blocks: [...bp.blocks, newBlk] });
});

function updateActiveBlock(patch) {
  const blocks = bp.blocks.map((b) => (b.id === activeBlkId ? { ...b, ...patch } : b));
  applyBlueprint({ ...bp, blocks });
}
document.getElementById("bi-attach").addEventListener("change", (e) => updateActiveBlock({ attach: e.target.value }));
document.getElementById("bi-color").addEventListener("input", (e) => updateActiveBlock({ color: e.target.value }));
for (const k of ["x", "y", "z", "sx", "sy", "sz", "rz"]) {
  document.getElementById(`bi-${k}`).addEventListener("input", (e) => updateActiveBlock({ [k]: Number(e.target.value) }));
}
document.getElementById("bi-mirror").addEventListener("click", () => {
  const cur = bp.blocks.find((b) => b.id === activeBlkId);
  if (!cur) return;
  if (bp.blocks.length >= 16) return showToast("已达 16 个积木上限");
  const clone = { ...cur, id: `blk-${Date.now().toString(36)}`, x: -cur.x, rz: -cur.rz };
  activeBlkId = clone.id;
  applyBlueprint({ ...bp, blocks: [...bp.blocks, clone] });
  showToast("已生成左右对称积木！");
});
document.getElementById("bi-del").addEventListener("click", () => {
  applyBlueprint({ ...bp, blocks: bp.blocks.filter((b) => b.id !== activeBlkId) }, { keepSelection: false });
});

/* ---------------- 病毒式分享文案 / 海报 / 导入导出 ---------------- */
document.getElementById("btn-copy-promo").addEventListener("click", async () => {
  const ok = await copyText(buildViralShareCopy(bp, lang));
  showToast(ok ? "已复制推广文案+链接！直接发微信/QQ，好友可点开试玩或一键导入桌面！" : "复制失败，请手动复制地址栏链接");
});
const copyDirectUrl = async () => {
  const url = buildWorkshopShareUrl(bp);
  const ok = await copyText(url);
  showToast(ok ? "已复制工坊分享链接！在桌面版点「粘贴工坊链接导入」即可变身！" : "复制失败");
};
document.getElementById("btn-copy-url").addEventListener("click", copyDirectUrl);
document.getElementById("sb-copy-code").addEventListener("click", copyDirectUrl);

document.getElementById("btn-export-file").addEventListener("click", () => {
  const json = JSON.stringify(serializePetBlueprint(bp), null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `VibePaw-Pet-${(bp.name || "custom").replace(/[^\w\u4e00-\u9fa5-]+/g, "-")}.vibepaw-pet.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("已导出 .vibepaw-pet.json，拖到桌面宠物窗口即可导入！");
});

// 炫耀海报 PNG 生成器
const posterModal = document.getElementById("poster-modal");
const pmImg = document.getElementById("pm-img");
let posterDataUrl = "";

function renderCharacterPoster() {
  live.frame({ t: S.t, now: performance.now(), sleep: 0, showKeyboard: true });
  const W = 760;
  const H = 960;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");

  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#060916");
  bg.addColorStop(0.5, "#111b36");
  bg.addColorStop(1, "#191538");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  const glow = g.createRadialGradient(W * 0.5, 340, 20, W * 0.5, 340, 340);
  glow.addColorStop(0, "rgba(56, 189, 248, 0.28)");
  glow.addColorStop(0.55, "rgba(236, 72, 153, 0.12)");
  glow.addColorStop(1, "rgba(56, 189, 248, 0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  // Header brand + logo.png
  if (logoImg.complete && logoImg.naturalWidth > 0) {
    g.save();
    g.beginPath();
    g.roundRect(44, 34, 42, 42, 11);
    g.clip();
    g.drawImage(logoImg, 44, 34, 42, 42);
    g.restore();
  }
  g.fillStyle = "#f8fafc";
  g.font = "800 21px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText("VibePaw", 98, 56);
  g.fillStyle = "#7dd3fc";
  g.font = "600 14px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText("3D 角色创意工坊原创作品", 98, 76);

  // Character 3D snapshot card
  g.fillStyle = "rgba(255,255,255,0.045)";
  g.beginPath();
  g.roundRect(44, 100, W - 88, 516, 28);
  g.fill();
  g.strokeStyle = "rgba(125, 211, 252, 0.32)";
  g.lineWidth = 2;
  g.stroke();

  // Spotlight floor ellipse inside card
  const ped = g.createRadialGradient(W * 0.5, 534, 10, W * 0.5, 534, 210);
  ped.addColorStop(0, "rgba(125, 211, 252, 0.26)");
  ped.addColorStop(1, "rgba(125, 211, 252, 0)");
  g.fillStyle = ped;
  g.fillRect(48, 420, W - 96, 190);

  const cw = canvas3d.width || 560;
  const ch = canvas3d.height || 430;
  const scale = Math.min((W - 130) / cw, 466 / ch);
  const dw = cw * scale;
  const dh = ch * scale;
  g.drawImage(canvas3d, (W - dw) / 2, 100 + (516 - dh) / 2, dw, dh);

  // Character Info
  g.fillStyle = "#f8fafc";
  g.font = "800 42px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(bp.name, 48, 680);

  g.fillStyle = "#94a3b8";
  g.font = "600 19px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(`Creator: ${bp.author}  ·  ${ARCH_LABELS[bp.body.archetype] || bp.body.archetype}  ·  ${bp.blocks.length} 个 3D 积木`, 48, 718);

  // Palette swatches
  const sw = [bp.colors.primary, bp.colors.secondary, bp.colors.accent, bp.parts.accessoryColor];
  sw.forEach((col, idx) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(64 + idx * 36, 764, 12, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.45)";
    g.lineWidth = 1.8;
    g.stroke();
  });

  // Footer Viral CTA Box
  const ctaGrad = g.createLinearGradient(44, 810, W - 44, 920);
  ctaGrad.addColorStop(0, "rgba(37, 99, 235, 0.22)");
  ctaGrad.addColorStop(1, "rgba(236, 72, 153, 0.16)");
  g.fillStyle = ctaGrad;
  g.beginPath();
  g.roundRect(44, 810, W - 88, 110, 20);
  g.fill();
  g.strokeStyle = "rgba(125, 211, 252, 0.36)";
  g.lineWidth = 1.5;
  g.stroke();

  g.fillStyle = "#e0f2fe";
  g.font = "700 20px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText("免费开源 3D 桌面键鼠宠 VibePaw (macOS / Windows)", 68, 850);
  g.fillStyle = "#cbd5e1";
  g.font = "500 16.5px monospace";
  g.fillText("GitHub: github.com/Arongjun/VibePaw", 68, 880);
  g.fillText("在线捏宠: arongjun.github.io/VibePaw/workshop.html", 68, 904);

  return c.toDataURL("image/png");
}

document.getElementById("btn-poster").addEventListener("click", () => {
  posterDataUrl = renderCharacterPoster();
  pmImg.src = posterDataUrl;
  posterModal.hidden = false;
});
document.getElementById("pm-close").addEventListener("click", () => { posterModal.hidden = true; });
document.getElementById("pm-download").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = posterDataUrl;
  a.download = `VibePaw-Poster-${bp.name}.png`;
  a.click();
});
document.getElementById("pm-copy").addEventListener("click", async () => {
  try {
    const blob = await (await fetch(posterDataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showToast("已复制海报图片！直接粘贴发朋友圈 / QQ / 微信群！");
  } catch {
    showToast("当前浏览器不支持直接写剪贴板图片，请点下载 PNG");
  }
});

// 导入 / 二次创作弹窗
const importModal = document.getElementById("import-modal");
const imText = document.getElementById("im-text");
const imFile = document.getElementById("im-file");
document.getElementById("btn-import-open").addEventListener("click", () => { importModal.hidden = false; });
document.getElementById("im-close").addEventListener("click", () => { importModal.hidden = true; });
document.getElementById("im-pick-file").addEventListener("click", () => imFile.click());
imFile.addEventListener("change", async () => {
  const f = imFile.files?.[0];
  imFile.value = "";
  if (!f) return;
  const decoded = decodePetInput(await f.text());
  if (!decoded) return showToast("无法识别角色文件，请确认是 .vibepaw-pet.json");
  applyBlueprint(decoded);
  importModal.hidden = true;
  showToast(`已导入角色「${decoded.name}」，可继续二次创作！`);
});
document.getElementById("im-apply").addEventListener("click", () => {
  const decoded = decodePetInput(imText.value);
  if (!decoded) return showToast("未识别到有效的 VibePaw 角色短码或 JSON");
  applyBlueprint(decoded);
  importModal.hidden = true;
  imText.value = "";
  showToast(`已加载角色「${decoded.name}」！`);
});

// 从 URL Hash / Query 加载好友分享角色
function tryLoadFromLocation() {
  const hashMatch = location.hash.match(/pet=([^&]+)/);
  const queryVal = new URLSearchParams(location.search).get("pet");
  const raw = hashMatch ? decodeURIComponent(hashMatch[1]) : queryVal;
  if (!raw) return;
  const decoded = decodePetInput(raw);
  if (decoded) {
    applyBlueprint(decoded, { keepSelection: false, updateUrl: false });
    sbTitle.textContent = `正在试玩共享 3D 角色「${decoded.name}」`;
    sharedBanner.hidden = false;
  }
}

document.getElementById("ws-lang").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  applyWorkshopLang();
  showToast(lang === "en" ? "Switched UI & share copy to English" : "已切换为中文界面与分享文案");
});

window.addEventListener("resize", resize2d);
applyWorkshopLang();
renderKbPresets();
resize2d();
tryLoadFromLocation();
syncEditorUI();

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  S.t += dt;
  S.hop = Math.max(0, S.hop - dt * 2.8);
  live?.frame?.({
    t: S.t,
    now,
    sleep: 0,
    showKeyboard: true,
    pointer: S.pointer && now - S.lastMouse < 5000 ? S.pointer : null,
    petting: now < S.petUntil,
    petSide: S.petSide,
    hop: S.hop,
    shield: S.shield,
    ai: { celebrateAt: now < S.celebrateUntil ? S.celebrateUntil - 1400 : 0 },
  });

  ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
  for (let i = S.hearts.length - 1; i >= 0; i--) {
    const h = S.hearts[i];
    h.t += dt;
    h.y += h.vy * dt;
    if (h.t > 1.2) { S.hearts.splice(i, 1); continue; }
    ctx2d.save();
    ctx2d.globalAlpha = 1 - h.t / 1.2;
    ctx2d.fillStyle = "#fb7185";
    ctx2d.font = "18px sans-serif";
    ctx2d.fillText("❤", h.x, h.y);
    ctx2d.restore();
  }
  for (let i = S.stars.length - 1; i >= 0; i--) {
    const s = S.stars[i];
    s.t += dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += 90 * dt;
    if (s.t > 0.85) { S.stars.splice(i, 1); continue; }
    ctx2d.save();
    ctx2d.globalAlpha = 1 - s.t / 0.85;
    ctx2d.fillStyle = "#fde047";
    ctx2d.beginPath();
    ctx2d.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

window.__VIBEPAW_WORKSHOP_DEBUG = {
  getBlueprint: () => bp,
  applyPreset: (id) => {
    const p = PET_PRESETS.find((x) => x.id === id);
    if (p) applyBlueprint(structuredClone(p));
  },
  openPoster: () => {
    posterDataUrl = renderCharacterPoster();
    pmImg.src = posterDataUrl;
    posterModal.hidden = false;
    return posterDataUrl.length;
  },
  setTab: (tab) => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  },
};

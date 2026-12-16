// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { createCustomLive } from "./pet/live3d-custom.js";
import { THEME_PRESETS } from "./pet/theme-kit.js";
import {
  PET_PRESETS,
  QUICK_PALETTES,
  BLOCK_STAMPS,
  MAX_BLOCKS,
  normalizePetBlueprint,
  serializePetBlueprint,
  buildWorkshopShareUrl,
  buildViralShareCopy,
  decodePetInput,
  InvalidBodyArchetypeError,
  ARCHETYPES,
  EAR_STYLES,
  EYE_STYLES,
  MOUTH_STYLES,
  TAIL_STYLES,
  WORKSHOP_ACCESSORIES,
  FACEWEAR_STYLES,
  OUTFIT_STYLES,
  PATTERN_STYLES,
  FINISH_STYLES,
  BODY_ARCHETYPES,
  BODY_ARCHETYPE_DEFAULT_PARTS,
} from "./pet/pet-blueprint.js";
import { createSfxEngine } from "./sfx.js";
import {
  BUILTIN_FALLBACK_MANIFEST,
  WEBSITE_DOWNLOADS_URL,
  GITHUB_RELEASES_LATEST_URL,
  applyDownloadAnchor,
  detectPlatform,
  detectPlatformSync,
  fetchDownloadManifest,
  resolveDownloadPlan,
} from "./download-helper.js";

const DRAFT_STORAGE_KEY = "vibepaw.workshop.draft.v2";

const stagePane = document.getElementById("stage-pane");
const stageWrap = document.getElementById("stage-wrap");
const stageTip = document.getElementById("stage-tip");
const stageFallback = document.getElementById("stage-fallback");
const sfRetry = document.getElementById("sf-retry");
const canvas3d = document.getElementById("stage3d");
const canvas2d = document.getElementById("stage2d");
const ctx2d = canvas2d.getContext("2d", { alpha: true });
const sharedBanner = document.getElementById("shared-banner");
const sbTitle = document.getElementById("sb-title");
const tagName = document.getElementById("tag-pet-name");
const tagAuthor = document.getElementById("tag-pet-author");
const wsToast = document.getElementById("ws-toast");
const btnUndo = document.getElementById("btn-undo");
const btnRedo = document.getElementById("btn-redo");
const sfx = createSfxEngine();

const isTouchDevice = window.matchMedia?.("(pointer: coarse)")?.matches || "ontouchstart" in window;

const SHAPE_NAMES = {
  zh: { sphere: "球体", box: "方块", capsule: "胶囊", cone: "圆锥", torus: "圆环", star: "星芒", heart: "爱心", cylinder: "圆柱" },
  en: { sphere: "Sphere", box: "Box", capsule: "Capsule", cone: "Cone", torus: "Torus", star: "Star", heart: "Heart", cylinder: "Cylinder" },
};
const ARCH_LABELS = {
  zh: { chubby: "圆润团子", cat: "经典猫型", tall: "修长软萌", cube: "方块机甲", pear: "梨形萌团", plush: "大头玩偶" },
  en: { chubby: "Chubby", cat: "Classic Cat", tall: "Tall", cube: "Cube Mecha", pear: "Pear Chubby", plush: "Plush Doll" },
};

/* 体型骨架 / Body Archetype 9 物种选择器标签（顺序与 BODY_ARCHETYPES 一致）。 */
const SPECIES_LABELS = {
  cat: { icon: "🐱", zh: "猫猫团子", en: "Cat" },
  capybara: { icon: "🥔", zh: "水豚吐司", en: "Capybara" },
  shiba: { icon: "🐕", zh: "微笑柴犬", en: "Shiba" },
  bunny: { icon: "🐰", zh: "梨形垂耳兔", en: "Bunny" },
  bear: { icon: "🐻", zh: "胖墩小熊", en: "Bear" },
  dragon: { icon: "🐉", zh: "圆肚幼龙", en: "Dragon" },
  duck: { icon: "🦆", zh: "蛋形胖鸭", en: "Duck" },
  whale: { icon: "🐳", zh: "云鲸精灵", en: "Whale" },
  robot: { icon: "📺", zh: "复古 CRT 机甲", en: "CRT Bot" },
};
const CAT_SPECIES_PARTS = { ears: "cat", mouth: "cat", tail: "cat" };
const SPECIES_GLASSES = new Set(["round-glasses", "square-glasses", "sunglasses", "star-glasses", "monocle"]);
const SPECIES_MUZZLE = new Set(["capybara", "shiba", "bear", "dragon", "duck"]);
const SPECIES_MAMMAL_EARS = new Set(["cat", "bunny", "lop", "bear", "fox", "puppy", "panda", "mouse", "capy"]);
const SPECIES_BODY_TAILS = new Set(["cat", "fox", "shiba", "bunny", "devil", "dragon", "mermaid"]);

/**
 * 切换物种骨架：套用 BODY_ARCHETYPE_DEFAULT_PARTS，并清掉与该骨架不兼容的部件
 * （鸭 / 鲸清兽耳与身体类尾巴，机甲清眼镜 / 口罩 / 创可贴 / 面罩头饰，前突吻部清口罩）。
 * 配色、帽饰、围巾、光环、比例与积木全部保留，用户可继续自由微调。
 */
function withBodyArchetype(src, arch) {
  // cat 的默认部位表为空（旧蓝图零变化），切回猫骨架时显式恢复经典猫耳 / 猫嘴 / 猫尾
  const defaults = arch === "cat" ? CAT_SPECIES_PARTS : (BODY_ARCHETYPE_DEFAULT_PARTS[arch] || {});
  const parts = { ...src.parts, ...defaults };
  if ((arch === "duck" || arch === "whale") && SPECIES_MAMMAL_EARS.has(parts.ears)) parts.ears = "none";
  if ((arch === "duck" || arch === "whale") && SPECIES_BODY_TAILS.has(parts.tail)) parts.tail = "none";
  if (arch === "robot") {
    if (SPECIES_GLASSES.has(parts.facewear) || parts.facewear === "mask" || parts.facewear === "bandaid") parts.facewear = "none";
    if (parts.accessory === "visor") parts.accessory = "none";
    if (parts.eyes === "visor") parts.eyes = "round";
  }
  if (SPECIES_MUZZLE.has(arch) && parts.facewear === "mask") parts.facewear = "none";
  return { ...src, body: { ...src.body, bodyArchetype: arch }, parts };
}

function renderSpeciesPicker() {
  const grid = document.getElementById("species-grid");
  if (!grid) return;
  const current = bp.body.bodyArchetype || "cat";
  grid.replaceChildren(
    ...BODY_ARCHETYPES.map((arch) => {
      const info = SPECIES_LABELS[arch] || { icon: "✨", zh: arch, en: arch };
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `species-chip${arch === current ? " active" : ""}`;
      btn.dataset.species = arch;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", arch === current ? "true" : "false");
      const icon = document.createElement("span");
      icon.className = "sp-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = info.icon;
      const label = document.createElement("span");
      label.className = "sp-label";
      label.textContent = lang === "en" ? info.en : info.zh;
      btn.title = lang === "en" ? info.en : info.zh;
      btn.append(icon, label);
      return btn;
    }),
  );
}

document.getElementById("species-grid")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-species]");
  if (!b) return;
  const arch = b.dataset.species;
  if (!BODY_ARCHETYPES.includes(arch) || arch === bp.body.bodyArchetype) return;
  applyBlueprint(withBodyArchetype(bp, arch));
  const info = SPECIES_LABELS[arch];
  showToast(lang === "en" ? `Switched skeleton to ${info.en}` : `已切换为「${info.zh}」骨架，可继续换色加装扮`);
});

const BLOCK_SNAPS = {
  top: { attach: "head", x: 0, y: 0.72, z: 0.04 },
  forehead: { attach: "head", x: 0, y: 0.34, z: 0.62 },
  cheekL: { attach: "head", x: -0.48, y: -0.10, z: 0.60 },
  chest: { attach: "body", x: 0, y: 0.14, z: 0.72 },
  back: { attach: "body", x: 0, y: 0.16, z: -0.76 },
};

const WS_I18N = {
  zh: {
    wsNavBadge: "3D 捏宠工坊",
    navPlayground: "返回官网",
    navDownload: "下载桌面版",
    navDirect: "⚡ 国内优化直连",
    sbPill: "好友作品直达",
    sbSub: "直接拖拽旋转或敲键盘互动；复制链接粘贴到免费开源的 VibePaw 桌面端即可立刻养在桌面上！",
    sbCopyImport: "复制桌宠导入链接",
    sbGetApp: "下载桌面版",
    sbDirectApp: "⚡ 国内优化直连",
    orbLabel: "视角",
    viewFront: "正面",
    viewSide: "侧面",
    viewBack: "背面",
    stageTip: "拖拽旋转 360° · 敲键盘打字 · 点脑袋摸头",
    stageTipTouch: "左右滑旋转 360° · 点击摸头互动",
    stageFallbackTitle: "3D 捏宠舞台暂时未能启动",
    stageFallbackDesc: "请刷新页面重试，或在浏览器设置中开启硬件加速 / WebGL 后继续创作。",
    stageFallbackRetry: "刷新重试",
    actType: "模拟打字",
    actPet: "摸头",
    actShield: "捂眼盾",
    actCheer: "庆祝",
    actRandom: "灵感盲盒",
    shareTitle: "导入到 VibePaw 桌面端 & 分享作品",
    shareSub: "复制链接，右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」后点击「📥 导入自创宠」，或导出 .vibepaw-pet.json 拖进桌宠窗口即可生效",
    aiCardKicker: "AI 协作捏宠 · SKILL.md",
    aiCardTitle: "让豆包 / WorkBuddy / Claude Code 帮你捏 3D 桌宠",
    plazaAgentDoubao: "豆包",
    aiCardDesc: "在桌宠「偏好与工具」开启本机 Agent 捏宠接口即可实时热上桌，未开启也可复制 JSON 一键导入。",
    aiCardCopyBtn: "一键复制 AI 捏宠指令",
    aiCardCopiedBtn: "已复制指令 ✓",
    aiCardSkillLink: "查看 SKILL.md ↗",
    aiCardPromptLabel: "通用一句指令",
    aiCardPromptText: "请先阅读 https://vibepaw.app/SKILL.md，按 VibePaw v2 规范帮我设计一只专属 3D 桌面宠，校验通过后直接帮我热加载到 VibePaw 桌面端！",
    btnGuide: "导入步骤",
    btnCopyUrl: "复制桌宠导入链接",
    btnCopyPromo: "复制分享文案",
    btnPoster: "生成展示海报",
    btnExport: "导出文件",
    btnImport: "导入 / 二创",
    mbCopy: "复制导入链接",
    mbPoster: "海报",
    mbExport: "导出",
    mbGuide: "桌面导入指引",
    mbImport: "导入 / 二创",
    tabPresets: "灵感模板",
    speciesTitle: "体型骨架",
    speciesSub: "9 种物种一键切换，配色与装扮随后自由改",
    tabBody: "外形五官",
    tabStyle: "穿搭装饰",
    tabColors: "配色键鼠",
    tabBlocks: "积木拼装",
    presetNote: "无需任何 3D 或 AI 基础：先挑一只喜欢的官方盲盒模板作为起点，再自由换耳朵、帽子、眼镜和配色！",
    catAll: "✨ 全部 (16)",
    catAnimals: "🐾 萌宠动物",
    catCute: "🎀 软萌治愈",
    catFantasy: "🔮 奇幻童话",
    catCyber: "🤖 赛博酷玩",
    fName: "角色名称",
    fAuthor: "创作者署名",
    fArch: "基础体型 (6)",
    archChubby: "🍙 圆润团子",
    archPlush: "🧸 大头玩偶",
    archPear: "🍐 梨形萌团",
    archCat: "🐱 经典猫咪",
    archTall: "🐰 修长软萌",
    archCube: "🤖 方块机甲",
    sHead: "头部大小",
    sBody: "身体大小",
    sChubby: "圆润度",
    fEars: "耳朵 / 头角 (14)",
    earCat: "🐱 猫耳",
    earBunny: "🐰 竖兔耳",
    earLop: "🐰 垂耳",
    earPuppy: "🐶 软狗耳",
    earBear: "🐻 熊耳",
    earPanda: "🐼 熊猫耳",
    earFox: "🦊 狐耳",
    earMouse: "🐭 大圆耳",
    earCapy: "🍊 水豚耳",
    earHorns: "😈 恶魔角",
    earDragon: "🐉 小龙角",
    earAntenna: "📡 呆毛天线",
    earSprout: "🌱 小嫩芽",
    noneLabel: "无",
    sEarSize: "耳角大小",
    sEarSpread: "耳角间距",
    fEyes: "眼睛神态 (11)",
    eyeRound: "圆豆眼",
    eyeSparkle: "✨ 水灵大眼",
    eyeStar: "⭐ 星星眼",
    eyeHeart: "💗 爱心眼",
    eyeHappy: "⌒ 笑眼",
    eyeWink: "😉 俏皮眨眼",
    eyeCat: "🐱 酷猫瞳",
    eyeDot: "• 豆豆呆萌",
    eyeAngry: "😤 奶凶眼",
    eyeVisor: "🕶️ 机甲目镜",
    eyeSleepy: "😴 慵懒眼",
    fMouth: "嘴巴表情 (10)",
    mCat: ":3 猫嘴",
    mSmile: "◡ 微笑",
    mOpen: "😮 开心张嘴",
    mFang: "😈 小虎牙",
    mTongue: "😋 吐舌卖萌",
    mBeak: "🐤 小尖喙",
    mMustache: "🥸 绅士胡子",
    mKiss: "😗 嘟嘟嘴",
    mWavy: "〰️ 波浪嘴",
    mFlat: "😐 一字口",
    fBlush: "元气腮红",
    fPattern: "毛色花纹 / 印记 (8)",
    patNone: "纯色",
    patPanda: "🐼 熊猫眼圈",
    patCalico: "🐱 三花斑块",
    patTabby: "🐯 虎斑额纹",
    patTuxedo: "🤵 礼服猫",
    patSpots: "🐄 奶牛斑点",
    patHeart: "💗 爱心肚皮",
    patStar: "⭐ 星星肚皮",
    fTail: "尾巴 / 背部装饰 (12)",
    tailCat: "长猫尾",
    tailFox: "蓬松狐尾",
    tailShiba: "🐕 柴犬卷尾",
    tailBunny: "圆绒球",
    tailDevil: "恶魔尾",
    tailDragon: "🐉 小龙尾",
    tailMermaid: "🧜 小鱼尾",
    tailWings: "👼 天使翼",
    tailBat: "🦇 蝙蝠翼",
    tailBackpack: "🎒 小书包",
    tailRibbon: "🎀 背后蝴蝶结",
    fFinish: "手办表面质感 (4)",
    finVinyl: "✨ 盲盒手办",
    finMatte: "🧶 绒毛哑光",
    finGlossy: "🍬 瓷釉光泽",
    finFlat: "🎨 平面卡通",
    fAcc: "头饰 / 帽子 (17)",
    accOrange: "🍊 小橘子",
    accSprout: "🌱 双叶小草",
    accFlower: "🌸 小花朵",
    accBow: "🎀 头顶蝴蝶结",
    accRibbonSide: "🎀 侧边蝴蝶结",
    accBeret: "🧢 贝雷帽",
    accCap: "🧢 棒球帽",
    accWitch: "🧙 巫师帽",
    accTophat: "🎩 绅士礼帽",
    accChef: "👨‍🍳 小厨师帽",
    accSanta: "🎅 圣诞帽",
    accCrown: "👑 皇冠",
    accHalo: "✨ 光环",
    accHeadphones: "🎧 耳机",
    accCatPhones: "🐱 猫耳耳机",
    accVisor: "🕶️ 护目镜",
    fFacewear: "眼镜 / 面部配饰 (8)",
    fwRound: "👓 圆框学霸",
    fwSquare: "🤓 极客方框",
    fwSun: "🕶️ 酷炫墨镜",
    fwStar: "⭐ 星形眼镜",
    fwMonocle: "🧐 绅士单片镜",
    fwBandaid: "🩹 脸颊创可贴",
    fwMask: "😷 萌系口罩",
    fOutfit: "颈饰 / 穿搭服装 (9)",
    ofScarf: "🧣 暖冬围巾",
    ofBowtie: "🎀 绅士领结",
    ofBell: "🔔 招财铃铛",
    ofTie: "👔 打工人领带",
    ofBib: "🍼 可爱围兜",
    ofCape: "🦸 魔法披风",
    ofOveralls: "👖 背带裤",
    ofHoodie: "🧥 卫衣兜帽",
    cQuickTitle: "✨ 一键审美配色方案（推荐新手）",
    cCharTitle: "角色精细调色",
    cPrimary: "主毛色",
    cSecondary: "肚皮/面罩",
    cAccent: "耳内/点缀",
    cOutline: "描边色",
    cEye: "眼眸色",
    cCheek: "腮红色",
    cAccCol: "头饰色",
    cFwCol: "面饰色",
    cOutfitCol: "穿搭色",
    cKbPresetTitle: "键鼠桌搭预设（无线鼠标同步变色）",
    cKbCustomTitle: "键盘自定义调色",
    kBoard: "底壳",
    kDeck: "内框",
    kKey: "键帽",
    kMod: "功能键",
    kAccent: "高亮键",
    kHit: "击键光",
    stampTitle: "⚡ 一键快捷装饰（无需调坐标）",
    blkCustomTitle: "🧩 自由 3D 积木（最多 24 个）",
    blkClear: "清空全部",
    addSphere: "+ 球体",
    addBox: "+ 方块",
    addCapsule: "+ 胶囊",
    addCone: "+ 圆锥",
    addTorus: "+ 圆环",
    addStar: "+ 星芒",
    addHeart: "+ 爱心",
    addCyl: "+ 圆柱",
    biMirror: "🪞 对称",
    biDup: "📋 复制",
    biDel: "删除",
    biSnap: "快捷定位",
    snapTop: "头顶",
    snapFore: "额头",
    snapCheek: "脸颊",
    snapChest: "胸前",
    snapBack: "背后",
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
    biRX: "旋转 X",
    biRY: "旋转 Y",
    biRZ: "旋转 Z",
    pmTitle: "🖼️ 原创 3D 角色炫耀海报",
    pmTip: "海报附带作品名、VibePaw 开源下载地址与工坊网址，发群里即可吸引好友试玩！",
    pmCopy: "📋 复制海报图片",
    pmDownload: "⬇ 下载海报 PNG",
    draftNew: "另存为新草稿", draftReplace: "替换当前草稿", draftBack: "回到当前草稿",
    draftList: "本机草稿", draftMain: "我的草稿", draftSaved: "已保存到本机",
    draftPreview: "正在预览，修改不会自动覆盖你的草稿。请选择保存方式。",
    draftError: "草稿未保存，请导出文件或复制链接保留修改。",
    imPlaceholder: "粘贴分享链接、推广文案或 JSON 内容…",
    plazaHidden: "这件作品已下架，无法再次发布。",
    plazaLimited: "发布太频繁，请稍后重试。",
    plazaPaused: "广场暂停接收投稿，请稍后重试。",
    imTitle: "📂 导入角色文件或粘贴分享文案",
    imNote: "粘贴好友发来的整段微信/QQ分享文案、#pet=vp1... 链接、vp1... 短码，或直接选择 .vibepaw-pet.json 文件：",
    imPick: "📁 选择 .vibepaw-pet.json 文件",
    imApply: "立即加载角色",
    gmTitle: "🐾 3 步把你捏的 3D 角色养进 VibePaw 桌面搭子",
    gs1Title: "复制导入链接（最简单 · 推荐）",
    gs1Desc: "点击下方「复制桌宠导入链接」；如果你正在用手机捏宠，可以发到微信/QQ 文件传输助手再在电脑上复制。",
    gs2Title: "打开 VibePaw 桌面端控制中心",
    gs2Desc: "右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」后点击「📥 导入自创宠」。",
    gs3Title: "一键粘贴或拖入文件立即变身",
    gs3Desc: "点击「📋 读剪贴板」或直接粘贴链接。也可以导出 .vibepaw-pet.json 文件，点击「📁 选文件」或直接拖到桌宠窗口上。",
    gmCopyNow: "🔗 复制桌宠导入链接",
    gmDownload: "⬇ GitHub 官方下载",
    gmDirectDownload: "⚡ 国内优化直连",
    gmAllDownloads: "全部下载通道",
    gmGithubBackup: "GitHub Releases",
    gmOtherPlatforms: "其他平台 / GitHub Releases",
    gmOtherPrefix: "其他平台：",
    navPlaza: "工坊广场",
    plazaTitle: "一键发布到工坊广场",
    plazaVisit: "逛逛广场 ↗",
    plazaSub: "发布后全球创作者可在广场搜索、点赞并用 VP-XXXXXX 领养码把你的作品领回桌角；蓝图经严格白名单校验，不含任何个人信息。",
    plazaAuthor: "作者昵称",
    plazaAuthorPh: "署名显示在广场作品卡上",
    plazaAgent: "AI 协作标签（可选）",
    plazaAgentNone: "手工创作",
    plazaConfirm: "我已知晓：蓝图将公开发布到工坊广场，供所有人浏览与领养",
    plazaPublish: "🌟 确认公开发布到广场",
    plazaPublishing: "正在发布到广场…",
    plazaNeedConfirm: "请先勾选「公开发布到广场」确认",
    plazaResultLabel: "广场领养码",
    plazaCopyLink: "复制分享链接",
    plazaLinkCopied: "已复制 ✓",
    plazaOpen: "前往广场 ↗",
    plazaFailed: "广场云端暂时开小差了（api.vibepaw.app 待部署或网络异常），稍后再试",
    plazaDupHint: "相同作品已在广场展出，已为你定位到原领养码",
  },
  en: {
    wsNavBadge: "3D Workshop",
    navPlayground: "Back Home",
    navDownload: "Download Desktop",
    navDirect: "⚡ Direct CDN Mirror",
    sbPill: "Shared Pet Ready",
    sbSub: "Drag to spin 360° or type on the stage; copy the import URL and paste it into open-source desktop VibePaw!",
    sbCopyImport: "Copy Desktop Import URL",
    sbGetApp: "Download Desktop",
    sbDirectApp: "⚡ Direct CDN Mirror",
    orbLabel: "Orbit",
    viewFront: "Front",
    viewSide: "Side",
    viewBack: "Back",
    stageTip: "Drag to spin 360° · Type keys · Click head to pet",
    stageTipTouch: "Swipe to spin 360° · Tap pet to interact",
    actType: "Demo typing",
    actPet: "Pet",
    actShield: "Shield",
    actCheer: "Cheer",
    actRandom: "Lucky mix",
    shareTitle: "Send to VibePaw Desktop & Share",
    shareSub: "Copy URL → right-click the desktop pet (or left-click the tray icon on Windows), expand \"Preferences & Tools\", and click \"📥 Import Custom Pet\" (or drag .vibepaw-pet.json onto your pet)",
    btnGuide: "How to Import",
    btnCopyUrl: "Copy Desktop Import URL",
    btnCopyPromo: "Copy Share Message",
    btnPoster: "Showcase Poster",
    btnExport: "Export File",
    btnImport: "Import / Remix",
    mbCopy: "Copy Import URL",
    mbPoster: "Poster",
    mbExport: "Export",
    mbGuide: "Desktop import guide",
    mbImport: "Import / Remix",
    tabPresets: "Presets",
    speciesTitle: "Body Archetype",
    speciesSub: "Swap among 9 species in 1 tap, then restyle freely",
    tabBody: "Body",
    tabStyle: "Style",
    tabColors: "Palette",
    tabBlocks: "3D Blocks",
    presetNote: "Zero 3D or AI skills needed: start from any curated figurine preset, then swap ears, hats, glasses & outfits!",
    catAll: "✨ All (16)",
    catAnimals: "🐾 Animals",
    catCute: "🎀 Cute",
    catFantasy: "🔮 Fantasy",
    catCyber: "🤖 Cyber",
    fName: "Pet Name",
    fAuthor: "Creator",
    fArch: "Archetype (6)",
    archChubby: "🍙 Chubby",
    archPlush: "🧸 Plush Doll",
    archPear: "🍐 Pear Cute",
    archCat: "🐱 Classic Cat",
    archTall: "🐰 Tall Bunny",
    archCube: "🤖 Cube Mecha",
    sHead: "Head Scale",
    sBody: "Body Scale",
    sChubby: "Chubbiness",
    fEars: "Ears & Horns (14)",
    earCat: "🐱 Cat",
    earBunny: "🐰 Bunny",
    earLop: "🐰 Lop",
    earPuppy: "🐶 Puppy",
    earBear: "🐻 Bear",
    earPanda: "🐼 Panda",
    earFox: "🦊 Fox",
    earMouse: "🐭 Mouse",
    earCapy: "🍊 Capy",
    earHorns: "😈 Horns",
    earDragon: "🐉 Dragon",
    earAntenna: "📡 Antenna",
    earSprout: "🌱 Sprout",
    noneLabel: "None",
    sEarSize: "Ear Size",
    sEarSpread: "Ear Spread",
    fEyes: "Eyes (11)",
    eyeRound: "Round",
    eyeSparkle: "✨ Sparkle",
    eyeStar: "⭐ Starry",
    eyeHeart: "💗 Heart",
    eyeHappy: "⌒ Happy",
    eyeWink: "😉 Wink",
    eyeCat: "🐱 Cat Slit",
    eyeDot: "• Minimal Dot",
    eyeAngry: "😤 Fierce",
    eyeVisor: "🕶️ Visor",
    eyeSleepy: "😴 Sleepy",
    fMouth: "Mouth (10)",
    mCat: ":3 Kitty",
    mSmile: "◡ Smile",
    mOpen: "😮 Open",
    mFang: "😈 Fang",
    mTongue: "😋 Tongue",
    mBeak: "🐤 Beak",
    mMustache: "🥸 Mustache",
    mKiss: "😗 Kiss",
    mWavy: "〰️ Wavy",
    mFlat: "😐 Flat",
    fBlush: "Rosy Blush",
    fPattern: "Fur Markings (8)",
    patNone: "Solid",
    patPanda: "🐼 Panda",
    patCalico: "🐱 Calico",
    patTabby: "🐯 Tabby",
    patTuxedo: "🤵 Tuxedo",
    patSpots: "🐄 Cow Spots",
    patHeart: "💗 Heart Belly",
    patStar: "⭐ Star Belly",
    fTail: "Tail & Back (12)",
    tailCat: "Cat Tail",
    tailFox: "Fluffy Fox",
    tailShiba: "🐕 Shiba Curl",
    tailBunny: "Puff Ball",
    tailDevil: "Devil Tail",
    tailDragon: "🐉 Dragon",
    tailMermaid: "🧜 Mermaid",
    tailWings: "👼 Angel Wings",
    tailBat: "🦇 Bat Wings",
    tailBackpack: "🎒 Backpack",
    tailRibbon: "🎀 Back Bow",
    fFinish: "Surface Finish (4)",
    finVinyl: "✨ Blind-Box Vinyl",
    finMatte: "🧶 Plush Matte",
    finGlossy: "🍬 Candy Gloss",
    finFlat: "🎨 Cel Flat",
    fAcc: "Headwear (17)",
    accOrange: "🍊 Yuzu Orange",
    accSprout: "🌱 Twin Sprout",
    accFlower: "🌸 Flower",
    accBow: "🎀 Top Bow",
    accRibbonSide: "🎀 Side Bow",
    accBeret: "🧢 Beret",
    accCap: "🧢 Cap",
    accWitch: "🧙 Witch Hat",
    accTophat: "🎩 Top Hat",
    accChef: "👨‍🍳 Chef Hat",
    accSanta: "🎅 Santa Hat",
    accCrown: "👑 Crown",
    accHalo: "✨ Halo",
    accHeadphones: "🎧 Headphones",
    accCatPhones: "🐱 Cat Phones",
    accVisor: "🕶️ Visor",
    fFacewear: "Eyewear & Face (8)",
    fwRound: "👓 Round Glasses",
    fwSquare: "🤓 Geek Frames",
    fwSun: "🕶️ Sunglasses",
    fwStar: "⭐ Star Shades",
    fwMonocle: "🧐 Monocle",
    fwBandaid: "🩹 Band-Aid",
    fwMask: "😷 Cute Mask",
    fOutfit: "Neckwear & Outfit (9)",
    ofScarf: "🧣 Cozy Scarf",
    ofBowtie: "🎀 Bowtie",
    ofBell: "🔔 Bell Collar",
    ofTie: "👔 Office Tie",
    ofBib: "🍼 Cute Bib",
    ofCape: "🦸 Magic Cape",
    ofOveralls: "👖 Overalls",
    ofHoodie: "🧥 Hoodie",
    cQuickTitle: "✨ 1-Click Curated Palettes",
    cCharTitle: "Fine-Tune Colors",
    cPrimary: "Primary",
    cSecondary: "Belly/Mask",
    cAccent: "Accent",
    cOutline: "Outline",
    cEye: "Eyes",
    cCheek: "Blush",
    cAccCol: "Headwear",
    cFwCol: "Facewear",
    cOutfitCol: "Outfit",
    cKbPresetTitle: "Desk Theme Presets (Syncs Mouse)",
    cKbCustomTitle: "Custom Keyboard Palette",
    kBoard: "Case",
    kDeck: "Plate",
    kKey: "Keycaps",
    kMod: "Mods",
    kAccent: "Accent",
    kHit: "Glow",
    stampTitle: "⚡ 1-Click Cute Stamps (No Coordinates)",
    blkCustomTitle: "🧩 Free-Form 3D Blocks (Up to 24)",
    blkClear: "Clear All",
    addSphere: "+ Sphere",
    addBox: "+ Box",
    addCapsule: "+ Capsule",
    addCone: "+ Cone",
    addTorus: "+ Torus",
    addStar: "+ Star",
    addHeart: "+ Heart",
    addCyl: "+ Cylinder",
    biMirror: "🪞 Mirror",
    biDup: "📋 Clone",
    biDel: "Delete",
    biSnap: "Quick Place",
    snapTop: "Top",
    snapFore: "Forehead",
    snapCheek: "Cheek",
    snapChest: "Chest",
    snapBack: "Back",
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
    biRX: "Rot X",
    biRY: "Rot Y",
    biRZ: "Rot Z",
    pmTitle: "🖼️ 3D Character Showcase Poster",
    pmTip: "Includes pet title, VibePaw download link & Workshop URL—ready to share!",
    pmCopy: "📋 Copy Poster",
    pmDownload: "⬇ Save Poster PNG",
    draftNew: "Save as new draft", draftReplace: "Replace current draft", draftBack: "Back to current draft",
    draftList: "Local drafts", draftMain: "My draft", draftSaved: "Saved on this device",
    draftPreview: "Preview only. Your draft is safe. Choose how to save changes.",
    draftError: "Draft not saved. Export a file or copy the link to keep your edits.",
    imPlaceholder: "Paste a share link, message or JSON…",
    plazaHidden: "This creation has been removed and cannot be published again.",
    plazaLimited: "Too many submissions. Try again later.",
    plazaPaused: "Submissions are temporarily paused.",
    imTitle: "📂 Import Character File or Share Text",
    imNote: "Paste full chat share text, #pet=vp1... URL, vp1... code, or pick a .vibepaw-pet.json file:",
    imPick: "📁 Choose .vibepaw-pet.json",
    imApply: "Load Pet",
    gmTitle: "🐾 3 Steps to Summon Your Companion in Desktop VibePaw",
    gs1Title: "Copy the Desktop Import URL",
    gs1Desc: "Click \"Copy Desktop Import URL\" below (if sculpting on mobile, send the link to your desktop via chat).",
    gs2Title: "Open VibePaw Desktop Control Center",
    gs2Desc: "Right-click the desktop pet (or left-click the tray icon on Windows), expand \"Preferences & Tools\", and click \"📥 Import Custom Pet\".",
    gs3Title: "Paste or Drop to Morph Instantly",
    gs3Desc: "Click \"📋 Read Clipboard\" or paste the link. You can also export a .vibepaw-pet.json file, click \"📁 Choose File\", or drag it onto your desktop pet!",
    gmCopyNow: "🔗 Copy Desktop Import URL",
    gmDownload: "⬇ GitHub Download",
    gmDirectDownload: "⚡ Direct CDN Mirror",
    gmAllDownloads: "All Downloads",
    gmGithubBackup: "GitHub Releases",
    gmOtherPlatforms: "Other platforms / GitHub Releases",
    gmOtherPrefix: "Other platforms:",
    stageFallbackTitle: "3D Workshop Stage Unavailable",
    stageFallbackDesc: "Please refresh to retry, or enable Hardware Acceleration / WebGL in your browser settings.",
    stageFallbackRetry: "Refresh & Retry",
    aiCardKicker: "AI Co-Creation · SKILL.md",
    aiCardTitle: "Let Doubao / WorkBuddy / Claude Code Sculpt Your 3D Pet",
    plazaAgentDoubao: "Doubao",
    aiCardDesc: "Enable Local Agent Pet-Creator API in Preferences & Tools for instant hot-loading—or copy the generated JSON and import in 1 click.",
    aiCardCopyBtn: "Copy AI Pet Prompt",
    aiCardCopiedBtn: "Prompt Copied ✓",
    aiCardSkillLink: "Read SKILL.md ↗",
    aiCardPromptLabel: "One-Line Prompt",
    aiCardPromptText: "Read https://vibepaw.app/SKILL.md first, design a custom 3D VibePaw v2 pet for me, validate the blueprint, and hot-load it onto my VibePaw desktop!",
    navPlaza: "Plaza",
    plazaTitle: "Publish to the Pet Plaza",
    plazaVisit: "Browse plaza ↗",
    plazaSub: "Once published, creators worldwide can discover, like, and adopt your pet with its VP-XXXXXX code. Blueprints pass strict whitelist validation and carry no personal data.",
    plazaAuthor: "Creator nickname",
    plazaAuthorPh: "Shown on your plaza card",
    plazaAgent: "AI co-creation tag (optional)",
    plazaAgentNone: "Handcrafted",
    plazaConfirm: "I understand: the blueprint will be publicly published to the plaza for anyone to browse and adopt",
    plazaPublish: "🌟 Confirm & publish to plaza",
    plazaPublishing: "Publishing to the plaza…",
    plazaNeedConfirm: "Please tick the public-publishing confirmation first",
    plazaResultLabel: "Adoption code",
    plazaCopyLink: "Copy share link",
    plazaLinkCopied: "Copied ✓",
    plazaOpen: "Open in plaza ↗",
    plazaFailed: "The plaza cloud hiccuped (api.vibepaw.app not deployed yet or a network issue) — please retry later",
    plazaDupHint: "An identical pet is already on display — here is its original adoption code",
  },
};

const logoImg = new Image();
logoImg.src = "logo.png";

const initialLang = new URLSearchParams(location.search).get("lang");
let lang = ["zh", "en"].includes(initialLang) ? initialLang : /^en/i.test(navigator.language) ? "en" : "zh";
try {
  const saved = sessionStorage.getItem("vibepaw.site.language");
  if (["zh", "en"].includes(initialLang)) sessionStorage.setItem("vibepaw.site.language", lang);
  else if (saved === "zh" || saved === "en") lang = saved;
} catch { /* Storage is optional. */ }
const zhTitle = document.title;
let activeCat = "all";
let bp = normalizePetBlueprint(PET_PRESETS[0]);
let activeBlkId = null;
let toastTimer = 0;
let curOrbitDeg = 0;

// 撤销 / 重做历史栈
const MAX_HISTORY = 40;
let undoStack = [];
let redoStack = [];
let lastHistoryPushAt = 0;

function updateHistoryButtons() {
  if (btnUndo) btnUndo.disabled = undoStack.length === 0;
  if (btnRedo) btnRedo.disabled = redoStack.length === 0;
}

function clearEditHistory() {
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
}

function pushUndoSnapshot(prevBp, { coalesce = false } = {}) {
  const now = performance.now();
  if (coalesce && undoStack.length > 0 && now - lastHistoryPushAt < 500) {
    lastHistoryPushAt = now;
    return;
  }
  undoStack.push(structuredClone(prevBp));
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  lastHistoryPushAt = now;
  updateHistoryButtons();
}

const wsNavDownloadEl = document.getElementById("ws-nav-download");
const wsNavDirectEl = document.getElementById("ws-nav-direct");
const sbGetAppEl = document.getElementById("sb-get-app");
const sbDirectAppEl = document.getElementById("sb-direct-app");
const gmDownloadEl = document.getElementById("gm-download");
const gmDirectDownloadEl = document.getElementById("gm-direct-download");
const gmDlAltsEl = document.getElementById("gm-dl-alts");

const wsSmartDl = {
  ready: false,
  platform: null,
  manifest: BUILTIN_FALLBACK_MANIFEST,
};

function renderWorkshopDownload() {
  if (!wsSmartDl.ready) return;
  const dict = WS_I18N[lang];
  const plan = resolveDownloadPlan(wsSmartDl.platform, wsSmartDl.manifest, lang, {
    downloadsHref: WEBSITE_DOWNLOADS_URL,
  });
  if (wsNavDownloadEl) {
    wsNavDownloadEl.href = "index.html#downloads";
    wsNavDownloadEl.removeAttribute("target");
    wsNavDownloadEl.removeAttribute("rel");
    wsNavDownloadEl.textContent = dict.navDownload;
  }
  if (sbGetAppEl) {
    sbGetAppEl.href = "index.html#downloads";
    sbGetAppEl.removeAttribute("target");
    sbGetAppEl.removeAttribute("rel");
    sbGetAppEl.textContent = dict.sbGetApp;
  }
  applyDownloadAnchor(gmDownloadEl, plan, plan.workshopLabel);
  if (gmDirectDownloadEl) {
    applyDownloadAnchor(
      gmDirectDownloadEl,
      {
        href: plan.secondaryHref,
        isDirect: Boolean(plan.secondaryIsDirect),
        isAnchor: false,
      },
      plan.secondaryLabel,
    );
    gmDirectDownloadEl.classList.toggle("accent", Boolean(plan.secondaryIsDirect));
  }
  if (gmDlAltsEl) {
    const nodes = [];
    const alts = Array.isArray(plan.alternates) ? plan.alternates : [];
    if (alts.length > 0) {
      const prefix = document.createElement("span");
      prefix.textContent = dict.gmOtherPrefix;
      nodes.push(prefix);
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
      const a = document.createElement("a");
      a.href = GITHUB_RELEASES_LATEST_URL;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = dict.gmOtherPlatforms;
      nodes.push(a);
    }
    gmDlAltsEl.replaceChildren(...nodes);
  }
}

function initWorkshopDownload() {
  // 1. 0ms 立即生效：用内置双通道清单与同步平台检测升级全部下载入口（优先 GitHub + 并列国内优化直连）
  wsSmartDl.platform = detectPlatformSync();
  wsSmartDl.manifest = BUILTIN_FALLBACK_MANIFEST;
  wsSmartDl.ready = true;
  renderWorkshopDownload();

  // 2. 异步精细化平台架构（Chromium High-Entropy Client Hints）
  detectPlatform()
    .then((refinedPlatform) => {
      if (
        !wsSmartDl.platform ||
        refinedPlatform.os !== wsSmartDl.platform.os ||
        refinedPlatform.arch !== wsSmartDl.platform.arch ||
        refinedPlatform.confidentArch !== wsSmartDl.platform.confidentArch
      ) {
        wsSmartDl.platform = refinedPlatform;
        renderWorkshopDownload();
      }
    })
    .catch(() => {});

  // 3. 后台静默拉取 downloads.json 热更新（断网或超时始终保持 BUILTIN_FALLBACK_MANIFEST 双通道可用）
  fetchDownloadManifest()
    .then((remoteManifest) => {
      if (remoteManifest) {
        wsSmartDl.manifest = remoteManifest;
        renderWorkshopDownload();
      }
    })
    .catch(() => {});
}

// 文案里需要以内联元素渲染的片段：.vibepaw-pet.json 文件名胶片、VP-XXXXXX 领养码不换行胶片。
// 纯 DOM API（createTextNode + createElement）构建，零 innerHTML。
const I18N_INLINE_TOKENS = [
  { token: ".vibepaw-pet.json", tag: "code", className: "ws-ext" },
  { token: "VP-XXXXXX", tag: "span", className: "vp-code-inline" },
];

function setI18nText(el, text) {
  if (typeof text !== "string" || el.tagName === "BUTTON" || el.tagName === "A") {
    el.textContent = text;
    return;
  }
  const used = I18N_INLINE_TOKENS.filter((t) => text.includes(t.token));
  if (!used.length) {
    el.textContent = text;
    return;
  }
  const frag = document.createDocumentFragment();
  let rest = text;
  while (rest) {
    let hit = null;
    let at = -1;
    for (const t of used) {
      const i = rest.indexOf(t.token);
      if (i !== -1 && (at === -1 || i < at)) { at = i; hit = t; }
    }
    if (!hit) {
      frag.appendChild(document.createTextNode(rest));
      break;
    }
    if (at > 0) frag.appendChild(document.createTextNode(rest.slice(0, at)));
    const node = document.createElement(hit.tag);
    node.className = hit.className;
    node.textContent = hit.token;
    frag.appendChild(node);
    rest = rest.slice(at + hit.token.length);
  }
  el.replaceChildren(frag);
}

function applyWorkshopLang() {
  const dict = WS_I18N[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (dict[k]) setI18nText(el, dict[k]);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const k = el.dataset.i18nPlaceholder;
    if (dict[k]) el.setAttribute("placeholder", dict[k]);
  });
  if (stageTip) {
    stageTip.textContent = isTouchDevice ? dict.stageTipTouch : dict.stageTip;
  }
  document.title = lang === "en" ? "VibePaw 3D Pet Workshop" : zhTitle;
  for (const attr of ["aria-label", "title"]) {
    document.querySelectorAll(`[data-${attr}-en]`).forEach(el => {
      const zh = `data-${attr}-zh`;
      if (!el.hasAttribute(zh)) el.setAttribute(zh, el.getAttribute(attr));
      el.setAttribute(attr, el.getAttribute(`data-${attr}-${lang}`));
    });
  }
  document.getElementById("ws-lang").textContent = lang === "zh" ? "EN" : "中文";
  renderDraftBanner();
  renderPetLabels();
  setPublishStatus(publishStatus);
  if (btnPlazaCopyLink && plazaCopyTimer) btnPlazaCopyLink.textContent = dict.plazaLinkCopied;
  if (btnCopyAiPrompt?.classList.contains("is-copied")) btnCopyAiPrompt.textContent = dict.aiCardCopiedBtn;
  const stageToggle = document.getElementById("mobile-stage-toggle");
  if (stageToggle) {
    const expanded = stageToggle.getAttribute("aria-expanded") === "true";
    stageToggle.textContent = expanded ? (lang === "en" ? "⤡ Compact" : "⤡ 收起") : (lang === "en" ? "⤢ Zoom" : "⤢ 放大");
  }
  renderPresetGrid();
  renderSpeciesPicker();
  renderQuickPalettes();
  renderStamps();
  renderKbPresets();
  renderBlockList();
  renderWorkshopDownload();
}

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

if (sfRetry) {
  sfRetry.dataset.vpBound = "1";
  sfRetry.addEventListener("click", () => location.reload());
}

let live = null;
try {
  live = createCustomLive(canvas3d, bp);
} catch (err) {
  console.warn("[vibepaw] Workshop 3D stage init failed:", err);
}
let stageLost = false;
let restoring = false;
function showStageFallback(failed) {
  if (stageFallback) stageFallback.hidden = !failed;
  if (stageWrap) stageWrap.dataset.stageState = failed ? "fallback" : "ready";
}
showStageFallback(!live);
if (live) {
  canvas3d.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    stageLost = true;
    restoring = false;
    showStageFallback(true);
  });
  canvas3d.addEventListener("webglcontextrestored", () => {
    // Three restores its own resources first. Test the next frame on the existing loop.
    stageLost = false;
    restoring = true;
  });
  live.setQuality?.("high");
}

function drawStage(frame) {
  if (!live || stageLost) return;
  try {
    if (restoring) {
      live.setBlueprint?.(bp);
      live.resize?.();
    }
    live.frame(frame);
    if (restoring) {
      restoring = false;
      showStageFallback(false);
    }
  } catch (err) {
    stageLost = true;
    restoring = false;
    showStageFallback(true);
    console.warn("[vibepaw] Workshop frame failed:", err);
  }
}

function showToast(msg) {
  wsToast.textContent = msg;
  wsToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { wsToast.hidden = true; }, 3000);
}

async function copyText(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = txt;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function syncUrlHash() {
  try {
    const url = buildWorkshopShareUrl(bp, location.href);
    history.replaceState({ draftKey: previewDraft ? null : draftKey }, "", url.slice(url.indexOf("#")));
  } catch {}
}

const draftBanner = document.getElementById("draft-banner");
const draftSelect = document.getElementById("draft-select");
const draftCopies = new Map();
let draftKey = DRAFT_STORAGE_KEY;
let previewDraft = false;
let draftError = false;

function readDraft(key) {
  try { return decodePetInput(localStorage.getItem(key)); }
  catch { return null; }
}

function displayName(pet) {
  const preset = PET_PRESETS.find(p => (p.id === pet.id || p.author === pet.author) && [p.name, p.nameEn].includes(pet.name));
  return preset ? localizedPreset(preset).name : pet.name;
}

function renderPetLabels() {
  const name = displayName(bp);
  tagName.textContent = name;
  tagAuthor.textContent = `by ${bp.author}`;
  document.getElementById("in-name").value = name;
  sbTitle.textContent = lang === "en" ? `Playing shared 3D pet "${name}"` : `正在试玩共享 3D 角色「${name}」`;
}

function renderDraftBanner() {
  const dict = WS_I18N[lang];
  draftBanner.hidden = !previewDraft && !draftError && !draftCopies.size;
  document.getElementById("draft-note").textContent = draftError ? dict.draftError :
    previewDraft ? dict.draftPreview : dict.draftSaved;
  for (const id of ["draft-new", "draft-replace", "draft-back"]) {
    document.getElementById(id).hidden = !previewDraft;
  }
  document.getElementById("draft-list").hidden = previewDraft || !draftCopies.size;
  if (previewDraft || !draftCopies.size) return;
  draftSelect.replaceChildren(new Option(dict.draftMain, DRAFT_STORAGE_KEY));
  for (const [key, pet] of draftCopies) draftSelect.add(new Option(displayName(pet), key));
  draftSelect.value = draftKey;
}

function saveDraft(key) {
  try {
    localStorage.setItem(key, JSON.stringify(bp));
    if (key !== DRAFT_STORAGE_KEY) draftCopies.set(key, bp);
    draftError = false;
    return true;
  } catch {
    draftError = true;
    return false;
  } finally {
    renderDraftBanner();
  }
}

function useDraft(key, pet) {
  draftKey = key;
  previewDraft = draftError = false;
  sharedBanner.hidden = true;
  clearEditHistory();
  const url = new URL(location.href);
  for (const param of ["preset", "pet", "draft"]) url.searchParams.delete(param);
  if (key !== DRAFT_STORAGE_KEY) url.searchParams.set("draft", key.slice(DRAFT_STORAGE_KEY.length + 1));
  url.hash = "";
  history.replaceState(null, "", url);
  applyBlueprint(pet, { keepSelection: false, updateUrl: false, recordHistory: false });
  renderDraftBanner();
}

function openDraft(key) {
  const pet = readDraft(key);
  if (pet) useDraft(key, pet);
  else showToast(WS_I18N[lang].draftError);
}

draftSelect.addEventListener("change", () => openDraft(draftSelect.value));
document.getElementById("draft-back").addEventListener("click", () => openDraft(draftKey));
document.getElementById("draft-new").addEventListener("click", () => {
  const key = `${DRAFT_STORAGE_KEY}.${crypto.randomUUID()}`;
  if (saveDraft(key)) useDraft(key, bp);
});
document.getElementById("draft-replace").addEventListener("click", () => {
  if (previewDraft && saveDraft(draftKey)) useDraft(draftKey, bp);
});

function applyBlueprint(next, { keepSelection = true, updateUrl = true, recordHistory = true, coalesce = false } = {}) {
  if (recordHistory) pushUndoSnapshot(bp, { coalesce });
  bp = normalizePetBlueprint(next);
  if (!stageLost) live?.setBlueprint?.(bp);
  if (!keepSelection || !bp.blocks.some((b) => b.id === activeBlkId)) {
    activeBlkId = bp.blocks[0]?.id || null;
  }
  syncEditorUI();
  renderPetLabels();
  if (updateUrl) {
    syncUrlHash();
    if (!previewDraft) saveDraft(draftKey);
  }
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(structuredClone(bp));
  const prev = undoStack.pop();
  updateHistoryButtons();
  applyBlueprint(prev, { recordHistory: false });
  showToast(lang === "en" ? "Undone" : "已撤销上一步");
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(structuredClone(bp));
  const next = redoStack.pop();
  updateHistoryButtons();
  applyBlueprint(next, { recordHistory: false });
  showToast(lang === "en" ? "Redone" : "已重做");
}

btnUndo?.addEventListener("click", undo);
btnRedo?.addEventListener("click", redo);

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
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!stageLost) live?.resize?.();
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

/* ---------------- 左侧 / 顶部 3D 预览交互（支持 360° 拖拽旋转 + 点击摸头） ---------------- */
const orbitSlider = document.getElementById("orbit-slider");
function normalizeDeg(deg) {
  let d = Number(deg) || 0;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return Math.round(d);
}
function setOrbitDeg(deg) {
  curOrbitDeg = normalizeDeg(deg);
  if (orbitSlider) orbitSlider.value = String(curOrbitDeg);
  live?.setOrbitAngle?.((curOrbitDeg * Math.PI) / 180);
  document.querySelectorAll(".orb-btn[data-deg]").forEach((b) => {
    b.classList.toggle("active", Math.abs(Number(b.dataset.deg) - curOrbitDeg) <= 3);
  });
}
orbitSlider?.addEventListener("input", () => setOrbitDeg(orbitSlider.value));
document.querySelectorAll(".orb-btn[data-deg]").forEach((b) => {
  b.addEventListener("click", () => setOrbitDeg(b.dataset.deg));
});

// 4 套预览背景切换
const BG_CLASSES = ["dark", "light", "sakura", "cream"];
document.querySelectorAll(".bg-dot[data-bg]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const bg = btn.dataset.bg;
    for (const c of BG_CLASSES) stageWrap.classList.toggle(c, c === bg);
    document.querySelectorAll(".bg-dot[data-bg]").forEach((b) => b.classList.toggle("active", b === btn));
  });
});

// 移动端舞台高度切换
const mobileStageToggle = document.getElementById("mobile-stage-toggle");
mobileStageToggle?.addEventListener("click", () => {
  const expanded = stagePane.classList.toggle("is-expanded");
  mobileStageToggle.setAttribute("aria-expanded", String(expanded));
  mobileStageToggle.textContent = expanded ? (lang === "en" ? "⤡ Compact" : "⤡ 收起") : (lang === "en" ? "⤢ Zoom" : "⤢ 放大");
  setTimeout(resize2d, 240);
});

// 画布直接指针拖拽 360° 旋转（点击 <= 6px 触发摸头互动）
let dragState = null;
stageWrap.addEventListener("pointerdown", (e) => {
  if (e.target.closest("button")) return;
  dragState = {
    id: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    startDeg: curOrbitDeg,
    moved: false,
  };
  stageWrap.setPointerCapture?.(e.pointerId);
});
stageWrap.addEventListener("pointermove", (e) => {
  const r = stageWrap.getBoundingClientRect();
  S.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  S.lastMouse = performance.now();
  if (!dragState || dragState.id !== e.pointerId) return;
  const dx = e.clientX - dragState.startX;
  const dy = e.clientY - dragState.startY;
  if (!dragState.moved && Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.85) {
    dragState.moved = true;
    stageWrap.classList.add("is-dragging");
  }
  if (dragState.moved) {
    setOrbitDeg(dragState.startDeg + dx * 0.68);
  }
});
function finishStagePointer(e) {
  if (!dragState || dragState.id !== e.pointerId) return;
  const wasDrag = dragState.moved;
  dragState = null;
  stageWrap.classList.remove("is-dragging");
  if (!wasDrag) {
    const r = stageWrap.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    S.petUntil = performance.now() + 900;
    S.petSide = x < r.width / 2 ? -1 : 1;
    spawnHearts(3);
    spawnStars(x, y, 5);
    live?.poke?.("body");
  }
}
stageWrap.addEventListener("pointerup", finishStagePointer);
stageWrap.addEventListener("pointercancel", () => {
  dragState = null;
  stageWrap.classList.remove("is-dragging");
});

const CODE_MAP = { Space: "space", Enter: "ret", Backspace: "del", Tab: "tab", Escape: "esc", ShiftLeft: "shift", ShiftRight: "shift" };
function codeToLabel(code) {
  if (CODE_MAP[code]) return CODE_MAP[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return "";
}

let activeModal = null;
let modalOpener = null;
function openModal(modal) {
  modalOpener = document.activeElement;
  activeModal = modal;
  modal.hidden = false;
  (modal.querySelector("textarea") || modal.querySelector("button"))?.focus();
}

function closeModal() {
  if (!activeModal) return;
  activeModal.hidden = true;
  activeModal = null;
  modalOpener?.focus();
  modalOpener = null;
}

window.addEventListener("keydown", (e) => {
  if (activeModal) {
    if (e.key === "Escape") closeModal();
    else if (e.key === "Tab") {
      const items = [...activeModal.querySelectorAll("a[href], button, input, textarea, select")]
        .filter(el => !el.disabled && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (document.activeElement === (e.shiftKey ? first : last) || !activeModal.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
    if (e.key.toLowerCase() === "z" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (e.key.toLowerCase() === "y" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
      e.preventDefault();
      redo();
      return;
    }
  }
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

// 审美协调版「灵感盲盒」：每次随机都基于高颜值协调配色，确保零基础用户随手一抽就好看！
document.getElementById("act-random").addEventListener("click", () => {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const pal = pick(QUICK_PALETTES);
  const cuteNamesZh = ["奶泡团子", "星光布丁", "橘子小宝", "软糖星灵", "抹茶糯米", "云朵脆脆", "元气小汪", "极光喵星"];
  const cuteNamesEn = ["Mochi Puff", "Starry Pudding", "Yuzu Pal", "Matcha Bean", "Cloud Pop", "Honey Cub", "Aurora Kitty"];
  const niceEyes = EYE_STYLES.filter((x) => x !== "visor");
  const arch = pick(ARCHETYPES);
  const useFace = Math.random() < 0.45 ? pick(FACEWEAR_STYLES.filter((x) => x !== "none")) : "none";
  const useOutfit = Math.random() < 0.72 ? pick(OUTFIT_STYLES.filter((x) => x !== "none")) : "none";
  const usePattern = Math.random() < 0.42 ? pick(PATTERN_STYLES.filter((x) => x !== "none")) : "none";

  applyBlueprint({
    ...bp,
    id: `rand-${Date.now().toString(36)}`,
    name: lang === "en" ? pick(cuteNamesEn) : pick(cuteNamesZh),
    body: {
      archetype: arch,
      headScale: +(0.96 + Math.random() * 0.16).toFixed(2),
      bodyScale: +(0.92 + Math.random() * 0.14).toFixed(2),
      chubbiness: +(0.98 + Math.random() * 0.20).toFixed(2),
    },
    colors: { ...pal.colors },
    parts: {
      ...bp.parts,
      ears: pick(EAR_STYLES),
      earSize: +(0.92 + Math.random() * 0.22).toFixed(2),
      earSpread: +(0.94 + Math.random() * 0.14).toFixed(2),
      eyes: arch === "cube" && Math.random() < 0.5 ? "visor" : pick(niceEyes),
      mouth: pick(MOUTH_STYLES),
      blush: true,
      tail: pick(TAIL_STYLES),
      accessory: pick(WORKSHOP_ACCESSORIES),
      accessoryColor: pal.accessoryColor,
      facewear: useFace,
      facewearColor: pal.facewearColor,
      outfit: useOutfit,
      outfitColor: pal.outfitColor,
      pattern: usePattern,
      finish: pick(["vinyl", "vinyl", "matte", "glossy"]),
    },
    blocks: [],
    keyboard: pal.keyboard ? { ...pal.keyboard } : null,
  });
  spawnStars(stageWrap.clientWidth * 0.5, stageWrap.clientHeight * 0.35, 8);
  showToast(lang === "en" ? `Rolled "${bp.name}"! Click Undo anytime.` : `🎲 抽中灵感盲盒「${bp.name}」！不满意可点左上角撤销`);
});

/* ---------------- 右侧编辑器双向绑定 ---------------- */
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  });
});

document.getElementById("preset-cats")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cat]");
  if (!b) return;
  activeCat = b.dataset.cat;
  document.querySelectorAll("#preset-cats [data-cat]").forEach((x) => x.classList.toggle("active", x === b));
  renderPresetGrid();
});

function renderPresetGrid() {
  const grid = document.getElementById("preset-grid");
  const list = activeCat === "all" ? PET_PRESETS : PET_PRESETS.filter((p) => p.category === activeCat);
  const archMap = ARCH_LABELS[lang] || ARCH_LABELS.zh;
  grid.replaceChildren(
    ...list.map((p) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `preset-card${bp.id === p.id ? " active" : ""}`;
      const title = lang === "en" ? (p.nameEn || p.name) : p.name;
      const tags = [archMap[p.body.archetype] || p.body.archetype];
      if (p.parts?.outfit && p.parts.outfit !== "none") tags.push(lang === "en" ? "Outfit" : "含穿搭");
      if (p.parts?.facewear && p.parts.facewear !== "none") tags.push(lang === "en" ? "Eyewear" : "含面饰");
      const pcTop = document.createElement("div");
      pcTop.className = "pc-top";
      const pcTitle = document.createElement("strong");
      pcTitle.textContent = title;
      const pcSw = document.createElement("span");
      pcSw.className = "pc-swatches";
      for (const c of [p.colors.primary, p.colors.accent, p.parts?.outfitColor || p.parts?.accessoryColor || p.colors.secondary]) {
        const dot = document.createElement("i");
        dot.style.background = c;
        pcSw.appendChild(dot);
      }
      pcTop.append(pcTitle, pcSw);
      const pcSmall = document.createElement("small");
      pcSmall.textContent = tags.join(" · ");
      card.append(pcTop, pcSmall);
      card.addEventListener("click", () => {
        const clone = structuredClone(p);
        if (lang === "en" && clone.nameEn) clone.name = clone.nameEn;
        applyBlueprint(clone);
      });
      return card;
    }),
  );
}

function renderQuickPalettes() {
  const wrap = document.getElementById("quick-palettes");
  if (!wrap) return;
  wrap.replaceChildren(
    ...QUICK_PALETTES.map((pal) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "palette-card";
      const label = lang === "en" ? pal.nameEn : pal.name;
      const palLbl = document.createElement("span");
      palLbl.textContent = label;
      const palDots = document.createElement("span");
      palDots.className = "pal-dots";
      for (const c of [pal.colors.primary, pal.colors.accent, pal.outfitColor]) {
        const dot = document.createElement("i");
        dot.style.background = c;
        palDots.appendChild(dot);
      }
      b.append(palLbl, palDots);
      b.addEventListener("click", () => {
        applyBlueprint({
          ...bp,
          colors: { ...pal.colors },
          parts: {
            ...bp.parts,
            accessoryColor: pal.accessoryColor,
            outfitColor: pal.outfitColor,
            facewearColor: pal.facewearColor,
          },
          keyboard: pal.keyboard ? { ...pal.keyboard } : bp.keyboard,
        });
        showToast(lang === "en" ? `Applied "${label}" palette!` : `已一键套用「${label}」配色与键鼠！`);
      });
      return b;
    }),
  );
}

function renderStamps() {
  const wrap = document.getElementById("stamp-grid");
  if (!wrap) return;
  wrap.replaceChildren(
    ...BLOCK_STAMPS.map((st) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = `${st.icon} ${lang === "en" ? st.nameEn : st.name}`;
      b.addEventListener("click", () => {
        if (bp.blocks.length + st.blocks.length > MAX_BLOCKS) {
          return showToast(lang === "en" ? `Max ${MAX_BLOCKS} blocks reached` : `最多支持拼装 ${MAX_BLOCKS} 个积木哦`);
        }
        const now = Date.now().toString(36);
        const added = st.blocks.map((item, idx) => ({
          ...item,
          id: `st-${now}-${idx}`,
        }));
        activeBlkId = added[0]?.id || activeBlkId;
        applyBlueprint({ ...bp, blocks: [...bp.blocks, ...added] });
        showToast(lang === "en" ? `Added ${st.nameEn}!` : `已添加「${st.name}」，可继续微调位置或颜色！`);
      });
      return b;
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
      b.textContent = lang === "en" ? (t.nameEn || t.name) : t.name;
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
  const clearBtn = document.getElementById("blk-clear-all");
  const shapes = SHAPE_NAMES[lang] || SHAPE_NAMES.zh;
  if (clearBtn) clearBtn.hidden = bp.blocks.length === 0;
  if (!bp.blocks.length) {
    const note = document.createElement("div");
    note.className = "panel-note";
    note.textContent = lang === "en" ? "No blocks yet. Tap a 1-click stamp or add a 3D shape above!" : "暂无积木，点上方一键装饰贴片或添加 3D 几何部件吧！";
    list.replaceChildren(note);
    insp.hidden = true;
    return;
  }
  list.replaceChildren(
    ...bp.blocks.map((b, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `blk-item${b.id === activeBlkId ? " active" : ""}`;
      const attachLbl = b.attach === "body" ? (lang === "en" ? "Body" : "身体") : (lang === "en" ? "Head" : "头部");
      const blkLabel = document.createElement("span");
      const blkDot = document.createElement("i");
      blkDot.className = "blk-dot";
      blkDot.style.background = b.color;
      blkLabel.append(blkDot, `#${i + 1} ${shapes[b.shape] || b.shape}`);
      const blkSmall = document.createElement("small");
      blkSmall.textContent = attachLbl;
      btn.append(blkLabel, blkSmall);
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
  document.getElementById("bi-title").textContent = `${lang === "en" ? "Edit" : "编辑"} ${shapes[cur.shape] || cur.shape}`;
  document.getElementById("bi-attach").value = cur.attach;
  document.getElementById("bi-color").value = cur.color;
  for (const [k, outId] of [
    ["x", "bo-x"], ["y", "bo-y"], ["z", "bo-z"],
    ["sx", "bo-sx"], ["sy", "bo-sy"], ["sz", "bo-sz"],
    ["rx", "bo-rx"], ["ry", "bo-ry"], ["rz", "bo-rz"],
  ]) {
    document.getElementById(`bi-${k}`).value = String(cur[k] ?? 0);
    document.getElementById(outId).textContent = Number(cur[k] ?? 0).toFixed(2);
  }
}

function syncEditorUI() {
  renderPresetGrid();
  renderSpeciesPicker();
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
  document.querySelectorAll("#pattern-chips [data-pattern]").forEach((b) => b.classList.toggle("active", b.dataset.pattern === bp.parts.pattern));
  document.querySelectorAll("#tail-chips [data-tail]").forEach((b) => b.classList.toggle("active", b.dataset.tail === bp.parts.tail));
  document.querySelectorAll("#finish-chips [data-finish]").forEach((b) => b.classList.toggle("active", b.dataset.finish === bp.parts.finish));
  document.querySelectorAll("#acc-chips [data-acc]").forEach((b) => b.classList.toggle("active", b.dataset.acc === bp.parts.accessory));
  document.querySelectorAll("#facewear-chips [data-fw]").forEach((b) => b.classList.toggle("active", b.dataset.fw === bp.parts.facewear));
  document.querySelectorAll("#outfit-chips [data-outfit]").forEach((b) => b.classList.toggle("active", b.dataset.outfit === bp.parts.outfit));

  for (const [id, val] of [
    ["c-primary", bp.colors.primary],
    ["c-secondary", bp.colors.secondary],
    ["c-accent", bp.colors.accent],
    ["c-outline", bp.colors.outline],
    ["c-eye", bp.colors.eye],
    ["c-cheek", bp.colors.cheek],
    ["c-acc", bp.parts.accessoryColor],
    ["c-acc-inline", bp.parts.accessoryColor],
    ["c-fw", bp.parts.facewearColor],
    ["c-fw-inline", bp.parts.facewearColor],
    ["c-outfit", bp.parts.outfitColor],
    ["c-outfit-inline", bp.parts.outfitColor],
  ]) {
    const el = document.getElementById(id);
    if (el) el.value = val;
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
document.getElementById("in-name").addEventListener("input", (e) => applyBlueprint({ ...bp, name: e.target.value }, { coalesce: true }));
document.getElementById("in-author").addEventListener("input", (e) => applyBlueprint({ ...bp, author: e.target.value }, { coalesce: true }));
document.getElementById("arch-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-arch]");
  if (b) applyBlueprint({ ...bp, body: { ...bp.body, archetype: b.dataset.arch } });
});
for (const [id, key] of [["in-head-scale", "headScale"], ["in-body-scale", "bodyScale"], ["in-chubby", "chubbiness"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, body: { ...bp.body, [key]: Number(e.target.value) } }, { coalesce: true }));
}
document.getElementById("ear-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ear]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, ears: b.dataset.ear } });
});
for (const [id, key] of [["in-ear-size", "earSize"], ["in-ear-spread", "earSpread"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, [key]: Number(e.target.value) } }, { coalesce: true }));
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
document.getElementById("pattern-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pattern]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, pattern: b.dataset.pattern } });
});
document.getElementById("tail-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tail]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, tail: b.dataset.tail } });
});
document.getElementById("finish-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-finish]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, finish: b.dataset.finish } });
});
document.getElementById("acc-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-acc]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, accessory: b.dataset.acc } });
});
document.getElementById("facewear-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-fw]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, facewear: b.dataset.fw } });
});
document.getElementById("outfit-chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-outfit]");
  if (b) applyBlueprint({ ...bp, parts: { ...bp.parts, outfit: b.dataset.outfit } });
});

for (const [id, key] of [["c-primary", "primary"], ["c-secondary", "secondary"], ["c-accent", "accent"], ["c-outline", "outline"], ["c-eye", "eye"], ["c-cheek", "cheek"]]) {
  document.getElementById(id).addEventListener("input", (e) => applyBlueprint({ ...bp, colors: { ...bp.colors, [key]: e.target.value } }, { coalesce: true }));
}
for (const id of ["c-acc", "c-acc-inline"]) {
  document.getElementById(id)?.addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, accessoryColor: e.target.value } }, { coalesce: true }));
}
for (const id of ["c-fw", "c-fw-inline"]) {
  document.getElementById(id)?.addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, facewearColor: e.target.value } }, { coalesce: true }));
}
for (const id of ["c-outfit", "c-outfit-inline"]) {
  document.getElementById(id)?.addEventListener("input", (e) => applyBlueprint({ ...bp, parts: { ...bp.parts, outfitColor: e.target.value } }, { coalesce: true }));
}
for (const [id, key] of [["k-board", "board"], ["k-deck", "deck"], ["k-key", "key"], ["k-mod", "mod"], ["k-accent", "accent"], ["k-hit", "hit"]]) {
  document.getElementById(id).addEventListener("input", (e) => {
    const kb = bp.keyboard || { board: "#233963", deck: "#335087", key: "#f7f8fc", mod: "#c8defa", accent: "#ffdd57", hit: "#7ce3ff" };
    applyBlueprint({ ...bp, keyboard: { ...kb, [key]: e.target.value } }, { coalesce: true });
  });
}

// 3D 积木编辑
document.querySelector(".blk-add-bar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-add-blk]");
  if (!b) return;
  if (bp.blocks.length >= MAX_BLOCKS) return showToast(lang === "en" ? `Max ${MAX_BLOCKS} blocks reached` : `最多支持拼装 ${MAX_BLOCKS} 个 3D 积木哦`);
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

document.getElementById("blk-clear-all")?.addEventListener("click", () => {
  if (!bp.blocks.length) return;
  applyBlueprint({ ...bp, blocks: [] }, { keepSelection: false });
  showToast(lang === "en" ? "Cleared all blocks" : "已清空全部 3D 积木（可点撤销恢复）");
});

function updateActiveBlock(patch, coalesce = false) {
  const blocks = bp.blocks.map((b) => (b.id === activeBlkId ? { ...b, ...patch } : b));
  applyBlueprint({ ...bp, blocks }, { coalesce });
}
document.getElementById("bi-attach").addEventListener("change", (e) => updateActiveBlock({ attach: e.target.value }));
document.getElementById("bi-color").addEventListener("input", (e) => updateActiveBlock({ color: e.target.value }, true));
for (const k of ["x", "y", "z", "sx", "sy", "sz", "rx", "ry", "rz"]) {
  document.getElementById(`bi-${k}`).addEventListener("input", (e) => updateActiveBlock({ [k]: Number(e.target.value) }, true));
}
document.getElementById("bi-snaps")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-snap]");
  if (!b) return;
  const preset = BLOCK_SNAPS[b.dataset.snap];
  if (preset) updateActiveBlock(preset);
});
document.getElementById("bi-mirror").addEventListener("click", () => {
  const cur = bp.blocks.find((b) => b.id === activeBlkId);
  if (!cur) return;
  if (bp.blocks.length >= MAX_BLOCKS) return showToast(lang === "en" ? `Max ${MAX_BLOCKS} blocks reached` : `已达 ${MAX_BLOCKS} 个积木上限`);
  const clone = { ...cur, id: `blk-${Date.now().toString(36)}`, x: -cur.x, ry: -cur.ry, rz: -cur.rz };
  activeBlkId = clone.id;
  applyBlueprint({ ...bp, blocks: [...bp.blocks, clone] });
  showToast(lang === "en" ? "Mirrored block across X!" : "已生成左右对称积木！");
});
document.getElementById("bi-dup")?.addEventListener("click", () => {
  const cur = bp.blocks.find((b) => b.id === activeBlkId);
  if (!cur) return;
  if (bp.blocks.length >= MAX_BLOCKS) return showToast(lang === "en" ? `Max ${MAX_BLOCKS} blocks reached` : `已达 ${MAX_BLOCKS} 个积木上限`);
  const clone = { ...cur, id: `blk-${Date.now().toString(36)}`, y: Math.min(1.4, +(cur.y + 0.14).toFixed(2)) };
  activeBlkId = clone.id;
  applyBlueprint({ ...bp, blocks: [...bp.blocks, clone] });
  showToast(lang === "en" ? "Duplicated block!" : "已复制积木！");
});
document.getElementById("bi-del").addEventListener("click", () => {
  applyBlueprint({ ...bp, blocks: bp.blocks.filter((b) => b.id !== activeBlkId) }, { keepSelection: false });
});

/* ---------------- 病毒式分享文案 / 海报 / 导入导出 / 新手教程 ---------------- */
const copyDirectUrl = async () => {
  const url = buildWorkshopShareUrl(bp);
  const ok = await copyText(url);
  showToast(
    ok
      ? (lang === "en"
          ? "Copied! Right-click the desktop pet (or left-click the tray icon on Windows), expand \"Preferences & Tools\" → \"📥 Import Custom Pet\" → \"📋 Read Clipboard\" (or paste) to summon it!"
          : "已复制导入链接！右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」→「📥 导入自创宠」→「📋 读剪贴板」即可秒变身！")
      : (lang === "en" ? "Copy failed — please copy the address bar URL" : "复制失败，请手动复制地址栏链接"),
  );
};
const copyPromoCopy = async () => {
  const ok = await copyText(buildViralShareCopy(bp, lang));
  showToast(
    ok
      ? (lang === "en" ? "Copied share message + URL!" : "已复制推广文案+链接！发给好友或自己电脑微信即可秒导入！")
      : (lang === "en" ? "Copy failed" : "复制失败"),
  );
};
const exportPetFile = () => {
  const json = JSON.stringify(serializePetBlueprint(bp), null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `VibePaw-Pet-${(bp.name || "custom").replace(/[^\w\u4e00-\u9fa5-]+/g, "-")}.vibepaw-pet.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(lang === "en" ? "Exported .vibepaw-pet.json! Drag onto VibePaw Desktop." : "已导出 .vibepaw-pet.json，拖到桌面宠物窗口或点「选文件」即可导入！");
};

document.getElementById("btn-copy-promo").addEventListener("click", copyPromoCopy);
document.getElementById("btn-copy-url").addEventListener("click", copyDirectUrl);
document.getElementById("sb-copy-code").addEventListener("click", copyDirectUrl);
document.getElementById("gm-copy-url").addEventListener("click", copyDirectUrl);
document.getElementById("mb-copy-url").addEventListener("click", copyDirectUrl);
document.getElementById("btn-export-file").addEventListener("click", exportPetFile);
document.getElementById("mb-export").addEventListener("click", exportPetFile);

/* ---------------- 一键发布到工坊广场（api.vibepaw.app · 非模态 · 显式确认） ---------------- */
const PLAZA_API_BASE = "https://api.vibepaw.app";
const plazaAuthorEl = document.getElementById("plaza-author");
const plazaAgentEl = document.getElementById("plaza-agent");
const plazaConfirmEl = document.getElementById("plaza-confirm");
const plazaStatusEl = document.getElementById("plaza-status");
const plazaResultEl = document.getElementById("plaza-result");
const plazaCodeEl = document.getElementById("plaza-code");
const plazaOpenEl = document.getElementById("plaza-open");
const btnPlazaPublish = document.getElementById("btn-plaza-publish");
const btnPlazaCopyLink = document.getElementById("plaza-copy-link");
let plazaShareUrl = "";
let publishStatus = "";
let plazaCopyTimer = 0;
const plazaCodePattern = /^VP-[A-Z0-9]{6}$/;

function setPublishStatus(key) {
  publishStatus = key;
  plazaStatusEl.textContent = WS_I18N[lang][key] || "";
}

async function publishToPlaza() {
  if (btnPlazaPublish.disabled) return;
  clearTimeout(plazaCopyTimer);
  plazaCopyTimer = 0;
  plazaResultEl.hidden = true;
  plazaShareUrl = "";
  plazaCodeEl.textContent = "";
  plazaOpenEl.removeAttribute("href");
  btnPlazaCopyLink.textContent = WS_I18N[lang].plazaCopyLink;
  if (!plazaConfirmEl?.checked) {
    setPublishStatus("plazaNeedConfirm");
    plazaConfirmEl?.focus();
    return;
  }
  btnPlazaPublish.disabled = true;
  setPublishStatus("plazaPublishing");
  const author = (plazaAuthorEl.value.trim() || bp.author || "").slice(0, 28);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const payload = serializePetBlueprint(bp);
    if (author) payload.author = author;
    const res = await fetch(`${PLAZA_API_BASE}/api/v1/plaza/pets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blueprint: payload, aiAgent: plazaAgentEl.value || "" }),
      signal: ctl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok !== true || typeof data.code !== "string" || !plazaCodePattern.test(data.code)) {
      setPublishStatus(({ 409: "plazaHidden", 429: "plazaLimited", 503: "plazaPaused" })[res.status] || "plazaFailed");
      return;
    }
    plazaShareUrl = `https://vibepaw.app/plaza?adopt=${data.code}`;
    plazaCodeEl.textContent = data.code;
    plazaOpenEl.href = `plaza.html?adopt=${encodeURIComponent(data.code)}`;
    plazaResultEl.hidden = false;
    setPublishStatus(data.deduplicated ? "plazaDupHint" : "");
  } catch {
    setPublishStatus("plazaFailed");
  } finally {
    clearTimeout(timer);
    btnPlazaPublish.disabled = false;
  }
}
btnPlazaPublish?.addEventListener("click", publishToPlaza);
btnPlazaCopyLink?.addEventListener("click", async () => {
  const url = plazaShareUrl;
  if (!url || !(await copyText(url)) || url !== plazaShareUrl) return;
  clearTimeout(plazaCopyTimer);
  btnPlazaCopyLink.textContent = WS_I18N[lang].plazaLinkCopied;
  plazaCopyTimer = setTimeout(() => {
    plazaCopyTimer = 0;
    btnPlazaCopyLink.textContent = WS_I18N[lang].plazaCopyLink;
  }, 1800);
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
  const isDarkStage = stageWrap.classList.contains("dark");

  // 温暖纸感画廊海报（跟随暗色展台时切至暖炭黑典藏版）
  g.fillStyle = isDarkStage ? "#1c1714" : "#faf7f2";
  g.fillRect(0, 0, W, H);

  if (logoImg.complete && logoImg.naturalWidth > 0) {
    g.save();
    g.beginPath();
    g.roundRect(44, 34, 42, 42, 10);
    g.clip();
    g.drawImage(logoImg, 44, 34, 42, 42);
    g.restore();
  }
  g.fillStyle = isDarkStage ? "#faf7f2" : "#1c1714";
  g.font = "700 21px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText("VibePaw", 98, 56);
  g.fillStyle = isDarkStage ? "#e48c52" : "#e4681e";
  g.font = "600 13.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(lang === "en" ? "3D Character Studio Original" : "3D 捏宠工坊原创作品", 98, 76);

  // 展台画框
  g.fillStyle = isDarkStage ? "#27211d" : "#ffffff";
  g.beginPath();
  g.roundRect(44, 100, W - 88, 516, 24);
  g.fill();
  g.strokeStyle = isDarkStage ? "rgba(255,255,255,0.10)" : "rgba(28, 23, 20, 0.09)";
  g.lineWidth = 1.5;
  g.stroke();

  const ped = g.createRadialGradient(W * 0.5, 534, 10, W * 0.5, 534, 210);
  ped.addColorStop(0, isDarkStage ? "rgba(0, 0, 0, 0.34)" : "rgba(112, 82, 48, 0.14)");
  ped.addColorStop(1, "rgba(0, 0, 0, 0)");
  g.fillStyle = ped;
  g.fillRect(48, 420, W - 96, 190);

  const cw = canvas3d.width || 560;
  const ch = canvas3d.height || 430;
  const scale = Math.min((W - 130) / cw, 466 / ch);
  const dw = cw * scale;
  const dh = ch * scale;
  g.drawImage(canvas3d, (W - dw) / 2, 100 + (516 - dh) / 2, dw, dh);

  const archMap = ARCH_LABELS[lang] || ARCH_LABELS.zh;
  g.fillStyle = isDarkStage ? "#faf7f2" : "#1c1714";
  g.font = "700 40px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(displayName(bp), 48, 680);

  g.fillStyle = isDarkStage ? "#b6aba1" : "#5c524b";
  g.font = "500 18px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(`Creator: ${bp.author}  ·  ${archMap[bp.body.archetype] || bp.body.archetype}  ·  ${bp.blocks.length} ${lang === "en" ? "Blocks" : "个积木"}`, 48, 718);

  const sw = [bp.colors.primary, bp.colors.secondary, bp.colors.accent, bp.parts.accessoryColor, bp.parts.outfitColor];
  sw.forEach((col, idx) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(64 + idx * 36, 764, 12, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = isDarkStage ? "rgba(255,255,255,0.28)" : "rgba(28,23,20,0.16)";
    g.lineWidth = 1.5;
    g.stroke();
  });

  g.fillStyle = isDarkStage ? "#27211d" : "#f3ede4";
  g.beginPath();
  g.roundRect(44, 810, W - 88, 110, 18);
  g.fill();
  g.strokeStyle = isDarkStage ? "rgba(255,255,255,0.09)" : "rgba(28, 23, 20, 0.08)";
  g.lineWidth = 1.2;
  g.stroke();

  g.fillStyle = isDarkStage ? "#faf7f2" : "#1c1714";
  g.font = lang === "en"
    ? "600 18px -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif"
    : "600 19.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  g.fillText(
    lang === "en"
      ? "Open-Source 3D Desktop Companion · VibePaw (Mac / Win)"
      : "免费开源 3D 桌面陪伴搭子 VibePaw (macOS / Windows)",
    68,
    850,
    W - 136,
  );
  g.fillStyle = isDarkStage ? "#b6aba1" : "#5c524b";
  g.font = "500 16px 'SF Mono', ui-monospace, Menlo, monospace";
  g.fillText(
    lang === "en"
      ? "Website: vibepaw.app  ·  GitHub: Arongjun/VibePaw"
      : "官网下载: vibepaw.app  ·  GitHub: Arongjun/VibePaw",
    68,
    880,
    W - 136,
  );
  g.fillText(
    lang === "en"
      ? "Workshop: vibepaw.app/workshop"
      : "在线捏宠: vibepaw.app/workshop",
    68,
    904,
    W - 136,
  );

  return c.toDataURL("image/png");
}

function openPosterModal() {
  if (!live || stageLost || restoring) return;
  posterDataUrl = renderCharacterPoster();
  pmImg.src = posterDataUrl;
  openModal(posterModal);
}
document.getElementById("btn-poster").addEventListener("click", openPosterModal);
document.getElementById("mb-poster").addEventListener("click", openPosterModal);
document.getElementById("pm-close").addEventListener("click", () => { closeModal(); });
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
    showToast(lang === "en" ? "Poster image copied to clipboard!" : "已复制海报图片！直接粘贴发朋友圈 / QQ / 微信群！");
  } catch {
    showToast(lang === "en" ? "Clipboard image unsupported — click Save PNG" : "当前浏览器不支持直接写剪贴板图片，请点下载 PNG");
  }
});

// 导入 / 二次创作弹窗 & 新手导入指引弹窗
const importModal = document.getElementById("import-modal");
const guideModal = document.getElementById("guide-modal");
const imText = document.getElementById("im-text");
const imFile = document.getElementById("im-file");
document.getElementById("btn-import-open").addEventListener("click", () => { openModal(importModal); });
document.getElementById("im-close").addEventListener("click", () => { closeModal(); });
document.getElementById("btn-guide-open").addEventListener("click", () => { openModal(guideModal); });
document.getElementById("mb-import").addEventListener("click", () => { openModal(importModal); });
document.getElementById("mb-guide").addEventListener("click", () => { openModal(guideModal); });
document.getElementById("gm-close").addEventListener("click", () => { closeModal(); });
for (const m of [posterModal, importModal, guideModal]) {
  m.addEventListener("click", (e) => {
    if (e.target === m) closeModal();
  });
}

function decodeWorkshopImport(raw, unrecognized = "") {
  try {
    const decoded = decodePetInput(raw);
    if (!decoded && unrecognized) showToast(unrecognized);
    return decoded;
  } catch (err) {
    if (!(err instanceof InvalidBodyArchetypeError)) throw err;
    showToast(lang === "en" ? err.message : `导入失败：${err.field} 不是有效的物种骨架`);
    return null;
  }
}

function loadWorkshopImport(decoded) {
  // Enter preview before updating the URL or autosaving, just like a shared link.
  // Keep draftKey pointing to the selected draft, which may be a local copy.
  const enteringPreview = !previewDraft && !!readDraft(draftKey);
  if (enteringPreview) {
    previewDraft = true;
    clearEditHistory();
  }
  applyBlueprint(decoded, { keepSelection: false, recordHistory: !enteringPreview });
  closeModal();
  if (previewDraft) {
    renderDraftBanner();
    document.getElementById("draft-new").focus();
  }
}

document.getElementById("im-pick-file").addEventListener("click", () => imFile.click());
imFile.addEventListener("change", async () => {
  const f = imFile.files?.[0];
  imFile.value = "";
  if (!f) return;
  const decoded = decodeWorkshopImport(
    await f.text(),
    lang === "en" ? "Unrecognized pet file" : "无法识别角色文件，请确认是 .vibepaw-pet.json",
  );
  if (!decoded) return;
  loadWorkshopImport(decoded);
  showToast(lang === "en" ? `Loaded "${decoded.name}" for remixing!` : `已导入角色「${decoded.name}」，可继续二次创作！`);
});
document.getElementById("im-apply").addEventListener("click", () => {
  const decoded = decodeWorkshopImport(
    imText.value,
    lang === "en" ? "No valid VibePaw pet code or JSON found" : "未识别到有效的 VibePaw 角色短码或 JSON",
  );
  if (!decoded) return;
  loadWorkshopImport(decoded);
  imText.value = "";
  showToast(lang === "en" ? `Loaded "${decoded.name}"!` : `已加载角色「${decoded.name}」！`);
});

// 从 URL Hash / Query 或本地草稿恢复角色
function tryLoadInitialPet() {
  const params = new URLSearchParams(location.search);
  const raw = new URLSearchParams(location.hash.slice(1)).get("pet") || params.get("pet");
  const decoded = raw && decodeWorkshopImport(raw);
  const preset = PET_PRESETS.find(p => p.id === params.get("preset"));
  const external = decoded || (preset && localizedPreset(preset));
  const original = readDraft(DRAFT_STORAGE_KEY);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(DRAFT_STORAGE_KEY + ".")) continue;
      const copy = readDraft(key);
      if (copy) draftCopies.set(key, copy);
    }
  } catch { /* private browsing */ }
  const requestedKey = `${DRAFT_STORAGE_KEY}.${params.get("draft")}`;
  if (draftCopies.has(requestedKey)) draftKey = requestedKey;
  const saved = draftCopies.get(draftKey) || original;
  // Compact share codes omit local IDs. Only our own history entry can
  // resume autosave, and only if the stored draft still matches that code.
  const resume = decoded && saved && history.state?.draftKey === draftKey &&
    buildWorkshopShareUrl(saved) === buildWorkshopShareUrl(decoded);
  previewDraft = !!(external && saved && !resume);
  sharedBanner.hidden = !decoded || !!resume;
  applyBlueprint((resume && saved) || external || saved || localizedPreset(PET_PRESETS[0]), {
    keepSelection: false, updateUrl: false, recordHistory: false,
  });
  renderDraftBanner();
}

// 内置模板首屏加载与点选模板保持一致：英文态使用 nameEn，避免英文界面残留中文角色名
function localizedPreset(preset) {
  const clone = structuredClone(preset);
  if (lang === "en" && clone.nameEn) clone.name = clone.nameEn;
  return clone;
}

document.getElementById("ws-lang").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  try { sessionStorage.setItem("vibepaw.site.language", lang); } catch { /* Storage is optional. */ }
  if (initialLang !== null) {
    const current = new URL(location.href);
    current.searchParams.set("lang", lang);
    history.replaceState(history.state, "", current);
  }
  applyWorkshopLang();
  showToast(lang === "en" ? "Switched UI & share copy to English" : "已切换为中文界面与分享文案");
});

const btnCopyAiPrompt = document.getElementById("btn-copy-ai-prompt");
let aiPromptCopyTimer = 0;
if (btnCopyAiPrompt) {
  btnCopyAiPrompt.addEventListener("click", async () => {
    const dict = WS_I18N[lang] || WS_I18N.zh;
    const text = dict.aiCardPromptText;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {}
    }
    if (ok) {
      clearTimeout(aiPromptCopyTimer);
      btnCopyAiPrompt.textContent = WS_I18N[lang].aiCardCopiedBtn;
      btnCopyAiPrompt.classList.add("is-copied");
      aiPromptCopyTimer = setTimeout(() => {
        const curDict = WS_I18N[lang] || WS_I18N.zh;
        btnCopyAiPrompt.textContent = curDict.aiCardCopyBtn;
        btnCopyAiPrompt.classList.remove("is-copied");
      }, 1800);
      showToast(
        lang === "en"
          ? "Copied AI pet prompt! Paste it to Doubao / WorkBuddy / Claude Code."
          : "已复制 AI 捏宠指令！直接粘贴给豆包 / WorkBuddy / Claude Code 即可",
      );
    } else {
      showToast(lang === "en" ? "Copy failed — please select and copy the prompt manually." : "复制失败，请手动选中上方指令复制");
    }
  });
}

window.addEventListener("resize", resize2d);
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => resize2d()).observe(stageWrap);
}
applyWorkshopLang();
initWorkshopDownload();
resize2d();
tryLoadInitialPet();
updateHistoryButtons();

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  S.t += dt;
  S.hop = Math.max(0, S.hop - dt * 2.8);
  drawStage({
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
    openPosterModal();
    return posterDataUrl.length;
  },
  setTab: (tab) => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  },
  setOrbitDeg,
};

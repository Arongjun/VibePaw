// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS, getSkinProfile } from "./pet/skins.js";
import { getSafeLocalStorage } from "./safe-storage.js";
import { KEY_SOUND_PACKS } from "./sfx.js";
import {
  createCloudReminderStore,
  createQuickNotesStore,
  REMINDER_PRESETS,
  formatCountdownShort,
  computeOffworkRemaining,
} from "./quick-notes.js";

const T = window.__TAURI__;
const invoke = (cmd, args = {}) => (T?.core?.invoke ? T.core.invoke(cmd, args) : Promise.resolve(null));
const listen = (ev, cb) => (T?.event?.listen ? T.event.listen(ev, cb) : Promise.resolve(() => {}));
const curWin = () => T?.window?.getCurrentWindow?.() || null;

const storage = getSafeLocalStorage();
const cloudStore = createCloudReminderStore(storage);
const notesStore = createQuickNotesStore(storage);

const UI_PREFS_KEY = "vibepaw.settingsCenter.ui.v1";
const CUSTOM_WP_KEY = "vibepaw.settingsCenter.customWp.v1";

// 严格精选纯猫与自然风景壁纸（零人物画面）+ 极简质感渐变
const WALLPAPERS = [
  { id: "grass_cat", name: "深绿草丛黑猫", src: "assets/ui/wallpapers/grass_cat.jpg", thumb: "assets/ui/wallpapers/thumbs/grass_cat.jpg" },
  { id: "firefly_forest", name: "夏夜萤火虫林", src: "assets/ui/wallpapers/firefly_forest.jpg", thumb: "assets/ui/wallpapers/thumbs/firefly_forest.jpg" },
  { id: "beach_cat", name: "海浪沙滩小猫", src: "assets/ui/wallpapers/beach_cat.jpg", thumb: "assets/ui/wallpapers/thumbs/beach_cat.jpg" },
  { id: "lake_fishing", name: "青山湖畔钓鱼", src: "assets/ui/wallpapers/lake_fishing.jpg", thumb: "assets/ui/wallpapers/thumbs/lake_fishing.jpg" },
  { id: "rain_umbrella", name: "雨中打伞倒影", src: "assets/ui/wallpapers/rain_umbrella.jpg", thumb: "assets/ui/wallpapers/thumbs/rain_umbrella.jpg" },
  { id: "moon_tower", name: "明月古楼御风", src: "assets/ui/wallpapers/moon_tower.jpg", thumb: "assets/ui/wallpapers/thumbs/moon_tower.jpg" },
  { id: "warm_paper", name: "暖纸竹韵", gradient: "warm_paper", swatchClass: "sc-wp-swatch-warm" },
  { id: "emerald_mist", name: "青山薄雾", gradient: "emerald_mist", swatchClass: "sc-wp-swatch-jade" },
];

const DEFAULT_UI_PREFS = Object.freeze({
  theme: "light", // "light" | "dark" | "system"
  preset: "frosted", // "clear" | "frosted" | "solid"
  cardAlpha: 86,
  cardBlur: 14,
  wpBright: 100,
  wallpaperId: "grass_cat",
});

const TABS = [
  { id: "appearance", group: "桌宠本体", label: "角色与外观", emoji: "🐾", icon: "ic_set.png", desc: "角色画廊、桌宠大小、出场动画与 3D 工坊导入" },
  { id: "actions", group: "桌宠本体", label: "交互与音效", emoji: "⌨️", icon: "ic_act.png", desc: "智能键盘、6 套机械键盘音包、萌趣动作与互动保护" },
  { id: "buddies", group: "桌面玩法", label: "桌面小跟班", emoji: "🫧", icon: "ic_hx.png", desc: "满屏小黑球 / 橘子 / 奶豆数量、外观与弹弓叠叠乐" },
  { id: "decor", group: "桌面玩法", label: "桌面装饰", emoji: "🌱", icon: "ic_act.png", desc: "窗口种草、软件图标烟花秀、冬日飘雪与动态指针" },
  { id: "ai", group: "AI 与效率", label: "AI 陪伴与账单", emoji: "🤖", icon: "ic_cloud.png", desc: "AI 编程进度提醒、按模型折算美元账单、模型速率与指纹检测" },
  { id: "tools", group: "AI 与效率", label: "提醒与随手记", emoji: "☁️", icon: "ic_cloud.png", desc: "头顶云朵提醒、下班倒计时、头顶待办与随手记" },
  { id: "system", group: "偏好与系统", label: "系统与偏好", emoji: "⚙️", icon: "ic_set.png", desc: "高刷免打扰、权限自启、窗口外观主题与直播/Agent 桥接" },
];

const SKIN_EMOJIS = {
  xiaohei2d: "🐈‍⬛",
  capybara: "🍊",
  naiwa: "🐸",
  dimo: "⭐",
  usagi: "🐰",
  hellokitty: "🎀",
  rilakkuma: "🐻",
  cat: "🐾",
};

const CLOUD_SAMPLE_ITEMS = [
  { id: "offwork", label: "下班", text: "🏠 距离下班还剩 4小时 40分" },
  { id: "water", label: "喝水", text: "💧 喝口温水润润嗓子吧~" },
  { id: "meal", label: "吃饭", text: "🍚 干饭时间到，别饿着啦！" },
  { id: "stand", label: "起来活动", text: "🙆 久坐啦，起来伸个懒腰~" },
  { id: "sleep", label: "早点睡", text: "🌙 夜深了，早点休息明天更有精神" },
];

const appEl = document.getElementById("sc-app");
const navEl = document.getElementById("sc-nav");
const contentEl = document.getElementById("sc-content");
const wpLayerEl = document.getElementById("sc-wallpaper-layer");
const wpImgEl = document.getElementById("sc-wp-img");
const wpMiniNameEl = document.getElementById("sc-wp-mini-name");
const pageIconEl = document.getElementById("sc-page-icon");
const pageTitleEl = document.getElementById("sc-page-title");
const pageDescEl = document.getElementById("sc-page-desc");
const brandVerEl = document.getElementById("sc-brand-ver");
const aboutBadgeEl = document.getElementById("sc-about-badge");
const admireBtn = document.getElementById("sc-admire-btn");
const toastEl = document.getElementById("sc-toast");
const wpFileInput = document.getElementById("sc-wp-file");

let activeTab = "appearance";
let decorSubTab = "garden"; // "garden" | "fireworks" | "snow" | "cursor"
let aiSubTab = "monitor"; // "monitor" | "tokens" | "fingerprint"
let systemSubTab = "general"; // "general" | "visual" | "about"
let skinFilter = "all";
let sampleCloudId = "offwork";
let tokenScope = "today"; // "today" | "week"
let admireMode = false;
let toastTimer = 0;
let state = {};

// 模型指纹检测实验室纯内存状态（默认免密钥直测本机 Agent；API Key 仅高级中转模式驻留内存，绝不落盘）
const fpLab = {
  mode: "agent", // "agent" | "paste" | "api"
  // 模式 1：本机 Agent 免密钥直测
  agents: [],
  selectedAgentId: "",
  agentModel: "",
  // 模式 2：粘贴任意对话窗口回复离线分析
  promptTemplate: "",
  pasteDeclaredModel: "",
  pasteSource: "Antigravity / 桌面对话窗口",
  pasteReply: "",
  // 模式 3：第三方中转 / 自定义 API（高级）
  protocol: "auto", // "auto" | "anthropic" | "openai"
  baseUrl: "https://api.anthropic.com",
  model: "claude-sonnet-4-6",
  apiKey: "",
  localSource: "", // "" | "claude" | "codex" | "ollama"
  localKeyHint: "",
  localHasKey: false,
  endpoints: [],
  // 公共状态
  discovering: false,
  discoveredOnce: false,
  running: false,
  report: null,
  error: "",
};
let hdStatus = {
  packId: "xiaohei-hd-v1",
  state: "idle",
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 57878091,
  unpackedBytes: 58596992,
  cachedBytes: 0,
  fileCount: 35,
  routeLabel: null,
  error: null,
};
let uiPrefs = loadUiPrefs();
let customWpDataUrl = loadCustomWp();

const darkMedia = window.matchMedia?.("(prefers-color-scheme: dark)");

function loadUiPrefs() {
  try {
    const raw = storage?.getItem?.(UI_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const p = JSON.parse(raw);
    return {
      theme: ["light", "dark", "system"].includes(p.theme) ? p.theme : "light",
      preset: ["clear", "frosted", "solid"].includes(p.preset) ? p.preset : "frosted",
      cardAlpha: Math.max(55, Math.min(100, Number(p.cardAlpha) || 86)),
      cardBlur: Math.max(0, Math.min(24, Number.isFinite(Number(p.cardBlur)) ? Number(p.cardBlur) : 14)),
      wpBright: Math.max(60, Math.min(120, Number(p.wpBright) || 100)),
      wallpaperId: typeof p.wallpaperId === "string" ? p.wallpaperId : "grass_cat",
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

function saveUiPrefs() {
  try {
    storage?.setItem?.(UI_PREFS_KEY, JSON.stringify(uiPrefs));
  } catch {}
}

function loadCustomWp() {
  try {
    const raw = storage?.getItem?.(CUSTOM_WP_KEY);
    return typeof raw === "string" && raw.startsWith("data:image/") ? raw : "";
  } catch {
    return "";
  }
}

function saveCustomWp(dataUrl) {
  customWpDataUrl = dataUrl || "";
  try {
    if (customWpDataUrl) storage?.setItem?.(CUSTOM_WP_KEY, customWpDataUrl);
    else storage?.removeItem?.(CUSTOM_WP_KEY);
  } catch {
    showToast("图片过大，已仅在本次会话应用");
  }
}

function showToast(msg, ms = 2200) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, ms);
}

function dispatchAction(payload) {
  return invoke("dispatch_pet_menu_action", { payload }).catch(() => {});
}

function formatMb(bytes) {
  const mb = Math.max(0, Number(bytes) || 0) / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function triggerHdEnsure() {
  invoke("ensure_hd_assets")
    .then((st) => {
      if (st && typeof st === "object") {
        hdStatus = { ...hdStatus, ...st };
        if (!isTypingInField()) renderContent();
      }
    })
    .catch(() => {
      showToast("触发高清原画包同步失败，请稍后重试");
    });
}

function triggerHdClear() {
  invoke("clear_hd_assets_cache")
    .then((st) => {
      if (st && typeof st === "object") {
        hdStatus = { ...hdStatus, ...st };
      }
      renderContent();
      showToast("已清理 2D 小黑高清原画扩展包缓存");
    })
    .catch((err) => {
      showToast(String(err || "清理缓存失败"));
    });
}

function makeHdAssetsCapsule() {
  const st = hdStatus?.state || "idle";
  const pct = Math.max(0, Math.min(100, Number(hdStatus?.percent) || 0));
  const totalMb = formatMb(hdStatus?.unpackedBytes || 58596992);
  const dlMb = formatMb(hdStatus?.downloadedBytes || 0);
  const arcMb = formatMb(hdStatus?.totalBytes || 57878091);
  const route = hdStatus?.routeLabel ? ` · ${hdStatus.routeLabel}` : "";

  let pillText = "未缓存";
  let subText = `含喝茶、发呆伸懒腰、睡觉链、撸猫手等 35 组 100% 原始无损大图（${totalMb}），切换到小黑 2D 时会自动后台静默补齐`;
  let actionBtn = null;

  if (st === "ready") {
    pillText = `✓ 已就绪 · ${formatMb(hdStatus?.cachedBytes || hdStatus?.unpackedBytes || 58596992)}`;
    subText = "35 组 100% 原始无损高清动作原图已缓存至本机（SHA-256 已校验），跨版本升级免重复下载";
    actionBtn = el("button", {
      type: "button",
      class: "sc-btn",
      text: "清理缓存",
      onClick: () => triggerHdClear(),
    });
  } else if (st === "downloading" || st === "verifying") {
    pillText = st === "verifying" ? `正在校验 SHA-256…` : `后台同步中 ${pct}%${route}`;
    subText =
      st === "verifying"
        ? "正在进行逐文件 SHA-256 指纹校验与原子落盘，完成后自动热解锁全部高阶动作"
        : `已下载 ${dlMb} / ${arcMb} · 基础坐姿与键盘打字已内置立即可用，同步全程零打扰`;
  } else if (st === "error") {
    pillText = "同步未完成";
    subText = hdStatus?.error
      ? `${hdStatus.error}（基础坐姿与打字不受影响，点击右侧可立即重试）`
      : "网络波动导致高清原画扩展包未下完，基础坐姿与打字不受影响";
    actionBtn = el("button", {
      type: "button",
      class: "sc-btn sc-btn-primary",
      text: "↻ 点击重试",
      onClick: () => {
        showToast("正在后台重新同步高清原画包…");
        triggerHdEnsure();
      },
    });
  } else {
    actionBtn = el("button", {
      type: "button",
      class: "sc-btn",
      text: "⬇ 立即同步",
      onClick: () => {
        showToast("已开始后台静默同步高清原画包");
        triggerHdEnsure();
      },
    });
  }

  return el("div", { class: "sc-hd-capsule", "data-state": st }, [
    el("div", { class: "sc-hd-main" }, [
      el("div", { class: "sc-hd-info" }, [
        el("div", { class: "sc-hd-title" }, [
          "📦 小黑 · 2D 高清原画扩展包",
          el("span", { class: "sc-hd-pill", text: pillText }),
        ]),
        el("div", { class: "sc-hd-sub", text: subText }),
      ]),
      actionBtn,
    ]),
    st === "downloading" || st === "verifying"
      ? el("div", { class: "sc-hd-bar" }, [
          el("div", { class: "sc-hd-bar-fill", style: { width: `${Math.max(4, pct)}%` } }),
        ])
      : null,
  ]);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
    } else if (k === "style" && typeof v === "object") {
      for (const [sk, sv] of Object.entries(v)) node.style.setProperty(sk, String(sv));
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === "value" && ("value" in node)) {
      node.value = String(v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child == null || child === false) continue;
    node.append(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function makeSwitch(on, onToggle, label = "切换开关") {
  const btn = el("button", {
    type: "button",
    class: `sc-switch${on ? " on" : ""}`,
    role: "switch",
    "aria-checked": String(!!on),
    "aria-label": label,
    onClick: () => onToggle(!on),
  });
  return btn;
}

function makeSeg(options, current, onChange) {
  return el(
    "div",
    { class: "sc-seg", role: "radiogroup" },
    options.map((opt) =>
      el("button", {
        type: "button",
        class: `sc-seg-btn${opt.value === current ? " active" : ""}`,
        role: "radio",
        "aria-checked": String(opt.value === current),
        text: opt.label,
        onClick: () => onChange(opt.value),
      }),
    ),
  );
}

function makeCard({ icon, iconImg, title, sub, right, body }) {
  const icoNode = iconImg
    ? el("span", { class: "sc-card-ico" }, el("img", { src: `assets/ui/menu/${iconImg}`, alt: "", draggable: "false" }))
    : el("span", { class: "sc-card-ico", text: icon || "✨" });
  return el("section", { class: "sc-card" }, [
    el("div", { class: "sc-card-head" }, [
      el("div", { class: "sc-card-head-left" }, [
        icoNode,
        el("div", {}, [
          el("h2", { class: "sc-card-title", text: title }),
          sub ? el("p", { class: "sc-card-sub", text: sub }) : null,
        ]),
      ]),
      right || null,
    ]),
    ...(Array.isArray(body) ? body : [body]),
  ]);
}

function applyUiVisuals() {
  const resolvedTheme =
    uiPrefs.theme === "system" ? (darkMedia?.matches ? "dark" : "light") : uiPrefs.theme;
  appEl.dataset.theme = resolvedTheme;
  appEl.style.setProperty("--sc-card-alpha", String((uiPrefs.cardAlpha / 100).toFixed(2)));
  appEl.style.setProperty("--sc-card-blur", `${uiPrefs.cardBlur}px`);
  appEl.style.setProperty("--sc-wp-bright", String((uiPrefs.wpBright / 100).toFixed(2)));

  if (uiPrefs.wallpaperId === "custom" && customWpDataUrl) {
    wpLayerEl.removeAttribute("data-gradient");
    wpImgEl.src = customWpDataUrl;
    wpImgEl.hidden = false;
    wpMiniNameEl.textContent = "自定义壁纸";
    return;
  }
  const wp = WALLPAPERS.find((w) => w.id === uiPrefs.wallpaperId) || WALLPAPERS[0];
  if (wp.gradient) {
    wpImgEl.hidden = true;
    wpImgEl.removeAttribute("src");
    wpLayerEl.dataset.gradient = wp.gradient;
  } else {
    wpLayerEl.removeAttribute("data-gradient");
    wpImgEl.src = wp.src;
    wpImgEl.hidden = false;
  }
  wpMiniNameEl.textContent = wp.name;
}

function cycleWallpaper(dir) {
  const ids = WALLPAPERS.map((w) => w.id);
  if (customWpDataUrl) ids.push("custom");
  const curIdx = Math.max(0, ids.indexOf(uiPrefs.wallpaperId));
  const nextIdx = (curIdx + dir + ids.length) % ids.length;
  uiPrefs.wallpaperId = ids[nextIdx];
  saveUiPrefs();
  applyUiVisuals();
  if (activeTab === "system" && systemSubTab === "visual") renderContent();
}

function renderSidebar() {
  const aiCount = Number(state.aiCount || 0);
  const decorActive = Boolean(
    state.gardenConfig?.enabled || state.snowEnabled || state.fireworks?.playing,
  );
  const frag = document.createDocumentFragment();
  let lastGroup = "";
  for (const tab of TABS) {
    if (tab.group && tab.group !== lastGroup) {
      lastGroup = tab.group;
      frag.append(el("div", { class: "sc-nav-group", text: tab.group }));
    }
    const isAct = tab.id === activeTab;
    const item = el(
      "button",
      {
        type: "button",
        class: `sc-nav-item${isAct ? " active" : ""}`,
        role: "tab",
        "aria-selected": String(isAct),
        onClick: () => {
          activeTab = tab.id;
          if (tab.id === "ai") {
            dispatchAction({ act: "refresh-token-analytics" });
            if (aiSubTab === "fingerprint" && !fpLab.discoveredOnce) refreshLocalEndpoints(false);
          }
          renderAll();
          document.getElementById("sc-scroll")?.scrollTo({ top: 0, behavior: "instant" });
        },
      },
      [
        el("span", { class: "sc-nav-ico", text: tab.emoji }),
        el("span", { text: tab.label }),
        tab.id === "ai" && aiCount > 0
          ? el("span", { class: "sc-nav-pill-count", text: String(aiCount) })
          : tab.id === "decor" && decorActive
            ? el("span", { class: "sc-nav-dot", "aria-label": "已开启桌面装饰" })
            : null,
      ],
    );
    frag.append(item);
  }
  navEl.replaceChildren(frag);

  const cur = TABS.find((t) => t.id === activeTab) || TABS[0];
  pageIconEl.src = `assets/ui/menu/${cur.icon}`;
  pageTitleEl.textContent = cur.label;
  pageDescEl.textContent = cur.desc;
  brandVerEl.textContent = `v${state.appVersion || "2.1.3"} · ${state.skinName || "小黑 2D"}`;
  if (aboutBadgeEl) aboutBadgeEl.hidden = !state.updateInfo?.available;
}

/* ── Tab 1: 外观与角色 ─────────────────────────────────────── */
function renderAppearanceTab() {
  const curSkin = state.skin || "xiaohei2d";
  const activeCustomId = state.activeCustomPetId || "";
  const scalePct = Math.round((Number(state.scale) || 0.45) * 100);
  const entranceMode = state.entranceMode || "swim";

  const filteredSkins = SKINS.filter((s) => {
    if (skinFilter === "3d") return s.renderType !== "2d";
    if (skinFilter === "2d") return s.renderType === "2d";
    return true;
  });

  const skinCards = filteredSkins.map((s) => {
    const prof = getSkinProfile(s.id);
    const isAct = !activeCustomId && curSkin === s.id;
    return el(
      "button",
      {
        type: "button",
        class: `sc-skin-card${isAct ? " active" : ""}`,
        onClick: () => {
          state = { ...state, skin: s.id, skinName: s.name, activeCustomPetId: "" };
          dispatchAction({ act: "skin", skin: s.id });
          renderAll();
          showToast(`已切换为 ${s.name}`);
        },
      },
      [
        el("div", { class: "sc-skin-top" }, [
          el("span", {
            class: "sc-skin-dot",
            style: { background: s.swatch || "#26282a" },
            text: SKIN_EMOJIS[s.id] || "🐾",
          }),
          el("span", { class: "sc-skin-dim", text: s.renderType === "2d" ? "2D 精绘" : "3D 模型" }),
        ]),
        el("span", { class: "sc-skin-name", text: s.name }),
        el("span", { class: "sc-skin-buddy", text: `跟班：${prof.buddyName}` }),
      ],
    );
  });

  const customPets = Array.isArray(state.customPets) ? state.customPets : [];
  for (const p of customPets) {
    if (skinFilter === "2d") continue;
    const isAct = activeCustomId === p.id;
    skinCards.push(
      el(
        "button",
        {
          type: "button",
          class: `sc-skin-card${isAct ? " active" : ""}`,
          onClick: () => {
            state = { ...state, activeCustomPetId: p.id, skinName: p.name };
            dispatchAction({ act: "custom-pet", petId: p.id });
            renderAll();
            showToast(`已切换为自创宠：${p.name}`);
          },
        },
        [
          el("div", { class: "sc-skin-top" }, [
            el("span", { class: "sc-skin-dot", style: { background: p.color || "#38bdf8" }, text: "✨" }),
            el("span", { class: "sc-skin-dim", text: "自创 3D" }),
          ]),
          el("span", { class: "sc-skin-name", text: p.name || "自创宠" }),
          el("span", { class: "sc-skin-buddy", text: "创意工坊作品" }),
        ],
      ),
    );
  }

  const skinCard = makeCard({
    icon: "🐾",
    title: "角色画廊（全角色通用配置）",
    sub: "2D 序列帧与 3D 模型清晰区分，每个角色自动记忆自己的键盘、音包、帧率与跟班偏好",
    right: makeSeg(
      [
        { value: "all", label: "全部" },
        { value: "2d", label: "2D 精绘" },
        { value: "3d", label: "3D 模型" },
      ],
      skinFilter,
      (val) => {
        skinFilter = val;
        renderContent();
      },
    ),
    body: [
      el("div", { class: "sc-skin-grid" }, skinCards),
      skinFilter !== "3d" ? makeHdAssetsCapsule() : null,
    ],
  });

  const scaleBadge = el("span", { class: "sc-badge", text: `${scalePct}%` });
  const scaleSlider = el("input", {
    type: "range",
    class: "sc-range",
    min: "20",
    max: "150",
    step: "5",
    value: String(Math.max(20, Math.min(150, scalePct))),
    onInput: (e) => {
      const pct = Number(e.target.value);
      scaleBadge.textContent = `${pct}%`;
      state = { ...state, scale: pct / 100 };
      dispatchAction({ act: "scale-set", value: pct / 100 });
    },
  });

  const sizeEntranceCard = makeCard({
    iconImg: "ic_act.png",
    title: "桌宠大小与出场动画",
    sub: "也可按住 Cmd / Ctrl 在桌宠身上滚动滚轮实时微调",
    right: el("button", {
      type: "button",
      class: "sc-btn",
      text: "📍 找回桌宠到桌面",
      onClick: () => {
        dispatchAction({ act: "recenter" });
        showToast("已把桌宠抱回桌面合适位置");
      },
    }),
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label" }, ["桌面大小", scaleBadge]),
          el("div", { class: "sc-row-desc", text: "实时调节桌宠在屏幕上的显示比例" }),
        ]),
        makeSeg(
          [
            { value: 30, label: "迷你 30%" },
            { value: 45, label: "舒适 45%" },
            { value: 65, label: "标准 65%" },
          ],
          scalePct,
          (pct) => {
            state = { ...state, scale: pct / 100 };
            dispatchAction({ act: "scale-set", value: pct / 100 });
            renderContent();
          },
        ),
      ]),
      el("div", { class: "sc-slider-wrap" }, [
        el("span", { class: "sc-slider-edge", text: "小" }),
        scaleSlider,
        el("span", { class: "sc-slider-edge", text: "大" }),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "出场动画（全角色通用）" }),
          el("div", {
            class: "sc-row-desc",
            text:
              entranceMode === "swim"
                ? "所有 2D / 3D 角色启动与切换时均以 360° 翻滚冲场 + 脚底波纹弹跳落场（默认）"
                : entranceMode === "wake"
                  ? "从打盹 Zzz 中缓缓伸大懒腰苏醒登场"
                  : entranceMode === "random"
                    ? "每次启动或切换角色时随机挑选出场动画"
                    : "关闭出场动画，直接安静坐好",
          }),
        ]),
        el("div", { style: { display: "flex", gap: "8px", "align-items": "center", "flex-wrap": "wrap" } }, [
          makeSeg(
            [
              { value: "random", label: "随机" },
              { value: "swim", label: "划水" },
              { value: "wake", label: "睡醒" },
              { value: "off", label: "关闭" },
            ],
            entranceMode,
            (mode) => {
              state = { ...state, entranceMode: mode };
              dispatchAction({ act: "entrance-mode", mode });
              renderContent();
            },
          ),
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: "▶ 试播",
            onClick: () => {
              dispatchAction({ act: "entrance-preview" });
              showToast("已触发出场动画试播！");
            },
          }),
        ]),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "配套鼠标指针与拖尾" }),
          el("div", {
            class: "sc-row-desc",
            text:
              curSkin === "xiaohei2d"
                ? "2D 小黑已复用 3D 小黑「月光巡游」17 态动态指针与星月拖尾，点击一键应用"
                : "为当前角色一键换上同 IP 动态鼠标指针与专属粒子拖尾",
          }),
        ]),
        el("button", {
          type: "button",
          class: "sc-btn",
          text: curSkin === "xiaohei2d" ? "✨ 打开小黑指针美化" : "✨ 打开指针工坊",
          onClick: () => dispatchAction({ act: "cursor-studio" }),
        }),
      ]),
    ],
  });

  return [skinCard, sizeEntranceCard, buildWorkshopImportCard()];
}

function buildWindowVisualCard() {
  const alphaValEl = el("span", { class: "sc-badge", text: `${uiPrefs.cardAlpha}%` });
  const blurValEl = el("span", { class: "sc-badge", text: `${Math.round((uiPrefs.cardBlur / 24) * 100)}%` });
  const brightValEl = el("span", { class: "sc-badge", text: `${uiPrefs.wpBright}%` });

  const wpCards = WALLPAPERS.map((wp) => {
    const isAct = uiPrefs.wallpaperId === wp.id;
    return el(
      "button",
      {
        type: "button",
        class: `sc-wp-card${isAct ? " active" : ""}`,
        onClick: () => {
          uiPrefs.wallpaperId = wp.id;
          saveUiPrefs();
          applyUiVisuals();
          renderContent();
        },
      },
      [
        wp.gradient
          ? el("span", { class: `sc-wp-swatch ${wp.swatchClass}` })
          : el("img", { src: wp.thumb || wp.src, alt: wp.name, draggable: "false" }),
        isAct ? el("span", { class: "sc-wp-check", text: "✓" }) : null,
        el("span", { class: "sc-wp-caption", text: wp.name }),
      ],
    );
  });

  if (customWpDataUrl) {
    const isAct = uiPrefs.wallpaperId === "custom";
    wpCards.unshift(
      el(
        "button",
        {
          type: "button",
          class: `sc-wp-card${isAct ? " active" : ""}`,
          onClick: () => {
            uiPrefs.wallpaperId = "custom";
            saveUiPrefs();
            applyUiVisuals();
            renderContent();
          },
        },
        [
          el("img", { src: customWpDataUrl, alt: "自定义壁纸", draggable: "false" }),
          isAct ? el("span", { class: "sc-wp-check", text: "✓" }) : null,
          el("span", { class: "sc-wp-caption", text: "我的自定义图" }),
        ],
      ),
    );
  }

  const windowVisualCard = makeCard({
    icon: "🖼",
    title: "窗口外观与纯猫/自然壁纸",
    sub: "精选纯猫与风景原画，支持自定义本地选图与通透毛玻璃手感",
    right: el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
      el("button", {
        type: "button",
        class: "sc-btn",
        text: "📂 从电脑选图...",
        onClick: () => wpFileInput?.click(),
      }),
      el("button", {
        type: "button",
        class: "sc-btn",
        text: "恢复默认配图",
        onClick: () => {
          uiPrefs = { ...DEFAULT_UI_PREFS };
          saveUiPrefs();
          applyUiVisuals();
          renderContent();
          showToast("已恢复默认毛玻璃外观");
        },
      }),
    ]),
    body: [
      el("div", { class: "sc-row" }, [
        makeSeg(
          [
            { value: "light", label: "☀ 浅色" },
            { value: "dark", label: "🌙 深色" },
            { value: "system", label: "🖥 跟随系统" },
          ],
          uiPrefs.theme,
          (theme) => {
            uiPrefs.theme = theme;
            saveUiPrefs();
            applyUiVisuals();
            renderContent();
          },
        ),
        el("div", { style: { display: "flex", "align-items": "center", gap: "8px" } }, [
          el("span", { class: "sc-slider-edge", text: "手感" }),
          makeSeg(
            [
              { value: "clear", label: "清透看画" },
              { value: "frosted", label: "柔焦玻璃" },
              { value: "solid", label: "完全不透明" },
            ],
            uiPrefs.preset,
            (preset) => {
              uiPrefs.preset = preset;
              if (preset === "clear") {
                uiPrefs.cardAlpha = 68;
                uiPrefs.cardBlur = 6;
              } else if (preset === "frosted") {
                uiPrefs.cardAlpha = 86;
                uiPrefs.cardBlur = 14;
              } else {
                uiPrefs.cardAlpha = 99;
                uiPrefs.cardBlur = 0;
              }
              saveUiPrefs();
              applyUiVisuals();
              renderContent();
            },
          ),
        ]),
      ]),
      el("div", { class: "sc-sliders-3" }, [
        el("div", { class: "sc-slider-col" }, [
          el("div", { class: "sc-slider-head" }, [el("span", { text: "卡片不透明度" }), alphaValEl]),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "55",
            max: "100",
            value: String(uiPrefs.cardAlpha),
            onInput: (e) => {
              uiPrefs.cardAlpha = Number(e.target.value);
              alphaValEl.textContent = `${uiPrefs.cardAlpha}%`;
              applyUiVisuals();
              saveUiPrefs();
            },
          }),
        ]),
        el("div", { class: "sc-slider-col" }, [
          el("div", { class: "sc-slider-head" }, [el("span", { text: "卡片模糊度" }), blurValEl]),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0",
            max: "24",
            value: String(uiPrefs.cardBlur),
            onInput: (e) => {
              uiPrefs.cardBlur = Number(e.target.value);
              blurValEl.textContent = `${Math.round((uiPrefs.cardBlur / 24) * 100)}%`;
              applyUiVisuals();
              saveUiVisuals();
            },
          }),
        ]),
        el("div", { class: "sc-slider-col" }, [
          el("div", { class: "sc-slider-head" }, [el("span", { text: "壁纸亮度" }), brightValEl]),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "60",
            max: "120",
            value: String(uiPrefs.wpBright),
            onInput: (e) => {
              uiPrefs.wpBright = Number(e.target.value);
              brightValEl.textContent = `${uiPrefs.wpBright}%`;
              applyUiVisuals();
              saveUiPrefs();
            },
          }),
        ]),
      ]),
      el("div", { class: "sc-wp-grid" }, wpCards),
    ],
  });

  return windowVisualCard;
}

function getWatchDndMode() {
  const toggles = state.toggles || {};
  if (toggles.hideOnFullscreen === false) return "always-show";
  return state.quietMode ? "quiet" : "auto-hide";
}

function makeWatchDndRow() {
  const mode = getWatchDndMode();
  const toggles = state.toggles || {};
  const desc =
    mode === "auto-hide"
      ? "日常录屏始终出镜；软件最大化铺满屏幕时自动隐藏小球、窗台花园与冬日飘雪（不遮挡底栏按钮）；看全屏视频时连同主宠一并隐藏并静音（默认推荐）"
      : mode === "quiet"
        ? "窗口看剧/开会也立即静音并暂停气泡打扰；最大化软件自动隐藏小球/花园/飘雪，真全屏时同步隐藏主宠（重启后恢复默认）"
        : "关闭全屏与最大化自动隐藏，全屏视频与最大化软件前也会保持显示桌宠及装饰层（托盘菜单可随时一键切回）";
  const toasts = {
    "auto-hide": "已切换：全屏自动隐藏（日常录屏照常出镜）",
    quiet: "已开启：全程静音免打扰（窗口看剧也不打扰）",
    "always-show": "已切换：始终显示（全屏录屏与视频前也会出镜）",
  };
  return el("div", { class: "sc-row" }, [
    el("div", { class: "sc-row-info" }, [
      el("div", { class: "sc-row-label", text: "🎬 看剧与全屏免打扰" }),
      el("div", { class: "sc-row-desc", text: desc }),
    ]),
    makeSeg(
      [
        { value: "auto-hide", label: "全屏自动隐藏" },
        { value: "quiet", label: "全程静音" },
        { value: "always-show", label: "始终显示" },
      ],
      mode,
      (nextMode) => {
        state = {
          ...state,
          quietMode: nextMode === "quiet",
          toggles: { ...toggles, hideOnFullscreen: nextMode !== "always-show" },
        };
        dispatchAction({ act: "hide-fullscreen", mode: nextMode });
        renderContent();
        showToast(toasts[nextMode] || "已更新免打扰模式");
      },
    ),
  ]);
}

/* ── Tab 2: 动作与交互 ─────────────────────────────────────── */
function renderActionsTab() {
  const kbMode = state.keyboardMode || "typing";
  const isSleep = !!state.manualSleep;
  const isHand = !!state.handMode;
  const isCompact = !!state.xiaoheiCompact;
  const toggles = state.toggles || {};

  const kbdCard = makeCard({
    iconImg: "ic_kbd.png",
    title: "智能键盘显示模式",
    sub: `按当前角色（${state.skinName || "当前角色"}）独立记住偏好`,
    body: el("div", { class: "sc-row" }, [
      el("div", { class: "sc-row-info" }, [
        el("div", { class: "sc-row-label", text: "键盘出现时机" }),
        el("div", {
          class: "sc-row-desc",
          text:
            kbMode === "always"
              ? "桌面始终展示机械键盘，随时同步敲键"
              : kbMode === "typing"
                ? "平时清爽无键盘，开始敲字瞬间自动弹出，停手后收起"
                : "隐藏键盘，敲字时改为可爱点头与节奏律动",
        }),
      ]),
      makeSeg(
        [
          { value: "always", label: "键盘常驻" },
          { value: "typing", label: "打字弹出" },
          { value: "off", label: "隐藏" },
        ],
        kbMode,
        (mode) => {
          state = { ...state, keyboardMode: mode };
          dispatchAction({ act: "keyboard-mode", mode });
          renderContent();
        },
      ),
    ]),
  });

  const actions = [
    { act: "hand", label: isHand ? "退出撸猫手" : "撸猫手", icon: "ic_hand.png", active: isHand },
    { act: "sleep", label: isSleep ? "叫醒" : "睡觉", icon: isSleep ? "ic_wake.png" : "ic_sleep.png", active: isSleep },
    { act: "wind", label: "吹风", icon: "ic_wind.png" },
    { act: "eat", label: "干饭", emoji: "🍳" },
    { act: "tea", label: "喝茶", emoji: "🍵" },
    { act: "hum", label: "哼歌", icon: "ic_hum.png" },
    { act: "yawn", label: "打哈欠", icon: "ic_meowc.png" },
    { act: "walk", label: "开心散步", emoji: "🚶" },
    { act: "run", label: "撒欢奔跑", emoji: "💨" },
    { act: "lookback", label: "回头张望", emoji: "👀" },
    { act: "peek_pose", label: "趴着偷看", emoji: "🫣" },
    { act: "back", label: "背身看景", emoji: "🐈‍⬛" },
    { act: "bored", label: "犯懒伸腰", emoji: "🫠" },
    { act: "compact", label: isCompact ? "展开猫身" : "收成球 / 贴边", icon: "ic_compact.png", active: isCompact },
  ];

  const actCard = makeCard({
    iconImg: "ic_act.png",
    title: "角色互动动作试玩（全角色统一动效）",
    sub: "2D 小黑支持正版青色布绳拎起拖拽；全员 2D / 3D 角色均支持统一出场动画、撸猫手压扁充能弹出专属小跟班与完整动作编排",
    body: el(
      "div",
      { class: "sc-action-grid" },
      actions.map((a) =>
        el(
          "button",
          {
            type: "button",
            class: `sc-action-tile${a.active ? " active" : ""}`,
            onClick: () => {
              dispatchAction({ act: "pet-action", action: a.act });
              showToast(`已触发动作：${a.label}`);
            },
          },
          [
            el(
              "span",
              { class: "sc-action-orb" },
              a.icon
                ? el("img", { src: `assets/ui/menu/${a.icon}`, alt: "", draggable: "false" })
                : a.emoji || "✨",
            ),
            el("span", { class: "sc-action-label", text: a.label }),
          ],
        ),
      ),
    ),
  });

  const guardCard = makeCard({
    icon: "🛡",
    title: "交互细节与专注保护",
    body: [
      makeWatchDndRow(),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "睡着后点他才醒" }),
          el("div", { class: "sc-row-desc", text: "开启后宠物睡着时打字或移鼠标不会惊醒他，只有轻点他才会醒" }),
        ]),
        makeSwitch(!!toggles.sleepClickOnly, () => {
          state = { ...state, toggles: { ...toggles, sleepClickOnly: !toggles.sleepClickOnly } };
          dispatchAction({ act: "sleep-click-only" });
          renderContent();
        }),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "贴边躲猫猫" }),
          el("div", { class: "sc-row-desc", text: "平时只露出半张小脸贴在屏幕边缘偷看，敲字时探头出来" }),
        ]),
        makeSwitch(!!toggles.peek, () => {
          state = { ...state, toggles: { ...toggles, peek: !toggles.peek } };
          dispatchAction({ act: "peek" });
          renderContent();
        }),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "隐私保护模式" }),
          el("div", { class: "sc-row-desc", text: "录屏或共享屏幕时隐藏按键回显气泡与敏感标题" }),
        ]),
        makeSwitch(!!toggles.privacy, () => {
          state = { ...state, toggles: { ...toggles, privacy: !toggles.privacy } };
          dispatchAction({ act: "privacy" });
          renderContent();
        }),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "鼠标穿透锁定" }),
          el("div", { class: "sc-row-desc", text: "锁定位置并允许鼠标点击穿透宠物，操作底层软件不误触" }),
        ]),
        makeSwitch(!!toggles.lock, () => {
          state = { ...state, toggles: { ...toggles, lock: !toggles.lock } };
          dispatchAction({ act: "lock" });
          renderContent();
        }),
      ]),
    ],
  });

  return [kbdCard, buildSfxPackCard(), actCard, guardCard];
}

/* ── Tab 3: 桌面小跟班 ─────────────────────────────────────── */
function renderBuddiesTab() {
  const cfg = state.companionConfig || {};
  const enabled = !!cfg.enabled;
  const count = Math.max(3, Math.min(12, Number(cfg.count) || 6));
  const mode = cfg.mode || "always";
  const style = cfg.style || "auto";
  const buddyName = state.buddyName || "桌面小跟班";

  const countBadge = el("span", { class: "sc-badge", text: `${count} 只` });

  const mainCard = makeCard({
    iconImg: "ic_hx.png",
    title: `满屏桌面小跟班（当前：${style === "heixiu" ? "经典小黑球" : buddyName}）`,
    sub: "水豚噜噜→橘子怪、圣诞奶蛙→奶豆、乌萨奇→奶油兔团、Kitty→蝴蝶结喵团、轻松熊→蜂蜜熊团、迪莫→星光小灵、小黑→小黑球",
    right: makeSwitch(enabled, (next) => {
      state = { ...state, companionConfig: { ...cfg, enabled: next } };
      dispatchAction({ act: "companion-toggle", enabled: next });
      renderContent();
    }),
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label" }, ["巡游数量", countBadge]),
          el("div", { class: "sc-row-desc", text: "可同时在桌面底栏巡游、叠罗汉与合体的小跟班数量（3–12 只）" }),
        ]),
        el("div", { style: { width: "220px" } }, [
          el("input", {
            type: "range",
            class: "sc-range",
            min: "3",
            max: "12",
            step: "1",
            value: String(count),
            onInput: (e) => {
              const n = Number(e.target.value);
              countBadge.textContent = `${n} 只`;
              state = { ...state, companionConfig: { ...cfg, count: n } };
              dispatchAction({ act: "companion-config", config: { count: n } });
            },
          }),
        ]),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "出现时机" }),
          el("div", { class: "sc-row-desc", text: "常驻陪伴、空闲时溜出来玩，或仅在手动召唤时出现" }),
        ]),
        makeSeg(
          [
            { value: "always", label: "常驻" },
            { value: "idle", label: "闲时" },
            { value: "manual", label: "手动" },
          ],
          mode,
          (nextMode) => {
            state = { ...state, companionConfig: { ...cfg, mode: nextMode } };
            dispatchAction({ act: "companion-config", config: { mode: nextMode } });
            renderContent();
          },
        ),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "跟班形象" }),
          el("div", { class: "sc-row-desc", text: "跟随当前角色自动变身专属小跟班，或固定使用经典小黑球" }),
        ]),
        makeSeg(
          [
            { value: "auto", label: "跟随当前角色" },
            { value: "heixiu", label: "经典小黑球" },
          ],
          style,
          (nextStyle) => {
            state = { ...state, companionConfig: { ...cfg, style: nextStyle } };
            dispatchAction({ act: "companion-config", config: { style: nextStyle } });
            renderContent();
          },
        ),
      ]),
    ],
  });

  const tricks = [
    { act: "dispatch", emoji: "🐾", label: "派 1 只" },
    { act: "trick", emoji: "🎪", label: "随机变花样" },
    { act: "bowling", emoji: "🎳", label: "保龄球冲撞" },
    { act: "tower", emoji: "🗼", label: "叠罗汉" },
    { act: "merge_all", emoji: "🫧", label: "融合成大球" },
    { act: "sneeze", emoji: "💨", label: "打喷嚏四散" },
    { act: "recall_all", emoji: "🏠", label: "全部召回" },
  ];

  const tricksCard = makeCard({
    icon: "🎪",
    title: "桌面互动小玩法",
    sub: "点一下立刻在桌面上看小跟班表演（未开启满屏时会自动帮你打开）",
    body: el(
      "div",
      { class: "sc-action-grid" },
      tricks.map((tr) =>
        el(
          "button",
          {
            type: "button",
            class: "sc-action-tile",
            onClick: () => {
              if (!enabled && tr.act !== "recall_all") {
                state = { ...state, companionConfig: { ...cfg, enabled: true } };
                dispatchAction({ act: "companion-toggle", enabled: true });
              }
              dispatchAction({ act: "companion-action", action: tr.act });
              showToast(`小跟班：${tr.label}`);
            },
          },
          [
            el("span", { class: "sc-action-orb", text: tr.emoji }),
            el("span", { class: "sc-action-label", text: tr.label }),
          ],
        ),
      ),
    ),
  });

  return [mainCard, tricksCard];
}

/* ── Tab 6: 提醒与随手记（头顶云朵提醒 + 下班倒计时 + 休息提醒 + 随手记） ── */
function syncCloudToMain() {
  dispatchAction({ act: "reminder-sync" });
}

function renderToolsTab() {
  const cr = cloudStore.reload();
  const app = cr.appearance || { style: "handdrawn", size: "md" };
  const off = cr.offwork || {};
  const hab = cr.habits || {};
  const offRem = computeOffworkRemaining(off, Date.now());
  const todayStr = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();

  const sampleItem = CLOUD_SAMPLE_ITEMS.find((s) => s.id === sampleCloudId) || CLOUD_SAMPLE_ITEMS[0];
  const sampleText =
    sampleCloudId === "offwork" && off.enabled && offRem.active
      ? `🏠 ${offRem.label}`
      : sampleCloudId === "offwork"
        ? `🏠 ${off.bubbleText || "距离下班还剩"} 4小时 40分`
        : sampleItem.text;

  // 1. 头顶提醒总卡片（含气泡预览舞台 + 左右并排下班倒计时 / 喝水与休息提醒）
  const cloudCard = makeCard({
    iconImg: "ic_cloud.png",
    title: "头顶云朵提醒",
    sub: off.enabled ? `下班 ${off.time || "18:30"} · ${offRem.label || "已开启"}` : "在桌宠头顶轻柔显示下班倒计时、喝水/吃饭/起身与置顶待办",
    right: makeSwitch(cr.enabled !== false, (next) => {
      cloudStore.setEnabled(next);
      syncCloudToMain();
      renderContent();
    }),
    body: [
      // 气泡样子可视化实时预览区
      el("div", { class: "sc-row", style: { "padding-bottom": "4px" } }, [
        el("div", { class: "sc-row-label", text: "气泡样子" }),
        el("button", {
          type: "button",
          class: "sc-btn sc-btn-primary",
          text: "✨ 在桌面试看效果",
          onClick: () => {
            syncCloudToMain();
            dispatchAction({ act: "cloud-preview", text: sampleText });
            showToast("已在桌宠头顶展示气泡预览（持续 6 秒）");
          },
        }),
      ]),
      el("div", { class: "sc-cloud-layout" }, [
        el("div", { class: "sc-cloud-stage" }, [
          el("div", { class: "sc-cloud-demo" }, [
            el("img", { class: "sc-cloud-cat", src: "assets/ui/menu/ic_act.png", alt: "", draggable: "false" }),
            el("div", {
              class: "sc-cloud-bubble",
              dataset: { cloudStyle: app.style, cloudSize: app.size },
              text: sampleText,
            }),
          ]),
          el(
            "div",
            { class: "sc-cloud-samples" },
            CLOUD_SAMPLE_ITEMS.map((it) =>
              el("button", {
                type: "button",
                class: `sc-chip${sampleCloudId === it.id ? " active" : ""}`,
                text: it.label,
                onClick: () => {
                  sampleCloudId = it.id;
                  renderContent();
                },
              }),
            ),
          ),
        ]),
        el("div", { style: { display: "flex", "flex-direction": "column", "justify-content": "space-between", gap: "10px" } }, [
          el("div", {}, [
            el("div", { class: "sc-slider-head", style: { "margin-bottom": "7px" } }, el("span", { text: "样式" })),
            el(
              "div",
              { class: "sc-style-cards" },
              [
                { id: "handdrawn", ico: "☁️", label: "手绘云朵" },
                { id: "bamboo", ico: "🎋", label: "竹青小牌" },
                { id: "minimal", ico: "💊", label: "极简胶囊" },
              ].map((st) =>
                el(
                  "button",
                  {
                    type: "button",
                    class: `sc-style-card${app.style === st.id ? " active" : ""}`,
                    onClick: () => {
                      cloudStore.setAppearance({ style: st.id });
                      syncCloudToMain();
                      renderContent();
                    },
                  },
                  [el("span", { style: { "font-size": "18px" }, text: st.ico }), el("span", { text: st.label })],
                ),
              ),
            ),
          ]),
          el("div", { class: "sc-row", style: { "padding-top": "4px" } }, [
            el("span", { class: "sc-slider-edge", text: "大小" }),
            makeSeg(
              [
                { value: "sm", label: "小" },
                { value: "md", label: "中" },
                { value: "lg", label: "大" },
              ],
              app.size,
              (sz) => {
                cloudStore.setAppearance({ size: sz });
                syncCloudToMain();
                renderContent();
              },
            ),
          ]),
        ]),
      ]),

      // 左右并排双卡片：下班倒计时 + 喝水与休息提醒
      el("div", { class: "sc-two-col" }, [
        // 左：下班倒计时
        el("div", { class: "sc-subcard" }, [
          el("div", { class: "sc-row" }, [
            el("strong", { style: { "font-size": "13.5px" }, text: "下班倒计时" }),
            makeSwitch(!!off.enabled, (next) => {
              cloudStore.setOffwork({ enabled: next });
              syncCloudToMain();
              renderContent();
            }),
          ]),
          el("div", { class: "sc-row" }, [
            el("span", { class: "sc-slider-edge", text: "几点下班" }),
            el("input", {
              type: "time",
              class: "sc-input",
              value: off.time || "18:30",
              onChange: (e) => {
                cloudStore.setOffwork({ time: e.target.value, enabled: true });
                syncCloudToMain();
                renderContent();
              },
            }),
          ]),
          el(
            "div",
            { style: { display: "flex", gap: "6px", "flex-wrap": "wrap" } },
            ["17:30", "18:00", "18:30", "19:00"].map((tm) =>
              el("button", {
                type: "button",
                class: `sc-chip${off.time === tm ? " active" : ""}`,
                text: tm,
                onClick: () => {
                  cloudStore.setOffwork({ time: tm, enabled: true });
                  syncCloudToMain();
                  renderContent();
                },
              }),
            ),
          ),
          el("div", { class: "sc-row" }, [
            el("span", { class: "sc-slider-edge", text: "气泡文字" }),
            el("input", {
              type: "text",
              class: "sc-input",
              style: { flex: "1 1 120px" },
              maxlength: "24",
              value: off.bubbleText || "距下班",
              onChange: (e) => {
                cloudStore.setOffwork({ bubbleText: e.target.value || "距下班" });
                syncCloudToMain();
                renderContent();
              },
            }),
          ]),
          el(
            "div",
            { style: { display: "flex", gap: "6px", "flex-wrap": "wrap" } },
            [
              { label: "下班", text: "距离下班还剩" },
              { label: "放学", text: "距离放学还剩" },
              { label: "交稿", text: "距离交稿还剩" },
            ].map((p) =>
              el("button", {
                type: "button",
                class: `sc-chip${off.bubbleText === p.text ? " active" : ""}`,
                text: p.label,
                onClick: () => {
                  cloudStore.setOffwork({ bubbleText: p.text });
                  syncCloudToMain();
                  renderContent();
                },
              }),
            ),
          ),
          el("div", { class: "sc-row" }, [
            el("span", { class: "sc-slider-edge", text: "何时显示" }),
            makeSeg(
              [
                { value: "soon", label: "快到点显示" },
                { value: "always", label: "一直显示" },
              ],
              off.showMode || "soon",
              (showMode) => {
                cloudStore.setOffwork({ showMode });
                syncCloudToMain();
                renderContent();
              },
            ),
          ]),
          el("div", { class: "sc-row" }, [
            el("div", { style: { display: "flex", "align-items": "center", gap: "8px" } }, [
              el("span", { class: "sc-slider-edge", text: "只在工作日" }),
              makeSwitch(off.cycle !== "everyday", (wd) => {
                cloudStore.setOffwork({ cycle: wd ? "workday" : "everyday" });
                syncCloudToMain();
                renderContent();
              }),
            ]),
            el("div", { style: { display: "flex", "align-items": "center", gap: "8px" } }, [
              el("span", { class: "sc-slider-edge", text: "今天先跳过" }),
              makeSwitch(off.skipDate === todayStr, () => {
                cloudStore.skipOffworkToday();
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
        ]),

        // 右：喝水与休息提醒
        el("div", { class: "sc-subcard" }, [
          el("div", { class: "sc-row" }, [
            el("strong", { style: { "font-size": "13.5px" }, text: "喝水与休息提醒" }),
            el("div", { style: { display: "flex", "align-items": "center", gap: "7px" } }, [
              el("span", { class: "sc-slider-edge", text: "顺便做动作" }),
              makeSwitch(hab.withAction !== false, (next) => {
                cloudStore.setHabits({ withAction: next });
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
          // 喝水
          el("div", { class: "sc-habit-row" }, [
            el("div", {}, [
              el("div", { class: "sc-row-label", text: "💧 喝水" }),
              el("div", { class: "sc-row-desc", text: "定时提醒补口温水" }),
            ]),
            el("div", { class: "sc-habit-ctrl" }, [
              el(
                "select",
                {
                  class: "sc-select",
                  value: String(hab.waterMin || 60),
                  onChange: (e) => {
                    cloudStore.setHabits({ waterMin: Number(e.target.value), lastWaterAt: Date.now() });
                    syncCloudToMain();
                    renderContent();
                  },
                },
                [
                  { v: "30", t: "每 30 分钟" },
                  { v: "45", t: "每 45 分钟" },
                  { v: "60", t: "每 1 小时" },
                  { v: "90", t: "每 1.5 小时" },
                  { v: "120", t: "每 2 小时" },
                ].map((o) => el("option", { value: o.v, text: o.t, selected: String(hab.waterMin || 60) === o.v })),
              ),
              makeSwitch(Number(hab.waterMin) > 0, (on) => {
                cloudStore.setHabits({ waterMin: on ? 60 : 0, lastWaterAt: Date.now() });
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
          // 吃饭
          el("div", { class: "sc-habit-row" }, [
            el("div", {}, [
              el("div", { class: "sc-row-label", text: "🍚 吃饭" }),
              el("div", { class: "sc-row-desc", text: "午饭 / 晚饭按点提醒" }),
            ]),
            el("div", { class: "sc-habit-ctrl" }, [
              el("input", {
                type: "time",
                class: "sc-input sc-time-input",
                value: hab.mealLunch || "12:00",
                onChange: (e) => {
                  cloudStore.setHabits({ mealLunch: e.target.value });
                  syncCloudToMain();
                },
              }),
              el("input", {
                type: "time",
                class: "sc-input sc-time-input",
                value: hab.mealDinner || "18:30",
                onChange: (e) => {
                  cloudStore.setHabits({ mealDinner: e.target.value });
                  syncCloudToMain();
                },
              }),
              makeSwitch(!!hab.mealEnabled, (on) => {
                cloudStore.setHabits({ mealEnabled: on });
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
          // 起来活动
          el("div", { class: "sc-habit-row" }, [
            el("div", {}, [
              el("div", { class: "sc-row-label", text: "🙆 起来活动" }),
              el("div", { class: "sc-row-desc", text: "久坐伸懒腰歇歇眼" }),
            ]),
            el("div", { class: "sc-habit-ctrl" }, [
              el(
                "select",
                {
                  class: "sc-select",
                  value: String(hab.standMin || 45),
                  onChange: (e) => {
                    cloudStore.setHabits({ standMin: Number(e.target.value), lastStandAt: Date.now() });
                    syncCloudToMain();
                    renderContent();
                  },
                },
                [
                  { v: "30", t: "每 30 分钟" },
                  { v: "45", t: "每 45 分钟" },
                  { v: "60", t: "每 1 小时" },
                  { v: "90", t: "每 1.5 小时" },
                ].map((o) => el("option", { value: o.v, text: o.t, selected: String(hab.standMin || 45) === o.v })),
              ),
              makeSwitch(Number(hab.standMin) > 0, (on) => {
                cloudStore.setHabits({ standMin: on ? 45 : 0, lastStandAt: Date.now() });
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
          // 早点睡
          el("div", { class: "sc-habit-row" }, [
            el("div", {}, [
              el("div", { class: "sc-row-label", text: "🌙 早点睡" }),
              el("div", { class: "sc-row-desc", text: "夜深提醒关机睡觉" }),
            ]),
            el("div", { class: "sc-habit-ctrl" }, [
              el("input", {
                type: "time",
                class: "sc-input sc-time-input",
                value: hab.sleepTime || "23:30",
                onChange: (e) => {
                  cloudStore.setHabits({ sleepTime: e.target.value });
                  syncCloudToMain();
                },
              }),
              makeSwitch(!!hab.sleepTime, (on) => {
                cloudStore.setHabits({ sleepTime: on ? "23:30" : "" });
                syncCloudToMain();
                renderContent();
              }),
            ]),
          ]),
        ]),
      ]),
    ],
  });

  // 2. 自定义自然语言倒计时 & 随手记
  const remInput = el("input", {
    type: "text",
    class: "sc-input",
    style: { flex: "1 1 220px" },
    placeholder: "输入「10分看锅」「18:30 开会」或待办事项，回车即添加",
  });
  const submitRem = () => {
    const val = remInput.value.trim();
    if (!val) return;
    cloudStore.addInput(val);
    remInput.value = "";
    syncCloudToMain();
    renderContent();
    showToast("已添加到云朵提醒");
  };
  remInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitRem();
  });

  const activeTimers = (cr.timers || []).filter((t) => !t.fired);
  const todos = cr.todos || [];
  const notes = notesStore.reload();
  const noteInput = el("input", {
    type: "text",
    class: "sc-input",
    style: { flex: "1 1 220px" },
    placeholder: "随手记一条灵感或临时命令（纯本地存储）...",
  });
  const submitNote = () => {
    const val = noteInput.value.trim();
    if (!val) return;
    notesStore.upsert({ body: val });
    noteInput.value = "";
    renderContent();
  };
  noteInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitNote();
  });

  const notesCard = makeCard({
    icon: "📝",
    title: "自定义倒计时、头顶待办与随手记",
    sub: "支持自然语言识别时长/时刻，可将待办 📌 置顶挂在宠物头顶",
    body: [
      el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
        remInput,
        el("button", { type: "button", class: "sc-btn sc-btn-primary", text: "+ 添加提醒", onClick: submitRem }),
      ]),
      el(
        "div",
        { style: { display: "flex", gap: "6px", "flex-wrap": "wrap" } },
        REMINDER_PRESETS.map((p) =>
          el("button", {
            type: "button",
            class: "sc-chip",
            text: `⏱ ${p.label}`,
            onClick: () => {
              cloudStore.addPreset(p.id);
              syncCloudToMain();
              renderContent();
              showToast(`已开启：${p.label}`);
            },
          }),
        ),
      ),
      activeTimers.length || todos.length
        ? el("div", { class: "sc-list-items" }, [
            ...activeTimers.map((tm) =>
              el("div", { class: "sc-list-item" }, [
                el("span", { text: `⏱ ${formatCountdownShort(Math.max(0, tm.dueAt - Date.now()))} · ${tm.text}` }),
                el("button", {
                  type: "button",
                  class: "sc-btn",
                  text: "删除",
                  onClick: () => {
                    cloudStore.removeTimer(tm.id);
                    syncCloudToMain();
                    renderContent();
                  },
                }),
              ]),
            ),
            ...todos.map((td) =>
              el("div", { class: "sc-list-item" }, [
                el("span", { text: `${td.done ? "☑" : "☐"} ${td.text}` }),
                el("div", { style: { display: "flex", gap: "6px" } }, [
                  el("button", {
                    type: "button",
                    class: `sc-chip${td.pinned ? " active" : ""}`,
                    text: td.pinned ? "📌 已置顶" : "📌 挂头顶",
                    onClick: () => {
                      cloudStore.togglePinTodo(td.id);
                      syncCloudToMain();
                      renderContent();
                    },
                  }),
                  el("button", {
                    type: "button",
                    class: "sc-chip",
                    text: td.done ? "恢复" : "完成",
                    onClick: () => {
                      cloudStore.toggleTodo(td.id);
                      syncCloudToMain();
                      renderContent();
                    },
                  }),
                  el("button", {
                    type: "button",
                    class: "sc-chip",
                    text: "×",
                    onClick: () => {
                      cloudStore.removeTodo(td.id);
                      syncCloudToMain();
                      renderContent();
                    },
                  }),
                ]),
              ]),
            ),
          ])
        : null,
      el("div", { style: { display: "flex", gap: "8px", "padding-top": "6px", "border-top": "1px dashed var(--sc-line)" } }, [
        noteInput,
        el("button", { type: "button", class: "sc-btn", text: "保存随手记", onClick: submitNote }),
      ]),
      notes.length
        ? el(
            "div",
            { class: "sc-list-items" },
            notes.slice(0, 5).map((nt) =>
              el("div", { class: "sc-list-item" }, [
                el("span", { text: nt.body || nt.title }),
                el("button", {
                  type: "button",
                  class: "sc-chip",
                  text: "删除",
                  onClick: () => {
                    notesStore.remove(nt.id);
                    renderContent();
                  },
                }),
              ]),
            ),
          )
        : null,
    ],
  });

  return [cloudCard, notesCard];
}

function buildAiMonitorCard() {
  const toggles = state.toggles || {};
  const enc = state.encourage || { mode: "gentle", breakReminder: true };
  const aiTools = Array.isArray(state.aiTools) ? state.aiTools : [];

  return makeCard({
    icon: "🤖",
    title: "AI 编程陪伴与桌面数据小组件",
    sub: "实时监控 Claude Code / Codex / Cursor / Antigravity 等 12 款 AI 工具进度，并在完成时欢呼提醒",
    right: makeSwitch(!!toggles.ai, () => {
      state = { ...state, toggles: { ...toggles, ai: !toggles.ai } };
      dispatchAction({ act: "ai" });
      renderContent();
    }),
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "AI 提醒框形态" }),
          el("div", {
            class: "sc-row-desc",
            text:
              (state.aiHudStyle || "cloud") === "cloud"
                ? "☁️ 手绘云朵：真实多瓣漫画云 + 随角色自动切换右上角小徽章（橘子 / 奶豆 / 蝴蝶结 / 蜂蜜滴 / 星芒）"
                : state.aiHudStyle === "ears"
                  ? "🐾 角色轮廓：随角色自动变身专属耳朵与头饰轮廓（小黑猫耳 / 噜噜橘子 / 奶蛙圣诞帽 / 乌萨奇兔耳 / Kitty 蝴蝶结 / 轻松熊圆耳 / 迪莫星翼）"
                  : "✨ 零框浮字：彻底去掉底盒与边框，随角色变色的极光细线 + 电影字幕级无框浮字",
          }),
        ]),
        el("div", { style: { display: "flex", gap: "8px", "align-items": "center", "flex-wrap": "wrap" } }, [
          makeSeg(
            [
              { value: "cloud", label: "☁️ 手绘云朵" },
              { value: "ears", label: "🐾 角色轮廓" },
              { value: "whisper", label: "✨ 零框浮字" },
            ],
            state.aiHudStyle === "ears" || state.aiHudStyle === "whisper" ? state.aiHudStyle : "cloud",
            (mode) => {
              state = { ...state, aiHudStyle: mode };
              dispatchAction({ act: "ai-hud-style", mode });
              renderContent();
              showToast(`已切换 AI 提醒框形态：${mode === "cloud" ? "手绘云朵" : mode === "ears" ? "角色轮廓" : "零框浮字"}`);
            },
          ),
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: "▶ 试看动效",
            onClick: () => {
              dispatchAction({ act: "ai-hud-preview" });
              showToast("已在桌宠头顶演示：启动醒目 → 淡化半透明 → 完成高亮 ✨");
            },
          }),
        ]),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "运行期间自动淡化半透明" }),
          el("div", { class: "sc-row-desc", text: "刚启动与完成/待确认时清晰高亮；持续运行约 5 秒后自动淡化半透明不挡视线，悬停立刻恢复" }),
        ]),
        makeSwitch(state.aiHudAutoFade !== false, () => {
          const next = !(state.aiHudAutoFade !== false);
          state = { ...state, aiHudAutoFade: next };
          dispatchAction({ act: "ai-hud-autofade", enabled: next });
          renderContent();
        }),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "暖心陪伴模式" }),
          el("div", { class: "sc-row-desc", text: "控制 AI 任务完成或长时间专注时宠物的气泡互动频率" }),
        ]),
        makeSeg(
          [
            { value: "gentle", label: "轻柔陪伴" },
            { value: "status-only", label: "仅看进度" },
            { value: "silent", label: "安静静音" },
          ],
          enc.mode || "gentle",
          (mode) => {
            state = { ...state, encourage: { ...enc, mode } };
            dispatchAction({ act: "encourage-mode", mode });
            renderContent();
          },
        ),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "专注久坐暖心提醒" }),
          el("div", { class: "sc-row-desc", text: "连续高强度写代码一段时间后由宠物轻柔冒泡提醒休息" }),
        ]),
        makeSwitch(!!enc.breakReminder, () => {
          state = { ...state, encourage: { ...enc, breakReminder: !enc.breakReminder } };
          dispatchAction({ act: "encourage-break" });
          renderContent();
        }),
      ]),
      aiTools.length
        ? el(
            "div",
            { class: "sc-ai-tools-grid" },
            aiTools.map((tool) =>
              el(
                "button",
                {
                  type: "button",
                  class: `sc-ai-tool-chip${tool.enabled ? " on" : ""}`,
                  onClick: () => {
                    dispatchAction({ act: "ai-tool-toggle", aiId: tool.id });
                  },
                },
                [el("span", { text: tool.name }), el("span", { text: tool.enabled ? "✓" : "关" })],
              ),
            ),
          )
        : null,
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-label", text: "今日战报与桌面小组件" }),
        el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
          el("button", { type: "button", class: "sc-btn", text: "📊 今日 AI 战报", onClick: () => dispatchAction({ act: "vibe-card" }) }),
          el("button", {
            type: "button",
            class: "sc-btn",
            text: "🧾 Token 费用与速率",
            onClick: () => {
              activeTab = "ai";
              aiSubTab = "tokens";
              dispatchAction({ act: "refresh-token-analytics" });
              renderAll();
            },
          }),
          el("button", {
            type: "button",
            class: "sc-btn",
            text: "🔬 模型指纹检测",
            onClick: () => {
              activeTab = "ai";
              aiSubTab = "fingerprint";
              refreshLocalEndpoints(false);
              renderAll();
            },
          }),
          el("button", { type: "button", class: "sc-btn", text: "🔋 AI 额度卡片", onClick: () => dispatchAction({ act: "quota-widget" }) }),
          el("button", { type: "button", class: "sc-btn", text: "⚡ 战况桌卡", onClick: () => dispatchAction({ act: "vibe-widget" }) }),
          el("button", { type: "button", class: "sc-btn sc-btn-primary", text: "双卡片同屏", onClick: () => dispatchAction({ act: "both-widgets" }) }),
          el("button", { type: "button", class: "sc-btn", text: "关闭桌面卡片", onClick: () => dispatchAction({ act: "close-widgets" }) }),
        ]),
      ]),
    ],
  });
}

function renderAiTab() {
  const switcher = makeCard({
    icon: "🤖",
    title: "AI 编程陪伴、模型账单与指纹实验室",
    sub: "AI 进度提醒、按具体模型折算 $ 账单与实测速率、本地一键模型指纹测绘",
    right: makeSeg(
      [
        { value: "monitor", label: "🤖 监测与组件" },
        { value: "tokens", label: "📊 Token 账单" },
        { value: "fingerprint", label: "🔬 模型指纹检测" },
      ],
      aiSubTab,
      (next) => {
        aiSubTab = next;
        if (next === "tokens") dispatchAction({ act: "refresh-token-analytics" });
        if (next === "fingerprint" && !fpLab.discoveredOnce) refreshLocalEndpoints(false);
        renderContent();
      },
    ),
    body: [],
  });
  let bodyCards;
  if (aiSubTab === "tokens") bodyCards = renderTokensTab();
  else if (aiSubTab === "fingerprint") bodyCards = renderFingerprintTab();
  else bodyCards = [buildAiMonitorCard()];
  return [switcher, ...bodyCards];
}

/* ── Tab 5: Token 消耗分类账单、按模型折算 $ 与实测速率 ───────── */
const TOKEN_TOOL_COLORS = {
  antigravity: "#2d8a62",
  claude: "#c86d4f",
  codex: "#3b82a6",
  orca: "#1f9d8f",
  grok: "#b87638",
  cursor: "#7c68b8",
};

const USD_TO_CNY_REF = 7.2;

function fmtTok(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return String(Math.round(v));
}

function fmtUsdAmount(usdVal) {
  const usd = Math.max(0, Number(usdVal) || 0);
  if (usd >= 100) return `$${Math.round(usd)}`;
  if (usd >= 10) return `$${usd.toFixed(2)}`;
  if (usd >= 0.01) return `$${usd.toFixed(2)}`;
  if (usd >= 0.0005) return `$${usd.toFixed(4)}`;
  return usd > 0 ? "<$0.001" : "$0";
}

function fmtCnyApprox(usdVal) {
  const cny = Math.max(0, Number(usdVal) || 0) * USD_TO_CNY_REF;
  if (cny >= 100) return `≈ ¥${Math.round(cny)}`;
  if (cny >= 1) return `≈ ¥${cny.toFixed(1)}`;
  if (cny >= 0.01) return `≈ ¥${cny.toFixed(2)}`;
  return cny > 0 ? "≈ ¥0.01" : "≈ ¥0";
}

function fmtPricePerM(val) {
  const v = Number(val) || 0;
  if (v === 0) return "$0";
  if (Number.isInteger(v)) return `$${v}`;
  return v >= 1 ? `$${Number(v.toFixed(2))}` : `$${Number(v.toFixed(3))}`;
}

function fmtEstUsdFallback(input, cache, output) {
  return (Math.max(0, input) * 3 + Math.max(0, cache) * 0.3 + Math.max(0, output) * 15) / 1_000_000;
}

function fmtTurnTime(tsMs) {
  const d = new Date(Number(tsMs) || 0);
  if (!Number.isFinite(d.getTime()) || tsMs <= 0) return "--:--";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function renderTokensTab() {
  const data = state.tokenAnalytics;
  const report = tokenScope === "week" ? data?.summary : data?.today;
  const total = Number(report?.total_tokens) || 0;
  const inp = Number(report?.input_tokens) || 0;
  const cache = Number(report?.cache_tokens) || 0;
  const out = Number(report?.output_tokens) || 0;
  const turns = Number(report?.total_turns) || 0;
  const tools = Array.isArray(report?.tools) ? report.tools : [];
  const models = Array.isArray(report?.models) ? report.models : [];
  const daily = Array.isArray(data?.daily) ? data.daily : [];
  const recent = Array.isArray(data?.recent_turns) ? data.recent_turns : [];

  const exactUsd = typeof report?.est_cost_usd === "number"
    ? report.est_cost_usd
    : fmtEstUsdFallback(inp, cache, out);
  const cacheSavedUsd = Number(report?.cache_saved_usd) || 0;
  const avgTps = typeof report?.avg_tps === "number" && report.avg_tps > 0 ? report.avg_tps : null;
  const peakTps = typeof report?.peak_tps === "number" && report.peak_tps > 0 ? report.peak_tps : null;
  const speedSamples = Number(report?.speed_samples) || 0;

  const inPct = total > 0 ? Math.round((inp / total) * 100) : 0;
  const cachePct = total > 0 ? Math.round((cache / total) * 100) : 0;
  const outPct = total > 0 ? Math.max(out > 0 ? 1 : 0, 100 - inPct - cachePct) : 0;
  const estWords = out > 0 ? Math.round(out * 0.8) : 0;
  const wordsLabel = estWords >= 10_000 ? `约 ${(estWords / 10_000).toFixed(1)} 万字` : estWords > 0 ? `约 ${estWords.toLocaleString()} 字` : "0 字";

  const summaryCard = makeCard({
    icon: "📊",
    title: tokenScope === "week" ? `近 ${data?.days || 7} 日 AI Token 费用与速率汇总` : "今日 AI Token 费用与速率汇总",
    sub: data
      ? `按各具体模型 API 公开单价精准折算 · 纯本地扫描零上传 · 活跃 ${data.active_days || 0} 天`
      : "正在汇总本机 AI 对话日志…",
    right: el("div", { style: { display: "flex", gap: "8px", "align-items": "center", "flex-wrap": "wrap" } }, [
      makeSeg(
        [
          { value: "today", label: "今日汇总" },
          { value: "week", label: "近 7 日" },
        ],
        tokenScope,
        (next) => {
          tokenScope = next;
          renderContent();
        },
      ),
      el("button", {
        type: "button",
        class: "sc-btn",
        text: "🔄 刷新",
        onClick: () => {
          dispatchAction({ act: "refresh-token-analytics" });
          showToast("正在重新扫描本机 Token 费用与速率日志…");
        },
      }),
      el("button", {
        type: "button",
        class: "sc-btn sc-btn-primary",
        text: "🖼 生成战报分享图",
        onClick: () => dispatchAction({ act: "vibe-card" }),
      }),
    ]),
    body: [
      el("div", { class: "sc-tok-kpi-grid" }, [
        el("div", { class: "sc-tok-kpi is-primary" }, [
          el("span", { class: "sc-tok-kpi-label", text: "按模型折算费用" }),
          el("strong", { class: "sc-tok-kpi-val", text: fmtUsdAmount(exactUsd) }),
          el("span", {
            class: "sc-tok-kpi-sub",
            text: cacheSavedUsd >= 0.001
              ? `${fmtCnyApprox(exactUsd)} · 缓存省 ${fmtUsdAmount(cacheSavedUsd)}`
              : `${fmtCnyApprox(exactUsd)} · 按模型官方单价`,
          }),
        ]),
        el("div", { class: "sc-tok-kpi" }, [
          el("span", { class: "sc-tok-kpi-label", text: "总消耗 Token" }),
          el("strong", { class: "sc-tok-kpi-val is-in", text: fmtTok(total) }),
          el("span", { class: "sc-tok-kpi-sub", text: `${turns} 次调用 · 缓存命中 ${cachePct}%` }),
        ]),
        el("div", { class: "sc-tok-kpi" }, [
          el("span", { class: "sc-tok-kpi-label", text: "模型平均速率" }),
          el("strong", {
            class: "sc-tok-kpi-val is-cache",
            text: avgTps ? `${avgTps.toFixed(1)} tok/s` : "待采样",
          }),
          el("span", {
            class: "sc-tok-kpi-sub",
            text: peakTps
              ? `峰值 ${peakTps.toFixed(1)} tok/s · ${speedSamples} 轮实测`
              : "产生带耗时的模型响应后自动统计",
          }),
        ]),
        el("div", { class: "sc-tok-kpi" }, [
          el("span", { class: "sc-tok-kpi-label", text: "模型输出 (Output)" }),
          el("strong", { class: "sc-tok-kpi-val is-out", text: fmtTok(out) }),
          el("span", { class: "sc-tok-kpi-sub", text: `占比 ${outPct}% · ${wordsLabel}` }),
        ]),
      ]),
      // 三分类比例进度条 + 清晰图例
      el("div", { class: "sc-tok-split-wrap" }, [
        el("div", { class: "sc-tok-split-bar" }, total > 0
          ? [
              inp > 0 ? el("span", { class: "sc-tok-seg is-in", style: { width: `${Math.max(2, (inp / total) * 100)}%` }, title: `新增输入 ${fmtTok(inp)} (${inPct}%)` }) : null,
              cache > 0 ? el("span", { class: "sc-tok-seg is-cache", style: { width: `${Math.max(2, (cache / total) * 100)}%` }, title: `缓存复用 ${fmtTok(cache)} (${cachePct}%)` }) : null,
              out > 0 ? el("span", { class: "sc-tok-seg is-out", style: { width: `${Math.max(2, (out / total) * 100)}%` }, title: `模型输出 ${fmtTok(out)} (${outPct}%)` }) : null,
            ]
          : el("span", { class: "sc-tok-seg-empty" })),
        el("div", { class: "sc-tok-legend-row" }, [
          el("span", { class: "sc-tok-legend-item" }, [
            el("i", { class: "sc-tok-dot is-in" }),
            document.createTextNode(`新增输入 ${fmtTok(inp)} (${inPct}%)`),
          ]),
          el("span", { class: "sc-tok-legend-item" }, [
            el("i", { class: "sc-tok-dot is-cache" }),
            document.createTextNode(`缓存复用 ${fmtTok(cache)} (${cachePct}%)`),
          ]),
          el("span", { class: "sc-tok-legend-item" }, [
            el("i", { class: "sc-tok-dot is-out" }),
            document.createTextNode(`模型输出 ${fmtTok(out)} (${outPct}%)`),
          ]),
        ]),
        el("div", { class: "sc-tok-note", text: "计价口径：按各模型公开 API 单价（Claude Opus/Sonnet/Haiku、GPT-6/5/Codex/4o、Gemini Pro/Flash、DeepSeek、Grok、Qwen/Kimi/GLM 等）分别计算输入、缓存读/写与输出美元成本，并按 1 USD ≈ 7.2 CNY 给出人民币参考；订阅制工具（如 Pro/Max）此金额代表等效 API 算力价值。" }),
      ]),
    ],
  });

  // 近 7 日趋势柱状图（含每日美元消耗）
  const maxDayTotal = Math.max(1, ...daily.map((d) => Number(d.total_tokens) || 0));
  const chartCard = makeCard({
    icon: "📈",
    title: "近 7 日消耗与费用趋势（按日汇总）",
    sub: "柱高按当日总 Token 比例缩放，顶部展示总 Token 与等效美元，悬停可查看均速与明细",
    body: daily.length
      ? el(
          "div",
          { class: "sc-tok-chart" },
          daily.map((d, idx) => {
            const dTot = Number(d.total_tokens) || 0;
            const dIn = Number(d.input_tokens) || 0;
            const dCache = Number(d.cache_tokens) || 0;
            const dOut = Number(d.output_tokens) || 0;
            const dUsd = Number(d.est_cost_usd) || 0;
            const dTps = typeof d.avg_tps === "number" && d.avg_tps > 0 ? d.avg_tps : null;
            const hPct = dTot > 0 ? Math.max(8, Math.round((dTot / maxDayTotal) * 100)) : 3;
            const isToday = idx === daily.length - 1;
            const shortDate = String(d.date || "").slice(5);
            const tip = `${d.date}\n总计 ${fmtTok(dTot)}（${d.turns || 0} 次调用）\n等效费用 ${fmtUsdAmount(dUsd)} (${fmtCnyApprox(dUsd)})${dTps ? `\n实测均速 ${dTps.toFixed(1)} tok/s` : ""}\n新增输入 ${fmtTok(dIn)} · 缓存 ${fmtTok(dCache)} · 输出 ${fmtTok(dOut)}${d.top_tool ? `\n主力：${d.top_tool}` : ""}`;
            return el("div", { class: `sc-tok-col${isToday ? " is-today" : ""}`, title: tip }, [
              el("span", { class: "sc-tok-col-val", text: dTot > 0 ? fmtTok(dTot) : "0" }),
              el("span", { class: "sc-tok-col-usd", text: dUsd >= 0.005 ? fmtUsdAmount(dUsd) : "" }),
              el("div", { class: "sc-tok-col-track" }, [
                el("div", { class: "sc-tok-col-bar", style: { height: `${hPct}%` } }, dTot > 0
                  ? [
                      dOut > 0 ? el("span", { class: "sc-tok-col-seg is-out", style: { flex: String(Math.max(1, dOut)) } }) : null,
                      dIn > 0 ? el("span", { class: "sc-tok-col-seg is-in", style: { flex: String(Math.max(1, dIn)) } }) : null,
                      dCache > 0 ? el("span", { class: "sc-tok-col-seg is-cache", style: { flex: String(Math.max(1, dCache)) } }) : null,
                    ]
                  : null),
              ]),
              el("span", { class: "sc-tok-col-date", text: isToday ? "今天" : shortDate }),
            ]);
          }),
        )
      : el("div", { class: "sc-row-desc", text: "暂无最近 7 天本地 AI 消耗记录，开始任意 AI 对话后点击右上角刷新即可查看。" }),
  });

  // 按引擎 & 按模型分类双栏汇总（展示每个模型的单价、$ 费用与实测 tok/s）
  const breakdownCard = makeCard({
    icon: "🗂",
    title: "按引擎与模型分类（美元成本 · 实测速率）",
    sub: tokenScope === "week" ? "展示近 7 日各 AI 助手与具体模型的花费、单价档位与实测生成速率" : "展示今日各 AI 助手与具体模型的花费、单价档位与实测生成速率",
    body: el("div", { class: "sc-two-col" }, [
      el("div", { class: "sc-subcard" }, [
        el("strong", { style: { "font-size": "13px" }, text: "按 AI 助手分类" }),
        tools.length
          ? el(
              "div",
              { class: "sc-tok-rows" },
              tools.map((t) => {
                const pct = total > 0 ? Math.max(1, Math.round((t.total_tokens / total) * 100)) : 0;
                const col = TOKEN_TOOL_COLORS[t.id] || "#2d8a62";
                const tUsd = Number(t.est_cost_usd) || 0;
                const tAvg = typeof t.avg_tps === "number" && t.avg_tps > 0 ? t.avg_tps : null;
                const tPeak = typeof t.peak_tps === "number" && t.peak_tps > 0 ? t.peak_tps : null;
                return el("div", { class: "sc-tok-row" }, [
                  el("div", { class: "sc-tok-row-head" }, [
                    el("span", { class: "sc-tok-row-name" }, [
                      el("i", { class: "sc-tok-dot", style: { background: col } }),
                      document.createTextNode(t.name || t.id),
                      el("span", { class: "sc-tok-pill-mini", text: `${t.turns || 0} 次` }),
                    ]),
                    el("span", { class: "sc-tok-row-right" }, [
                      el("span", { class: "sc-tok-cost-pill", text: fmtUsdAmount(tUsd), title: `${fmtUsdAmount(tUsd)} (${fmtCnyApprox(tUsd)})` }),
                      el("strong", { class: "sc-tok-row-total", text: `${fmtTok(t.total_tokens)} (${pct}%)` }),
                    ]),
                  ]),
                  el("div", { class: "sc-tok-mini-track" }, [
                    el("span", { class: "sc-tok-mini-fill", style: { width: `${pct}%`, background: col } }),
                  ]),
                  el("div", { class: "sc-tok-row-meta-flex" }, [
                    el("span", {
                      class: "sc-tok-row-meta",
                      text: `入 ${fmtTok(t.input_tokens)} · 缓 ${fmtTok(t.cache_tokens)} · 出 ${fmtTok(t.output_tokens)}`,
                    }),
                    tAvg
                      ? el("span", {
                          class: "sc-tok-speed-pill",
                          text: tPeak && tPeak > tAvg + 1 ? `⚡ 均 ${tAvg.toFixed(1)} · 峰 ${tPeak.toFixed(1)} tok/s` : `⚡ ${tAvg.toFixed(1)} tok/s`,
                        })
                      : null,
                  ]),
                ]);
              }),
            )
          : el("div", { class: "sc-row-desc", text: "当前时间范围内暂无记录" }),
      ]),
      el("div", { class: "sc-subcard" }, [
        el("strong", { style: { "font-size": "13px" }, text: "按具体模型分类（单价 · 费用 · 速率）" }),
        models.length
          ? el(
              "div",
              { class: "sc-tok-rows" },
              models.slice(0, 10).map((m) => {
                const col = TOKEN_TOOL_COLORS[m.tool_id] || "#3b82a6";
                const mUsd = Number(m.est_cost_usd) || 0;
                const mSaved = Number(m.cache_saved_usd) || 0;
                const mAvg = typeof m.avg_tps === "number" && m.avg_tps > 0 ? m.avg_tps : null;
                const mPeak = typeof m.peak_tps === "number" && m.peak_tps > 0 ? m.peak_tps : null;
                const pIn = Number(m.price_input_per_m) || 0;
                const pCache = Number(m.price_cache_per_m) || 0;
                const pOut = Number(m.price_output_per_m) || 0;
                const rateText = pIn === 0 && pOut === 0
                  ? "本地免费"
                  : `${m.price_matched ? "" : "参考 "}${fmtPricePerM(pIn)}/${fmtPricePerM(pOut)} /M`;
                const rateTip = `${m.price_label || "参考单价"}：输入 ${fmtPricePerM(pIn)}/M · 缓存读 ${fmtPricePerM(pCache)}/M · 输出 ${fmtPricePerM(pOut)}/M`;
                return el("div", { class: "sc-tok-row sc-tok-model-row" }, [
                  el("div", { class: "sc-tok-row-head" }, [
                    el("span", { class: "sc-tok-row-name", title: `${m.model} (${m.tool_name})` }, [
                      el("i", { class: "sc-tok-dot", style: { background: col } }),
                      el("span", { class: "sc-tok-model-name", text: m.model }),
                    ]),
                    el("span", { class: "sc-tok-row-right" }, [
                      el("span", {
                        class: "sc-tok-cost-pill is-strong",
                        text: fmtUsdAmount(mUsd),
                        title: `${fmtUsdAmount(mUsd)} (${fmtCnyApprox(mUsd)})${mSaved >= 0.001 ? ` · 缓存省 ${fmtUsdAmount(mSaved)}` : ""}`,
                      }),
                      el("strong", { class: "sc-tok-row-total", text: fmtTok(m.total_tokens) }),
                    ]),
                  ]),
                  el("div", { class: "sc-tok-chip-line" }, [
                    el("span", { class: `sc-tok-rate-pill${m.price_matched ? "" : " is-fallback"}`, text: rateText, title: rateTip }),
                    mAvg
                      ? el("span", {
                          class: "sc-tok-speed-pill",
                          text: mPeak && mPeak > mAvg + 1
                            ? `⚡ 均 ${mAvg.toFixed(1)} · 峰 ${mPeak.toFixed(1)} tok/s`
                            : `⚡ 均 ${mAvg.toFixed(1)} tok/s`,
                          title: `基于 ${m.speed_samples || 1} 轮带耗时调用加权计算`,
                        })
                      : el("span", { class: "sc-tok-pill-mini", text: "速率待采样" }),
                  ]),
                  el("div", {
                    class: "sc-tok-row-meta",
                    text: `${m.tool_name} · ${m.turns || 0} 次 · 入 ${fmtTok(m.input_tokens)} · 缓 ${fmtTok(m.cache_tokens)} · 出 ${fmtTok(m.output_tokens)}${mSaved >= 0.005 ? ` · 缓省 ${fmtUsdAmount(mSaved)}` : ""}`,
                  }),
                ]);
              }),
            )
          : el("div", { class: "sc-row-desc", text: "当前时间范围内暂无模型级明细" }),
      ]),
    ]),
  });

  // 最近轮次流水记录（含实测速率 + 单轮费用）
  const recentCard = makeCard({
    icon: "🧾",
    title: `最近调用明细（最近 ${recent.length} 条）`,
    sub: "精确记录每次模型响应的新增输入、缓存命中、输出 Token、实测速率与按模型折算美元费用",
    body: recent.length
      ? el("div", { class: "sc-tok-ledger" }, [
          el("div", { class: "sc-tok-ledger-head" }, [
            el("span", { text: "时间" }),
            el("span", { text: "引擎 / 模型" }),
            el("span", { text: "输入 / 缓存 / 输出" }),
            el("span", { style: { "text-align": "right" }, text: "实测速率" }),
            el("span", { style: { "text-align": "right" }, text: "本轮费用" }),
          ]),
          ...recent.slice(0, 14).map((r) => {
            const rUsd = Number(r.est_cost_usd) || 0;
            return el("div", { class: "sc-tok-ledger-row" }, [
              el("span", { class: "sc-tok-ts", text: fmtTurnTime(r.timestamp_ms) }),
              el("span", { class: "sc-tok-engine", title: `${r.tool_name} · ${r.model}` }, [
                el("i", { class: "sc-tok-dot", style: { background: TOKEN_TOOL_COLORS[r.tool_id] || "#2d8a62" } }),
                el("span", { class: "sc-tok-model-name", text: r.model || r.tool_name }),
              ]),
              el("span", {
                class: "sc-tok-nums",
                text: `入 ${fmtTok(r.input_tokens)} · 缓 ${fmtTok(r.cache_tokens)} · 出 ${fmtTok(r.output_tokens)}`,
              }),
              el("span", {
                class: `sc-tok-tps${r.tps ? " has-tps" : ""}`,
                text: r.tps ? `${Number(r.tps).toFixed(1)} tok/s` : r.elapsed_secs ? `${r.elapsed_secs}s` : "—",
              }),
              el("span", {
                class: "sc-tok-usd-cell",
                text: fmtUsdAmount(rUsd),
                title: `${fmtUsdAmount(rUsd)} (${fmtCnyApprox(rUsd)})${r.price_matched ? "" : " · 参考均价"}`,
              }),
            ]);
          }),
        ])
      : el("div", { class: "sc-row-desc", text: "暂无最近调用明细" }),
  });

  return [summaryCard, chartCard, breakdownCard, recentCard];
}

/* ── AI 子页 3: 模型指纹与流式速率检测实验室（默认免密钥本机 Agent 直测） ── */
async function refreshLocalEndpoints(notify = false) {
  if (fpLab.discovering) return;
  fpLab.discovering = true;
  fpLab.discoveredOnce = true;
  if (activeTab === "ai" && aiSubTab === "fingerprint") renderContent();
  try {
    const bundle = await invoke("discover_fingerprint_targets");
    const agents = Array.isArray(bundle?.agents) ? bundle.agents : [];
    const endpoints = Array.isArray(bundle?.endpoints) ? bundle.endpoints : [];
    fpLab.agents = agents;
    fpLab.endpoints = endpoints;
    if (typeof bundle?.prompt_template === "string" && bundle.prompt_template) {
      fpLab.promptTemplate = bundle.prompt_template;
    }
    // 自动选中首个可用的本机 Agent（优先 Antigravity / Codex / Grok / Claude / Gemini）
    if (!fpLab.selectedAgentId || !agents.some((a) => a.agent_id === fpLab.selectedAgentId)) {
      const firstReady = agents.find((a) => a.available) || agents[0];
      if (firstReady) {
        fpLab.selectedAgentId = firstReady.agent_id;
        fpLab.agentModel = firstReady.default_model || "";
      }
    }
    if (endpoints.length > 0 && !fpLab.localSource && !fpLab.apiKey) {
      applyDiscoveredEndpoint(endpoints[0], false);
    }
    if (notify) {
      const readyCount = agents.filter((a) => a.available).length;
      showToast(
        readyCount > 0
          ? `已发现 ${readyCount} 个可免密钥直测的本机 Agent`
          : "未检测到本机可执行 CLI，可使用「粘贴对话回复」零密钥检测",
      );
    }
  } catch {
    if (notify) showToast("扫描本机 Agent 配置失败");
  } finally {
    fpLab.discovering = false;
    if (activeTab === "ai" && aiSubTab === "fingerprint" && !isTypingInField()) renderContent();
  }
}

function selectLocalAgent(agent, doRender = true) {
  fpLab.selectedAgentId = agent.agent_id;
  fpLab.agentModel = agent.default_model || "";
  fpLab.error = "";
  if (doRender) renderContent();
}

function applyDiscoveredEndpoint(ep, doRender = true) {
  fpLab.protocol = ep.protocol || "auto";
  fpLab.baseUrl = ep.base_url || "";
  fpLab.model = ep.model || "";
  fpLab.localSource = ep.source_id || "";
  fpLab.localHasKey = !!ep.has_key;
  fpLab.localKeyHint = ep.key_hint || "";
  fpLab.apiKey = "";
  fpLab.error = "";
  if (doRender) renderContent();
}

async function runLocalAgentProbeNow() {
  if (fpLab.running) return;
  const agent = fpLab.agents.find((a) => a.agent_id === fpLab.selectedAgentId);
  if (!agent) {
    fpLab.error = "请先选择一个本机 Agent（如 Antigravity / Codex / Grok）";
    renderContent();
    return;
  }
  if (!agent.available) {
    fpLab.error = `${agent.name} 未检测到本机可执行 CLI，请改选其他可直测 Agent，或切到「💬 粘贴对话回复」零密钥检测`;
    renderContent();
    return;
  }
  fpLab.running = true;
  fpLab.error = "";
  fpLab.report = null;
  renderContent();
  try {
    const report = await invoke("run_local_agent_fingerprint_probe", {
      request: {
        agent_id: agent.agent_id,
        model: String(fpLab.agentModel || "").trim() || null,
      },
    });
    if (report && typeof report === "object") {
      fpLab.report = report;
      showToast(`${agent.name} 检测完成：${report.verdict_title || "已生成报告"}`);
    } else {
      fpLab.error = "未收到检测报告，请确认在 VibePaw 桌面端运行";
    }
  } catch (err) {
    fpLab.error = typeof err === "string" ? err : err?.message || "本机 Agent 对话检测失败";
  } finally {
    fpLab.running = false;
    if (activeTab === "ai" && aiSubTab === "fingerprint") renderContent();
  }
}

async function runPasteReplyAnalysisNow() {
  if (fpLab.running) return;
  const replyText = String(fpLab.pasteReply || "").trim();
  if (!replyText) {
    fpLab.error = "请先复制上方探针提问发给任意 AI 窗口，再把 AI 返回的 JSON 粘贴到下方文本框";
    renderContent();
    return;
  }
  fpLab.running = true;
  fpLab.error = "";
  fpLab.report = null;
  renderContent();
  try {
    const report = await invoke("analyze_pasted_fingerprint_reply", {
      request: {
        declared_model: String(fpLab.pasteDeclaredModel || "").trim(),
        reply_text: replyText,
        source_label: String(fpLab.pasteSource || "").trim() || null,
      },
    });
    if (report && typeof report === "object") {
      fpLab.report = report;
      showToast(`离线分析完成：${report.verdict_title || "已生成报告"}`);
    }
  } catch (err) {
    fpLab.error = typeof err === "string" ? err : err?.message || "分析回复失败";
  } finally {
    fpLab.running = false;
    if (activeTab === "ai" && aiSubTab === "fingerprint") renderContent();
  }
}

async function runFingerprintProbeNow() {
  if (fpLab.running) return;
  const baseUrl = String(fpLab.baseUrl || "").trim();
  const model = String(fpLab.model || "").trim();
  if (!baseUrl || !model) {
    fpLab.error = "请先填写 API Base URL 与要核验的模型名称";
    renderContent();
    return;
  }
  fpLab.running = true;
  fpLab.error = "";
  fpLab.report = null;
  renderContent();
  try {
    const report = await invoke("run_model_fingerprint_probe", {
      request: {
        protocol: fpLab.protocol,
        base_url: baseUrl,
        model,
        api_key: fpLab.apiKey.trim() || null,
        local_source: fpLab.localSource || null,
      },
    });
    if (report && typeof report === "object") {
      fpLab.report = report;
      showToast(`检测完成：${report.verdict_title || "已生成报告"}`);
    } else {
      fpLab.error = "未收到检测报告，请确认在 VibePaw 桌面端运行";
    }
  } catch (err) {
    fpLab.error = typeof err === "string" ? err : err?.message || "检测请求失败";
  } finally {
    fpLab.running = false;
    if (activeTab === "ai" && aiSubTab === "fingerprint") renderContent();
  }
}

async function copyPromptToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("已复制指纹探针提问，直接粘贴到任意 AI 对话窗口发送即可 ✨");
  } catch {
    showToast("复制失败，请手动全选文本框内容复制");
  }
}

function renderFingerprintTab() {
  const activeAgent = fpLab.agents.find((a) => a.agent_id === fpLab.selectedAgentId) || null;
  const modeSwitcher = el("div", { class: "sc-fp-mode-bar" }, [
    makeSeg(
      [
        { value: "agent", label: "🤖 本机 Agent 免密钥直测" },
        { value: "paste", label: "💬 粘贴对话回复分析" },
        { value: "api", label: "🌐 自定义中转 API" },
      ],
      fpLab.mode,
      (next) => {
        fpLab.mode = next;
        fpLab.error = "";
        renderContent();
      },
    ),
  ]);

  let modeBody = [];

  if (fpLab.mode === "agent") {
    const agentCards = fpLab.agents.length
      ? el(
          "div",
          { class: "sc-fp-preset-row" },
          fpLab.agents.map((ag) => {
            const isSel = fpLab.selectedAgentId === ag.agent_id;
            return el(
              "button",
              {
                type: "button",
                class: `sc-fp-preset${isSel ? " active" : ""}${ag.available ? "" : " is-dim"}`,
                title: ag.note || ag.binary_hint || "",
                onClick: () => selectLocalAgent(ag, true),
              },
              [
                el("div", { class: "sc-fp-preset-head" }, [
                  el("strong", { class: "sc-fp-preset-title", text: ag.name }),
                  el("span", {
                    class: `sc-fp-tag${ag.available ? " is-ready" : ""}`,
                    text: ag.available ? "免密钥" : "未装 CLI",
                  }),
                ]),
                el("span", {
                  class: "sc-fp-preset-sub",
                  text: ag.default_model ? `默认：${ag.default_model}` : ag.auth_mode,
                }),
              ],
            );
          }),
        )
      : el("div", {
          class: "sc-row-desc",
          text: fpLab.discovering
            ? "正在自动扫描本机已安装的 Antigravity / Codex / Grok / Claude Code / Gemini CLI…"
            : "暂未发现本机 CLI Agent，可点右上角重新扫描，或切换「💬 粘贴对话回复分析」免密钥测试任意窗口。",
        });

    const modelPills = activeAgent && Array.isArray(activeAgent.models) && activeAgent.models.length
      ? el("div", { class: "sc-fp-model-chips" }, [
          el(
            "button",
            {
              type: "button",
              class: `sc-fp-mchip${!fpLab.agentModel ? " active" : ""}`,
              onClick: () => {
                fpLab.agentModel = "";
                renderContent();
              },
            },
            "默认当前模型",
          ),
          ...activeAgent.models.slice(0, 12).map((mid) =>
            el(
              "button",
              {
                type: "button",
                class: `sc-fp-mchip${fpLab.agentModel === mid ? " active" : ""}`,
                onClick: () => {
                  fpLab.agentModel = mid;
                  renderContent();
                },
              },
              mid,
            ),
          ),
        ])
      : null;

    modeBody = [
      agentCards,
      activeAgent
        ? el("div", { class: "sc-fp-form" }, [
            el("div", {
              class: activeAgent.available ? "sc-fp-privacy-pill" : "sc-fp-hint",
              text: activeAgent.available
                ? `🔒 免填 API Key：${activeAgent.note}`
                : `⚠️ ${activeAgent.note}`,
            }),
            modelPills,
            el("label", { class: "sc-fp-field" }, [
              el("span", { class: "sc-fp-label", text: "指定测试模型（留空即使用该 Agent 当前默认登录模型）" }),
              el("input", {
                type: "text",
                class: "sc-input",
                value: fpLab.agentModel,
                placeholder: activeAgent.default_model || "留空使用当前默认模型",
                onInput: (e) => {
                  fpLab.agentModel = e.target.value;
                },
              }),
            ]),
            el("div", { class: "sc-fp-actions" }, [
              el("span", {
                class: "sc-fp-hint",
                text: "在空临时只读目录中发送 1 轮无工具确定性对话（5 项推理/代码微探针），实时测绘真实 tok/s 与模型指纹。",
              }),
              el("button", {
                type: "button",
                class: "sc-btn sc-btn-primary",
                text: fpLab.running
                  ? `⏳ 正在向 ${activeAgent.name} 发送对话探针…`
                  : `🚀 免密钥发送对话开测`,
                disabled: fpLab.running || !activeAgent.available,
                onClick: () => runLocalAgentProbeNow(),
              }),
            ]),
          ])
        : null,
    ];
  } else if (fpLab.mode === "paste") {
    const promptTxt = fpLab.promptTemplate || "正在加载探针模板…";
    modeBody = [
      el("div", { class: "sc-fp-form" }, [
        el("div", { class: "sc-fp-privacy-pill", text: "💬 零密钥、零 CLI 依赖：把下面探针提问发给 Antigravity 窗口 / Cursor / Windsurf / 网页 AI，再把回复粘贴回来即可离线打分" }),
        el("div", { class: "sc-fp-field" }, [
          el("div", { class: "sc-fp-label-row" }, [
            el("span", { class: "sc-fp-label", text: "第 1 步：复制下面这条确定性指纹探针提问发给任意 AI" }),
            el("button", {
              type: "button",
              class: "sc-btn",
              text: "📋 一键复制探针提问",
              onClick: () => copyPromptToClipboard(promptTxt),
            }),
          ]),
          el("code", { class: "sc-fp-code", text: promptTxt }),
        ]),
        el("div", { class: "sc-fp-grid-2" }, [
          el("label", { class: "sc-fp-field" }, [
            el("span", { class: "sc-fp-label", text: "对方界面宣称的模型名（选填，用于家族交叉核验）" }),
            el("input", {
              type: "text",
              class: "sc-input",
              value: fpLab.pasteDeclaredModel,
              placeholder: "如 gemini-4-neon-high / claude-opus-5-5 / gpt-6.1-terra",
              onInput: (e) => {
                fpLab.pasteDeclaredModel = e.target.value;
              },
            }),
          ]),
          el("label", { class: "sc-fp-field" }, [
            el("span", { class: "sc-fp-label", text: "对话来源标签（选填）" }),
            el("input", {
              type: "text",
              class: "sc-input",
              value: fpLab.pasteSource,
              placeholder: "如 Antigravity / Cursor / 网页端",
              onInput: (e) => {
                fpLab.pasteSource = e.target.value;
              },
            }),
          ]),
        ]),
        el("label", { class: "sc-fp-field" }, [
          el("span", { class: "sc-fp-label", text: "第 2 步：把 AI 的完整回复粘贴到这里" }),
          el("textarea", {
            class: "sc-textarea",
            rows: "4",
            value: fpLab.pasteReply,
            placeholder: "{\"r_count\": 3, \"rev\": \"6202-waPebiV\", \"math\": 372, ...}",
            onInput: (e) => {
              fpLab.pasteReply = e.target.value;
            },
          }),
        ]),
        el("div", { class: "sc-fp-actions" }, [
          el("span", { class: "sc-fp-hint", text: "100% 本地离线核验：字符计数、精确反转、算术、逻辑三段论、Python 推导与自报家族交叉核验。" }),
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: fpLab.running ? "分析中…" : "🔬 立即离线分析指纹",
            disabled: fpLab.running,
            onClick: () => runPasteReplyAnalysisNow(),
          }),
        ]),
      ]),
    ];
  } else {
    // 模式 3：第三方中转 API / 本地 Ollama 直连（高级）
    modeBody = [
      el("div", { class: "sc-fp-preset-row" }, [
        ...fpLab.endpoints.map((ep) => {
          const isSel = fpLab.localSource === ep.source_id && fpLab.model === ep.model && fpLab.baseUrl === ep.base_url;
          return el(
            "button",
            {
              type: "button",
              class: `sc-fp-preset${isSel ? " active" : ""}`,
              title: ep.note || ep.base_url,
              onClick: () => applyDiscoveredEndpoint(ep, true),
            },
            [
              el("strong", { class: "sc-fp-preset-title", text: ep.label }),
              el("span", {
                class: "sc-fp-preset-sub",
                text: `${ep.model} · ${ep.has_key ? `密钥 ${ep.key_hint}` : ep.key_hint || "需填密钥"}`,
              }),
            ],
          );
        }),
        el(
          "button",
          {
            type: "button",
            class: `sc-fp-preset${!fpLab.localSource ? " active" : ""}`,
            onClick: () => {
              fpLab.localSource = "";
              fpLab.localHasKey = false;
              fpLab.localKeyHint = "";
              fpLab.error = "";
              renderContent();
            },
          },
          [
            el("strong", { class: "sc-fp-preset-title", text: "✏️ 自定义第三方中转" }),
            el("span", { class: "sc-fp-preset-sub", text: "排查中转站换模 / 伪流式" }),
          ],
        ),
      ]),
      fpLab.localSource && fpLab.localHasKey
        ? el("div", {
            class: "sc-fp-privacy-pill",
            text: `🔒 已绑定本机配置密钥（${fpLab.localKeyHint}）：检测时由 Rust 内存直连该配置域名，明文密钥不进入前端、不落盘`,
          })
        : null,
      el("div", { class: "sc-fp-form" }, [
        el("div", { class: "sc-fp-grid-2" }, [
          el("label", { class: "sc-fp-field" }, [
            el("span", { class: "sc-fp-label", text: "接口协议" }),
            makeSeg(
              [
                { value: "auto", label: "自动识别" },
                { value: "anthropic", label: "Anthropic" },
                { value: "openai", label: "OpenAI 兼容" },
              ],
              fpLab.protocol,
              (next) => {
                fpLab.protocol = next;
                renderContent();
              },
            ),
          ]),
          el("label", { class: "sc-fp-field" }, [
            el("span", { class: "sc-fp-label", text: "声明模型名 (Model ID)" }),
            el("input", {
              type: "text",
              class: "sc-input",
              value: fpLab.model,
              placeholder: "例如 claude-sonnet-4-6 / gpt-5.4 / deepseek-chat",
              onInput: (e) => {
                fpLab.model = e.target.value;
              },
            }),
          ]),
        ]),
        el("label", { class: "sc-fp-field" }, [
          el("span", { class: "sc-fp-label", text: "API Base URL（仅允许 https:// 或本机 127.0.0.1 / localhost）" }),
          el("input", {
            type: "text",
            class: "sc-input",
            value: fpLab.baseUrl,
            placeholder: "例如 https://api.anthropic.com 或 https://your-relay.com/v1",
            onInput: (e) => {
              fpLab.baseUrl = e.target.value;
            },
          }),
        ]),
        el("label", { class: "sc-fp-field" }, [
          el("div", { class: "sc-fp-label-row" }, [
            el("span", { class: "sc-fp-label", text: "API Key（仅本次检测驻留内存，绝不保存；不想填密钥请切回第 1 个标签）" }),
            fpLab.apiKey
              ? el("button", {
                  type: "button",
                  class: "sc-link-btn",
                  text: "清除输入",
                  onClick: () => {
                    fpLab.apiKey = "";
                    renderContent();
                  },
                })
              : null,
          ]),
          el("input", {
            type: "password",
            class: "sc-input",
            autocomplete: "off",
            spellcheck: "false",
            value: fpLab.apiKey,
            placeholder: fpLab.localSource && fpLab.localHasKey
              ? `留空即直接复用本机配置密钥（${fpLab.localKeyHint}），或在此填入临时密钥覆盖`
              : "sk-...（本机 Ollama 端点可留空）",
            onInput: (e) => {
              fpLab.apiKey = e.target.value;
            },
          }),
        ]),
        el("div", { class: "sc-fp-actions" }, [
          el("span", {
            class: "sc-fp-hint",
            text: "单次检测仅发送 1 条确定性微探针（< 320 tok，约 $0.001–$0.003），不记录聊天内容。",
          }),
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: fpLab.running ? "⏳ 正在流式测速与采集指纹…" : "🔬 开始 API 指纹检测",
            disabled: fpLab.running,
            onClick: () => runFingerprintProbeNow(),
          }),
        ]),
      ]),
    ];
  }

  const configCard = makeCard({
    icon: "🔬",
    title: "模型指纹与真实速率检测实验室",
    sub: "默认免 API Key 直接向本机 Antigravity / Codex / Grok / Claude Code 发送对话测试，亦支持粘贴回复离线分析与第三方中转测速",
    right: el("button", {
      type: "button",
      class: "sc-btn",
      text: fpLab.discovering ? "扫描中…" : "🔄 重新扫描本机 Agent",
      disabled: fpLab.discovering,
      onClick: () => refreshLocalEndpoints(true),
    }),
    body: [
      modeSwitcher,
      ...modeBody,
      fpLab.error
        ? el("div", { class: "sc-fp-error", text: `⚠️ ${fpLab.error}` })
        : null,
    ],
  });

  const cards = [configCard];
  if (fpLab.report) {
    const rep = fpLab.report;
    const m = rep.metrics || {};
    const verdictCls = rep.verdict === "consistent"
      ? "is-pass"
      : rep.verdict === "mismatch_warning"
        ? "is-fail"
        : "is-warn";
    const verdictIcon = rep.verdict === "consistent" ? "✅" : rep.verdict === "mismatch_warning" ? "🚨" : "⚠️";
    const statusBadgeText = { pass: "✓ 通过", warn: "⚠ 注意", fail: "✗ 异常", info: "ℹ 信息" };
    const protoLabel = String(rep.protocol_used || "").startsWith("local-agent:")
      ? "本机 Agent 免密钥对话直测"
      : rep.protocol_used === "paste-reply"
        ? "离线粘贴回复指纹分析"
        : rep.protocol_used === "anthropic"
          ? "Anthropic Messages SSE"
          : "OpenAI Chat Completions SSE";

    const reportCard = makeCard({
      icon: "📋",
      title: `指纹体检报告 · ${rep.endpoint_host || "目标模型"}`,
      sub: `${protoLabel}${m.status_code ? ` · HTTP ${m.status_code}` : ""}`,
      body: [
        el("div", { class: `sc-fp-verdict ${verdictCls}` }, [
          el("div", { class: "sc-fp-verdict-head" }, [
            el("strong", { text: `${verdictIcon} ${rep.verdict_title}` }),
            el("span", { class: "sc-fp-score", text: `置信分 ${rep.score} / 100` }),
          ]),
          el("div", { class: "sc-fp-verdict-sub", text: rep.summary }),
        ]),
        el("div", { class: "sc-tok-kpi-grid" }, [
          el("div", { class: "sc-tok-kpi is-primary" }, [
            el("span", { class: "sc-tok-kpi-label", text: "实测生成速率" }),
            el("strong", {
              class: "sc-tok-kpi-val",
              text: typeof m.stream_tps === "number" ? `${m.stream_tps.toFixed(1)} tok/s` : "离线模式",
            }),
            el("span", {
              class: "sc-tok-kpi-sub",
              text: typeof m.stream_tps !== "number"
                ? "切到本机 Agent 直测可测速率"
                : m.pseudo_stream_suspected
                  ? `⚠ 疑似缓冲/伪流式 · ${m.chunk_count || 0} 分片`
                  : `✓ 实测样本 · ${m.chunk_count || 0} 分片`,
            }),
          ]),
          el("div", { class: "sc-tok-kpi" }, [
            el("span", { class: "sc-tok-kpi-label", text: "首字延迟 / 总耗时" }),
            el("strong", {
              class: "sc-tok-kpi-val is-in",
              text: m.ttft_ms != null ? `${m.ttft_ms} ms` : m.total_ms ? `${m.total_ms} ms` : "—",
            }),
            el("span", {
              class: "sc-tok-kpi-sub",
              text: m.gen_ms ? `模型段 ${m.gen_ms}ms · 总 ${m.total_ms || 0}ms` : `总耗时 ${m.total_ms || 0} ms`,
            }),
          ]),
          el("div", { class: "sc-tok-kpi" }, [
            el("span", { class: "sc-tok-kpi-label", text: "实际响应模型" }),
            el("strong", {
              class: "sc-tok-kpi-val sc-fp-model-val",
              text: rep.returned_model || "（未返回）",
              title: `声明：${rep.declared_model} → 返回：${rep.returned_model}`,
            }),
            el("span", { class: "sc-tok-kpi-sub", text: `声明：${rep.declared_model}` }),
          ]),
          el("div", { class: "sc-tok-kpi" }, [
            el("span", { class: "sc-tok-kpi-label", text: "本轮探针用量" }),
            el("strong", {
              class: "sc-tok-kpi-val is-out",
              text: `出 ${m.output_tokens || 0} tok`,
            }),
            el("span", {
              class: "sc-tok-kpi-sub",
              text: m.reasoning_tokens
                ? `含思考 ${m.reasoning_tokens} · 估 ${fmtUsdAmount(m.est_probe_cost_usd)}`
                : `估 ${fmtUsdAmount(m.est_probe_cost_usd)} · ${m.price_label || "参考单价"}`,
            }),
          ]),
        ]),
        el(
          "div",
          { class: "sc-fp-checks" },
          (Array.isArray(rep.checks) ? rep.checks : []).map((chk) =>
            el("div", { class: `sc-fp-check is-${chk.status || "info"}` }, [
              el("div", { class: "sc-fp-check-head" }, [
                el("strong", { text: chk.title }),
                el("span", {
                  class: `sc-fp-badge is-${chk.status || "info"}`,
                  text: statusBadgeText[chk.status] || "ℹ 信息",
                }),
              ]),
              el("div", { class: "sc-fp-check-detail", text: chk.detail }),
            ]),
          ),
        ),
        Array.isArray(rep.evidence) && rep.evidence.length
          ? el("div", { class: "sc-fp-evidence" }, [
              el("strong", { style: { "font-size": "12px" }, text: "原始链路与采样证据" }),
              el(
                "ul",
                { class: "sc-fp-ev-list" },
                rep.evidence.map((line) => el("li", { text: line })),
              ),
            ])
          : null,
        rep.reply_preview
          ? el("div", { class: "sc-fp-preview" }, [
              el("span", { class: "sc-fp-label", text: "探针回复片段预览" }),
              el("code", { class: "sc-fp-code", text: rep.reply_preview }),
            ])
          : null,
        el("div", { class: "sc-tok-note", text: rep.caveat }),
      ],
    });
    cards.push(reportCard);
  }

  return cards;
}

/* ── 卡片构件: 机械键盘音包 + 高刷免打扰 + 工坊导入 + 桥接 ───── */
function buildSfxPackCard() {
  const toggles = state.toggles || {};
  const sfxOn = !!toggles.sfx;
  const sfxPack = state.sfxPack || "wood";

  const packColors = {
    wood: "#a36e42",
    mahjong: "#4ca874",
    rain: "#4c95d6",
    brown: "#7c5234",
    blue: "#4374d9",
    typewriter: "#646d7a",
  };

  return makeCard({
    iconImg: "ic_sing.png",
    title: "机械键盘音包与按键声效",
    sub: "6 套高质感机械轴体合成音包，按角色独立记忆，点击即刻试听",
    right: el("div", { style: { display: "flex", "align-items": "center", gap: "10px" } }, [
      el("button", {
        type: "button",
        class: "sc-btn",
        text: "▶ 试听当前音包",
        onClick: () => dispatchAction({ act: "sfx-preview", pack: sfxPack }),
      }),
      makeSwitch(sfxOn, () => {
        state = { ...state, toggles: { ...toggles, sfx: !sfxOn } };
        dispatchAction({ act: "sfx" });
        renderContent();
      }),
    ]),
    body: el(
      "div",
      { class: "sc-pack-grid" },
      KEY_SOUND_PACKS.map((pk) => {
        const isAct = sfxPack === pk.id;
        return el(
          "button",
          {
            type: "button",
            class: `sc-pack-card${isAct ? " active" : ""}`,
            onClick: () => {
              state = { ...state, sfxPack: pk.id };
              dispatchAction({ act: "sfx-pack", pack: pk.id });
              renderContent();
            },
          },
          [
            el("div", { style: { display: "flex", "align-items": "center", gap: "8px" } }, [
              el("span", { class: "sc-pack-dot", style: { background: packColors[pk.id] || "#1d4438" } }),
              el("div", {}, [
                el("div", { style: { "font-weight": "800", "font-size": "13px" }, text: pk.name }),
                el("div", { style: { "font-size": "11px", color: "var(--sc-ink-muted)" }, text: pk.desc || "轻脆机械声" }),
              ]),
            ]),
            el("span", { class: "sc-badge", text: isAct ? "使用中" : "试听" }),
          ],
        );
      }),
    ),
  });
}

function buildPerfCard() {
  const fpsCap = Number(state.fpsCap) || 60;
  return makeCard({
    icon: "⚡",
    title: "高刷帧率与看剧免打扰",
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "动画渲染帧率上限" }),
          el("div", { class: "sc-row-desc", text: "高刷显示器可开启 120 / 240fps 获得丝滑拖尾，日常办公推荐 60fps 更省电" }),
        ]),
        makeSeg(
          [
            { value: 60, label: "60fps 省电" },
            { value: 120, label: "120fps 顺滑" },
            { value: 240, label: "240fps 极速" },
          ],
          fpsCap,
          (fps) => {
            state = { ...state, fpsCap: fps };
            dispatchAction({ act: "fps-cap", fps });
            renderContent();
          },
        ),
      ]),
      makeWatchDndRow(),
    ],
  });
}

function buildWorkshopImportCard() {
  const impArea = el("textarea", {
    class: "sc-textarea",
    placeholder: "粘贴 3D 创意工坊领养码（VIBEPET1:...）或自定义角色 / 主题 JSON...",
  });

  return makeCard({
    icon: "🎨",
    title: "3D 创意工坊与自创宠导入",
    sub: "在线捏专属 3D 桌宠，或把社区作品一键领养上桌",
    body: [
      el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
        el("button", { type: "button", class: "sc-btn sc-btn-primary", text: "🎨 打开 3D 创意工坊", onClick: () => dispatchAction({ act: "workshop-open" }) }),
        el("button", { type: "button", class: "sc-btn", text: "🏠 逛工坊广场", onClick: () => dispatchAction({ act: "plaza-open" }) }),
        el("button", { type: "button", class: "sc-btn", text: "📋 从剪贴板导入", onClick: () => dispatchAction({ act: "import-clip" }) }),
        el("button", { type: "button", class: "sc-btn", text: "📂 选择 JSON 文件", onClick: () => dispatchAction({ act: "theme-import" }) }),
      ]),
      impArea,
      el("div", { style: { display: "flex", "justify-content": "space-between", "align-items": "center", gap: "8px" } }, [
        el("span", {
          class: "sc-row-desc",
          text: state.customThemeName ? `当前已应用主题：${state.customThemeName}` : "支持 VIBEPET1 领养码与 VibePaw JSON",
        }),
        el("div", { style: { display: "flex", gap: "8px" } }, [
          state.customThemeName
            ? el("button", {
                type: "button",
                class: "sc-btn",
                text: "恢复默认主题",
                onClick: () => dispatchAction({ act: "theme-reset" }),
              })
            : null,
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: "✨ 立即导入上桌",
            onClick: () => {
              const raw = impArea.value.trim();
              if (!raw) {
                showToast("请先粘贴领养码或 JSON 内容");
                return;
              }
              dispatchAction({ act: "workshop-import-text", text: raw });
              impArea.value = "";
              showToast("正在导入自创宠 / 主题...");
            },
          }),
        ]),
      ]),
    ],
  });
}

function buildDevBridgeCard() {
  const agentOn = !!state.agentApi?.enabled;
  return makeCard({
    icon: "🔌",
    title: "直播 OBS、MCP 与本机 Agent 捏宠桥接",
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "🪄 本机 Agent 捏宠接口" }),
          el("div", {
            class: "sc-row-desc",
            text: agentOn
              ? `已监听 127.0.0.1:${Number(state.agentApi?.port) || 27520} · 允许本机 AI 实时捏宠上桌`
              : "默认关闭 · 开启后可让 Claude / Codex 直接为你生成并热更新 3D 桌宠",
          }),
        ]),
        makeSwitch(agentOn, () => dispatchAction({ act: "agent-api-toggle" })),
      ]),
      agentOn
        ? el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
            el("button", { type: "button", class: "sc-btn", text: "复制 Agent 提示词", onClick: () => { dispatchAction({ act: "agent-api-copy-prompt" }); showToast("已复制提示词"); } }),
            el("button", { type: "button", class: "sc-btn", text: "重置本机密钥", onClick: () => { dispatchAction({ act: "agent-api-rotate" }); showToast("已重置密钥"); } }),
          ])
        : null,
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "OBS 透明直播源 & MCP 配置" }),
          el("div", { class: "sc-row-desc", text: "一键复制透明背景浏览器源地址，或将 VibePaw 接入 MCP 工具链" }),
        ]),
        el("div", { style: { display: "flex", gap: "8px" } }, [
          el("button", { type: "button", class: "sc-btn", text: "复制 OBS 地址", onClick: () => { dispatchAction({ act: "obs-copy" }); showToast("已复制 OBS 透明源地址"); } }),
          el("button", { type: "button", class: "sc-btn", text: "复制 MCP 配置", onClick: () => { dispatchAction({ act: "mcp-copy" }); showToast("已复制 MCP 配置"); } }),
        ]),
      ]),
    ],
  });
}

/* ── 独立子页: 桌面装饰（窗台花园 / 图标烟花秀 / 冬日飘雪 / 动态指针） ── */
function renderDecorTab() {
  const gcfg = {
    enabled: false,
    catScale: 1.15,
    lawnDensity: 0.55,
    plantScale: 1.15,
    density: 1,
    santaOutfit: false,
    autoWaterWork: true,
    ...(state.gardenConfig || {}),
  };
  const gardenOn = !!gcfg.enabled;

  const fwState = state.fireworks || {};
  const fwCfg = {
    layer: "topmost",
    volume: 0.68,
    dimmer: 0.28,
    durationSec: 22,
    autoCelebrateAi: false,
    blessingText: "",
    ...(fwState.config || {}),
  };
  const fwPlaying = !!fwState.playing;
  const fwIconCount = Number(fwState.iconCount || 0);

  const scfg = {
    enabled: !!state.snowEnabled,
    targetFlakes: 340,
    flakeSizeScale: 1.0,
    driftDepth: 24,
    windBias: 0,
    snowOnWindows: true,
    snowOnDock: true,
    garlandsEnabled: true,
    windowGarlands: false,
    garlandPreset: 0,
    garlandTwinkle: 0.45,
    christmasTreesEnabled: true,
    autoClear: true,
    santaWithReindeer: true,
    snowballsEnabled: true,
    audioEnabled: false,
    saveBattery: false,
    ...(state.snowConfig || {}),
  };
  const snowOn = !!(state.snowEnabled ?? scfg.enabled);

  const toggleGardenSmart = (next) => {
    const hadSnow = next && snowOn;
    state = {
      ...state,
      gardenConfig: { ...gcfg, enabled: next },
      ...(hadSnow ? { snowEnabled: false, snowConfig: { ...scfg, enabled: false } } : {}),
    };
    dispatchAction({ act: "garden-toggle", enabled: next });
    renderAll();
    showToast(
      next
        ? hadSnow
          ? "🌱 窗口种草已开启（已自动收起冬日飘雪避免窗沿重叠）"
          : "🌱 窗口种草与草帽园丁猫已就位"
        : "已收起窗口种草",
    );
  };

  const toggleSnowSmart = (next) => {
    const hadGarden = next && gardenOn;
    state = {
      ...state,
      snowEnabled: next,
      snowConfig: { ...scfg, enabled: next },
      ...(hadGarden ? { gardenConfig: { ...gcfg, enabled: false } } : {}),
    };
    dispatchAction({ act: "snow-toggle", enabled: next });
    renderAll();
    showToast(
      next
        ? hadGarden
          ? "❄️ 冬日飘雪已开启（已自动收起窗口种草避免窗沿重叠）"
          : "❄️ 冬日飘雪已开启"
        : "已关闭冬日飘雪",
    );
  };

  const makeDecorTile = ({ id, icon, title, desc, statusText, statusOn, control }) => {
    const ctrlWrap = el("div", {
      onClick: (e) => e.stopPropagation(),
    }, [control]);
    return el(
      "div",
      {
        class: `sc-decor-tile${decorSubTab === id ? " active" : ""}`,
        role: "button",
        tabindex: "0",
        onClick: () => {
          decorSubTab = id;
          renderContent();
        },
        onKeydown: (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            decorSubTab = id;
            renderContent();
          }
        },
      },
      [
        el("div", { class: "sc-decor-tile-head" }, [
          el("div", { class: "sc-decor-tile-left" }, [
            el("span", { class: "sc-decor-tile-ico", text: icon }),
            el("span", { class: "sc-decor-tile-title", text: title }),
          ]),
          ctrlWrap,
        ]),
        el("div", { class: "sc-decor-tile-desc", text: desc }),
        el("div", { class: "sc-decor-tile-foot" }, [
          el("span", { class: `sc-decor-status${statusOn ? " is-on" : ""}`, text: statusText }),
          el("span", {
            class: "sc-row-desc",
            text: decorSubTab === id ? "▼ 下方正在编辑" : "点击展开设置",
          }),
        ]),
      ],
    );
  };

  const switcherCard = makeCard({
    icon: "✨",
    title: "桌面动态装饰总览",
    sub: "窗沿场景（窗口种草 ↔ 冬日飘雪）智能互斥防重叠；桌面小球始终显示在雪堆与草坪前方",
    body: [
      el("div", { class: "sc-decor-grid" }, [
        makeDecorTile({
          id: "garden",
          icon: "🌱",
          title: "窗口种草",
          desc: "活动窗口顶缘苔藓草坪、12 种三阶花卉、彩蝶与草帽园丁猫",
          statusText: gardenOn ? "● 已开启" : "未开启",
          statusOn: gardenOn,
          control: makeSwitch(gardenOn, toggleGardenSmart, "开启或关闭窗口种草"),
        }),
        makeDecorTile({
          id: "fireworks",
          icon: "🎆",
          title: "软件图标烟花秀",
          desc: "本机软件图标按标志色升空绽放，播完自动收起零常驻开销",
          statusText: fwPlaying ? "● 燃放中" : fwIconCount > 0 ? `就绪 ${fwIconCount} 图标` : "按需燃放",
          statusOn: fwPlaying,
          control: el("button", {
            type: "button",
            class: `sc-btn${fwPlaying ? " sc-btn-danger" : " sc-btn-primary"}`,
            text: fwPlaying ? "⏹ 停止" : "🎆 燃放",
            onClick: () => {
              if (fwPlaying) {
                state = { ...state, fireworks: { ...fwState, playing: false } };
                dispatchAction({ act: "fireworks-stop" });
                renderAll();
                showToast("正在平滑收尾烟花演出");
              } else {
                state = { ...state, fireworks: { ...fwState, playing: true } };
                dispatchAction({
                  act: "fireworks-launch",
                  mode: fwCfg.durationSec === 0 ? "continuous" : "show",
                  text: fwCfg.blessingText || "",
                });
                renderAll();
                showToast("🎆 软件图标烟花秀已升空！按 Esc 可随时收尾");
              }
            },
          }),
        }),
        makeDecorTile({
          id: "snow",
          icon: "❄️",
          title: "桌面冬日飘雪",
          desc: "全屏雪花、窗沿积雪、节庆彩灯圣诞树与雪球小游戏",
          statusText: snowOn ? "● 已开启" : "未开启",
          statusOn: snowOn,
          control: makeSwitch(snowOn, toggleSnowSmart, "开启或关闭冬日飘雪"),
        }),
        makeDecorTile({
          id: "cursor",
          icon: "🖱",
          title: "动态鼠标指针",
          desc: "7 套 17 态高精动态指针与拖尾，支持一键还原系统指针",
          statusText: "独立指针工坊",
          statusOn: false,
          control: el("button", {
            type: "button",
            class: "sc-btn",
            text: "打开工坊",
            onClick: () => dispatchAction({ act: "cursor-studio" }),
          }),
        }),
      ]),
    ],
  });

  if (decorSubTab === "garden") {
    const patchGarden = (patch, rerender = false) => {
      state = { ...state, gardenConfig: { ...gcfg, ...patch } };
      dispatchAction({ act: "garden-config", config: patch });
      if (rerender) renderContent();
    };
    const catScalePct = Math.round((Number(gcfg.catScale) || 1.15) * 100);
    const catScaleBadge = el("span", { class: "sc-badge", text: `${catScalePct}%` });
    const lawnPct = Math.round(Number(gcfg.lawnDensity ?? 0.55) * 100);
    const lawnBadge = el("span", { class: "sc-badge", text: `${lawnPct}%` });
    const plantScalePct = Math.round((Number(gcfg.plantScale) || 1.15) * 100);
    const plantScaleBadge = el("span", { class: "sc-badge", text: `${plantScalePct}%` });

    const gardenCard = makeCard({
      icon: "🌱",
      title: "窗口种草 · 窗台花园与草帽园丁猫",
      sub: "窗口顶缘青苔草坪、12 种三阶花卉、彩蝶追逐与 26 动作草帽小黑猫（macOS & Windows）",
      right: makeSwitch(gardenOn, toggleGardenSmart, "开启或关闭窗口种草"),
      body: [
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "⌨️ 敲代码 / AI 完工自动浇花" }),
            el("div", {
              class: "sc-row-desc",
              text: "敲键盘积累进度与 AI 编程工具完工时，草帽猫自动提壶浇水催花，让窗台随工作进度盛放",
            }),
          ]),
          makeSwitch(
            gcfg.autoWaterWork !== false,
            (next) => patchGarden({ autoWaterWork: next }, true),
            "敲代码与 AI 完工自动浇花",
          ),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🌼 花卉种植密度" }),
            el("div", {
              class: "sc-row-desc",
              text: "右键草坪可种下 12 种花卉、替换品种或拔除，自动记忆花圃布局",
            }),
          ]),
          makeSeg(
            [
              { value: 0, label: "稀疏" },
              { value: 1, label: "标准" },
              { value: 2, label: "茂密" },
            ],
            Number(gcfg.density ?? 1),
            (v) => patchGarden({ density: v }, true),
          ),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🐱 园丁猫体型", catScaleBadge]),
            el("div", { class: "sc-row-desc", text: "悬停 0.3s 可摸头呼噜，拖拽抛甩后会顺着窗口侧边爬回窗台" }),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "85%" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "85",
            max: "210",
            step: "5",
            value: String(Math.max(85, Math.min(210, catScalePct))),
            onInput: (e) => {
              const pct = Number(e.target.value);
              catScaleBadge.textContent = `${pct}%`;
              patchGarden({ catScale: Number((pct / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "210%" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🌿 草坪浓密度", lawnBadge]),
            el("div", { class: "sc-row-desc", text: "调节窗口顶缘青苔与风动草叶层次，设为 0% 可仅保留花卉与小猫" }),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "0%" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0",
            max: "100",
            step: "5",
            value: String(Math.max(0, Math.min(100, lawnPct))),
            onInput: (e) => {
              const pct = Number(e.target.value);
              lawnBadge.textContent = `${pct}%`;
              patchGarden({ lawnDensity: Number((pct / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "100%" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🌺 花朵缩放", plantScaleBadge]),
            el("div", { class: "sc-row-desc", text: "自由微调窗台花卉的绽放大小" }),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "70%" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "70",
            max: "260",
            step: "5",
            value: String(Math.max(70, Math.min(260, plantScalePct))),
            onInput: (e) => {
              const pct = Number(e.target.value);
              plantScaleBadge.textContent = `${pct}%`;
              patchGarden({ plantScale: Number((pct / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "260%" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🎅 圣诞草帽套装" }),
            el("div", { class: "sc-row-desc", text: "为草帽园丁猫换上红白圣诞帽与节日围巾（右键小猫也能切换）" }),
          ]),
          makeSwitch(
            !!gcfg.santaOutfit,
            (next) => patchGarden({ santaOutfit: next }, true),
            "切换圣诞套装",
          ),
        ]),
        el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap", "align-items": "center" } }, [
          el("button", {
            type: "button",
            class: "sc-btn sc-btn-primary",
            text: "💧 马上浇水",
            onClick: () => {
              dispatchAction({ act: "garden-action", action: "water_now" });
              showToast("💧 草帽猫提壶去浇花啦！");
            },
          }),
          el("button", {
            type: "button",
            class: "sc-btn",
            text: "🦋 唤一只蝴蝶",
            onClick: () => {
              dispatchAction({ act: "garden-action", action: "summon_butterfly" });
              showToast("🦋 一只彩蝶飞来窗台啦");
            },
          }),
          el("button", {
            type: "button",
            class: "sc-btn",
            text: "🌱 重置花圃",
            onClick: () => {
              dispatchAction({ act: "garden-action", action: "reset_garden" });
              showToast("🌱 已重新随机布置窗台花圃");
            },
          }),
        ]),
      ],
    });

    return [switcherCard, gardenCard];
  }

  if (decorSubTab === "fireworks") {
    const patchFireworks = (patch, rerender = false) => {
      state = {
        ...state,
        fireworks: {
          ...fwState,
          config: { ...fwCfg, ...patch },
        },
      };
      dispatchAction({ act: "fireworks-config", config: patch });
      if (rerender) renderContent();
    };
    const fwVolPct = Math.round(Number(fwCfg.volume ?? 0.68) * 100);
    const fwVolBadge = el("span", { class: "sc-badge", text: `${fwVolPct}%` });
    const fwDimPct = Math.round(Number(fwCfg.dimmer ?? 0.28) * 100);
    const fwDimBadge = el("span", { class: "sc-badge", text: `${fwDimPct}%` });
    const blessingInput = el("input", {
      type: "text",
      class: "sc-input",
      placeholder: "可选：如「Bug 清零 · 顺利上线」，会在烟花高潮点亮夜空",
      maxlength: "40",
      value: fwCfg.blessingText || "",
      style: { flex: "1", "min-width": "200px" },
      onChange: (e) => {
        patchFireworks({ blessingText: e.target.value.trim() }, false);
      },
    });

    const fireworksCard = makeCard({
      icon: "🎆",
      title: "软件图标烟花秀",
      sub: fwIconCount > 0
        ? `已在本机就绪 ${fwIconCount} 个软件图标 · 按各自图标主色升空绽放，按 Esc 随时收尾`
        : "把本机已装软件图标发射上夜空，按图标标志色绽放 6 种礼花弹（macOS & Windows · 按 Esc 随时停）",
      right: el("div", { style: { display: "flex", gap: "8px", "align-items": "center" } }, [
        el("button", {
          type: "button",
          class: "sc-btn",
          text: "✨ 6 发小礼炮",
          onClick: () => {
            dispatchAction({ act: "fireworks-launch", mode: "salvo", text: blessingInput.value.trim() });
            showToast("✨ 已点燃 6 发图标礼炮！");
          },
        }),
        fwPlaying
          ? el("button", {
              type: "button",
              class: "sc-btn sc-btn-danger",
              text: "⏹ 停止燃放",
              onClick: () => {
                state = { ...state, fireworks: { ...fwState, playing: false } };
                dispatchAction({ act: "fireworks-stop" });
                renderContent();
                showToast("正在平滑收尾烟花演出");
              },
            })
          : el("button", {
              type: "button",
              class: "sc-btn sc-btn-primary",
              text: "🎆 开始燃放",
              onClick: () => {
                state = { ...state, fireworks: { ...fwState, playing: true } };
                dispatchAction({
                  act: "fireworks-launch",
                  mode: fwCfg.durationSec === 0 ? "continuous" : "show",
                  text: blessingInput.value.trim(),
                });
                renderContent();
                showToast("🎆 软件图标烟花秀已升空！按 Esc 可随时收尾");
              },
            }),
      ]),
      body: [
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "层级模式" }),
            el("div", {
              class: "sc-row-desc",
              text: fwCfg.layer === "desktop"
                ? "桌面底层：在工作窗口背后轻柔绽放，不挡屏幕阅读（始终鼠标穿透）"
                : "置顶演出：全屏沉浸绽放且位于桌宠背后，和你与桌宠一起看烟花（始终鼠标穿透）",
            }),
          ]),
          makeSeg(
            [
              { value: "topmost", label: "📌 置顶" },
              { value: "desktop", label: "🖥 桌面" },
            ],
            fwCfg.layer || "topmost",
            (v) => patchFireworks({ layer: v }, true),
          ),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "演出时长" }),
            el("div", { class: "sc-row-desc", text: "有限演出播完自动销毁覆层，待机零内存零 CPU；持续模式可按 Esc 停止" }),
          ]),
          makeSeg(
            [
              { value: 15, label: "15 秒" },
              { value: 22, label: "22 秒" },
              { value: 45, label: "45 秒" },
              { value: 0, label: "持续连放" },
            ],
            Number(fwCfg.durationSec ?? 22),
            (v) => patchFireworks({ durationSec: v }, true),
          ),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🔊 烟花音效音量", fwVolBadge]),
            el("div", { class: "sc-row-desc", text: "纯 WebAudio 实时合成升空呼啸、远空闷响与火花噼啪（带左右声道定位）" }),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "静音" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0",
            max: "100",
            step: "5",
            value: String(Math.max(0, Math.min(100, fwVolPct))),
            onInput: (e) => {
              const pct = Number(e.target.value);
              fwVolBadge.textContent = `${pct}%`;
              patchFireworks({ volume: Number((pct / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "100%" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🌙 背景变暗", fwDimBadge]),
            el("div", { class: "sc-row-desc", text: "适度压暗背景并点亮夜空微星，让图标烟花色泽更立体通透" }),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "0%" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0",
            max: "75",
            step: "5",
            value: String(Math.max(0, Math.min(75, fwDimPct))),
            onInput: (e) => {
              const pct = Number(e.target.value);
              fwDimBadge.textContent = `${pct}%`;
              patchFireworks({ dimmer: Number((pct / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "75%" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🤖 AI 完工自动放 6 发图标礼炮" }),
            el("div", { class: "sc-row-desc", text: "默认关闭；开启后每当 AI 编程助手完成一轮任务，自动点燃一场迷你图标礼炮庆祝" }),
          ]),
          makeSwitch(
            !!fwCfg.autoCelebrateAi,
            (next) => patchFireworks({ autoCelebrateAi: next }, true),
            "AI 完工自动放图标礼炮",
          ),
        ]),
        el("div", { class: "sc-row", style: { gap: "10px", "flex-wrap": "wrap" } }, [
          el("div", { class: "sc-row-info", style: { flex: "0 0 auto" } }, [
            el("div", { class: "sc-row-label", text: "✨ 夜空祝福语" }),
          ]),
          blessingInput,
        ]),
        el("div", {
          class: "sc-row-desc",
          style: { opacity: "0.75" },
          text: "🔒 纯本机只读提取应用图标（macOS 读「应用程序」无需桌面权限，Windows 读桌面/开始菜单快捷方式），绝不移动文件或上传任何信息。",
        }),
      ],
    });

    return [switcherCard, fireworksCard];
  }

  if (decorSubTab === "snow") {
    const patchSnow = (patch, rerender = false) => {
      state = { ...state, snowConfig: { ...scfg, ...patch } };
      dispatchAction({ act: "snow-config", config: patch });
      if (rerender) renderContent();
    };
    const flakesVal = Math.round(Number(scfg.targetFlakes ?? 340));
    const flakesBadge = el("span", { class: "sc-badge", text: String(flakesVal) });
    const sizeVal = Number(scfg.flakeSizeScale ?? 1);
    const sizeBadge = el("span", { class: "sc-badge", text: `${sizeVal.toFixed(2)}×` });
    const depthVal = Math.round(Number(scfg.driftDepth ?? 24));
    const depthBadge = el("span", { class: "sc-badge", text: `${depthVal}px` });
    const windVal = Number(scfg.windBias ?? 0);
    const formatWind = (v) => (v <= -0.08 ? `左风 ${v.toFixed(2)}` : v >= 0.08 ? `右风 ${v.toFixed(2)}` : "静风");
    const windBadge = el("span", { class: "sc-badge", text: formatWind(windVal) });
    const twinklePct = Math.round(Number(scfg.garlandTwinkle ?? 0.45) * 100);
    const twinkleBadge = el("span", { class: "sc-badge", text: `${twinklePct}%` });

    const snowCard = makeCard({
      icon: "❄️",
      title: "桌面冬日飘雪",
      sub: "满屏飘雪参数、节日彩灯、雪球工坊与冬日小游戏一站式控制",
      right: makeSwitch(snowOn, toggleSnowSmart, "开启或关闭冬日飘雪"),
      body: [
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["❄️ 雪花密度", flakesBadge]),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "40" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "40",
            max: "950",
            step: "10",
            value: String(Math.max(40, Math.min(950, flakesVal))),
            onInput: (e) => {
              const v = Number(e.target.value);
              flakesBadge.textContent = String(v);
              patchSnow({ targetFlakes: v }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "950" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["✨ 雪花大小", sizeBadge]),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "0.55×" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0.55",
            max: "1.65",
            step: "0.05",
            value: String(Math.max(0.55, Math.min(1.65, sizeVal))),
            onInput: (e) => {
              const v = Number(e.target.value);
              sizeBadge.textContent = `${v.toFixed(2)}×`;
              patchSnow({ flakeSizeScale: Number(v.toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "1.65×" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🏔 积雪厚度", depthBadge]),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "10" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "10",
            max: "48",
            step: "2",
            value: String(Math.max(10, Math.min(48, depthVal))),
            onInput: (e) => {
              const v = Number(e.target.value);
              depthBadge.textContent = `${v}px`;
              patchSnow({ driftDepth: v }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "48" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["🌬 风力风向", windBadge]),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "左风" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "-1",
            max: "1",
            step: "0.05",
            value: String(Math.max(-1, Math.min(1, windVal))),
            onInput: (e) => {
              const v = Number(e.target.value);
              windBadge.textContent = formatWind(v);
              patchSnow({ windBias: Number(v.toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "右风" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🪟 窗口顶部与底栏积雪" }),
            el("div", { class: "sc-row-desc", text: "雪花会在打开的窗口顶边与 Dock / 任务栏上慢慢堆积" }),
          ]),
          makeSwitch(!!scfg.snowOnWindows, (v) => patchSnow({ snowOnWindows: v, snowOnDock: v }, true)),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🎄 节日彩灯、窗沿灯串与圣诞树" }),
            el("div", { class: "sc-row-desc", text: "在桌面顶部与底边点亮节日灯串与迷你圣诞树" }),
          ]),
          makeSwitch(!!scfg.garlandsEnabled, (v) => patchSnow({ garlandsEnabled: v, christmasTreesEnabled: v }, true)),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "💡 彩灯配色主题" }),
          ]),
          makeSeg(
            [
              { value: 0, label: "经典" },
              { value: 1, label: "暖光" },
              { value: 2, label: "冰晶" },
              { value: 3, label: "糖果" },
            ],
            Number(scfg.garlandPreset ?? 0),
            (v) => patchSnow({ garlandPreset: v }, true),
          ),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label" }, ["✨ 彩灯闪烁强度", twinkleBadge]),
          ]),
        ]),
        el("div", { class: "sc-slider-wrap" }, [
          el("span", { class: "sc-slider-edge", text: "常亮" }),
          el("input", {
            type: "range",
            class: "sc-range",
            min: "0",
            max: "100",
            step: "5",
            value: String(Math.max(0, Math.min(100, twinklePct))),
            onInput: (e) => {
              const v = Number(e.target.value);
              twinkleBadge.textContent = `${v}%`;
              patchSnow({ garlandTwinkle: Number((v / 100).toFixed(2)) }, false);
            },
          }),
          el("span", { class: "sc-slider-edge", text: "闪烁" }),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🪟 窗口边缘彩灯" }),
            el("div", { class: "sc-row-desc", text: "为桌面活动窗口顶边挂上同款节庆彩灯" }),
          ]),
          makeSwitch(!!scfg.windowGarlands, (v) => patchSnow({ windowGarlands: v }, true)),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "⛄ 允许滚雪球、铲雪车与雪橇" }),
            el("div", { class: "sc-row-desc", text: "支持滚雪球叠雪人、自动定时清雪与圣诞老人雪橇巡游" }),
          ]),
          makeSwitch(!!scfg.snowballsEnabled, (v) => patchSnow({ snowballsEnabled: v, autoClear: v, santaWithReindeer: v }, true)),
        ]),
        el("div", { class: "sc-row" }, [
          el("div", { class: "sc-row-info" }, [
            el("div", { class: "sc-row-label", text: "🔊 飘雪音效与省电模式" }),
            el("div", { class: "sc-row-desc", text: "开启轻柔冬日环境音效（右侧可随时切省电 30fps）" }),
          ]),
          el("div", { style: { display: "flex", "align-items": "center", gap: "10px" } }, [
            el("button", {
              type: "button",
              class: `sc-btn${scfg.saveBattery ? " sc-btn-primary" : ""}`,
              text: scfg.saveBattery ? "🔋 省电已开" : "🔋 省电 30fps",
              onClick: () => patchSnow({ saveBattery: !scfg.saveBattery }, true),
            }),
            makeSwitch(!!scfg.audioEnabled, (v) => patchSnow({ audioEnabled: v }, true)),
          ]),
        ]),
        el("div", { style: { display: "flex", gap: "8px", "flex-wrap": "wrap" } }, [
          el("button", { type: "button", class: "sc-btn sc-btn-primary", text: "🌨 暴雪爆发", onClick: () => dispatchAction({ act: "snow-action", action: "snow_burst" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🪟 摇落积雪", onClick: () => dispatchAction({ act: "snow-action", action: "shake_off" }) }),
          el("button", { type: "button", class: "sc-btn", text: "☃️ 一键堆雪人", onClick: () => dispatchAction({ act: "snow-action", action: "build_snowman" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🦌 召唤雪橇", onClick: () => dispatchAction({ act: "snow-action", action: "reindeer_now" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🏠 雪球工坊", onClick: () => dispatchAction({ act: "snow-action", action: "snow_workshop" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🎳 雪球保龄球", onClick: () => dispatchAction({ act: "snow-action", action: "snow_bowling" }) }),
          el("button", { type: "button", class: "sc-btn", text: "⚪ 雪球合成", onClick: () => dispatchAction({ act: "snow-action", action: "snow_merge" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🌙 圣诞夜邮", onClick: () => dispatchAction({ act: "snow-action", action: "night_route" }) }),
          el("button", { type: "button", class: "sc-btn", text: "🧹 收起工坊", onClick: () => { dispatchAction({ act: "snow-action", action: "close_workshop" }); dispatchAction({ act: "snow-action", action: "stop_night_route" }); } }),
        ]),
      ],
    });

    return [switcherCard, snowCard];
  }

  // cursor sub-tab
  const cursorCard = makeCard({
    icon: "🖱",
    title: "动态鼠标指针美化与拖尾",
    sub: "7 套高精 17 态动态鼠标指针与灵动拖尾（2D 小黑已自动复用 3D 小黑「月光巡游」整套指针）",
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "✨ 指针工坊预览与一键换装" }),
          el("div", { class: "sc-row-desc", text: "支持实时试看全部 17 种系统指针状态、自定义拖尾粒子密度与一键还原系统默认指针" }),
        ]),
        el("button", {
          type: "button",
          class: "sc-btn sc-btn-primary",
          text: "打开指针工坊",
          onClick: () => dispatchAction({ act: "cursor-studio" }),
        }),
      ]),
    ],
  });

  return [switcherCard, cursorCard];
}

/* ── Tab 7: 系统与关于 ─────────────────────────────────────── */
function renderSystemTab() {
  const autoOn = !!state.autostart?.enabled;
  const hasPerm = !!state.permission;
  const presenceOn = !!state.toggles?.presence;
  const u = state.updateInfo || {};
  const updateText = u.installing
    ? `正在更新 ${u.percent != null ? `${u.percent}%` : "..."}`
    : u.checking
      ? "正在检查更新..."
      : u.available && u.version
        ? `立即升级到 v${u.version}`
        : u.message || "检查更新";

  const sysCard = makeCard({
    icon: "⚙️",
    title: "启动、权限与在线状态",
    body: [
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "开机自动启动 VibePaw" }),
          el("div", { class: "sc-row-desc", text: "登录桌面后静默唤起你的桌宠陪伴工作" }),
        ]),
        makeSwitch(autoOn, () => dispatchAction({ act: "autostart" })),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label" }, [
            "全局键鼠输入监控权限",
            el("span", { class: "sc-badge", text: hasPerm ? "✓ 已就绪" : "待开启" }),
          ]),
          el("div", { class: "sc-row-desc", text: "用于实时响应键盘打字与鼠标眼神追视，所有事件仅在本机处理绝不上传" }),
        ]),
        el("div", { style: { display: "flex", gap: "8px" } }, [
          el("button", { type: "button", class: "sc-btn", text: "⌨ 试一下键鼠响应", onClick: () => dispatchAction({ act: "try-input" }) }),
          !hasPerm
            ? el("button", { type: "button", class: "sc-btn sc-btn-primary", text: "去系统设置开启", onClick: () => dispatchAction({ act: "perm" }) })
            : null,
        ]),
      ]),
      el("div", { class: "sc-row" }, [
        el("div", { class: "sc-row-info" }, [
          el("div", { class: "sc-row-label", text: "匿名在线计数（联网）" }),
          el("div", { class: "sc-row-desc", text: "仅发送临时会话编号与宠物类型用于官网在线统计，绝不上传按键或任何隐私内容" }),
        ]),
        makeSwitch(presenceOn, () => dispatchAction({ act: "presence-toggle" })),
      ]),
    ],
  });

  const aboutCard = makeCard({
    icon: "💚",
    title: `关于 VibePaw v${state.appVersion || "2.1.3"}`,
    sub: "你的桌面 2D & 3D 键盘宠伙伴 · 开源协议 GPL-3.0-only",
    body: [
      el("div", { style: { display: "flex", gap: "10px", "flex-wrap": "wrap", "align-items": "center" } }, [
        el("button", { type: "button", class: "sc-btn sc-btn-primary", text: `🔄 ${updateText}`, onClick: () => dispatchAction({ act: "update" }) }),
        el("button", { type: "button", class: "sc-btn", text: "⭐ 给 VibePaw 点个 Star", onClick: () => dispatchAction({ act: "github" }) }),
        el("button", {
          type: "button",
          class: "sc-btn sc-btn-danger",
          style: { "margin-left": "auto" },
          text: "退出 VibePaw",
          onClick: () => dispatchAction({ act: "quit" }),
        }),
      ]),
      makeHdAssetsCapsule(),
      el("div", {
        class: "sc-row-desc",
        style: { "margin-top": "8px", opacity: "0.78" },
        text: "开源致谢：窗台花园与草帽园丁猫互动及美术素材源自 buyicxp/window-gardener（MIT License），保留原许可于 src/assets/gardener/LICENSE-MIT.txt。",
      }),
    ],
  });

  const sysSwitcher = makeCard({
    icon: "⚙️",
    title: "系统与偏好中心",
    sub: "性能帧率、全屏免打扰、设置页外观主题与开发者桥接统一管理",
    right: makeSeg(
      [
        { value: "general", label: "⚡ 常规与性能" },
        { value: "visual", label: "🎨 窗口外观" },
        { value: "about", label: "🔌 桥接与关于" },
      ],
      systemSubTab,
      (next) => {
        systemSubTab = next;
        renderContent();
      },
    ),
    body: [],
  });

  if (systemSubTab === "visual") {
    return [sysSwitcher, buildWindowVisualCard()];
  }
  if (systemSubTab === "about") {
    return [sysSwitcher, buildDevBridgeCard(), aboutCard];
  }
  return [sysSwitcher, buildPerfCard(), sysCard];
}

function renderContent() {
  let cards = [];
  if (activeTab === "appearance") cards = renderAppearanceTab();
  else if (activeTab === "actions") cards = renderActionsTab();
  else if (activeTab === "buddies") cards = renderBuddiesTab();
  else if (activeTab === "decor") cards = renderDecorTab();
  else if (activeTab === "ai") cards = renderAiTab();
  else if (activeTab === "tools") cards = renderToolsTab();
  else cards = renderSystemTab();

  contentEl.replaceChildren(...cards);
}

function renderAll() {
  applyUiVisuals();
  renderSidebar();
  renderContent();
}

function isTypingInField() {
  const tag = document.activeElement?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

// ── 顶部控件与本地壁纸导入 ────────────────────────────────────
document.getElementById("sc-wp-prev")?.addEventListener("click", () => cycleWallpaper(-1));
document.getElementById("sc-wp-next")?.addEventListener("click", () => cycleWallpaper(1));
document.getElementById("sc-goto-about")?.addEventListener("click", () => {
  activeTab = "system";
  systemSubTab = "about";
  renderAll();
});

admireBtn?.addEventListener("click", () => {
  admireMode = !admireMode;
  appEl.classList.toggle("is-admire", admireMode);
  admireBtn.classList.toggle("active", admireMode);
  admireBtn.setAttribute("aria-pressed", String(admireMode));
  admireBtn.textContent = admireMode ? "👁 退出赏图" : "👁 赏图";
});

document.getElementById("sc-reset-page")?.addEventListener("click", () => {
  if (activeTab === "appearance") {
    dispatchAction({ act: "scale-set", value: 0.45 });
    dispatchAction({ act: "entrance-mode", mode: "swim" });
    renderAll();
    showToast("桌宠大小与出场动画已恢复默认");
  } else if (activeTab === "actions") {
    dispatchAction({ act: "keyboard-mode", mode: "typing" });
    dispatchAction({ act: "sfx-pack", pack: "wood" });
    showToast("交互模式与键盘音包已恢复默认");
  } else if (activeTab === "buddies") {
    dispatchAction({ act: "companion-config", config: { count: 6, mode: "always", style: "auto" } });
    showToast("桌面小跟班已恢复默认配置");
  } else if (activeTab === "tools") {
    cloudStore.setAppearance({ style: "handdrawn", size: "md" });
    syncCloudToMain();
    renderContent();
    showToast("云朵气泡外观已恢复默认");
  } else if (activeTab === "system") {
    if (systemSubTab === "visual") {
      uiPrefs = { ...DEFAULT_UI_PREFS };
      saveUiPrefs();
      applyUiVisuals();
      renderContent();
      showToast("设置页窗口外观与壁纸已恢复默认");
    } else if (systemSubTab === "general") {
      dispatchAction({ act: "fps-cap", fps: 60 });
      showToast("性能与帧率已恢复默认");
    } else {
      showToast("当前页已是推荐默认配置");
    }
  } else if (activeTab === "ai") {
    if (aiSubTab === "monitor") {
      state = {
        ...state,
        aiHudStyle: "cloud",
        aiHudAutoFade: true,
        encourage: { ...(state.encourage || {}), mode: "gentle" },
      };
      dispatchAction({ act: "ai-hud-style", mode: "cloud" });
      dispatchAction({ act: "ai-hud-autofade", enabled: true });
      dispatchAction({ act: "encourage-mode", mode: "gentle" });
      renderContent();
      showToast("AI 提醒框与陪伴模式已恢复默认");
    } else if (aiSubTab === "fingerprint") {
      fpLab.mode = "agent";
      fpLab.apiKey = "";
      fpLab.report = null;
      fpLab.error = "";
      renderContent();
      showToast("模型指纹检测实验室已重置");
    } else {
      tokenScope = "today";
      dispatchAction({ act: "refresh-token-analytics" });
      renderContent();
      showToast("已切换回今日账单并刷新");
    }
  } else if (activeTab === "decor") {
    if (decorSubTab === "garden") {
      dispatchAction({
        act: "garden-config",
        config: {
          catScale: 1.15,
          lawnDensity: 0.55,
          plantScale: 1.15,
          density: 1,
          santaOutfit: false,
          autoWaterWork: true,
        },
      });
      showToast("窗台花园参数已恢复默认");
    } else if (decorSubTab === "fireworks") {
      dispatchAction({
        act: "fireworks-config",
        config: {
          layer: "topmost",
          volume: 0.68,
          dimmer: 0.28,
          durationSec: 22,
          autoCelebrateAi: false,
          blessingText: "",
        },
      });
      showToast("图标烟花参数已恢复默认");
    } else if (decorSubTab === "snow") {
      dispatchAction({
        act: "snow-config",
        config: {
          targetFlakes: 340,
          flakeSizeScale: 1.0,
          driftDepth: 24,
          windBias: 0,
          garlandPreset: 0,
          garlandTwinkle: 0.45,
        },
      });
      showToast("冬日飘雪参数已恢复默认");
    } else {
      showToast("当前页已是推荐默认配置");
    }
  } else {
    showToast("当前页已是推荐默认配置");
  }
});

document.getElementById("sc-win-min")?.addEventListener("click", () => {
  curWin()?.minimize?.().catch(() => {});
});
document.getElementById("sc-win-max")?.addEventListener("click", () => {
  curWin()?.toggleMaximize?.().catch(() => {});
});
document.getElementById("sc-win-close")?.addEventListener("click", () => {
  invoke("close_settings_center").catch(() => curWin()?.hide?.().catch(() => {}));
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (admireMode) admireBtn?.click();
    else invoke("close_settings_center").catch(() => {});
  }
});

window.addEventListener("storage", (e) => {
  if (!e?.key || e.key === UI_PREFS_KEY || e.key === CUSTOM_WP_KEY) {
    uiPrefs = loadUiPrefs();
    customWpDataUrl = loadCustomWp();
    applyUiVisuals();
    if (activeTab === "system" && systemSubTab === "visual" && !isTypingInField()) {
      renderContent();
    }
  }
});

darkMedia?.addEventListener?.("change", () => {
  if (uiPrefs.theme === "system") applyUiVisuals();
});

wpFileInput?.addEventListener("change", () => {
  const file = wpFileInput.files?.[0];
  wpFileInput.value = "";
  if (!file || !file.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxEdge = 1600;
      const ratio = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * ratio));
      c.height = Math.max(1, Math.round(img.height * ratio));
      const g = c.getContext("2d");
      if (!g) return;
      g.drawImage(img, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL("image/jpeg", 0.84);
      saveCustomWp(dataUrl);
      uiPrefs.wallpaperId = "custom";
      saveUiPrefs();
      applyUiVisuals();
      renderContent();
      showToast("已应用你的本地自定义壁纸 ✨");
    };
    img.src = String(reader.result || "");
  };
  reader.readAsDataURL(file);
});

// ── Tauri 状态实时同步 ────────────────────────────────────────
function applyIncomingState(next) {
  if (!next || typeof next !== "object") return;
  const requestedTab = next.activeTab;
  const requestedSubTab = next.decorSubTab;
  state = { ...state, ...next };
  if (requestedTab === "tokens") {
    activeTab = "ai";
    aiSubTab = "tokens";
  } else if (requestedTab === "audio") {
    activeTab = "actions";
  } else if (requestedTab === "workshop") {
    activeTab = "appearance";
  } else if (requestedTab && TABS.some((t) => t.id === requestedTab)) {
    activeTab = requestedTab;
  }
  if (requestedSubTab && ["garden", "fireworks", "snow", "cursor"].includes(requestedSubTab)) {
    decorSubTab = requestedSubTab;
  }
  applyUiVisuals();
  renderSidebar();
  if (!isTypingInField()) renderContent();
}

listen("settings-center-state", (e) => {
  applyIncomingState(e?.payload);
});

listen("hd-assets-status", (e) => {
  if (e?.payload && typeof e.payload === "object") {
    hdStatus = { ...hdStatus, ...e.payload };
    if (!isTypingInField() && (activeTab === "appearance" || activeTab === "system")) {
      renderContent();
    }
  }
});

invoke("get_hd_assets_status")
  .then((st) => {
    if (st && typeof st === "object") {
      hdStatus = { ...hdStatus, ...st };
      if (!isTypingInField()) renderContent();
    }
  })
  .catch(() => {});

function waitImageReady(img, timeoutMs = 240) {
  if (!img || img.hidden) return Promise.resolve();
  const src = img.getAttribute?.("src") || img.src || "";
  if (!src) return Promise.resolve();
  if (img.complete && img.naturalWidth > 0) {
    if (typeof img.decode === "function") {
      return Promise.race([
        img.decode().catch(() => {}),
        new Promise((r) => setTimeout(r, timeoutMs)),
      ]);
    }
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.removeEventListener?.("load", onLoad);
      img.removeEventListener?.("error", finish);
      resolve();
    };
    const onLoad = () => {
      if (typeof img.decode === "function") {
        Promise.race([
          img.decode().catch(() => {}),
          new Promise((r) => setTimeout(r, 120)),
        ]).then(finish);
      } else {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    img.addEventListener?.("load", onLoad, { once: true });
    img.addEventListener?.("error", finish, { once: true });
  });
}

function flushFirstPaint(timeoutMs = 36) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    requestAnimationFrame(() => requestAnimationFrame(finish));
  });
}

// 立即启动壁纸与主题解析，并行等待初始状态与图片解码完成后再显示窗口，彻底消除白屏闪烁
applyUiVisuals();
let initialRendered = false;
const initialStatePromise = invoke("get_settings_center_state")
  .then((st) => {
    initialRendered = true;
    applyIncomingState(st || {});
  })
  .catch(() => {
    initialRendered = true;
    renderAll();
  });

if (T?.core?.invoke) {
  const brandLogoEl = document.getElementById("sc-brand-logo");
  void (async () => {
    let fallbackTimer = 0;
    try {
      const boundedState = new Promise((resolve) => {
        fallbackTimer = setTimeout(() => {
          if (!initialRendered) {
            initialRendered = true;
            renderAll();
          }
          resolve();
        }, 150);
        initialStatePromise.finally(() => {
          clearTimeout(fallbackTimer);
          resolve();
        });
      });
      await Promise.race([
        Promise.all([
          boundedState,
          waitImageReady(wpImgEl, 240),
          waitImageReady(brandLogoEl, 180),
        ]),
        new Promise((r) => setTimeout(r, 420)),
      ]);
      await flushFirstPaint(36);
    } finally {
      clearTimeout(fallbackTimer);
      invoke("reveal_settings_center").catch(() => {});
    }
  })();
} else {
  renderAll();
}

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { CURSOR_PACKS, CURSOR_STATES, getSizeById, getPackById } from "./cursor/cursor-packs.js";
import {
  loadCursorRenderer,
  buildCursorPackPayloadAsync,
  buildWindowsAniPackPayloadAsync,
} from "./cursor/pack-builder.js";

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? null;
const listen = T?.event?.listen ?? (async () => () => {});

const packTabsEl = document.getElementById("pack-tabs");
const packTaglineEl = document.getElementById("pack-tagline");
const packTitleEl = document.getElementById("pack-title");
const packSubtitleEl = document.getElementById("pack-subtitle");
const btnSyncPetText = document.getElementById("btn-sync-pet-text");
const chkSyncPetLabel = document.getElementById("chk-sync-pet-label");
const testHintEl = document.getElementById("test-hint");
const testTextInput = document.getElementById("test-text-input");

const heroCanvas = document.getElementById("hero-canvas");
const heroCtx = heroCanvas.getContext("2d", { alpha: true });
const heroTag = document.getElementById("hero-state-tag");

const trueCanvas = document.getElementById("true-size-canvas");
const trueCtx = trueCanvas.getContext("2d", { alpha: true });
const trueLabel = document.getElementById("true-size-label");

const statusPill = document.getElementById("status-pill");
const platformBadge = document.getElementById("platform-badge");
const sizeSeg = document.getElementById("size-seg");
const statesGrid = document.getElementById("states-grid");
const feedbackBar = document.getElementById("feedback-bar");

const btnApply = document.getElementById("btn-apply");
const btnApplyText = document.getElementById("btn-apply-text");
const btnSyncPet = document.getElementById("btn-sync-pet");
const chkSyncPet = document.getElementById("chk-sync-pet");
const btnRestore = document.getElementById("btn-restore");
const btnExport = document.getElementById("btn-export");

const urlPack = new URLSearchParams(location.search).get("pack");
let activePack = getPackById(urlPack || localStorage.getItem("vibepaw.cursor.pack") || "hellokitty");
let selectedSizeId = localStorage.getItem("vibepaw.cursor.size") || "md";
let selectedStateId = "normal";
let busy = false;
let frameIdx = 0;
let activeDrawFrame = null;
let loadGen = 0;

/** @type {Array<{ id: string, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, card: HTMLButtonElement }>} */
const cardEntries = [];
/** @type {HTMLDivElement | null} */
let brandTile = null;
/** @type {Map<string, Array<HTMLCanvasElement | null>>} */
const gridFrameCache = new Map();
/** @type {Map<string, Array<HTMLCanvasElement | null>>} */
const heroFrameCache = new Map();

function clearFrameCaches() {
  gridFrameCache.clear();
  heroFrameCache.clear();
}

function getCachedCursorFrame(cache, stateId, idx, sizePx) {
  if (!activeDrawFrame) return null;
  const key = `${activePack.id}:${stateId}`;
  let frames = cache.get(key);
  if (!frames) {
    frames = new Array(activePack.frameCount).fill(null);
    cache.set(key, frames);
  }
  let cached = frames[idx];
  if (!cached || cached.width !== sizePx) {
    cached = document.createElement("canvas");
    cached.width = sizePx;
    cached.height = sizePx;
    activeDrawFrame(cached.getContext("2d", { alpha: true }), stateId, idx, sizePx);
    frames[idx] = cached;
  }
  return cached;
}

function setFeedback(text, tone = "") {
  if (!feedbackBar) return;
  feedbackBar.textContent = text;
  feedbackBar.className = `cs-feedback${tone ? ` ${tone}` : ""}`;
}

function setBusy(nextBusy, label = null) {
  busy = nextBusy;
  btnApply.disabled = nextBusy;
  if (btnSyncPet) btnSyncPet.disabled = nextBusy;
  btnRestore.disabled = nextBusy;
  btnExport.disabled = nextBusy;
  packTabsEl.querySelectorAll("button").forEach((b) => {
    b.disabled = nextBusy;
  });
  if (label != null) btnApplyText.textContent = label;
}

function buildPackTabs() {
  const frag = document.createDocumentFragment();
  for (const p of CURSOR_PACKS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.className = `cs-pack-tab${p.id === activePack.id ? " active" : ""}`;
    btn.dataset.pack = p.id;
    btn.setAttribute("aria-selected", String(p.id === activePack.id));
    btn.innerHTML = `<span class="cs-pack-dot" style="background:${p.accent}"></span><span>${p.petEmoji} ${p.name}</span>`;
    btn.addEventListener("click", () => {
      if (!busy && p.id !== activePack.id) selectPack(p.id);
    });
    frag.append(btn);
  }
  packTabsEl.replaceChildren(frag);
}

function updatePackUi() {
  document.body.dataset.pack = activePack.id;
  packTabsEl.querySelectorAll("button[data-pack]").forEach((btn) => {
    const active = btn.dataset.pack === activePack.id;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  packTaglineEl.textContent = activePack.tagline;
  packTitleEl.textContent = activePack.title;
  packSubtitleEl.textContent = activePack.subtitle;
  btnSyncPetText.textContent = `${activePack.petEmoji} 同步切换 ${activePack.name} 桌宠`;
  chkSyncPetLabel.textContent = `应用指针时自动切换桌面 3D 键盘宠为「${activePack.name}」（整套同 IP 桌搭）`;
  testHintEl.textContent = activePack.testHint;
  if (testTextInput) testTextInput.value = activePack.textSample;
  if (brandTile) {
    brandTile.innerHTML = `<b>${activePack.brandTitle}</b><span>${activePack.brandSub}</span><span>17 种动态指针</span>`;
  }
}

async function selectPack(packId) {
  const next = getPackById(packId);
  const gen = ++loadGen;
  activePack = next;
  localStorage.setItem("vibepaw.cursor.pack", next.id);
  clearFrameCaches();
  updatePackUi();

  const drawFn = await loadCursorRenderer(next.id);
  if (gen !== loadGen) return;
  activeDrawFrame = drawFn;
  renderAllCanvases();
}

function updateSizeUi() {
  const sz = getSizeById(selectedSizeId);
  sizeSeg.querySelectorAll("button[data-size]").forEach((btn) => {
    const active = btn.dataset.size === sz.id;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
  });
  const previewCssPx = Math.round(sz.px * 0.58);
  trueCanvas.style.width = `${previewCssPx}px`;
  trueCanvas.style.height = `${previewCssPx}px`;
  trueLabel.textContent = `${sz.label} ${sz.px}px`;
}

function selectState(stateId) {
  const st = CURSOR_STATES.find((s) => s.id === stateId) || CURSOR_STATES[0];
  selectedStateId = st.id;
  heroTag.textContent = `${st.num} ${st.zh}`;
  for (const entry of cardEntries) {
    entry.card.classList.toggle("selected", entry.id === st.id);
  }
  renderAllCanvases();
}

function buildGrid() {
  const frag = document.createDocumentFragment();
  for (const st of CURSOR_STATES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `cs-card${st.id === selectedStateId ? " selected" : ""}`;
    card.title = `${st.num} ${st.zh} (${st.en}) · 点击放大预览`;
    card.style.cursor = st.cssCursor;

    const cv = document.createElement("canvas");
    cv.width = 164;
    cv.height = 164;
    const ctx = cv.getContext("2d", { alpha: true });

    const zh = document.createElement("span");
    zh.className = "cs-card-zh";
    zh.textContent = `${st.num} ${st.zh}`;

    const en = document.createElement("span");
    en.className = "cs-card-en";
    en.textContent = st.en;

    card.append(cv, zh, en);
    card.addEventListener("click", () => selectState(st.id));

    cardEntries.push({ id: st.id, canvas: cv, ctx, card });
    frag.append(card);
  }

  brandTile = document.createElement("div");
  brandTile.className = "cs-card cs-card-brand";
  brandTile.innerHTML = `<b>${activePack.brandTitle}</b><span>${activePack.brandSub}</span><span>17 种动态指针</span>`;
  frag.append(brandTile);

  statesGrid.replaceChildren(frag);
}

function renderAllCanvases() {
  if (!activeDrawFrame) return;
  const heroFrame = getCachedCursorFrame(heroFrameCache, selectedStateId, frameIdx, heroCanvas.width);
  heroCtx.clearRect(0, 0, heroCanvas.width, heroCanvas.height);
  if (heroFrame) heroCtx.drawImage(heroFrame, 0, 0);

  activeDrawFrame(trueCtx, selectedStateId, frameIdx, trueCanvas.width);

  for (const entry of cardEntries) {
    const frame = getCachedCursorFrame(gridFrameCache, entry.id, frameIdx, entry.canvas.width);
    entry.ctx.clearRect(0, 0, entry.canvas.width, entry.canvas.height);
    if (frame) entry.ctx.drawImage(frame, 0, 0);
  }
}

function applyStatusSnapshot(st) {
  if (!st) return;
  if (st.platform === "macos") {
    platformBadge.textContent = "macOS 原生动态引擎";
  } else if (st.platform === "windows") {
    platformBadge.textContent = "Windows .ani 原生引擎";
  }
  if (st.active) {
    const sz = getSizeById(st.sizeId || "md");
    statusPill.textContent = `已应用 · ${st.packName || activePack.name} (${sz.label})`;
    statusPill.classList.add("is-active");
    if (st.sizeId && st.sizeId !== selectedSizeId) {
      selectedSizeId = st.sizeId;
      updateSizeUi();
    }
  } else {
    statusPill.textContent = "当前：系统默认";
    statusPill.classList.remove("is-active");
  }
}

async function handleApply() {
  if (busy) return;
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中点击「一键应用指针」。", "err");
    return;
  }

  const pack = activePack;
  const sz = getSizeById(selectedSizeId);
  setBusy(true, "正在渲染 17 种动画…");
  setFeedback(`正在生成 ${pack.name} ${sz.label} (${sz.px}px) 17 种高清动态指针帧…`);

  await new Promise((r) => requestAnimationFrame(r));

  try {
    const payload = await buildCursorPackPayloadAsync(pack.id, sz.id, (done, total, st) => {
      setFeedback(`正在渲染第 ${done}/${total} 种指针动作（${st.num} ${st.zh}）…`);
    });
    btnApplyText.textContent = "正在应用到系统…";
    const status = await invoke("apply_cursor_pack", { payload });
    let petSwitched = false;
    if (chkSyncPet?.checked) {
      await invoke("switch_pet_skin", { skin: pack.petSkin }).catch(() => {});
      petSwitched = true;
    }
    applyStatusSnapshot(status);
    setFeedback(
      petSwitched
        ? `已整套应用「${pack.name}」动态指针（${sz.label} ${sz.px}px）并同步切换 3D ${pack.name} 键盘宠！快去体验区滑一滑，关闭 VibePaw 后指针依然会继续动 ✨`
        : `已成功应用 ${pack.name} 动态指针（${sz.label} ${sz.px}px，17 种动态状态）！现在把鼠标滑过下方体验区试试吧 ✨`,
      "ok"
    );
  } catch (err) {
    setFeedback(`应用失败：${String(err)}`, "err");
  } finally {
    setBusy(false, "一键应用指针");
  }
}

async function handleSyncPet() {
  if (busy) return;
  const pack = activePack;
  if (!invoke) {
    setFeedback(`当前处于浏览器预览模式，请在 VibePaw 桌面应用中切换 ${pack.name} 键盘宠。`, "err");
    return;
  }
  try {
    await invoke("switch_pet_skin", { skin: pack.petSkin });
    setFeedback(`已将桌面 3D 键盘宠切换为「${pack.name}」${pack.petEmoji}，现在是完整同 IP 桌搭啦！`, "ok");
  } catch (err) {
    setFeedback(`切换桌宠失败：${String(err)}`, "err");
  }
}

async function handleRestore() {
  if (busy) return;
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中恢复系统默认指针。", "err");
    return;
  }
  setBusy(true);
  setFeedback("正在恢复系统默认鼠标指针…");
  try {
    const status = await invoke("restore_system_cursors");
    applyStatusSnapshot(status);
    setFeedback("已一键恢复为系统默认鼠标指针！", "ok");
  } catch (err) {
    setFeedback(`恢复失败：${String(err)}`, "err");
  } finally {
    setBusy(false, "一键应用指针");
  }
}

async function handleExportAni() {
  if (busy) return;
  if (!invoke) {
    setFeedback("请在 VibePaw 桌面应用中导出 .ani 指针包。", "err");
    return;
  }
  const pack = activePack;
  const sz = getSizeById(selectedSizeId);
  setBusy(true);
  setFeedback(`正在打包 ${pack.name} 17 个 Windows .ani 指针文件（${sz.px}px）…`);
  await new Promise((r) => requestAnimationFrame(r));
  try {
    const payload = await buildWindowsAniPackPayloadAsync(pack.id, sz.id, (done, total, st) => {
      setFeedback(`正在生成第 ${done}/${total} 个 Windows .ani（${st.num} ${st.zh}）…`);
    });
    const outDir = await invoke("export_cursor_ani_pack", { payload });
    setFeedback(`已导出 ${pack.name} 17 个 .ani 动画指针与 install.inf 到：${outDir}`, "ok");
  } catch (err) {
    setFeedback(`导出失败：${String(err)}`, "err");
  } finally {
    setBusy(false, "一键应用指针");
  }
}

sizeSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-size]");
  if (!btn || busy) return;
  selectedSizeId = btn.dataset.size;
  localStorage.setItem("vibepaw.cursor.size", selectedSizeId);
  updateSizeUi();
});

btnApply.addEventListener("click", handleApply);
if (btnSyncPet) btnSyncPet.addEventListener("click", handleSyncPet);
btnRestore.addEventListener("click", handleRestore);
btnExport.addEventListener("click", handleExportAni);

buildPackTabs();
buildGrid();
updatePackUi();
updateSizeUi();
selectPack(activePack.id);

let studioTimer = 0;
let studioRaf = 0;

function studioTick() {
  studioTimer = 0;
  studioRaf = 0;
  if (document.hidden) return;
  frameIdx = (frameIdx + 1) % activePack.frameCount;
  renderAllCanvases();
  scheduleStudioTick();
}

function scheduleStudioTick() {
  clearTimeout(studioTimer);
  cancelAnimationFrame(studioRaf);
  studioTimer = 0;
  studioRaf = 0;
  if (document.hidden) return;
  const interval = document.hasFocus() ? activePack.frameDurationMs : 320;
  studioTimer = setTimeout(() => {
    studioTimer = 0;
    if (!document.hidden) studioRaf = requestAnimationFrame(studioTick);
  }, interval);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    renderAllCanvases();
    scheduleStudioTick();
  }
});
window.addEventListener("focus", scheduleStudioTick);
window.addEventListener("blur", scheduleStudioTick);
scheduleStudioTick();

listen("cursor-theme-changed", (e) => applyStatusSnapshot(e.payload));

if (invoke) {
  invoke("get_cursor_theme_status")
    .then((st) => {
      applyStatusSnapshot(st);
      if (!urlPack && st?.active && st.packId && st.packId !== activePack.id) {
        selectPack(st.packId);
      }
    })
    .catch(() => {});
}

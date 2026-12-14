// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import {
  CURSOR_PACKS,
  CURSOR_STATES,
  clampCursorPx,
  resolveCursorSize,
  getPackById,
} from "./cursor/cursor-packs.js";
import {
  loadCursorRenderer,
  createCursorArtist,
  buildCursorPackPayloadAsync,
} from "./cursor/pack-builder.js";

import { createPlayground } from "./cursor-playground.js";
import { mountCursorTrailControls } from "./cursor-trail.js";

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
const sizeSlider = document.getElementById("size-slider");
const sizeSliderVal = document.getElementById("size-slider-val");
const sizeLiveTip = document.getElementById("size-live-tip");
const statesGrid = document.getElementById("states-grid");
const feedbackBar = document.getElementById("feedback-bar");

const btnApply = document.getElementById("btn-apply");
const btnApplyText = document.getElementById("btn-apply-text");
const btnSyncPet = document.getElementById("btn-sync-pet");
const chkSyncPet = document.getElementById("chk-sync-pet");
const btnRestore = document.getElementById("btn-restore");

const urlPack = new URLSearchParams(location.search).get("pack");
const savedPack = localStorage.getItem("vibepaw.cursor.pack");
let activePack = getPackById(urlPack ?? savedPack) ?? getPackById("capybara");
let selectedSizePx = resolveCursorSize(
  localStorage.getItem("vibepaw.cursor.sizePx") || localStorage.getItem("vibepaw.cursor.size") || "md"
).px;
let appliedStatus = null;
let pendingResizePx = null;
let selectedStateId = "normal";
let busy = false;
let frameIdx = 0;
let activeDrawFrame = null;
let loadGen = 0;
const playground = createPlayground(CURSOR_STATES, () => selectedSizePx);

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
  packTabsEl.querySelectorAll("button").forEach((b) => {
    b.disabled = nextBusy;
  });
  if (label != null) btnApplyText.textContent = label;
}

function renderBrandTile() {
  const title = document.createElement("b");
  title.textContent = activePack.brandTitle;
  const subtitle = document.createElement("span");
  subtitle.textContent = activePack.brandSub;
  const caption = document.createElement("span");
  caption.textContent = "17 种动态指针";
  brandTile.replaceChildren(title, subtitle, caption);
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
    const dot = document.createElement("span");
    dot.className = "cs-pack-dot";
    dot.style.background = p.accent;
    const title = document.createElement("span");
    title.textContent = `${p.petEmoji} ${p.name}`;
    btn.append(dot, title);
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
  chkSyncPetLabel.textContent = `应用指针时自动切换桌面 3D 键鼠宠为「${activePack.name}」（整套同 IP 桌搭）`;
  testHintEl.textContent = activePack.testHint;
  if (testTextInput) testTextInput.value = activePack.textSample;
  if (brandTile) {
    renderBrandTile();
  }
}

async function selectPack(packId) {
  const next = getPackById(packId);
  if (!next) {
    setFeedback("未知的鼠标指针主题", "err");
    return;
  }
  const gen = ++loadGen;
  activePack = next;
  localStorage.setItem("vibepaw.cursor.pack", next.id);
  activeDrawFrame = null;
  playground.setArtist(null);
  clearFrameCaches();
  updatePackUi();

  try {
    const [drawFn, artist] = await Promise.all([loadCursorRenderer(next.id), createCursorArtist(next.id)]);
    if (gen !== loadGen) return;
    clearFrameCaches();
    activeDrawFrame = drawFn;
    playground.setArtist(artist);
  } catch (error) {
    if (gen === loadGen) setFeedback("载入指针失败，请重新选择主题。", "err");
    return;
  }
  updateLiveTip();
  renderAllCanvases();
}

function isCurrentPackActive() {
  return !!(appliedStatus?.active && appliedStatus.packId === activePack.id);
}

function updateLiveTip() {
  if (!sizeLiveTip) return;
  if (isCurrentPackActive()) {
    sizeLiveTip.textContent = appliedStatus.platform === "windows"
      ? "调整尺寸会重新生成并载入指针；实际显示大小由 Windows 和当前屏幕的缩放决定。"
      : "✨ 当前已启用：调整尺寸自动实时生效，无需再去系统设置";
  } else if (appliedStatus?.active) {
    sizeLiveTip.textContent = "切换预览尺寸后，点击「一键应用指针」即可换装生效";
  } else {
    sizeLiveTip.textContent = "应用后切换尺寸将自动实时生效";
  }
}

function updateSizeUi() {
  const sz = resolveCursorSize(selectedSizePx);
  selectedSizePx = sz.px;
  sizeSeg.querySelectorAll("button[data-size]").forEach((btn) => {
    const active = btn.dataset.size === sz.id;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", String(active));
  });
  if (sizeSlider) sizeSlider.value = String(sz.px);
  if (sizeSliderVal) sizeSliderVal.textContent = `${sz.px}px`;
  const previewCssPx = sz.px;
  trueCanvas.style.width = `${previewCssPx}px`;
  trueCanvas.style.height = `${previewCssPx}px`;
  trueLabel.textContent = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
  updateLiveTip();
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
  renderBrandTile();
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
  appliedStatus = st;
  if (st.platform === "macos") {
    platformBadge.textContent = "macOS 原生动态引擎";
  } else if (st.platform === "windows") {
    platformBadge.textContent = "Windows .ani 原生引擎 · 支持实时调大小";
  }
  if (st.active) {
    const sz = resolveCursorSize(st.sizePx || st.sizeId || "md");
    const sizeText = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
    statusPill.textContent = `已应用 · ${st.packName || activePack.name} (${sizeText})`;
    statusPill.classList.add("is-active");
    if (!busy && pendingResizePx == null && sz.px !== selectedSizePx) {
      selectedSizePx = sz.px;
      localStorage.setItem("vibepaw.cursor.sizePx", String(sz.px));
      updateSizeUi();
    } else {
      updateLiveTip();
    }
  } else {
    statusPill.textContent = "当前：系统默认";
    statusPill.classList.remove("is-active");
    updateLiveTip();
  }
}

async function applyCursorPackInternal({ syncPet = true, reason = "apply" } = {}) {
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中点击「一键应用指针」。", "err");
    return;
  }
  const pack = activePack;
  const sz = resolveCursorSize(selectedSizePx);
  const sizeLabel = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
  setBusy(true, reason === "resize" ? "正在调整大小…" : "正在渲染 17 种动画…");
  setFeedback(
    reason === "resize"
      ? `正在实时将「${pack.name}」指针调整为 ${sizeLabel}…`
      : `正在生成 ${pack.name}（${sizeLabel}）17 种高清动态指针帧…`
  );

  await new Promise((r) => requestAnimationFrame(r));

  try {
    const payload = await buildCursorPackPayloadAsync(pack.id, sz.px, (done, total, st) => {
      setFeedback(
        reason === "resize"
          ? `正在按 ${sz.px}px 重绘第 ${done}/${total} 种指针动作（${st.num} ${st.zh}）…`
          : `正在渲染第 ${done}/${total} 种指针动作（${st.num} ${st.zh}）…`
      );
    });
    btnApplyText.textContent = "正在应用到系统…";
    const status = await invoke("apply_cursor_pack", { payload });
    const shouldSyncPet = syncPet && chkSyncPet?.checked;
    const petSwitched = shouldSyncPet && await invoke("switch_pet_skin", { skin: pack.petSkin })
      .then(() => true, () => false);
    applyStatusSnapshot(status);
    setFeedback(
      reason === "resize"
        ? status.platform === "windows"
          ? `已按 ${sizeLabel} 重新载入「${pack.name}」指针，实际大小由 Windows 和屏幕缩放决定。`
          : `已实时将「${pack.name}」指针调整为 ${sizeLabel} ✨（无需再去系统设置，指针不会消失）`
        : petSwitched
          ? `已整套应用「${pack.name}」动态指针（${sizeLabel}）并同步切换 3D ${pack.name} 键鼠宠！关闭软件后指针依然会继续动 ✨`
          : shouldSyncPet
            ? `已应用「${pack.name}」动态指针，但未能切换桌宠。可单独重试同步。`
            : `已成功应用「${pack.name}」动态指针（${sizeLabel}，17 种动态状态）！现在把鼠标滑过下方体验区试试吧 ✨`,
      shouldSyncPet && !petSwitched ? "err" : "ok"
    );
  } catch (err) {
    const status = await invoke("get_cursor_theme_status").catch(() => null);
    if (status) applyStatusSnapshot(status);
    setFeedback(`${reason === "resize" ? "调整大小失败" : "应用失败"}：${String(err)}`, "err");
  } finally {
    setBusy(false, "一键应用指针");
    if (pendingResizePx != null) {
      const nextPx = pendingResizePx;
      pendingResizePx = null;
      if (isCurrentPackActive() && appliedStatus?.sizePx !== nextPx) {
        selectedSizePx = nextPx;
        updateSizeUi();
        void applyCursorPackInternal({ syncPet: false, reason: "resize" });
      }
    }
  }
}

async function handleApply() {
  if (busy) return;
  pendingResizePx = null;
  await applyCursorPackInternal({ syncPet: true, reason: "apply" });
}

function commitSizeSelection(nextPx) {
  const sz = resolveCursorSize(nextPx);
  selectedSizePx = sz.px;
  localStorage.setItem("vibepaw.cursor.sizePx", String(sz.px));
  localStorage.setItem("vibepaw.cursor.size", sz.id);
  updateSizeUi();

  if (invoke && busy) {
    pendingResizePx = sz.px;
    setFeedback(`已排队调整为 ${sz.px}px，当前步骤完成后立即生效…`);
    return;
  }
  if (invoke && isCurrentPackActive()) {
    if (appliedStatus?.sizePx === sz.px) return;
    void applyCursorPackInternal({ syncPet: false, reason: "resize" });
  } else {
    const sizeLabel = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
    setFeedback(`已选择指针大小 ${sizeLabel}，点击「一键应用指针」立即生效。`);
  }
}

async function handleSyncPet() {
  if (busy) return;
  const pack = activePack;
  if (!invoke) {
    setFeedback(`当前处于浏览器预览模式，请在 VibePaw 桌面应用中切换 ${pack.name} 键鼠宠。`, "err");
    return;
  }
  try {
    await invoke("switch_pet_skin", { skin: pack.petSkin });
    setFeedback(`已将桌面 3D 键鼠宠切换为「${pack.name}」${pack.petEmoji}，现在是完整同 IP 桌搭啦！`, "ok");
  } catch (err) {
    setFeedback(`切换桌宠失败：${String(err)}`, "err");
  }
}

async function handleRestore() {
  if (busy) return;
  pendingResizePx = null;
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中恢复原来的指针。", "err");
    return;
  }
  setBusy(true);
  setFeedback("正在恢复应用前的鼠标指针…");
  try {
    const status = await invoke("restore_system_cursors");
    applyStatusSnapshot(status);
    setFeedback("已停用 VibePaw 指针。若你已在系统中另选方案，将保留该方案。", "ok");
  } catch (err) {
    setFeedback(`恢复失败：${String(err)}`, "err");
  } finally {
    pendingResizePx = null;
    setBusy(false, "一键应用指针");
  }
}

sizeSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-size]");
  if (!btn) return;
  const sz = resolveCursorSize(btn.dataset.size);
  commitSizeSelection(sz.px);
});

if (sizeSlider) {
  sizeSlider.addEventListener("input", () => {
    selectedSizePx = clampCursorPx(Number(sizeSlider.value));
    updateSizeUi();
  });
  sizeSlider.addEventListener("change", () => {
    commitSizeSelection(Number(sizeSlider.value));
  });
}

btnApply.addEventListener("click", handleApply);
if (btnSyncPet) btnSyncPet.addEventListener("click", handleSyncPet);
btnRestore.addEventListener("click", handleRestore);

buildPackTabs();
buildGrid();
updatePackUi();
updateSizeUi();
selectPack(activePack.id);
if (urlPack !== null && !getPackById(urlPack)) setFeedback("未知的鼠标指针主题", "err");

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

// Desktop cursor trail settings (independent of the pack apply/restore controls).
void mountCursorTrailControls(document.getElementById("cursor-trail-settings"), invoke);

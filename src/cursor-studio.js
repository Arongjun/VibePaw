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

const recoveryCard = document.getElementById("cursor-recovery");
const recoveryTitle = document.getElementById("recovery-title");
const recoveryDetail = document.getElementById("recovery-detail");
const recoveryHint = document.getElementById("recovery-hint");
const recoveryAction = document.getElementById("recovery-action");
const recoverySettings = document.getElementById("recovery-settings");
const recoveryRecheck = document.getElementById("recovery-recheck");
const recoveryReview = document.getElementById("recovery-review");
const recoveryRisk = document.getElementById("recovery-risk");
const recoveryCommit = document.getElementById("recovery-commit");
const recoveryCancel = document.getElementById("recovery-cancel");

const statusLabels = {
  external: "当前：Windows 指针",
  managed: "当前：已应用 VibePaw 动态指针",
  recovering: "正在恢复指针状态…",
  legacyRecoverable: "找到旧版指针备份",
  residueNoBackup: "检测到 VibePaw 指针残留",
  ownershipConflict: "检测到混合指针配置",
  backupDamaged: "指针备份文件损坏",
  storageUnavailable: "暂不支持当前存储路径",
};

const recoveryCopy = {
  recovering: ["正在处理上次未完成的恢复", "暂时不能应用新指针。稍后重新检测；若你需要立即更换指针，可以先在 Windows 的「指针」页选好方案并点「应用」。"],
  legacyRecoverable: ["先接回旧版指针", "找到了可安全尝试恢复的旧版备份。旧格式只记录文字，可能无法完全还原原方案；也可以先在 Windows 选择自己熟悉的方案。"],
  residueNoBackup: ["为当前指针找一个新的起点", "这台电脑仍在引用 VibePaw 指针，但没有找到能安全恢复的原方案。可以在 Windows 选择原方案，或改用 Windows 内置指针。"],
  ownershipConflict: ["先在 Windows 选好指针方案", "当前指针可能混有不同方案的设置，不能安全地自动覆盖。已有备份会保留。请在 Windows 的「指针」页选择原方案或系统方案，点「应用」后回到这里重新检测。"],
  backupDamaged: ["保留旧文件，再处理新备份", "不能安全读取现有备份。请先在 Windows 的「指针」页选定要保留的方案，点「应用」，然后回来重新检测。不要删除旧文件。"],
  storageUnavailable: ["在 Windows 中先恢复指针", "暂时无法安全读写指针备份。需要可写的本机 NTFS 存储；在修好存储路径或权限前，请在 Windows 自行选择指针方案。"],
};

const recoveryIntents = {
  restoreLegacy: {
    button: "恢复旧版备份（推荐）",
    commit: "确认尝试恢复",
    risk: "将尝试恢复旧备份中可验证的指针和方案名称。旧格式不能原样还原每一项；指针大小等辅助功能设置和旧备份文件都会保留。",
    success: "已尝试恢复旧版指针，旧备份文件和指针大小设置已保留。",
  },
  resetBuiltIn: {
    button: "改用 Windows 内置指针",
    commit: "确认改用 Windows 内置指针",
    risk: "只将 17 个指针槽改为 Windows 内置指针，保留指针大小等辅助功能设置。无法找回已缺失的旧指针方案，也不会自动重新应用 VibePaw。",
    success: "已改用 Windows 内置指针。",
  },
  archiveDamaged: {
    button: "归档损坏备份并重新建备份",
    commit: "确认归档并重新建备份",
    risk: "请确认已在 Windows 选好今后要保留的指针方案。损坏文件将另存归档，不会被删除，也不会改变你刚选好的指针。下次应用时才会备份这套方案。",
    success: "损坏备份已归档，当前 Windows 指针未更改。",
  },
};

const codeCopy = {
  invalidPack: "这套指针暂时无法应用，请重新选择主题或尺寸。",
  noOriginalBackup: "没有可恢复的原方案。请按恢复手记选择下一步。",
  pendingRecovery: "上次恢复尚未完成。请稍后重新检测，或到 Windows 中选择方案。",
  legacyBackupAvailable: "找到旧版备份。请在恢复手记中查看并确认。",
  legacyBackupUnusable: "找到了旧文件，但不能安全地自动恢复。若原来使用第三方方案，请在 Windows 中选择。",
  ownershipConflict: "无法确认当前指针的归属，系统指针和已有备份不会被这次操作覆盖。",
  backupDamaged: "备份无法读取，请先在 Windows 选定要保留的方案。",
  backupUnrecognized: "无法确认备份格式或版本，不能归档覆盖。可以用能读取该备份的版本恢复，或在 Windows 选择方案。",
  storageUnavailable: "暂时无法安全访问指针备份。请检查本机存储与权限，或在 Windows 选择方案。",
  registryUnavailable: "暂时无法读取 Windows 指针配置，请到系统设置核对，再重新检测。",
  cacheUnavailable: "现有动画文件暂不可用。可先恢复原有指针，再重新应用。",
  schemeNameInUse: "Windows 已有同名的自定义方案。它没有被覆盖，请试试其他主题。",
  actionUnavailable: "此操作目前不可用，请重新检测后查看可用步骤。",
  stateChanged: "指针或备份已经变化，没有执行确认的操作。请重新检测，再决定下一步。",
  confirmationExpired: "本次确认已失效。请重新查看说明后再确认。",
  settingsUnavailable: "未能打开指针设置。可以在 Windows 的「鼠标属性」中手动进入「指针」页。",
  windowNotAllowed: "请在 VibePaw 指针工作室内执行此操作。",
  unsupportedPlatform: "当前系统暂不支持应用动态指针，可以继续预览。",
};

function ownEntry(entries, key) {
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

function errorCopy(error, fallback) {
  return ownEntry(codeCopy, error?.code) ?? fallback;
}

const searchParams = new URLSearchParams(location.search);
const urlPack = searchParams.get("pack");
let preferredPetSkin = searchParams.get("skin") || localStorage.getItem("vibepaw.skin") || "";
const savedPack = localStorage.getItem("vibepaw.cursor.pack");
let activePack = getPackById(urlPack ?? savedPack) ?? getPackById("capybara");

function resolveTargetPetSkin(pack) {
  const current = preferredPetSkin || localStorage.getItem("vibepaw.skin") || "";
  if (Array.isArray(pack?.petSkins) && pack.petSkins.includes(current)) return current;
  return pack?.petSkin || "capybara";
}
let selectedSizePx = resolveCursorSize(
  localStorage.getItem("vibepaw.cursor.sizePx") || localStorage.getItem("vibepaw.cursor.size") || "md"
).px;
let appliedStatus = null;
let pendingResizePx = null;
let selectedStateId = "normal";
let busy = false;
let applying = false;
let statusUnavailable = false;
let statusRead = 0;
let statusTimer = null;
let refreshAfterBusy = false;
let recoveryChoice = null;
let recoveryNotice = null;
let openingSettings = false;
let recheckAfterSettings = false;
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

function releaseCanvasMap(cache) {
  for (const frames of cache.values()) {
    if (!Array.isArray(frames)) continue;
    for (const c of frames) {
      if (c && typeof c === "object") {
        try {
          c.width = 0;
          c.height = 0;
        } catch {}
      }
    }
  }
  cache.clear();
}

function clearFrameCaches() {
  releaseCanvasMap(gridFrameCache);
  releaseCanvasMap(heroFrameCache);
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
  updateControls();
  if (btnSyncPet) btnSyncPet.disabled = nextBusy;
  packTabsEl.querySelectorAll("button").forEach((b) => {
    b.disabled = nextBusy;
  });
  if (label != null) btnApplyText.textContent = label;
  if (!nextBusy && refreshAfterBusy) {
    refreshAfterBusy = false;
    queueStatusRead();
  }
}

function canApply() {
  return !statusUnavailable && appliedStatus?.canApply === true;
}

function updateControls() {
  btnApply.disabled = busy || Boolean(invoke && !canApply());
  btnRestore.disabled = busy || Boolean(invoke && (statusUnavailable || !appliedStatus?.canRestoreOriginal));
  renderRecovery();
}

function windowsStudio() {
  return appliedStatus?.platform === "windows"
    || (!appliedStatus && /^Win/i.test(navigator.userAgentData?.platform || navigator.platform || ""));
}

function allowsRecovery(action) {
  return !statusUnavailable && windowsStudio() && appliedStatus?.recoveryActions?.includes(action);
}

function renderRecovery() {
  const entry = !statusUnavailable && ownEntry(recoveryCopy, appliedStatus?.kind);
  const show = invoke && (entry || statusUnavailable || recoveryNotice || appliedStatus?.code === "cacheUnavailable");
  recoveryCard.hidden = !show;
  if (!show) return;
  recoveryTitle.textContent = entry?.[0] ?? (statusUnavailable ? "暂时无法读取指针状态" : "恢复指针遇到问题");
  recoveryDetail.textContent = entry?.[1] ?? "重新检测当前状态，再选择下一步。";
  const code = recoveryNotice ?? appliedStatus?.code;
  let hint = code === "operationFailed"
    ? "没有完成恢复。可以在系统设置中先选择方案，或重新检测当前指针。"
    : ownEntry(codeCopy, code);
  if (appliedStatus?.kind === "backupDamaged" && allowsRecovery("archiveDamaged")) {
    hint = "确认 Windows 已换到要保留的方案后，可以保留损坏文件并重新建立备份。";
  } else if (["pendingRecovery", "legacyBackupAvailable", "noOriginalBackup", "ownershipConflict"].includes(code)) {
    hint = "";
  }
  recoveryHint.hidden = !hint;
  recoveryHint.textContent = hint || "";

  const action = Object.keys(recoveryIntents).find(allowsRecovery);
  recoveryAction.hidden = !action;
  recoveryAction.dataset.action = action || "";
  recoveryAction.textContent = ownEntry(recoveryIntents, action)?.button ?? "";
  recoveryAction.setAttribute("aria-expanded", String(Boolean(recoveryChoice)));
  recoveryAction.disabled = busy || recoveryChoice?.action === action;
  recoverySettings.hidden = !windowsStudio()
    || !(statusUnavailable || allowsRecovery("openWindowsSettings"));
  recoverySettings.disabled = busy || openingSettings;
  recoveryRecheck.disabled = busy;
  const intent = recoveryChoice && ownEntry(recoveryIntents, recoveryChoice.action);
  recoveryReview.hidden = !intent;
  if (intent) {
    recoveryRisk.textContent = intent.risk;
    recoveryCommit.textContent = recoveryChoice.token ? intent.commit : "正在核对备份…";
  }
  recoveryCommit.disabled = busy || !recoveryChoice?.token;
  recoveryCancel.disabled = busy;
}

function clearRecoveryChoice(restoreFocus = false) {
  if (!recoveryChoice) return;
  recoveryChoice = null;
  renderRecovery();
  if (restoreFocus && !recoveryAction.hidden) recoveryAction.focus();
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
  const isSharedXiaohei = activePack.id === "xiaohei";
  btnSyncPetText.textContent = `${activePack.petEmoji} 同步切换 ${activePack.name} 桌宠`;
  chkSyncPetLabel.textContent = isSharedXiaohei
    ? "应用指针时保持 / 同步「小黑」桌宠（2D 与 3D 小黑共用本套指针）"
    : `应用指针时自动切换桌面 3D 键鼠宠为「${activePack.name}」（整套同 IP 桌搭）`;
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
    playground.setArtist(artist, next.id);
  } catch (error) {
    if (gen === loadGen) setFeedback("载入指针失败，请重新选择主题。", "err");
    return;
  }
  updateLiveTip();
  renderAllCanvases();
}

function isCurrentPackActive() {
  return canApply() && appliedStatus?.kind === "managed" && appliedStatus.packId === activePack.id;
}

function updateLiveTip() {
  if (!sizeLiveTip) return;
  if (invoke && !canApply()) {
    sizeLiveTip.textContent = "当前只能预览大小，不会更改系统指针。";
  } else if (isCurrentPackActive()) {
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
  statusRead += 1;
  statusUnavailable = false;
  clearRecoveryChoice();
  appliedStatus = st;
  if (st.notice) recoveryNotice = st.notice;
  if (!canApply()) pendingResizePx = null;
  if (st.platform === "macos") {
    platformBadge.textContent = "macOS 原生动态引擎";
  } else if (st.platform === "windows") {
    platformBadge.textContent = "Windows .ani 原生引擎 · 支持实时调大小";
  }
  statusPill.textContent = st.kind === "external" && st.platform !== "windows"
    ? (st.supported ? "当前：系统默认" : "仅预览 · 暂不支持系统应用")
    : ownEntry(statusLabels, st.kind) ?? "暂时无法读取指针状态";
  statusPill.classList.toggle("is-active", st.kind === "managed");
  statusPill.classList.toggle("is-recovery", Boolean(ownEntry(recoveryCopy, st.kind)));
  if (st.kind === "managed") {
    const sz = resolveCursorSize(st.sizePx || st.sizeId || "md");
    const sizeText = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
    const name = getPackById(st.packId)?.name;
    if (name) statusPill.textContent = `当前：已应用 ${name}（${sizeText}）`;
    if (!busy && pendingResizePx == null && sz.px !== selectedSizePx) {
      selectedSizePx = sz.px;
      localStorage.setItem("vibepaw.cursor.sizePx", String(sz.px));
      updateSizeUi();
    } else {
      updateLiveTip();
    }
  } else {
    updateLiveTip();
  }
  updateControls();
}

async function refreshStatus({ initial = false, explicit = false } = {}) {
  if (!invoke) return;
  clearRecoveryChoice();
  if (explicit) recoveryNotice = null;
  const read = ++statusRead;
  try {
    const status = await invoke("get_cursor_theme_status");
    if (read !== statusRead) {
      if (status?.notice) {
        recoveryNotice = status.notice;
        renderRecovery();
      }
      return;
    }
    if (!status || !ownEntry(statusLabels, status.kind)) throw new Error();
    applyStatusSnapshot(status);
    if (initial && !urlPack && status.kind === "managed" && status.packId && status.packId !== activePack.id) {
      await selectPack(status.packId);
    }
    if (explicit) setFeedback("已重新检测当前指针。", "ok");
  } catch {
    if (read !== statusRead) return;
    statusUnavailable = true;
    pendingResizePx = null;
    statusPill.textContent = "暂时无法读取指针状态";
    statusPill.classList.remove("is-active");
    statusPill.classList.add("is-recovery");
    updateLiveTip();
    updateControls();
  }
}

function queueStatusRead() {
  if (!invoke) return;
  clearRecoveryChoice();
  statusRead += 1;
  if (busy) {
    refreshAfterBusy = true;
    return;
  }
  if (statusTimer != null) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    if (busy) refreshAfterBusy = true;
    else void refreshStatus();
  }, 100);
}

async function applyCursorPackInternal({ syncPet = true, reason = "apply" } = {}) {
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中点击「一键应用指针」。", "err");
    return;
  }
  if (busy || !canApply()) return;
  const pack = activePack;
  const sz = resolveCursorSize(selectedSizePx);
  const sizeLabel = sz.id === "custom" ? `${sz.px}px` : `${sz.label} ${sz.px}px`;
  applying = true;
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
    if (!canApply()) return;
    btnApplyText.textContent = "正在应用到系统…";
    const status = await invoke("apply_cursor_pack", { payload });
    const shouldSyncPet = syncPet && chkSyncPet?.checked;
    const targetSkin = resolveTargetPetSkin(pack);
    const petSwitched = shouldSyncPet && await invoke("switch_pet_skin", { skin: targetSkin })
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
    pendingResizePx = null;
    await refreshStatus();
    setFeedback(errorCopy(err, reason === "resize"
      ? "未能调整指针大小，请核对系统指针状态。"
      : "未能应用指针，请查看当前状态和恢复手记。"), "err");
  } finally {
    applying = false;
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

  if (invoke && !canApply()) return;
  if (invoke && busy) {
    if (!applying) return;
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
    const targetSkin = resolveTargetPetSkin(pack);
    await invoke("switch_pet_skin", { skin: targetSkin });
    const label = targetSkin === "xiaohei2d" ? "小黑 · 2D" : pack.name;
    setFeedback(`已将桌面键鼠宠切换为「${label}」${pack.petEmoji}，现在是完整同 IP 桌搭啦！`, "ok");
  } catch {
    setFeedback("未能切换桌宠，请重试。", "err");
  }
}

async function beginRecovery(action) {
  const intent = ownEntry(recoveryIntents, action);
  if (busy || !intent || !allowsRecovery(action) || recoveryChoice) return;
  const choice = { action, token: null };
  recoveryChoice = choice;
  renderRecovery();
  recoveryCancel.focus();
  try {
    const token = await invoke("prepare_windows_cursor_recovery", { action });
    if (recoveryChoice !== choice) return;
    choice.token = token;
    renderRecovery();
  } catch (error) {
    if (recoveryChoice !== choice) return;
    await showRecoveryFailure(error);
  }
}

async function showRecoveryFailure(error) {
  const code = ownEntry(codeCopy, error?.code) ? error.code : "operationFailed";
  recoveryNotice = code;
  await refreshStatus();
  setFeedback(errorCopy(error, "未能完成恢复。请查看恢复手记。"), "err");
}

async function commitRecoveryChoice() {
  if (busy || !recoveryChoice?.token || !allowsRecovery(recoveryChoice.action)) return;
  const { action, token } = recoveryChoice;
  clearRecoveryChoice();
  pendingResizePx = null;
  setBusy(true);
  setFeedback("正在按确认的方式恢复指针…");
  try {
    const status = await invoke("commit_windows_cursor_recovery", { token });
    recoveryNotice = null;
    applyStatusSnapshot(status);
    const next = status.canApply ? "可以按需点击「一键应用指针」。" : "请查看最新的指针状态。";
    setFeedback(`${recoveryIntents[action].success}${next}`, "ok");
    feedbackBar.focus();
  } catch (error) {
    await showRecoveryFailure(error);
  } finally {
    setBusy(false);
  }
}

async function openWindowsSettings() {
  if (busy || openingSettings || !windowsStudio()) return;
  clearRecoveryChoice();
  openingSettings = true;
  renderRecovery();
  try {
    recheckAfterSettings = true;
    await invoke("open_windows_cursor_settings");
    setFeedback("请在 Windows 的「指针」页选好方案并点「应用」，然后回来重新检测。");
  } catch (error) {
    recheckAfterSettings = false;
    recoveryNotice = "settingsUnavailable";
    setFeedback(errorCopy(error, codeCopy.settingsUnavailable), "err");
  } finally {
    openingSettings = false;
    renderRecovery();
  }
}

async function handleRestore() {
  if (busy) return;
  pendingResizePx = null;
  if (!invoke) {
    setFeedback("当前处于浏览器预览模式，请在 VibePaw 桌面应用中恢复原来的指针。", "err");
    return;
  }
  if (statusUnavailable || !appliedStatus?.canRestoreOriginal) return;
  if (appliedStatus.kind === "legacyRecoverable") {
    await beginRecovery("restoreLegacy");
    return;
  }
  setBusy(true);
  setFeedback("正在恢复应用前的鼠标指针…");
  try {
    const status = await invoke("restore_system_cursors");
    recoveryNotice = null;
    applyStatusSnapshot(status);
    setFeedback("已停用 VibePaw 指针。若你已在系统中另选方案，将保留该方案。", "ok");
  } catch (err) {
    await showRecoveryFailure(err);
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
recoveryAction.addEventListener("click", () => beginRecovery(recoveryAction.dataset.action));
recoveryCancel.addEventListener("click", () => clearRecoveryChoice(true));
recoveryCommit.addEventListener("click", commitRecoveryChoice);
recoverySettings.addEventListener("click", openWindowsSettings);
recoveryRecheck.addEventListener("click", () => refreshStatus({ explicit: true }));

/* ── 与大设置中心共享壁纸、明暗主题、毛玻璃质感与无边框窗控 ─────── */
let syncStudioTheme = () => {};
(() => {
  const csApp = document.getElementById("cs-app");
  if (!csApp) return;

  const UI_PREFS_KEY = "vibepaw.settingsCenter.ui.v1";
  const CUSTOM_WP_KEY = "vibepaw.settingsCenter.customWp.v1";
  const WALLPAPERS = [
    { id: "grass_cat", name: "深绿草丛黑猫", src: "assets/ui/wallpapers/grass_cat.jpg" },
    { id: "firefly_forest", name: "夏夜萤火虫林", src: "assets/ui/wallpapers/firefly_forest.jpg" },
    { id: "beach_cat", name: "海浪沙滩小猫", src: "assets/ui/wallpapers/beach_cat.jpg" },
    { id: "lake_fishing", name: "青山湖畔钓鱼", src: "assets/ui/wallpapers/lake_fishing.jpg" },
    { id: "rain_umbrella", name: "雨中打伞倒影", src: "assets/ui/wallpapers/rain_umbrella.jpg" },
    { id: "moon_tower", name: "明月古楼御风", src: "assets/ui/wallpapers/moon_tower.jpg" },
    { id: "warm_paper", name: "暖纸竹韵", gradient: "warm_paper" },
    { id: "emerald_mist", name: "青山薄雾", gradient: "emerald_mist" },
  ];
  const DEFAULT_UI_PREFS = {
    theme: "light",
    preset: "frosted",
    cardAlpha: 86,
    cardBlur: 14,
    wpBright: 100,
    wallpaperId: "grass_cat",
  };

  const wpLayerEl = document.getElementById("cs-wallpaper-layer");
  const wpImgEl = document.getElementById("cs-wp-img");
  const wpNameEl = document.getElementById("cs-wp-name");
  const admireBtn = document.getElementById("cs-admire-btn");
  const darkMedia = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  let admireMode = false;

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(UI_PREFS_KEY);
      if (raw) return { ...DEFAULT_UI_PREFS, ...JSON.parse(raw) };
    } catch {}
    return { ...DEFAULT_UI_PREFS };
  }

  function loadCustomWp() {
    try {
      const raw = localStorage.getItem(CUSTOM_WP_KEY);
      if (raw && raw.startsWith("data:image/")) return raw;
    } catch {}
    return "";
  }

  function applyStudioTheme() {
    const prefs = loadPrefs();
    const customWp = loadCustomWp();
    const isDark = prefs.theme === "dark" || (prefs.theme === "system" && !!darkMedia?.matches);
    csApp.dataset.theme = isDark ? "dark" : "light";

    const alpha = Math.max(0.28, Math.min(1, (Number(prefs.cardAlpha) || 86) / 100));
    const blur = Math.max(0, Math.min(24, Number(prefs.cardBlur ?? 14)));
    const bright = Math.max(0.45, Math.min(1.25, (Number(prefs.wpBright) || 100) / 100));
    csApp.style?.setProperty?.("--cs-card-alpha", String(alpha));
    csApp.style?.setProperty?.("--cs-card-blur", `${blur}px`);
    csApp.style?.setProperty?.("--cs-wp-bright", String(bright));

    if (wpLayerEl && wpImgEl) {
      if (prefs.wallpaperId === "custom" && customWp) {
        delete wpLayerEl.dataset.gradient;
        wpImgEl.hidden = false;
        if (wpImgEl.src !== customWp) wpImgEl.src = customWp;
        if (wpNameEl) wpNameEl.textContent = "自定义壁纸";
      } else {
        const wp = WALLPAPERS.find((w) => w.id === prefs.wallpaperId) || WALLPAPERS[0];
        if (wp.gradient) {
          wpLayerEl.dataset.gradient = wp.gradient;
          wpImgEl.hidden = true;
          wpImgEl.removeAttribute?.("src");
        } else {
          delete wpLayerEl.dataset.gradient;
          wpImgEl.hidden = false;
          if (!String(wpImgEl.src || "").endsWith(wp.src)) wpImgEl.src = wp.src;
        }
        if (wpNameEl) wpNameEl.textContent = wp.name;
      }
    }
  }

  function cycleStudioWallpaper(dir) {
    const prefs = loadPrefs();
    const customWp = loadCustomWp();
    const ids = WALLPAPERS.map((w) => w.id);
    if (customWp) ids.push("custom");
    const curIdx = Math.max(0, ids.indexOf(prefs.wallpaperId));
    prefs.wallpaperId = ids[(curIdx + dir + ids.length) % ids.length];
    try {
      localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
    } catch {}
    applyStudioTheme();
  }

  syncStudioTheme = applyStudioTheme;
  const curWin = () => window.__TAURI__?.window?.getCurrentWindow?.() || null;
  document.getElementById("cs-wp-prev")?.addEventListener("click", () => cycleStudioWallpaper(-1));
  document.getElementById("cs-wp-next")?.addEventListener("click", () => cycleStudioWallpaper(1));
  admireBtn?.addEventListener("click", () => {
    admireMode = !admireMode;
    csApp.classList.toggle("is-admire", admireMode);
    admireBtn.classList.toggle("active", admireMode);
    admireBtn.setAttribute("aria-pressed", String(admireMode));
    admireBtn.textContent = admireMode ? "👁 退出赏图" : "👁 赏图";
  });
  document.getElementById("cs-win-min")?.addEventListener("click", () => {
    curWin()?.minimize?.().catch(() => {});
  });
  document.getElementById("cs-win-max")?.addEventListener("click", () => {
    curWin()?.toggleMaximize?.().catch(() => {});
  });
  document.getElementById("cs-win-close")?.addEventListener("click", () => {
    curWin()?.close?.().catch(() => {});
  });
  window.addEventListener?.("keydown", (e) => {
    if (e.key === "Escape" && admireMode) admireBtn?.click();
  });
  window.addEventListener?.("storage", (e) => {
    if (!e?.key || e.key === UI_PREFS_KEY || e.key === CUSTOM_WP_KEY) applyStudioTheme();
  });
  darkMedia?.addEventListener?.("change", applyStudioTheme);
  // 首屏最先触发壁纸与主题装载，与指针渲染器并行解码
  applyStudioTheme();
})();

buildPackTabs();
buildGrid();
updatePackUi();
updateSizeUi();
const initialPackPromise = selectPack(activePack.id);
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
  if (document.hidden) {
    // 窗口隐藏时立即释放约 25MB 离屏预览帧纹理，再次打开按需瞬时重绘（零画质损失）
    clearFrameCaches();
  } else {
    syncStudioTheme();
    renderAllCanvases();
    scheduleStudioTick();
  }
});
window.addEventListener("focus", () => {
  syncStudioTheme();
  scheduleStudioTick();
});
window.addEventListener("blur", scheduleStudioTick);
scheduleStudioTick();

let initialStatusPromise = Promise.resolve();
if (invoke) {
  void listen("cursor-theme-changed", queueStatusRead);
  void listen("cursor-restore-failed", queueStatusRead);
  void listen("cursor-studio-select-pack", (ev) => {
    syncStudioTheme();
    const payload = ev?.payload || {};
    if (typeof payload.skin === "string" && payload.skin) preferredPetSkin = payload.skin;
    if (typeof payload.pack === "string" && getPackById(payload.pack) && !busy) {
      void selectPack(payload.pack);
    }
  });
  window.addEventListener("focus", () => {
    if (!windowsStudio() && !recheckAfterSettings) return;
    recheckAfterSettings = false;
    queueStatusRead();
  });
  initialStatusPromise = refreshStatus({ initial: true });
} else {
  statusPill.textContent = "浏览器预览";
  updateControls();
}

// Desktop cursor trail settings (independent of the pack apply/restore controls).
void mountCursorTrailControls(document.getElementById("cursor-trail-settings"), invoke);

// 等待壁纸、Logo、初始指针包 17 态画布与状态就绪后再显窗，彻底消除空白闪烁
function waitStudioImageReady(img, timeoutMs = 240) {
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

function flushStudioFirstPaint(timeoutMs = 36) {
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

const studioDesktopWin = window.__TAURI__?.window?.getCurrentWindow?.() || null;
if (studioDesktopWin) {
  void (async () => {
    try {
      await Promise.race([
        Promise.all([
          initialPackPromise,
          Promise.race([initialStatusPromise, new Promise((r) => setTimeout(r, 180))]),
          waitStudioImageReady(document.getElementById("cs-wp-img"), 240),
          waitStudioImageReady(document.getElementById("cs-brand-logo"), 180),
        ]),
        new Promise((r) => setTimeout(r, 420)),
      ]);
      await flushStudioFirstPaint(36);
    } finally {
      if (invoke) {
        invoke("reveal_cursor_studio").catch(() => {
          studioDesktopWin.show?.().catch(() => {});
          studioDesktopWin.setFocus?.().catch(() => {});
        });
      } else {
        studioDesktopWin.show?.().catch(() => {});
        studioDesktopWin.setFocus?.().catch(() => {});
      }
    }
  })();
}

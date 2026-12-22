// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { createSnowConfigQueue } from "./snow-engine.js";
import { resolveSaveFailureLang, saveFailureLabel } from "./save-failure-copy.js";
import { applySkinPickerDOM } from "./skin-picker.js";
import { decodePetInput, extractPlazaCode, InvalidBodyArchetypeError } from "./pet/pet-blueprint.js";
import { applyAutostartDOM, createAutostartController, resolveAutostartLocale } from "./autostart-ui.js";
import { createAutostartNudgeController, shouldShowMenuAutostartNudge } from "./autostart-nudge.js";
import { AI_TOOLS_CATALOG, getAiToolColor } from "./ai-tools.js";
import { isUpdateInfoError } from "./updater-scheduler.js";
import { applyPetUiTheme, getPetUiTheme } from "./pet-theme.js";
import { DEFAULT_PET_ID, resolveBootPetSelection } from "./default-pet.js";
import { syncShortcutHints } from "./shortcut-hints.js";
import { getSafeLocalStorage } from "./safe-storage.js";
import {
  createCloudReminderStore,
  createQuickNotesStore,
  formatCountdownShort,
  MAX_NOTE_BODY,
} from "./quick-notes.js";
import { consumeLegacyPresenceReminder, createPresenceSaver, isPresenceEnabled, presenceSaveErrorText, PRESENCE_DETAILS, PRESENCE_RETRY_LABEL, stopLegacyPresenceReminders } from "./presence-ui.js";

const T = window.__TAURI__;
let pendingRequests = 0;
async function invoke(...args) {
  pendingRequests++;
  try {
    return T?.core?.invoke ? await T.core.invoke(...args) : null;
  } finally {
    pendingRequests--;
  }
}
const listen = T?.event?.listen ?? (async () => () => {});

const menuEl = document.getElementById("menu");
const skinPickerEl = document.getElementById("skin-picker");
const scaleValue = document.getElementById("scale-value");
const menuMoreEl = document.getElementById("menu-more");
const moreBtn = menuEl.querySelector('[data-act="toggle-more"]');
const aiDrawerEl = document.getElementById("ai-companion-drawer");
const snowSwitchEl = document.getElementById("snow-master-switch");
const snowBadgeEl = document.getElementById("snow-summary-badge");
const snowSummaryEl = document.getElementById("snow-summary-text");
const snowSaveErrorEl = document.getElementById("snow-save-error");
const aiDrawerBtn = document.getElementById("ai-drawer-toggle");
const aiSummaryBadgeEl = document.getElementById("ai-summary-badge");
const aiSummaryDotEl = document.getElementById("ai-summary-dot");
const aiSummaryTextEl = document.getElementById("ai-summary-text");
const aiListEl = document.getElementById("ai-menu-list");
const aiActiveListEl = document.getElementById("ai-active-list");
const aiToolsToggleBtn = document.getElementById("ai-tools-toggle");
const aiToolsSummaryEl = document.getElementById("ai-tools-summary");
const aiToolsHintEl = document.getElementById("ai-tools-hint");
const aiToolsGridEl = document.getElementById("ai-tools-grid");
const importPanelEl = document.getElementById("workshop-import-panel");
const importToggleBtn = document.getElementById("ws-import-toggle");
const importHintEl = document.getElementById("ws-imp-hint");
const importTextEl = document.getElementById("ws-imp-text");
const autostartBtnEl = document.getElementById("menu-autostart");
const autostartLabelEl = document.getElementById("autostart-label");
const autostartNoticeEl = document.getElementById("autostart-notice");
const autostartNudgeEl = document.getElementById("autostart-nudge-banner");
const autostartNudgeCopyEl = document.getElementById("autostart-nudge-copy");
const autostartNudgeActionsEl = document.getElementById("autostart-nudge-actions");
const autostartNudgeEnableBtn = document.getElementById("autostart-nudge-enable");
const agentApiToggleBtn = document.getElementById("menu-agent-api");
const agentApiSubEl = document.getElementById("agent-api-sub");
const agentApiPanelEl = document.getElementById("agent-api-panel");
const agentApiPortLabelEl = document.getElementById("agent-api-port-label");
const agentCopyPromptBtn = document.getElementById("agent-copy-prompt-btn");
const agentRotateTokenBtn = document.getElementById("agent-rotate-token-btn");
const quickNotesPanelEl = document.getElementById("quick-notes-panel");
const quickNotesListEl = document.getElementById("quick-notes-list");
const quickNotesTitleEl = document.getElementById("quick-notes-title");
const quickNotesBodyEl = document.getElementById("quick-notes-body");
const quickNotesStatusEl = document.getElementById("quick-notes-status");
const quickNotesCountEl = document.getElementById("quick-notes-count");
const quickNotesStore = createQuickNotesStore(getSafeLocalStorage());
const cloudRemStore = createCloudReminderStore(getSafeLocalStorage());
const cloudRemInputEl = document.getElementById("cloud-rem-input");
const cloudRemListEl = document.getElementById("cloud-rem-list");
const cloudOffworkToggleEl = document.getElementById("cloud-offwork-toggle");
const cloudOffworkTimeEl = document.getElementById("cloud-offwork-time");
const cloudOffworkCycleEl = document.getElementById("cloud-offwork-cycle");
const cloudOffworkSkipEl = document.getElementById("cloud-offwork-skip");
const companionSwitchEl = document.getElementById("companion-master-switch");
const compCountSliderEl = document.getElementById("comp-count-slider");
const compCountValEl = document.getElementById("comp-count-val");
const petPrefsToggleEl = document.getElementById("pet-prefs-toggle");
const petPrefsDrawerEl = document.getElementById("pet-prefs-drawer");
const petPrefsSummaryEl = document.getElementById("pet-prefs-summary");
const petPrefsCaretEl = document.getElementById("pet-prefs-caret");
const compBuddyNamePillEl = document.getElementById("comp-buddy-name-pill");
const compSkinScopeTagEl = document.getElementById("comp-skin-scope-tag");
let petPrefsOpen = false;
let skinRenderFilter = "all";
let companionCfgState = { enabled: false, count: 6, mode: "always", style: "heixiu", sleepCircle: true, windowPerch: true };
let quickNotesOpen = false;
let activeQuickNoteId = null;
let quickNotesSaveTimer = 0;

const AGENT_PET_PROMPT =
  "请先阅读 https://vibepaw.app/SKILL.md，按 VibePaw v2 规范帮我设计一只专属 3D 桌面宠（你可以先问我喜欢的动物、配色、头饰和穿搭风格），校验通过后直接帮我热加载到 VibePaw 桌面端！";

const darkMql = window.matchMedia?.("(prefers-color-scheme: dark)");
const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
if (resolveAutostartLocale() === "en") {
  const tryInput = menuEl.querySelector('[data-act="try-input"]');
  tryInput.querySelector("span").textContent = "Try it";
  tryInput.title = "Test keyboard and mouse on this device";
  tryInput.setAttribute("aria-label", tryInput.title);
}
const DEFAULT_IMPORT_HINT = "粘贴工坊链接 (#pet=vp1...)、广场领养码 (VP-XXXXXX)、分享文案或 JSON：";
let osThemeHint = null;
let moreOpen = false;
let aiDrawerOpen = false;
let skinsOpen = false;
let importOpen = false;
let aiToolsOpen = false;
let lastState = null;
let lastAutostartFocusRefreshAt = 0;
let nudgeSuccessTimer = 0;
let nudgeShowingSuccess = false;
let agentApiState = { enabled: false, port: 27520, hasToken: false };
let agentCopyFeedbackTimer = 0;
let agentRotateFeedbackTimer = 0;

function renderAgentApiUi(next = agentApiState) {
  if (next && typeof next === "object") {
    agentApiState = {
      enabled: !!next.enabled,
      port: Number(next.port) || agentApiState.port || 27520,
      hasToken: next.hasToken !== undefined ? !!next.hasToken : agentApiState.hasToken,
    };
  }
  const on = !!agentApiState.enabled;
  if (agentApiToggleBtn) {
    agentApiToggleBtn.classList.toggle("on", on);
    agentApiToggleBtn.setAttribute("aria-checked", String(on));
  }
  if (agentApiSubEl) {
    agentApiSubEl.textContent = on
      ? "已开启 · AI 助手可实时热上桌"
      : "默认关闭 · 允许本机 AI 热捏宠";
  }
  if (agentApiPanelEl) {
    agentApiPanelEl.hidden = !on;
  }
  if (agentApiPortLabelEl) {
    agentApiPortLabelEl.textContent = `127.0.0.1:${agentApiState.port}`;
  }
}

async function refreshAgentApiStatus() {
  if (!T) return;
  try {
    const st = await invoke("get_agent_api_status");
    if (st && typeof st === "object") {
      renderAgentApiUi(st);
      syncMenuHeight();
    }
  } catch {}
}

const presenceBtnEl = document.getElementById("menu-presence");
const presenceNoticeEl = document.getElementById("menu-presence-notice");
const presenceReminderEl = document.getElementById("menu-presence-reminder");
let presenceReminderRequest = 0;
let presenceEnabled = false;
let presencePersistError = false;

const savePresenceEnabled = createPresenceSaver(invoke, {
  onSaved: renderPresenceSettings,
  onFailure(enabled, persistError) {
    if (persistError) renderPresenceSettings({ enabled: false, persistError: true });
    else showPresenceSaveError(enabled, presencePersistError);
  },
});

function renderPresenceSettings(st) {
  if (typeof st?.enabled !== "boolean") return;
  presenceEnabled = isPresenceEnabled(st);
  presencePersistError = !!st.persistError;
  if (st.legacyPending !== true || st.persistError) hidePresencePreferenceReminder();
  presenceBtnEl?.classList.toggle("on", presenceEnabled);
  presenceBtnEl?.setAttribute("aria-checked", String(presenceEnabled));

  if (presencePersistError) showPresenceSaveError(false, true);
  else if (presenceNoticeEl) {
    const note = PRESENCE_DETAILS;
    if (presenceNoticeEl.hidden || presenceNoticeEl.textContent !== note) {
      presenceNoticeEl.replaceChildren();
      presenceNoticeEl.textContent = note;
      presenceNoticeEl.hidden = false;
      syncMenuHeight();
    }
  }
}

function showPresenceSaveError(enabled, persistError) {
  if (!presenceNoticeEl) return;
  const copy = document.createElement("span");
  copy.textContent = presenceSaveErrorText(enabled, persistError);
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = PRESENCE_RETRY_LABEL;
  retry.addEventListener("click", () => savePresenceEnabled(enabled));
  presenceNoticeEl.replaceChildren(copy, retry);
  presenceNoticeEl.hidden = false;
  syncMenuHeight();
}

async function refreshPresenceStatus() {
  if (!T) return;
  try {
    renderPresenceSettings(await invoke("get_presence_settings"));
  } catch {}
}

function hidePresencePreferenceReminder() {
  presenceReminderRequest++;
  if (!presenceReminderEl || presenceReminderEl.hidden) return;
  presenceReminderEl.hidden = true;
  presenceReminderEl.replaceChildren();
  syncMenuHeight();
}

async function maybePresenceReminderInPreferences() {
  if (!T || !moreOpen || !presenceReminderEl || lastState?.presenceReminderReady === false) return;
  const request = ++presenceReminderRequest;
  const st = await invoke("get_presence_settings").catch(() => null);
  if (!moreOpen || document.hidden || request !== presenceReminderRequest) return;
  const storage = getSafeLocalStorage();
  if (!consumeLegacyPresenceReminder(st, storage, { now: Date.now() })) return;

  const copy = document.createElement("span");
  copy.textContent = "愿意自愿加入官网的宠物陪伴会话统计吗？不影响本地使用。";
  const actions = document.createElement("div");
  actions.className = "menu-presence-reminder-actions";
  const action = (label, fn) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", fn);
    actions.append(button);
  };
  const choose = (enabled) => {
    stopLegacyPresenceReminders(storage);
    hidePresencePreferenceReminder();
    return savePresenceEnabled(enabled);
  };
  action("开启计数", () => choose(true));
  action("暂不开启", hidePresencePreferenceReminder);
  action("不再提醒", () => choose(false));
  presenceReminderEl.replaceChildren(copy, actions);
  presenceReminderEl.hidden = false;
  syncMenuHeight();
}

async function copyAgentPromptSafe() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(AGENT_PET_PROMPT);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = AGENT_PET_PROMPT;
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

function flashAgentBtn(btn, label, defaultLabel, isRotate = false) {
  if (!btn) return;
  if (isRotate) clearTimeout(agentRotateFeedbackTimer);
  else clearTimeout(agentCopyFeedbackTimer);
  btn.textContent = label;
  btn.classList.add("is-done");
  const timer = setTimeout(() => {
    btn.textContent = defaultLabel;
    btn.classList.remove("is-done");
  }, 1800);
  if (isRotate) agentRotateFeedbackTimer = timer;
  else agentCopyFeedbackTimer = timer;
}

const autostartNudge = createAutostartNudgeController();

function renderAutostartNudgeBanner(autoSt = autostartCtrl.getState()) {
  if (!autostartNudgeEl) return;
  if (nudgeShowingSuccess) {
    autostartNudgeEl.hidden = false;
    autostartNudgeEl.classList.add("is-done");
    if (autostartNudgeCopyEl) {
      const title = document.createElement("strong");
      title.className = "an-title";
      title.textContent = "✓ 已开启开机自启动";
      autostartNudgeCopyEl.replaceChildren(title);
    }
    if (autostartNudgeActionsEl) autostartNudgeActionsEl.hidden = true;
    return;
  }
  const nudgeSt = autostartNudge.reload();
  const show = shouldShowMenuAutostartNudge({
    supported: autoSt?.supported !== false,
    autostartEnabled: !!autoSt?.enabled,
    dismissed: !!nudgeSt.dismissed,
  });
  autostartNudgeEl.classList.remove("is-done");
  if (autostartNudgeCopyEl) {
    const title = document.createElement("strong");
    title.className = "an-title";
    title.textContent = "未开开机自启";
    const sub = document.createElement("span");
    sub.className = "an-sub";
    sub.textContent = "重启后不会自动陪伴";
    autostartNudgeCopyEl.replaceChildren(title, sub);
  }
  if (autostartNudgeActionsEl) autostartNudgeActionsEl.hidden = false;
  if (autostartNudgeEnableBtn) {
    autostartNudgeEnableBtn.disabled = !!autoSt?.busy;
    autostartNudgeEnableBtn.textContent = autoSt?.busy ? "开启中…" : "一键开启";
  }
  autostartNudgeEl.hidden = !show;
}

function flashAutostartNudgeSuccess() {
  clearTimeout(nudgeSuccessTimer);
  nudgeShowingSuccess = true;
  if (st.agentApi && typeof st.agentApi === "object") {
    renderAgentApiUi(st.agentApi);
  } else {
    renderAgentApiUi(agentApiState);
  }

  renderAutostartNudgeBanner(autostartCtrl.getState());
  syncMenuHeight();
  nudgeSuccessTimer = setTimeout(() => {
    nudgeShowingSuccess = false;
    renderAutostartNudgeBanner(autostartCtrl.getState());
    syncMenuHeight();
  }, 1500);
}

function setMoreOpen(open) {
  moreOpen = !!open;
  if (menuMoreEl) menuMoreEl.hidden = !moreOpen;
  if (moreBtn) moreBtn.setAttribute("aria-expanded", String(moreOpen));
  if (!moreOpen) hidePresencePreferenceReminder();
}

function setAiDrawerOpen(open) {
  aiDrawerOpen = !!open;
  if (aiDrawerEl) aiDrawerEl.hidden = !aiDrawerOpen;
  if (aiDrawerBtn) aiDrawerBtn.setAttribute("aria-expanded", String(aiDrawerOpen));
}

const autostartCtrl = createAutostartController({
  invoke,
  isDesktop: !!T,
  locale: resolveAutostartLocale(),
  onChange: (st) => {
    applyAutostartDOM({
      btnEl: autostartBtnEl,
      labelEl: autostartLabelEl,
      noticeEl: autostartNoticeEl,
      state: st,
    });
    if (st?.notice?.text && !moreOpen) {
      setMoreOpen(true);
    }
    renderAutostartNudgeBanner(st);
    syncMenuHeight();
  },
});
applyAutostartDOM({
  btnEl: autostartBtnEl,
  labelEl: autostartLabelEl,
  noticeEl: autostartNoticeEl,
  state: autostartCtrl.getState(),
});
renderAutostartNudgeBanner(autostartCtrl.getState());

// 领养码 token（含占位 VP-XXXXXX）用 nowrap 行内 span 包裹，276px 菜单下绝不从连字符处折行。
const VP_CODE_SPLIT_RE = /(VP-[A-Z0-9]{6})/;

function setImportHint(msg, isErr = false) {
  if (!importHintEl) return;
  const text = String(msg || DEFAULT_IMPORT_HINT);
  const frag = document.createDocumentFragment();
  for (const part of text.split(VP_CODE_SPLIT_RE)) {
    if (!part) continue;
    if (/^VP-[A-Z0-9]{6}$/.test(part)) {
      const code = document.createElement("span");
      code.className = "vp-code-inline";
      code.textContent = part;
      frag.appendChild(code);
    } else {
      frag.appendChild(document.createTextNode(part));
    }
  }
  importHintEl.replaceChildren(frag);
  importHintEl.classList.toggle("is-err", !!isErr);
}
// 首屏即用安全 DOM 重建静态提示，确保 VP-XXXXXX 包进 nowrap span
setImportHint(DEFAULT_IMPORT_HINT, false);

function setImportPanelOpen(open, { focus = false, hint = null, isErr = false } = {}) {
  importOpen = !!open;
  if (importOpen && !moreOpen) setMoreOpen(true);
  if (importPanelEl) importPanelEl.hidden = !importOpen;
  if (importToggleBtn) importToggleBtn.setAttribute("aria-expanded", String(importOpen));
  if (hint !== null) setImportHint(hint, isErr);
  else if (!importOpen) setImportHint(DEFAULT_IMPORT_HINT, false);
  syncMenuHeight();
  if (importOpen && focus && importTextEl) {
    requestAnimationFrame(() => importTextEl.focus());
  }
}

function applyMenuTheme() {
  const resolved =
    osThemeHint === "light" || osThemeHint === "dark"
      ? osThemeHint
      : darkMql?.matches
        ? "dark"
        : "light";
  document.body.classList.toggle("resolved-dark", resolved === "dark");
  document.body.classList.toggle("resolved-light", resolved !== "dark");
}

if (T) syncShortcutHints(menuEl, invoke);
{
  const pasteKbd = menuEl.querySelector("[data-paste-kbd]");
  if (pasteKbd && !isMac) pasteKbd.textContent = "Ctrl+V";
  if (!isMac) {
    const qLbl = menuEl.querySelector("[data-lbl-quota-card]");
    const vLbl = menuEl.querySelector("[data-lbl-vibe-card]");
    const bLbl = menuEl.querySelector("[data-lbl-both-cards]");
    const cLbl = menuEl.querySelector("[data-lbl-close-cards]");
    if (qLbl) qLbl.textContent = "AI 额度";
    if (vLbl) vLbl.textContent = "今日战况";
    if (bLbl) bLbl.textContent = "双小组件同屏显示";
    if (cLbl) cLbl.textContent = "关闭全部桌面小组件";
  }
}

if (T?.window?.getCurrentWindow) {
  try {
    const win = T.window.getCurrentWindow();
    win.theme?.().then((t) => {
      if (t === "light" || t === "dark") {
        osThemeHint = t;
        applyMenuTheme();
      }
    }).catch(() => {});
    win.onThemeChanged?.(({ payload }) => {
      if (payload === "light" || payload === "dark") {
        osThemeHint = payload;
        applyMenuTheme();
      }
    }).catch?.(() => {});
  } catch {}
}
darkMql?.addEventListener?.("change", (e) => {
  osThemeHint = e.matches ? "dark" : "light";
  applyMenuTheme();
});

function applyActivePetMenuTheme(st) {
  const activeCpId = st?.activeCustomPetId || "";
  const isCustom = Boolean(activeCpId) || st?.skin === "custom";
  let customBp = null;
  if (isCustom) {
    if (st?.activeCustomPetColors && typeof st.activeCustomPetColors === "object") {
      customBp = { colors: st.activeCustomPetColors };
    } else if (Array.isArray(st?.customPets) && activeCpId) {
      const found = st.customPets.find((p) => p && p.id === activeCpId);
      if (found) {
        customBp = {
          name: found.name,
          colors: { primary: found.color, accent: found.accent || found.color },
        };
      }
    }
  }
  const petId = isCustom ? "custom" : st?.skin || DEFAULT_PET_ID;
  return applyPetUiTheme(document.documentElement, getPetUiTheme(petId, customBp));
}

// 冷启动：主窗口状态到达前，先按共享 localStorage 推算选中角色（空存储即水豚噜噜），避免无高亮或迪莫蓝闪烁
function readBootPetSelection() {
  const skinIds = skinPickerEl
    ? Array.from(skinPickerEl.querySelectorAll("[data-skin]")).map((el) => el.dataset.skin || "")
    : [];
  try {
    return resolveBootPetSelection(window.localStorage, skinIds);
  } catch {
    return { skin: DEFAULT_PET_ID, activeCustomPetId: "" };
  }
}
const bootPetSelection = readBootPetSelection();
if (bootPetSelection.activeCustomPetId) applyActivePetMenuTheme(null);
else {
  applyActivePetMenuTheme({ skin: bootPetSelection.skin });
  renderSkinPicker({ skin: bootPetSelection.skin });
}
applyMenuTheme();

function syncMenuHeight() {
  if (!T) return;
  requestAnimationFrame(() => {
    // body 上下内边距共 34px，scrollHeight 不含 2px 上下边框，加 2px 富余避免 Windows 幽灵滚动条
    const contentH = Math.max((menuEl.scrollHeight || 360) + 2, menuEl.offsetHeight || 0);
    const h = Math.ceil(contentH + 36);
    invoke("resize_pet_menu", { height: h }).catch(() => {});
  });
}

function formatQuickNoteDate(value) {
  const date = new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return "刚刚";
  return new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

function quickNoteLabel(note) {
  const title = String(note?.title || "").trim();
  if (title) return title;
  const firstLine = String(note?.body || "").split(/\r?\n/, 1)[0].trim();
  return firstLine.slice(0, 28) || "未命名随手记";
}

function setQuickNotesStatus(text, error = false) {
  if (!quickNotesStatusEl) return;
  quickNotesStatusEl.textContent = text;
  quickNotesStatusEl.classList.toggle("is-error", error);
}

function renderQuickNotesList() {
  if (!quickNotesListEl) return;
  const notes = quickNotesStore.list();
  if (activeQuickNoteId && !notes.some((note) => note.id === activeQuickNoteId)) activeQuickNoteId = null;
  if (!activeQuickNoteId && notes[0]) activeQuickNoteId = notes[0].id;
  quickNotesListEl.replaceChildren(
    ...notes.slice(0, 12).map((note) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `quick-note-item${note.id === activeQuickNoteId ? " active" : ""}`;
      button.dataset.act = "quick-notes-select";
      button.dataset.noteId = note.id;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(note.id === activeQuickNoteId));
      const label = document.createElement("strong");
      label.textContent = quickNoteLabel(note);
      const meta = document.createElement("small");
      meta.textContent = formatQuickNoteDate(note.updatedAt);
      button.append(label, meta);
      return button;
    }),
  );
  if (!notes.length) {
    const empty = document.createElement("span");
    empty.className = "quick-notes-empty";
    empty.textContent = "还没有笔记，写下第一条吧";
    quickNotesListEl.append(empty);
  }
}

function loadActiveQuickNote() {
  const note = activeQuickNoteId ? quickNotesStore.get(activeQuickNoteId) : null;
  if (quickNotesTitleEl) quickNotesTitleEl.value = note?.title || "";
  if (quickNotesBodyEl) quickNotesBodyEl.value = note?.body || "";
  if (quickNotesCountEl) quickNotesCountEl.textContent = `${String(note?.body || "").length} / ${MAX_NOTE_BODY}`;
  setQuickNotesStatus("自动保存 · 仅本地");
  renderQuickNotesList();
}

function persistActiveQuickNote() {
  const title = quickNotesTitleEl?.value || "";
  const body = quickNotesBodyEl?.value || "";
  if (!title.trim() && !body.trim()) {
    if (activeQuickNoteId) {
      quickNotesStore.remove(activeQuickNoteId);
      activeQuickNoteId = null;
      renderQuickNotesList();
    }
    setQuickNotesStatus("自动保存 · 仅本地");
    return;
  }
  const saved = quickNotesStore.upsert({ id: activeQuickNoteId, title, body });
  if (saved) {
    activeQuickNoteId = saved.id;
    setQuickNotesStatus("已保存 · 仅本地");
    renderQuickNotesList();
  } else {
    setQuickNotesStatus("保存失败，请稍后重试", true);
  }
}

function scheduleQuickNoteSave() {
  if (quickNotesSaveTimer) clearTimeout(quickNotesSaveTimer);
  if (quickNotesCountEl) quickNotesCountEl.textContent = `${String(quickNotesBodyEl?.value || "").length} / ${MAX_NOTE_BODY}`;
  setQuickNotesStatus("正在保存…");
  quickNotesSaveTimer = setTimeout(() => {
    quickNotesSaveTimer = 0;
    persistActiveQuickNote();
  }, 260);
}

function renderCloudRemindersUi() {
  if (!cloudRemListEl) return;
  const st = cloudRemStore.reload();
  const now = Date.now();
  const rows = [];

  for (const tm of st.timers) {
    if (tm.fired) continue;
    const row = document.createElement("div");
    row.className = "cloud-rem-item";
    const main = document.createElement("div");
    main.className = "cloud-rem-main";
    const span = document.createElement("span");
    span.textContent = `⏱ ${formatCountdownShort(Math.max(0, tm.dueAt - now))} · ${tm.text}`;
    main.append(span);
    const acts = document.createElement("div");
    acts.className = "cloud-rem-acts";
    const del = document.createElement("button");
    del.type = "button";
    del.dataset.act = "cloud-timer-del";
    del.dataset.remId = tm.id;
    del.title = "取消倒计时";
    del.textContent = "×";
    acts.append(del);
    row.append(main, acts);
    rows.push(row);
  }

  for (const td of st.todos) {
    const row = document.createElement("div");
    row.className = `cloud-rem-item${td.done ? " is-done" : ""}`;
    const main = document.createElement("div");
    main.className = "cloud-rem-main";
    const chk = document.createElement("button");
    chk.type = "button";
    chk.dataset.act = "cloud-todo-toggle";
    chk.dataset.remId = td.id;
    chk.title = td.done ? "标为未完成" : "标为已完成";
    chk.textContent = td.done ? "☑" : "☐";
    const span = document.createElement("span");
    span.textContent = td.text;
    main.append(chk, span);

    const acts = document.createElement("div");
    acts.className = "cloud-rem-acts";
    if (!td.done) {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = td.pinned ? "is-pinned" : "";
      pin.dataset.act = "cloud-todo-pin";
      pin.dataset.remId = td.id;
      pin.title = td.pinned ? "取消头顶置顶" : "置顶挂在宠物头顶";
      pin.textContent = "📌";
      acts.append(pin);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.dataset.act = "cloud-todo-del";
    del.dataset.remId = td.id;
    del.title = "删除待办";
    del.textContent = "×";
    acts.append(del);
    row.append(main, acts);
    rows.push(row);
  }

  cloudRemListEl.replaceChildren(...rows);

  if (cloudOffworkToggleEl) cloudOffworkToggleEl.checked = !!st.offwork.enabled;
  if (cloudOffworkTimeEl && st.offwork.time) cloudOffworkTimeEl.value = st.offwork.time;
  if (cloudOffworkCycleEl) cloudOffworkCycleEl.textContent = st.offwork.cycle === "everyday" ? "每天" : "工作日";
  if (cloudOffworkSkipEl) {
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const skipped = st.offwork.skipDate === key;
    cloudOffworkSkipEl.textContent = skipped ? "已跳过" : "跳过";
    cloudOffworkSkipEl.classList.toggle("active", skipped);
  }
}

function syncCloudRemindersToMain() {
  renderCloudRemindersUi();
  syncMenuHeight();
  invoke("dispatch_pet_menu_action", { payload: { act: "reminder-sync" } }).catch(() => {});
}

const SFX_PACK_LABELS = {
  wood: "原木",
  mahjong: "麻将音",
  raindrop: "雨滴",
  brown: "茶轴",
  blue: "青轴",
  typewriter: "打字机",
};

function setPetPrefsOpen(open) {
  petPrefsOpen = !!open;
  if (petPrefsDrawerEl) petPrefsDrawerEl.hidden = !petPrefsOpen;
  if (petPrefsToggleEl) petPrefsToggleEl.setAttribute("aria-expanded", String(petPrefsOpen));
  if (petPrefsCaretEl) petPrefsCaretEl.textContent = petPrefsOpen ? "▴" : "▾";
}

function updatePetPrefsHeader(st = lastState) {
  const fps = st?.fpsCap || 60;
  const packLbl = SFX_PACK_LABELS[st?.sfxPack || "wood"] || "原木";
  const buddyName = companionCfgState.style === "heixiu" ? "小黑球" : (st?.buddyName || "桌面小跟班");
  if (compBuddyNamePillEl) compBuddyNamePillEl.textContent = buddyName;
  if (compSkinScopeTagEl) compSkinScopeTagEl.textContent = st?.skinName ? `${st.skinName}记忆` : "按角色记忆";
  if (petPrefsSummaryEl) {
    petPrefsSummaryEl.textContent = companionCfgState.enabled
      ? `${buddyName} · ${fps}fps`
      : `${fps}fps · ${packLbl}`;
  }
}

function applyCompanionUi(cfg = companionCfgState) {
  if (cfg && typeof cfg === "object") {
    companionCfgState = {
      ...companionCfgState,
      ...cfg,
      count: Math.max(3, Math.min(12, Number(cfg.count) || companionCfgState.count || 6)),
    };
  }
  const on = !!companionCfgState.enabled;
  companionSwitchEl?.classList.toggle("on", on);
  companionSwitchEl?.setAttribute("aria-checked", String(on));
  if (compCountSliderEl) compCountSliderEl.value = String(companionCfgState.count);
  if (compCountValEl) compCountValEl.textContent = `${companionCfgState.count} 只`;

  menuEl.querySelectorAll('[data-comp-field="mode"]').forEach((el) => {
    const active = el.dataset.compValue === companionCfgState.mode;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  menuEl.querySelectorAll('[data-comp-field="style"]').forEach((el) => {
    const active = el.dataset.compValue === companionCfgState.style;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  updatePetPrefsHeader(lastState);
}

function setQuickNotesOpen(open) {
  quickNotesOpen = !!open;
  if (quickNotesPanelEl) quickNotesPanelEl.hidden = !quickNotesOpen;
  if (quickNotesOpen) {
    loadActiveQuickNote();
    renderCloudRemindersUi();
  }
  syncMenuHeight();
  if (quickNotesOpen) cloudRemInputEl?.focus();
}

function renderSkinPicker(st) {
  applySkinPickerDOM({
    pickerEl: skinPickerEl,
    activeSkin: st?.skin || "",
    customPets: Array.isArray(st?.customPets) ? st.customPets : [],
    activeCustomPetId: st?.activeCustomPetId || "",
    expanded: skinsOpen,
    renderFilter: skinRenderFilter,
  });
}

function applyState(st) {
  if (!st || typeof st !== "object") return;
  lastState = st;
  applyActivePetMenuTheme(st);
  const verEl = document.getElementById("app-version");
  if (verEl) {
    verEl.textContent = `v${st.appVersion || "2.1.2"}`;
    verEl.classList.toggle("has-update", !!st.updateInfo?.available);
    verEl.title = st.updateInfo?.available && st.updateInfo?.version
      ? `发现新版本 v${st.updateInfo.version}，点击立即升级`
      : "点击检查版本更新";
  }
  if (typeof st.menuSkinsOpen === "boolean") {
    skinsOpen = st.menuSkinsOpen;
  }
  renderSkinPicker(st);
  if (scaleValue) scaleValue.textContent = `${Math.round((st.scale || 1) * 100)}%`;
  const down = menuEl.querySelector('[data-act="size-down"]');
  const up = menuEl.querySelector('[data-act="size-up"]');
  if (down) down.disabled = st.canSizeDown === false;
  if (up) up.disabled = st.canSizeUp === false;

  const toggles = st.toggles || {};
  menuEl.querySelectorAll("[data-toggle]").forEach((el) => {
    if (el === presenceBtnEl || el === snowSwitchEl || el === companionSwitchEl) return;
    const on = !!toggles[el.dataset.toggle];
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });

  if (st.companionConfig && typeof st.companionConfig === "object") {
    applyCompanionUi(st.companionConfig);
  } else {
    applyCompanionUi(companionCfgState);
  }
  const kbMode = st.keyboardMode || "always";
  menuEl.querySelectorAll("[data-kb-mode]").forEach((el) => {
    const active = el.dataset.kbMode === kbMode;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  const sfxPack = st.sfxPack || "wood";
  menuEl.querySelectorAll("[data-sfx-pack]").forEach((el) => {
    const active = el.dataset.sfxPack === sfxPack;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  const fpsCap = String(st.fpsCap || 60);
  menuEl.querySelectorAll("[data-fps]").forEach((el) => {
    const active = el.dataset.fps === fpsCap;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  updatePetPrefsHeader(st);

  const encMode = st.encourage?.mode || "gentle";
  const breakOn = st.encourage ? !!st.encourage.breakReminder : toggles.breakReminder !== false;
  menuEl.querySelectorAll("[data-encourage-mode]").forEach((el) => {
    const on = el.dataset.encourageMode === encMode;
    el.classList.toggle("active", on);
    el.setAttribute("aria-checked", String(on));
  });
  const breakBtn = document.getElementById("encourage-break-btn");
  if (breakBtn) {
    breakBtn.classList.toggle("on", breakOn);
    breakBtn.setAttribute("aria-checked", String(breakOn));
    breakBtn.classList.toggle("is-muted", encMode !== "gentle");
    breakBtn.title =
      encMode === "gentle"
        ? "连续专注满 50 分钟后在停顿间隙温柔提醒喝水休息"
        : "需先将暖心鼓励设为「温柔开启」才会生效";
  }

  const themeResetBtn = document.getElementById("menu-theme-reset");
  const themeLabelEl = document.getElementById("theme-label");
  const themeKbdEl = document.getElementById("theme-kbd");
  if (themeResetBtn) themeResetBtn.hidden = !st.customThemeName;
  if (themeLabelEl) themeLabelEl.textContent = st.customThemeName ? `主题：${st.customThemeName}` : "导入角色 / 主题文件";
  if (themeKbdEl) themeKbdEl.textContent = st.customThemeName ? "已应用" : "JSON";

  if (typeof st.menuMoreOpen === "boolean") {
    moreOpen = st.menuMoreOpen;
  }
  if (typeof st.menuAiOpen === "boolean") {
    aiDrawerOpen = st.menuAiOpen;
  }

  if (typeof st.menuImportOpen === "boolean") {
    importOpen = st.menuImportOpen;
    if (importOpen) moreOpen = true;
    if (importPanelEl) importPanelEl.hidden = !importOpen;
    if (importToggleBtn) importToggleBtn.setAttribute("aria-expanded", String(importOpen));
    if (st.menuImportHint) {
      setImportHint(st.menuImportHint, !!st.menuImportHintErr);
    } else if (!importOpen) {
      setImportHint(DEFAULT_IMPORT_HINT, false);
    }
    if (importOpen && importTextEl) {
      requestAnimationFrame(() => importTextEl.focus());
    }
  }
  setMoreOpen(moreOpen);
  setAiDrawerOpen(aiDrawerOpen);

  const aiEnabled = toggles.ai !== false;
  const items = Array.isArray(st.aiItems) ? st.aiItems : [];
  const toolsList = Array.isArray(st.aiTools) && st.aiTools.length
    ? st.aiTools
    : AI_TOOLS_CATALOG.map((t) => ({ ...t, installed: false, enabled: true, state: "idle" }));
  const installedCount = toolsList.filter((t) => !!t.installed).length;

  const aiCountEl = document.getElementById("ai-menu-count");
  if (aiCountEl) {
    const total = st.aiCount || 0;
    // 顶部主行已由 ai-summary-badge 直观呈现活跃 AI 状态，避免重复数字徽章占宽
    aiCountEl.hidden = true;
    aiCountEl.textContent = String(total);
    aiCountEl.classList.toggle("working", !!st.aiWorkingOnly);
  }

  if (aiSummaryBadgeEl && aiSummaryTextEl) {
    const encShort = encMode === "gentle" ? "温柔" : encMode === "ai_only" ? "仅完工" : "静默";
    if (!aiEnabled) {
      if (aiSummaryDotEl) aiSummaryDotEl.hidden = true;
      aiSummaryTextEl.textContent = encMode === "off" ? "已关闭" : `已暂停 · ${encShort}`;
      aiSummaryBadgeEl.classList.remove("is-live", "is-attn");
      aiSummaryBadgeEl.classList.add("is-muted");
    } else if (items.length > 0) {
      const lead = items.find((x) => x.state === "attention") || items[0];
      const hasAttn = items.some((x) => x.state === "attention");
      if (aiSummaryDotEl) {
        aiSummaryDotEl.hidden = false;
        aiSummaryDotEl.style.background = hasAttn ? "#df8446" : getAiToolColor(lead.id);
      }
      aiSummaryTextEl.textContent = items.length > 1 ? `${lead.name} · ${items.length}` : lead.name;
      aiSummaryBadgeEl.classList.remove("is-muted");
      aiSummaryBadgeEl.classList.toggle("is-live", !hasAttn);
      aiSummaryBadgeEl.classList.toggle("is-attn", hasAttn);
    } else {
      if (aiSummaryDotEl) aiSummaryDotEl.hidden = true;
      aiSummaryTextEl.textContent = installedCount > 0 ? `${encShort} · ${installedCount}款` : encShort;
      aiSummaryBadgeEl.classList.remove("is-live", "is-attn", "is-muted");
    }
  }

  if (typeof st.menuAiToolsOpen === "boolean") {
    aiToolsOpen = st.menuAiToolsOpen;
  }

  if (aiListEl) {
    if (!aiEnabled) {
      aiListEl.hidden = true;
      if (aiActiveListEl) {
        aiActiveListEl.hidden = true;
        aiActiveListEl.replaceChildren();
      }
      if (aiToolsGridEl) aiToolsGridEl.hidden = true;
    } else {
      aiListEl.hidden = false;
      if (aiActiveListEl) {
        if (!items.length) {
          aiActiveListEl.hidden = true;
          aiActiveListEl.replaceChildren();
        } else {
          aiActiveListEl.hidden = false;
          aiActiveListEl.replaceChildren(
            ...items.map((s) => {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.dataset.act = "ai-focus";
              btn.dataset.aiId = s.id;
              const dot = document.createElement("i");
              dot.className = "ai-dot";
              dot.style.background = s.state === "attention" ? "#df8446" : getAiToolColor(s.id);
              const nm = document.createElement("span");
              nm.textContent = s.name;
              const dt = document.createElement("span");
              dt.className = "ai-detail";
              dt.textContent = s.detail || "";
              btn.title = s.detail ? `${s.name} · ${s.detail}` : s.name;
              btn.append(dot, nm, dt);
              return btn;
            }),
          );
        }
      }
      const enabledCount = toolsList.filter((t) => t.enabled !== false).length;
      if (aiToolsSummaryEl) {
        aiToolsSummaryEl.textContent = `监控子项 · ${enabledCount}/${toolsList.length}`;
      }
      if (aiToolsHintEl) {
        aiToolsHintEl.textContent = installedCount > 0 ? `已检 ${installedCount} 款` : "单独开关";
      }
      if (aiToolsToggleBtn) {
        aiToolsToggleBtn.setAttribute("aria-expanded", String(aiToolsOpen));
      }
      if (aiToolsGridEl) {
        aiToolsGridEl.hidden = !aiToolsOpen;
        aiToolsGridEl.replaceChildren(
          ...toolsList.map((tool) => {
            const on = tool.enabled !== false;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `ai-tool-chip${on ? " on" : ""}${tool.installed ? " is-installed" : ""}`;
            btn.dataset.act = "ai-tool-toggle";
            btn.dataset.aiId = tool.id;
            btn.setAttribute("role", "menuitemcheckbox");
            btn.setAttribute("aria-checked", String(on));
            btn.title = `${tool.name}（${tool.installed ? "本机已检测到" : "未检测到"} · 点击${on ? "关闭" : "开启"}监控）`;
            const dot = document.createElement("i");
            dot.className = "ai-tool-dot";
            dot.style.background = on ? (tool.color || getAiToolColor(tool.id)) : "currentColor";
            const label = document.createElement("span");
            label.className = "ai-tool-name";
            label.textContent = tool.shortName || tool.name;
            btn.append(dot, label);
            return btn;
          }),
        );
      }
    }
  }

  const upBtn = document.getElementById("menu-update");
  const upLabel = document.getElementById("update-label");
  const upBadge = document.getElementById("update-badge");
  if (upBtn && upLabel && upBadge) {
    const u = st.updateInfo;
    const isErr = isUpdateInfoError(u);
    upBtn.classList.toggle("update-ready", !!u?.available);
    upBtn.classList.toggle("muted", !u?.available && !u?.installing && !u?.checking && isErr);
    upBadge.hidden = !u?.available;
    if (u?.installing) {
      upLabel.textContent =
        u.phase === "opened"
          ? (isMac ? "安装镜像已打开…" : "安装程序已启动…")
          : u.phase === "restarting"
            ? "安装完成，正在重启…"
            : u.phase === "installing"
              ? (isMac ? "正在自动安装更新…" : "正在启动安装程序…")
              : u.percent != null
                ? `正在下载更新 ${u.percent}%…`
                : "正在下载更新…";
    } else if (u?.checking) {
      upLabel.textContent = "正在检查更新…";
    } else if (u?.available && u.version) {
      upLabel.textContent = `升级到 v${u.version}`;
    } else if (isErr) {
      upLabel.textContent = "检查更新失败 · 点击重试";
    } else if (u?.message) {
      upLabel.textContent = u.message;
    } else {
      upLabel.textContent = "检查更新";
    }
    upBtn.title = isErr ? (u?.message || "检查更新失败，点击重试") : upLabel.textContent;
  }

  const permEl = menuEl.querySelector("[data-perm]");
  if (permEl) permEl.hidden = !!st.permission;

  if (st.agentApi && typeof st.agentApi === "object") {
    renderAgentApiUi(st.agentApi);
  } else {
    renderAgentApiUi(agentApiState);
  }

  renderAutostartNudgeBanner(autostartCtrl.getState());
  syncMenuHeight();
}

const KEEP_OPEN_ACTS = new Set([
  "size-down",
  "size-up",
  "size-reset",
  "toggle-more",
  "toggle-ai-drawer",
  "toggle-skins",
  "toggle-import",
  "quick-notes",
  "quick-notes-new",
  "quick-notes-close",
  "quick-notes-select",
  "quick-notes-delete",
  "import-submit",
  "import-clip",
  "perm",
  "custom-pet-del",
  "encourage-mode",
  "encourage-break",
  "autostart",
  "autostart-nudge-enable",
  "autostart-nudge-dismiss",
  "agent-api-toggle",
  "agent-api-copy-prompt",
  "agent-api-rotate",
  "presence-toggle",
  "ai",
  "snow-toggle",
  "sfx",
  "sfx-pack",
  "sfx-preview",
  "keyboard-mode",
  "fps-cap",
  "sleep-click-only",
  "pet-action",
  "toggle-pet-prefs",
  "toggle-companion-drawer",
  "companion-toggle",
  "companion-config",
  "companion-action",
  "cloud-rem-add",
  "cloud-preset",
  "cloud-timer-del",
  "cloud-todo-toggle",
  "cloud-todo-pin",
  "cloud-todo-del",
  "cloud-offwork-cycle",
  "cloud-offwork-skip",
]);

function submitImportText(rawText) {
  const txt = String(rawText || "").trim();
  if (!txt) {
    setImportHint("请先粘贴工坊链接、分享文案或 JSON，或点右侧「读剪贴板 / 选文件」", true);
    importTextEl?.focus();
    return false;
  }
  let decoded;
  try {
    decoded = decodePetInput(txt);
  } catch (err) {
    if (!(err instanceof InvalidBodyArchetypeError)) throw err;
    setImportHint(`导入失败：${err.field} 不是有效的物种骨架`, true);
    importTextEl?.focus();
    return false;
  }
  const plazaCode = decoded ? "" : extractPlazaCode(txt);
  if (!decoded && !plazaCode) {
    setImportHint("未识别到有效的 VibePaw 角色链接 (#pet=vp1...)、广场领养码 (VP-XXXXXX) 或 JSON，请重新复制", true);
    importTextEl?.focus();
    return false;
  }
  if (importTextEl) importTextEl.value = "";
  setImportPanelOpen(false);
  invoke("dispatch_pet_menu_action", { payload: { act: "workshop-import-text", text: txt } }).catch(() => {});
  if (T) invoke("close_pet_menu").catch(() => {});
  return true;
}

menuEl.addEventListener("click", async (e) => {
  const filterTab = e.target.closest("[data-skin-filter]");
  if (filterTab) {
    skinRenderFilter = filterTab.dataset.skinFilter || "all";
    renderSkinPicker(lastState);
    syncMenuHeight();
    return;
  }
  const t = e.target.closest("[data-act]");
  if (!t) return;
  const act = t.dataset.act;
  if (act === "toggle-pet-prefs") {
    setPetPrefsOpen(!petPrefsOpen);
    syncMenuHeight();
    return;
  }
  if (act === "companion-toggle") {
    const next = !companionCfgState.enabled;
    applyCompanionUi({ enabled: next });
    if (T) {
      const res = await invoke("companion_set_config", { patch: { enabled: next } }).catch(() => null);
      if (res && typeof res === "object") applyCompanionUi(res);
    } else {
      invoke("dispatch_pet_menu_action", { payload: { act: "companion-toggle", enabled: next } }).catch(() => {});
    }
    return;
  }
  if (act === "companion-config") {
    const field = t.dataset.compField;
    const raw = t.dataset.compValue;
    const patch = {};
    if (field === "countDelta") {
      patch.count = Math.max(3, Math.min(12, companionCfgState.count + Number(raw || 0)));
    } else if (field === "mode" || field === "style") {
      patch[field] = raw;
    }
    applyCompanionUi(patch);
    if (T) {
      const res = await invoke("companion_set_config", { patch }).catch(() => null);
      if (res && typeof res === "object") applyCompanionUi(res);
    } else {
      invoke("dispatch_pet_menu_action", { payload: { act: "companion-config", config: patch } }).catch(() => {});
    }
    return;
  }
  if (act === "companion-action" && t.dataset.compAction) {
    if (T) invoke("companion_action", { action: t.dataset.compAction }).catch(() => {});
    invoke("dispatch_pet_menu_action", { payload: { act: "companion-action", action: t.dataset.compAction } }).catch(() => {});
    return;
  }
  if (act === "pet-action" && t.dataset.petAction) {
    invoke("dispatch_pet_menu_action", { payload: { act: "pet-action", action: t.dataset.petAction } }).catch(() => {});
    return;
  }
  if (act === "keyboard-mode" && t.dataset.kbMode) {
    applyState({ ...(lastState || {}), keyboardMode: t.dataset.kbMode, toggles: { ...(lastState?.toggles || {}), keyboard: t.dataset.kbMode !== "off" } });
    invoke("dispatch_pet_menu_action", { payload: { act: "keyboard-mode", mode: t.dataset.kbMode } }).catch(() => {});
    return;
  }
  if (act === "sfx-pack" && t.dataset.sfxPack) {
    applyState({ ...(lastState || {}), sfxPack: t.dataset.sfxPack });
    invoke("dispatch_pet_menu_action", { payload: { act: "sfx-pack", pack: t.dataset.sfxPack } }).catch(() => {});
    return;
  }
  if (act === "sfx-preview") {
    invoke("dispatch_pet_menu_action", { payload: { act: "sfx-preview", pack: lastState?.sfxPack || "wood" } }).catch(() => {});
    return;
  }
  if (act === "fps-cap" && t.dataset.fps) {
    const fps = Number(t.dataset.fps) || 60;
    applyState({ ...(lastState || {}), fpsCap: fps });
    invoke("dispatch_pet_menu_action", { payload: { act: "fps-cap", fps } }).catch(() => {});
    return;
  }
  if (act === "sleep-click-only") {
    const next = !(lastState?.toggles?.sleepClickOnly);
    applyState({ ...(lastState || {}), toggles: { ...(lastState?.toggles || {}), sleepClickOnly: next } });
    invoke("dispatch_pet_menu_action", { payload: { act: "sleep-click-only" } }).catch(() => {});
    return;
  }
  if (act === "cloud-rem-add") {
    const raw = cloudRemInputEl?.value || "";
    if (cloudRemStore.addInput(raw)) {
      if (cloudRemInputEl) cloudRemInputEl.value = "";
      syncCloudRemindersToMain();
    }
    return;
  }
  if (act === "cloud-preset" && t.dataset.preset) {
    if (cloudRemStore.addPreset(t.dataset.preset)) syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-timer-del" && t.dataset.remId) {
    if (cloudRemStore.removeTimer(t.dataset.remId)) syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-todo-toggle" && t.dataset.remId) {
    if (cloudRemStore.toggleTodo(t.dataset.remId)) syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-todo-pin" && t.dataset.remId) {
    if (cloudRemStore.togglePinTodo(t.dataset.remId)) syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-todo-del" && t.dataset.remId) {
    if (cloudRemStore.removeTodo(t.dataset.remId)) syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-offwork-cycle") {
    const cur = cloudRemStore.getState().offwork.cycle;
    cloudRemStore.setOffwork({ cycle: cur === "everyday" ? "workday" : "everyday" });
    syncCloudRemindersToMain();
    return;
  }
  if (act === "cloud-offwork-skip") {
    cloudRemStore.skipOffworkToday();
    syncCloudRemindersToMain();
    return;
  }
  if (act === "toggle-skins") {
    skinsOpen = !skinsOpen;
    renderSkinPicker(lastState);
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-skins", open: skinsOpen } }).catch(() => {});
    return;
  }
  if (act === "autostart") {
    await autostartCtrl.toggle();
    return;
  }
  if (act === "autostart-nudge-enable") {
    const res = await autostartCtrl.setEnabled(true);
    if (res?.ok && res.state?.enabled) {
      flashAutostartNudgeSuccess();
    }
    return;
  }
  if (act === "autostart-nudge-dismiss") {
    clearTimeout(nudgeSuccessTimer);
    nudgeShowingSuccess = false;
    autostartNudge.markDismissed();
    renderAutostartNudgeBanner(autostartCtrl.getState());
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "autostart-nudge-dismiss" } }).catch(() => {});
    return;
  }
  if (act === "presence-toggle") {
    const nextEnabled = !presenceEnabled && !presencePersistError;
    if (T) await savePresenceEnabled(nextEnabled);
    else renderPresenceSettings({ enabled: nextEnabled, noticeAcked: true });
    return;
  }
  if (act === "agent-api-toggle") {
    const nextEnabled = !agentApiState.enabled;
    if (T) {
      try {
        const res = await invoke("set_agent_api_enabled", { enabled: nextEnabled });
        if (res && typeof res === "object") renderAgentApiUi(res);
      } catch {
        renderAgentApiUi({ ...agentApiState, enabled: !nextEnabled });
      }
    } else {
      renderAgentApiUi({ ...agentApiState, enabled: nextEnabled });
    }
    syncMenuHeight();
    return;
  }
  if (act === "agent-api-copy-prompt") {
    const ok = await copyAgentPromptSafe();
    flashAgentBtn(
      agentCopyPromptBtn,
      ok ? "已复制指令 ✓" : "复制失败",
      "复制 AI 捏宠指令",
      false,
    );
    invoke("dispatch_pet_menu_action", { payload: { act: "agent-api-copy-prompt" } }).catch(() => {});
    return;
  }
  if (act === "agent-api-rotate") {
    if (T) {
      try {
        const res = await invoke("rotate_agent_api_token");
        if (res && typeof res === "object") renderAgentApiUi(res);
        flashAgentBtn(agentRotateTokenBtn, "密钥已重置 ✓", "重置密钥", true);
      } catch {
        flashAgentBtn(agentRotateTokenBtn, "重置失败", "重置密钥", true);
      }
    } else {
      flashAgentBtn(agentRotateTokenBtn, "密钥已重置 ✓", "重置密钥", true);
    }
    invoke("dispatch_pet_menu_action", { payload: { act: "agent-api-rotate" } }).catch(() => {});
    return;
  }
  if (act === "toggle-ai-tools") {
    aiToolsOpen = !aiToolsOpen;
    if (aiToolsGridEl) aiToolsGridEl.hidden = !aiToolsOpen;
    if (aiToolsToggleBtn) aiToolsToggleBtn.setAttribute("aria-expanded", String(aiToolsOpen));
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-ai-tools", open: aiToolsOpen } }).catch(() => {});
    return;
  }
  if (act === "ai-tool-toggle" && t.dataset.aiId) {
    const targetId = t.dataset.aiId;
    const prevTools = Array.isArray(lastState?.aiTools)
      ? lastState.aiTools
      : AI_TOOLS_CATALOG.map((item) => ({ ...item, installed: false, enabled: true, state: "idle" }));
    const nextTools = prevTools.map((item) =>
      item.id === targetId ? { ...item, enabled: item.enabled === false } : item,
    );
    const nextItems = Array.isArray(lastState?.aiItems)
      ? lastState.aiItems.filter((item) => item.id !== targetId || nextTools.find((x) => x.id === targetId)?.enabled)
      : [];
    applyState({
      ...(lastState || {}),
      menuAiToolsOpen: aiToolsOpen,
      aiTools: nextTools,
      aiItems: nextItems,
      aiCount: nextItems.length,
    });
    invoke("dispatch_pet_menu_action", { payload: { act: "ai-tool-toggle", aiId: targetId } }).catch(() => {});
    return;
  }
  if (act === "toggle-ai-drawer") {
    setAiDrawerOpen(!aiDrawerOpen);
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-ai-drawer", open: aiDrawerOpen } }).catch(() => {});
    return;
  }
  if (act === "toggle-more") {
    setMoreOpen(!moreOpen);
    if (moreOpen && e.isTrusted) void maybePresenceReminderInPreferences();
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-more", open: moreOpen } }).catch(() => {});
    return;
  }
  if (act === "toggle-import") {
    setImportPanelOpen(!importOpen, { focus: !importOpen });
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-import", open: importOpen } }).catch(() => {});
    return;
  }
  if (act === "quick-notes") {
    if (!moreOpen) setMoreOpen(true);
    setQuickNotesOpen(!quickNotesOpen);
    return;
  }
  if (act === "quick-notes-close") {
    persistActiveQuickNote();
    setQuickNotesOpen(false);
    return;
  }
  if (act === "quick-notes-new") {
    persistActiveQuickNote();
    activeQuickNoteId = null;
    if (quickNotesTitleEl) quickNotesTitleEl.value = "";
    if (quickNotesBodyEl) quickNotesBodyEl.value = "";
    renderQuickNotesList();
    if (quickNotesCountEl) quickNotesCountEl.textContent = `0 / ${MAX_NOTE_BODY}`;
    setQuickNotesStatus("新笔记 · 自动保存");
    quickNotesBodyEl?.focus();
    return;
  }
  if (act === "quick-notes-select") {
    persistActiveQuickNote();
    activeQuickNoteId = t.dataset.noteId || null;
    loadActiveQuickNote();
    return;
  }
  if (act === "quick-notes-delete") {
    if (activeQuickNoteId) quickNotesStore.remove(activeQuickNoteId);
    activeQuickNoteId = null;
    if (quickNotesTitleEl) quickNotesTitleEl.value = "";
    if (quickNotesBodyEl) quickNotesBodyEl.value = "";
    renderQuickNotesList();
    setQuickNotesStatus("已删除 · 仅本地");
    if (quickNotesCountEl) quickNotesCountEl.textContent = `0 / ${MAX_NOTE_BODY}`;
    return;
  }
  if (act === "import-submit") {
    submitImportText(importTextEl?.value || "");
    return;
  }
  if (act === "snow-toggle") {
    const next = snowSwitchEl?.getAttribute("aria-checked") !== "true";
    snowQueue.submit({ enabled: next });
    return;
  }
  if (act === "snow-panel") {
    invoke("open_snow_panel").catch(() => {});
    if (T) invoke("close_pet_menu").catch(() => {});
    return;
  }
  if (act === "import-clip") {
    let raw = "";
    if (T) raw = (await invoke("read_clipboard_text").catch(() => "")) || "";
    if (!raw && navigator.clipboard?.readText) {
      raw = (await navigator.clipboard.readText().catch(() => "")) || "";
    }
    if (!raw.trim()) {
      setImportHint("剪贴板为空，请先去工坊点「复制链接」再回来点我哦", true);
      return;
    }
    if (importTextEl) importTextEl.value = raw.trim();
    submitImportText(raw);
    return;
  }

  const payload = { act };
  if (t.dataset.skin) {
    payload.skin = t.dataset.skin;
    applyActivePetMenuTheme({ ...(lastState || {}), skin: t.dataset.skin, activeCustomPetId: "" });
  }
  if (t.dataset.aiId) payload.aiId = t.dataset.aiId;
  if (t.dataset.petId) {
    payload.petId = t.dataset.petId;
    if (act === "custom-pet") {
      applyActivePetMenuTheme({ ...(lastState || {}), activeCustomPetId: t.dataset.petId, activeCustomPetColors: null });
    }
  }
  if (t.dataset.encourageMode) payload.mode = t.dataset.encourageMode;
  if (act === "ai") {
    const nextAi = !(lastState?.toggles?.ai !== false);
    applyState({
      ...(lastState || {}),
      toggles: { ...(lastState?.toggles || {}), ai: nextAi },
    });
  } else if (act === "encourage-mode" && t.dataset.encourageMode) {
    applyState({
      ...(lastState || {}),
      encourage: {
        mode: t.dataset.encourageMode,
        breakReminder: lastState?.encourage ? !!lastState.encourage.breakReminder : true,
      },
    });
  } else if (act === "encourage-break") {
    const curBreak = lastState?.encourage
      ? !!lastState.encourage.breakReminder
      : (lastState?.toggles?.breakReminder ?? true);
    applyState({
      ...(lastState || {}),
      toggles: { ...(lastState?.toggles || {}), breakReminder: !curBreak },
      encourage: {
        mode: lastState?.encourage?.mode || "gentle",
        breakReminder: !curBreak,
      },
    });
  }
  invoke("dispatch_pet_menu_action", { payload }).catch(() => {});
  if (!KEEP_OPEN_ACTS.has(act) && T) {
    invoke("close_pet_menu").catch(() => {});
  }
});

if (importTextEl) {
  importTextEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitImportText(importTextEl.value);
    }
  });
}

quickNotesTitleEl?.addEventListener("input", scheduleQuickNoteSave);
quickNotesBodyEl?.addEventListener("input", scheduleQuickNoteSave);
cloudRemInputEl?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (cloudRemStore.addInput(cloudRemInputEl.value)) {
      cloudRemInputEl.value = "";
      syncCloudRemindersToMain();
    }
  }
});
cloudOffworkToggleEl?.addEventListener("change", () => {
  cloudRemStore.setOffwork({ enabled: !!cloudOffworkToggleEl.checked });
  syncCloudRemindersToMain();
});
cloudOffworkTimeEl?.addEventListener("change", () => {
  cloudRemStore.setOffwork({ time: cloudOffworkTimeEl.value || "18:30" });
  syncCloudRemindersToMain();
});
compCountSliderEl?.addEventListener("input", () => {
  const count = Math.max(3, Math.min(12, Number(compCountSliderEl.value) || 6));
  applyCompanionUi({ count });
});
compCountSliderEl?.addEventListener("change", async () => {
  const count = Math.max(3, Math.min(12, Number(compCountSliderEl.value) || 6));
  if (T) {
    const res = await invoke("companion_set_config", { patch: { count } }).catch(() => null);
    if (res && typeof res === "object") applyCompanionUi(res);
  }
});
window.addEventListener("pagehide", () => {
  if (quickNotesSaveTimer) clearTimeout(quickNotesSaveTimer);
  quickNotesSaveTimer = 0;
  persistActiveQuickNote();
});

window.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
});
window.addEventListener("drop", async (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file || !/\.(json|vibepaw)$/i.test(file.name)) return;
  e.preventDefault();
  // 蓝图正文上限 16 KiB：读取前先拒绝超大文件
  if (file.size > 16384) {
    setImportHint("文件过大（蓝图上限 16 KB），请拖入有效的 .vibepaw-pet.json", true);
    return;
  }
  const txt = await file.text().catch(() => "");
  if (txt) {
    invoke("dispatch_pet_menu_action", { payload: { act: "workshop-import-text", text: txt, fileName: file.name } }).catch(() => {});
    if (T) invoke("close_pet_menu").catch(() => {});
  }
});

if (scaleValue) {
  scaleValue.addEventListener("dblclick", () => {
    invoke("dispatch_pet_menu_action", { payload: { act: "size-reset" } }).catch(() => {});
  });
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && T) {
    invoke("close_pet_menu").catch(() => {});
  }
});

function applySnowConfig(cfg, unsaved) {
  if (!cfg || typeof cfg !== "object") return;
  const on = !!cfg.enabled;
  snowSwitchEl?.classList.toggle("on", on);
  snowSwitchEl?.setAttribute("aria-checked", on ? "true" : "false");
  if (snowSummaryEl) snowSummaryEl.textContent = on ? "飘雪中" : "未开启";
  snowBadgeEl?.classList.toggle("is-muted", !on || unsaved);
  snowBadgeEl?.classList.toggle("is-live", on && !unsaved);
  if (snowSaveErrorEl) {
    const text = snowSaveErrorEl.querySelector("[data-save-error-text]");
    if (unsaved) {
      let docLang = "";
      try { docLang = document.documentElement?.lang || ""; } catch { docLang = ""; }
      if (text) text.textContent = saveFailureLabel(resolveSaveFailureLang(docLang));
      snowSaveErrorEl.hidden = false;
      snowSaveErrorEl.classList.add("is-open");
    } else {
      snowSaveErrorEl.classList.remove("is-open");
      snowSaveErrorEl.hidden = true;
    }
  }
}

const snowQueue = createSnowConfigQueue(
  { enabled: false },
  () => invoke("get_snow_config"),
  ({ enabled }) => invoke("set_snow_enabled", { enabled }),
  applySnowConfig,
);
const refreshSnowConfig = snowQueue.refresh;

listen("pet-menu-state", (e) => applyState(e.payload));
listen("snow-config-changed", (e) => snowQueue.receive(e?.payload)).catch(() => {});
listen("companion-config-changed", (e) => {
  if (e?.payload && typeof e.payload === "object") applyCompanionUi(e.payload);
}).catch(() => {});
// The main view owns the expanded drawers and persisted settings. Keep local
// drafts, failed writes and in-flight requests alive even when the menu blurs.
listen("pet-menu-check-idle", ({ payload: epoch }) => {
  if (pendingRequests || importTextEl?.value || presencePersistError ||
      snowSaveErrorEl?.hidden === false || autostartCtrl.getState().busy) return;
  invoke("retire_pet_menu", { epoch }).catch(() => {});
});
listen("pet-menu-opened", () => {
  refreshSnowConfig();
  invoke("companion_get_state").then((st) => {
    if (st?.config) applyCompanionUi(st.config);
  }).catch(() => {});
  if (quickNotesOpen) renderCloudRemindersUi();
  clearTimeout(nudgeSuccessTimer);
  nudgeShowingSuccess = false;
  autostartNudge.reload();
  autostartCtrl.clearNotice();
  autostartCtrl.refresh();
  refreshAgentApiStatus();
  refreshPresenceStatus();
});
listen("agent-api-changed", (e) => {
  if (e?.payload && typeof e.payload === "object") {
    renderAgentApiUi(e.payload);
    syncMenuHeight();
  }
});
listen("presence-changed", (e) => renderPresenceSettings(e?.payload));
listen("autostart-changed", (e) => autostartCtrl.applyExternalState(e.payload));
listen("autostart-error", (e) => autostartCtrl.applyExternalError(e.payload));
window.addEventListener("focus", () => {
  const now = performance.now();
  if (now - lastAutostartFocusRefreshAt < 400) return;
  lastAutostartFocusRefreshAt = now;
  autostartCtrl.refresh();
});

window.__VIBEPAW_MENU_DEBUG = {
  applyState,
  refreshAutostart: () => autostartCtrl.refresh(),
  setAutostartState: (raw) => autostartCtrl.applyExternalState(raw),
  setMoreOpen: (open) => {
    setMoreOpen(open);
    syncMenuHeight();
  },
  setAgentApiState: (raw) => {
    renderAgentApiUi(raw);
    syncMenuHeight();
  },
  setNudgeDismissed: (flag) => {
    clearTimeout(nudgeSuccessTimer);
    nudgeShowingSuccess = false;
    if (flag) autostartNudge.markDismissed();
    else {
      try {
        localStorage.removeItem("vibepaw_autostart_nudge_v1");
      } catch {}
      autostartNudge.reload();
    }
    renderAutostartNudgeBanner(autostartCtrl.getState());
    syncMenuHeight();
  },
  setTheme: (t) => {
    osThemeHint = t === "light" || t === "dark" ? t : null;
    applyMenuTheme();
  },
  setPetTheme: (petId, customBlueprint = null) =>
    applyPetUiTheme(document.documentElement, getPetUiTheme(petId, customBlueprint)),
};

if (T) {
  invoke("get_pet_menu_state").then((st) => applyState(st)).catch(() => {});
  refreshSnowConfig();
  autostartCtrl.refresh();
  refreshAgentApiStatus();
  refreshPresenceStatus();
} else {
  renderAgentApiUi(agentApiState);
}

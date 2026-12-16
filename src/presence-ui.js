// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const PRESENCE_RETRY_LABEL = "重试保存";
export const PRESENCE_DETAILS = "官网按宠物显示参与统计的在线会话。开启后联网发送临时会话编号和宠物类型，不发送按键或作品。";

const LEGACY_REMINDER_KEY = "vibepaw.presence.legacy-reminder.v1";
export const PRESENCE_REMIND_AFTER_MS = 72 * 60 * 60 * 1000;

function readLegacyReminder(state, storage) {
  if (state?.legacyPending !== true || state.enabled !== false || state.noticeAcked !== false ||
      state.persistError || !storage) return null;
  try {
    const raw = storage.getItem(LEGACY_REMINDER_KEY);
    if (raw === null) return { shown: 0, dueAt: 0 };
    const saved = JSON.parse(raw);
    // Malformed, already stopped, or old one-shot records fail quiet.
    if (saved?.shown !== 1 || !Number.isSafeInteger(saved.at) || saved.at < 0 ||
        !Number.isSafeInteger(saved.at + PRESENCE_REMIND_AFTER_MS)) return null;
    return { shown: 1, dueAt: saved.at + PRESENCE_REMIND_AFTER_MS };
  } catch {
    return null;
  }
}

export function legacyPresenceReminderDueAt(state, storage) {
  return readLegacyReminder(state, storage)?.dueAt ?? null;
}

// No system timers or network. Verify the bounded local receipt before display.
export function consumeLegacyPresenceReminder(state, storage, { initialOnly = false, now = Date.now() } = {}) {
  const rec = readLegacyReminder(state, storage);
  if (!rec || !Number.isSafeInteger(now) || now < rec.dueAt || (initialOnly && rec.shown !== 0)) return false;
  try {
    const next = JSON.stringify({ shown: rec.shown + 1, at: now });
    storage.setItem(LEGACY_REMINDER_KEY, next);
    return storage.getItem(LEGACY_REMINDER_KEY) === next;
  } catch {
    return false;
  }
}

export function stopLegacyPresenceReminders(storage) {
  try { storage?.setItem(LEGACY_REMINDER_KEY, JSON.stringify({ stopped: true })); } catch {}
}

export function isPresenceEnabled(state) {
  return state?.enabled === true && state.noticeAcked === true && !state.persistError;
}

export function presenceSaveErrorText(enabled, persistError) {
  if (persistError) return "本次已停发，未保存，重启可能恢复";
  return enabled ? "无法确认计数是否已开启" : "未能确认已停发，请重试保存";
}

// Call only from the labeled online-counting preference switch or its explicit retry.
export function createPresenceSaver(invoke, { onSaved, onFailure }) {
  let saving = false;
  let optOutQueued = false;
  return async function save(enabled) {
    if (saving) {
      if (!enabled) optOutQueued = true;
      return;
    }
    saving = true;
    try {
      let state;
      try {
        // The explicit switch click is one atomic consent/opt-out save.
        state = await invoke("set_presence_enabled", { enabled });
      } catch (err) {
        const persistError = !enabled && String(err?.message ?? err).startsWith("presence_disable_not_saved:");
        onFailure(enabled, persistError);
        return;
      }
      if (enabled && optOutQueued) return;
      if (state?.enabled !== enabled || state.noticeAcked !== true || state.persistError) {
        onFailure(enabled, !enabled && state?.persistError === true);
        return;
      }
      onSaved(state);
    } finally {
      saving = false;
      if (optOutQueued) {
        optOutQueued = false;
        if (enabled) await save(false);
      }
    }
  };
}

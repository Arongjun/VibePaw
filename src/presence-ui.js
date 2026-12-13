// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const PRESENCE_RETRY_LABEL = "重试保存";
export const PRESENCE_DETAILS = "每 30–60 分钟仅发送临时随机编号和宠种，不含按键或作品。";

export function isPresenceEnabled(state) {
  return state?.enabled === true && state.noticeAcked === true && !state.persistError;
}

export function presenceSaveErrorText(enabled, persistError) {
  if (persistError) return "本次已停发，未保存，重启可能恢复";
  return enabled ? "无法确认计数是否已开启" : "未能确认已停发，请重试保存";
}

// Call only from an explicit consent button or the labeled preference switch.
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
        // Opt-out acknowledges the notice in the same atomic save. For first-time opt-in
        // the native gate requires a separate, persisted acknowledgment before sending.
        state = await invoke("set_presence_enabled", { enabled, ackNotice: !enabled });
        if (enabled && !optOutQueued && state?.enabled === true && state.noticeAcked === false) {
          state = await invoke("ack_presence_notice");
        }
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

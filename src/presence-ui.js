// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const PRESENCE_RETRY_LABEL = "重试保存";

export function presenceSaveErrorText(enabled, persistError) {
  if (persistError) return "本次已停发，未保存，重启可能恢复";
  return enabled ? "无法保存开启设置，请重试" : "未能确认已停发，请重试保存";
}

export function createPresenceSaver(invoke, { onSaved, onFailure }) {
  let saving = false;
  return async (enabled) => {
    if (saving) return;
    saving = true;
    try {
      let state;
      try {
        // Explicit opt-out also acknowledges the notice, in the same atomic save.
        state = await invoke("set_presence_enabled", { enabled, ackNotice: !enabled });
      } catch (err) {
        const persistError = !enabled && String(err?.message ?? err).startsWith("presence_disable_not_saved:");
        onFailure(enabled, persistError);
        return;
      }
      onSaved(state);
    } finally {
      saving = false;
    }
  };
}

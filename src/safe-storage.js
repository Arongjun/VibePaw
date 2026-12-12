// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Startup storage reads. A thrown or missing getItem must not abort boot,
 * and an unconfirmed AI preference must never default to scanning.
 */

/** Access localStorage without letting a throwing getter abort the caller. */
export function getSafeLocalStorage(scope = globalThis) {
  try {
    if (scope == null) return null;
    const storage = scope.localStorage;
    if (!storage || typeof storage.getItem !== "function") return null;
    return storage;
  } catch {
    return null;
  }
}

export function readStorageItem(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== "function") return { ok: false, value: null };
    return { ok: true, value: storage.getItem(key) };
  } catch {
    return { ok: false, value: null };
  }
}

/** Only confirmed absence defaults to on. Unreadable or unknown values fail closed. */
export function readAiMonitorPreference(storage) {
  for (const key of ["vibepaw.aiMonitor", "keypet.aiMonitor"]) {
    const { ok, value } = readStorageItem(storage, key);
    if (ok && value === null) continue;
    if (ok && (value === "0" || value === "1")) {
      return { ok: true, missing: false, enabled: value === "1" };
    }
    return { ok: false, missing: false, enabled: false };
  }
  return { ok: true, missing: true, enabled: true };
}

export function aiMonitorPrefsPayload(preference, disabledTools = []) {
  const confirmed = !!preference?.ok;
  return {
    cmd: "set_ai_monitor_prefs",
    args: {
      enabled: confirmed ? !!preference.enabled : false,
      disabledTools: [...disabledTools],
    },
  };
}

export function applyStartupAiMonitor(storage) {
  const pref = readAiMonitorPreference(storage);
  return {
    confirmed: pref.ok,
    enabled: pref.ok ? pref.enabled : false,
    prefs: aiMonitorPrefsPayload(pref, []),
  };
}

/** First successful non-empty value. A thrown getItem fails the whole chain. */
export function readStartupScalar(storage, keys) {
  for (const key of keys) {
    const read = readStorageItem(storage, key);
    if (!read.ok) return { ok: false, value: null };
    if (read.value != null && read.value !== "") return { ok: true, value: read.value };
  }
  return { ok: true, value: null };
}

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const SAVE_FAILURE_ZH = "未保存，请重试";
export const SAVE_FAILURE_EN = "Not saved — please retry";

export function saveFailureLabel(lang = "") {
  const code = String(lang || "").toLowerCase();
  if (code.startsWith("en")) return SAVE_FAILURE_EN;
  return SAVE_FAILURE_ZH;
}

export function resolveSaveFailureLang(docLang = "", nav = globalThis.navigator) {
  const explicit = String(docLang || "").trim();
  if (explicit) return explicit;
  try {
    return nav?.language || (Array.isArray(nav?.languages) ? nav.languages[0] : "") || "zh";
  } catch {
    return "zh";
  }
}

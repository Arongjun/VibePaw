// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * AI 测速阶段文案（纯函数）。
 * 对齐后端 rate_state：streaming | estimating | thinking | executing | last_turn | unsupported。
 * 没有 rate_state 的旧载荷仍能显示实时 tok/s；「测速中」超过 10 秒必须离开，不能死卡。
 */

import { formatRateNum } from "./hud-layout.js";

export const RATE_MEASURING_WINDOW_MS = 10_000;

const KNOWN_RATE_STATES = new Set([
  "streaming",
  "estimating",
  "thinking",
  "executing",
  "last_turn",
  "unsupported",
]);

export function resolveRateLocale(explicit) {
  if (explicit === "en" || explicit === "zh") return explicit;
  let raw = "";
  if (typeof explicit === "string") raw = explicit;
  else {
    try {
      const docLang = typeof document !== "undefined" ? document.documentElement?.lang : "";
      const navLang = typeof navigator !== "undefined"
        ? (navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "") || "")
        : "";
      raw = docLang || navLang || "";
    } catch {
      raw = "";
    }
  }
  return String(raw || "").toLowerCase().startsWith("en") ? "en" : "zh";
}

function pickField(primary, fallback, key) {
  if (primary && Object.prototype.hasOwnProperty.call(primary, key) && primary[key] != null && primary[key] !== "") {
    return primary[key];
  }
  if (fallback && Object.prototype.hasOwnProperty.call(fallback, key) && fallback[key] != null && fallback[key] !== "") {
    return fallback[key];
  }
  return undefined;
}

function pickPresent(primary, fallback, key) {
  if (primary && Object.prototype.hasOwnProperty.call(primary, key) && primary[key] != null) {
    return primary[key];
  }
  if (fallback && Object.prototype.hasOwnProperty.call(fallback, key) && fallback[key] != null) {
    return fallback[key];
  }
  return undefined;
}

function readMonoNow(value) {
  if (typeof value === "function") {
    const n = Number(value());
    if (Number.isFinite(n)) return n;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      const n = performance.now();
      if (Number.isFinite(n)) return n;
    }
  } catch { /* performance 不可用时退回墙上时钟 */ }
  return Date.now();
}

function parseStamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 毫秒时间戳；若明显是 Unix 秒则换算，测试里的小毫秒时钟保持原值。 */
export function normalizeStamp(value, now) {
  const n = parseStamp(value);
  if (n == null || n <= 0) return null;
  const clock = Number.isFinite(now) ? now : Date.now();
  if (n < 1e11 && Math.abs(clock - n * 1000) + 1 < Math.abs(clock - n)) return n * 1000;
  return n;
}

/** 秒数封顶到 99s / 99m，避免超长数字把胶囊撑开盖住桌宠。 */
export function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (!Number.isFinite(sec)) return "0s";
  if (sec < 100) return `${sec}s`;
  const min = Math.min(99, Math.floor(sec / 60));
  return `${min}m`;
}

function formatTokCount(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1000) return String(Math.round(v));
  const k = v / 1000;
  const text = (k >= 10 ? k.toFixed(0) : k.toFixed(1)).replace(/\.0$/, "");
  return `${text}k`;
}

function phaseText(locale, zh, en, elapsedMs) {
  const label = locale === "en" ? en : zh;
  if (elapsedMs == null || !Number.isFinite(elapsedMs)) return label;
  return `${label} · ${formatElapsed(elapsedMs)}`;
}

function chip(fields) {
  return {
    unit: "",
    tier: "tier-warm",
    warming: false,
    ticking: false,
    live: false,
    rememberMeasuring: false,
    measuredAt: null,
    lastTurnElapsedSecs: null,
    ...fields,
    tip: fields.tip || fields.num,
  };
}

function liveRate(tps, locale, measuredAt) {
  const num = formatRateNum(tps);
  const tier = tps >= 60 ? "tier-blaze" : tps >= 30 ? "tier-fast" : "tier-cool";
  const numText = `${num} tok/s`;
  return chip({
    kind: "streaming",
    num,
    unit: "tok/s",
    tier,
    live: true,
    tip: locale === "en" ? `Live ${numText}` : `实时 ${numText}`,
    measuredAt,
  });
}

function measuringChip(locale, extra = {}) {
  const num = locale === "en" ? "Measuring…" : "测速中";
  return chip({
    kind: "estimating",
    num,
    warming: true,
    ticking: true,
    ...extra,
    tip: num,
  });
}

function workingChip(locale, elapsedMs, extra = {}) {
  const num = phaseText(locale, "运行中", "Working", elapsedMs);
  return chip({
    kind: "working",
    num,
    ticking: elapsedMs != null,
    ...extra,
    tip: num,
  });
}

function lastTurnChip(tps, tokens, elapsedSecs, locale) {
  let core = "";
  if (Number.isFinite(tps) && tps > 0) core = `${formatRateNum(tps)} tok/s`;
  else if (Number.isFinite(tokens) && tokens > 0) core = `${formatTokCount(tokens)} tok`;
  else return null;
  const num = locale === "en" ? `Last ${core}` : `上轮 ${core}`;
  return chip({
    kind: "last_turn",
    num,
    tier: "tier-cool",
    live: false,
    tip: num,
    lastTurnElapsedSecs: Number.isFinite(elapsedSecs) && elapsedSecs >= 0 ? elapsedSecs : null,
  });
}

function readBag(status) {
  const tp = status?.throughput && typeof status.throughput === "object" ? status.throughput : {};
  const root = status && typeof status === "object" ? status : {};
  const rawState = pickPresent(tp, root, "rate_state");
  const hasRateState = rawState !== undefined;
  const normalized = typeof rawState === "string" ? rawState.trim().toLowerCase() : "";
  return {
    supported: pickField(tp, root, "supported"),
    outputTps: Math.max(0, Number(pickField(tp, root, "output_tps")) || 0),
    hasRateState,
    rateState: KNOWN_RATE_STATES.has(normalized) ? normalized : "",
    phaseStartedAt: pickField(tp, root, "phase_started_at"),
    lastTurnTps: Number(pickField(tp, root, "last_turn_tps")),
    lastTurnTokens: Number(pickField(tp, root, "last_turn_tokens")),
    lastTurnElapsedSecs: Number(pickField(tp, root, "last_turn_elapsed_secs")),
    measuredAt: pickField(tp, root, "measured_at"),
  };
}

function resolveMeasuringKey(status, bag, phaseStart) {
  if (!status || typeof status !== "object" || status.state === "attention") return null;
  if (bag.supported === false || bag.rateState === "unsupported") return null;
  if (bag.rateState === "estimating") {
    return phaseStart == null ? null : `estimating:${phaseStart}`;
  }
  if (bag.hasRateState) return null;
  if (bag.outputTps > 0) return null;
  if (bag.supported === true && status.state === "working") {
    return phaseStart == null ? "legacy:no-phase" : `legacy:${phaseStart}`;
  }
  return null;
}

/**
 * @param {object} status AI 状态条目
 * @param {{ now?: number, monoNow?: number | (() => number), locale?: string, measuringSince?: number, measuringMonoSince?: number }} [options]
 * measuringMonoSince 为 estimating / 旧载荷测速提供单调耗时下界，防止墙钟超前或回拨导致「测速中」死卡。
 */
export function describeToolRate(status, options = {}) {
  if (!status || typeof status !== "object") return null;
  if (status.state === "attention") return null;

  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const locale = resolveRateLocale(options.locale);
  const bag = readBag(status);
  if (bag.supported === false || bag.rateState === "unsupported") return null;

  const phaseStart = normalizeStamp(bag.phaseStartedAt, now);
  const measuredAt = normalizeStamp(bag.measuredAt, now);
  const elapsed = phaseStart == null ? null : now - phaseStart;
  const monoSince = options.measuringMonoSince == null ? NaN : Number(options.measuringMonoSince);
  const monoElapsed = Number.isFinite(monoSince)
    ? Math.max(0, readMonoNow(options.monoNow) - monoSince)
    : null;

  if (bag.rateState === "streaming") {
    if (bag.outputTps > 0) return liveRate(bag.outputTps, locale, measuredAt);
    if (elapsed != null) return workingChip(locale, Math.max(0, elapsed));
    return null;
  }

  if (bag.rateState === "estimating") {
    if (elapsed == null) return workingChip(locale, null);
    const effectiveElapsed = monoElapsed == null ? elapsed : Math.max(elapsed, monoElapsed);
    if (effectiveElapsed <= RATE_MEASURING_WINDOW_MS) {
      return measuringChip(locale, { rememberMeasuring: true });
    }
    return workingChip(locale, Math.max(0, effectiveElapsed), { rememberMeasuring: true });
  }

  if (bag.rateState === "thinking") {
    const num = phaseText(locale, "思考中", "Thinking", elapsed == null ? null : Math.max(0, elapsed));
    return chip({ kind: "thinking", num, ticking: elapsed != null, tip: num });
  }

  if (bag.rateState === "executing") {
    const num = phaseText(locale, "执行中", "Running", elapsed == null ? null : Math.max(0, elapsed));
    return chip({ kind: "executing", num, ticking: elapsed != null, tip: num });
  }

  if (bag.rateState === "last_turn") {
    return lastTurnChip(bag.lastTurnTps, bag.lastTurnTokens, bag.lastTurnElapsedSecs, locale);
  }

  if (bag.hasRateState) return null;

  if (bag.outputTps > 0) return liveRate(bag.outputTps, locale, measuredAt);

  const legacyMeasuring = bag.supported === true && status.state === "working";
  if (!legacyMeasuring) return null;

  if (elapsed != null) {
    const effectiveElapsed = monoElapsed == null ? elapsed : Math.max(elapsed, monoElapsed);
    if (effectiveElapsed <= RATE_MEASURING_WINDOW_MS) {
      return measuringChip(locale, { rememberMeasuring: true });
    }
    return workingChip(locale, Math.max(0, effectiveElapsed), { rememberMeasuring: true });
  }

  const since = options.measuringSince == null ? NaN : Number(options.measuringSince);
  const wallLocalElapsed = Number.isFinite(since) ? now - since : null;
  const localElapsed = (wallLocalElapsed == null && monoElapsed == null)
    ? null
    : Math.max(0, wallLocalElapsed ?? 0, monoElapsed ?? 0);
  if (localElapsed != null && localElapsed > RATE_MEASURING_WINDOW_MS) {
    return workingChip(locale, localElapsed, { rememberMeasuring: true });
  }

  const num = locale === "en" ? "Measuring…" : "测速中";
  return chip({
    kind: "legacy-measuring",
    num,
    warming: true,
    ticking: true,
    rememberMeasuring: true,
    tip: num,
  });
}

/** 记住测速阶段首次观察的本地单调起点与旧载荷起点，超过 10 秒必退出「测速中」。 */
export function createRatePresenter(presenterOptions = {}) {
  const defaultMono = presenterOptions?.monoNow;
  const memory = new Map();
  return {
    describe(status, options = {}) {
      const now = Number.isFinite(options.now) ? options.now : Date.now();
      const mono = readMonoNow(options.monoNow !== undefined ? options.monoNow : defaultMono);
      const id = String(status?.id || "");
      const bag = status && typeof status === "object" ? readBag(status) : null;
      const phaseStart = bag ? normalizeStamp(bag.phaseStartedAt, now) : null;
      const phaseKey = bag ? resolveMeasuringKey(status, bag, phaseStart) : null;

      let entry = id ? memory.get(id) : undefined;
      if (id && entry && (!phaseKey || entry.phaseKey !== phaseKey)) {
        memory.delete(id);
        entry = undefined;
      }

      const info = describeToolRate(status, {
        ...options,
        now,
        monoNow: mono,
        measuringSince: entry?.wallSince,
        measuringMonoSince: entry?.monoSince,
      });

      if (id) {
        if (info?.rememberMeasuring && phaseKey) {
          if (!entry) {
            memory.set(id, { phaseKey, wallSince: now, monoSince: mono });
          }
        } else {
          memory.delete(id);
        }
      }
      return info;
    },
    prune(activeIds) {
      for (const id of [...memory.keys()]) {
        if (!activeIds || !activeIds.has(id)) memory.delete(id);
      }
    },
  };
}

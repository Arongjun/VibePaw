// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 办公与 AI 编程暖心鼓励激励引擎（纯逻辑、零外部依赖、默认温柔开启、零打扰门控）。
 *
 * 设计原则：
 * - 零打扰优先：OBS 直播、密码捂眼盾、隐私模式、拖拽桌宠、控制中心展开、桌宠入睡（未唤醒）一律静默；
 * - 绝不打断高速打字：非 AI 完工类鼓励与久坐提醒必须等待敲键短停顿 ≥ 2 秒；
 * - 克制频率：日常鼓励/里程碑/摸头全局冷却 ≥ 8 分钟且当日里程碑去重；AI 完工欢呼独立冷却 ≥ 90 秒；
 * - 温柔不焦虑：久坐提醒永远用温和的 info 气泡，绝不使用刺眼警告红。
 */

export const ENCOURAGE_PREFS_KEY = "vibepaw.encourage.prefs.v1";
export const ENCOURAGE_DAILY_KEY = "vibepaw.encourage.daily.v1";

export const ENCOURAGE_MODES = Object.freeze(["gentle", "ai_only", "off"]);
export const KEY_MILESTONES = Object.freeze([500, 1500, 3000, 6000, 10000]);
export const PEAK_KPM_MIN_THRESHOLD = 120;

export const TYPING_QUIET_MS = 2_000;
export const DAILY_COOLDOWN_MS = 8 * 60 * 1000;
export const AI_CHEER_COOLDOWN_MS = 90 * 1000;
export const FOCUS_IDLE_RESET_MS = 5 * 60 * 1000;
export const BREAK_REMINDER_MINS = 50;
export const BREAK_REMINDER_MS = BREAK_REMINDER_MINS * 60 * 1000;
export const GREETING_UPTIME_MS = 10_000;
export const PET_COMBO_MIN = 3;
export const PET_PRAISE_CHANCE = 0.45;
export const PET_BURST_DEBOUNCE_MS = 4_000;

export const PERSONA_LINES = Object.freeze({
  capybara: Object.freeze({
    petPraise: Object.freeze([
      "别急，慢慢来，有我陪着稳得很 🍊",
      "头顶小橘子稳稳的，今天的你也稳得很 🍊",
      "摸摸头充个电，深呼吸继续从容推进 🍊",
    ]),
    greetingWithStreak: (timeHi, days) => `${timeHi}～陪伴第 ${days} 天啦，别急慢慢来，有我陪着稳得很 🍊`,
    greetingFirst: (timeHi) => `${timeHi}～有水豚噜噜陪着，今天一切都会稳稳的 🍊`,
    milestoneTag: "🍊",
  }),
  rilakkuma: Object.freeze({
    petPraise: Object.freeze([
      "辛苦啦～要不要偷偷放松 1 分钟 🍯",
      "慢慢来也没关系，你已经做得很好啦 🍯",
      "给你一点焦糖甜度，累了就靠一会儿 🍯",
    ]),
    greetingWithStreak: (timeHi, days) => `${timeHi}～陪伴第 ${days} 天啦，今天也要松弛又顺利 🍯`,
    greetingFirst: (timeHi) => `${timeHi}～辛苦啦，今天由轻松熊陪你松弛推进 🍯`,
    milestoneTag: "🍯",
  }),
  usagi: Object.freeze({
    petPraise: Object.freeze([
      "YAHA! 今天也超级厉害的！！",
      "UNA! 能量满格，冲鸭冲鸭 ✨",
      "YAHA! 摸头充能成功，今天一定超顺！！",
    ]),
    greetingWithStreak: (timeHi, days) => `YAHA! ${timeHi}～陪伴第 ${days} 天啦，今天也超元气 ✨`,
    greetingFirst: (timeHi) => `YAHA! ${timeHi}～今天也要超级顺利呀！！`,
    milestoneTag: "⚡",
  }),
  hellokitty: Object.freeze({
    petPraise: Object.freeze([
      "认真专注的你超闪亮的 🎀",
      "蝴蝶结给你加满好运，今天也很棒哦 🎀",
      "被温柔摸头啦，你也要好好夸夸自己呀 🎀",
    ]),
    greetingWithStreak: (timeHi, days) => `${timeHi}～陪伴第 ${days} 天啦，认真专注的你超闪亮 🎀`,
    greetingFirst: (timeHi) => `${timeHi}～认真专注的你超闪亮的，今天顺顺利利 🎀`,
    milestoneTag: "🎀",
  }),
  default: Object.freeze({
    petPraise: Object.freeze([
      "认真投入的你超棒的，我会一直陪着你 ✨",
      "摸摸头收到啦，今天也在稳步发光呢 🐾",
      "不管多忙，有我守在键盘边陪你一起 💫",
    ]),
    greetingWithStreak: (timeHi, days) => `${timeHi}，陪伴第 ${days} 天啦，今天也要顺顺利利 ✨`,
    greetingFirst: (timeHi) => `${timeHi}，今天也由我陪你顺顺利利 ✨`,
    milestoneTag: "✨",
  }),
});

const KEY_MILESTONE_COPY = Object.freeze({
  500: (tag) => `手感渐入佳境！今天已经敲满 500 键啦 ${tag}`,
  1500: (tag) => `稳步推进中，今日突破 1,500 键，节奏很棒 ${tag}`,
  3000: (tag) => `高能输出中！今天已经敲满 3,000 键啦 ${tag}`,
  6000: (tag) => `今日 6,000 键达成！稳稳的创作节奏，太厉害了 ${tag}`,
  10000: (tag) => `一万键达成！！今天的你闪闪发光，记得好好犒劳自己 ${tag}`,
});

function formatDateKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function timeGreeting(nowMs) {
  const h = new Date(nowMs).getHours();
  if (h >= 5 && h < 12) return "早安";
  if (h >= 12 && h < 14) return "午安";
  if (h >= 14 && h < 18) return "下午好";
  if (h >= 18 && h < 23) return "晚上好";
  return "夜深了，辛苦啦";
}

function formatApproxWords(chars) {
  const n = Math.max(0, Math.round(Number(chars) || 0));
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万字`;
  if (n >= 1_000) {
    const rounded = Math.round(n / 100) * 100;
    return `${rounded.toLocaleString()} 字`;
  }
  if (n >= 100) {
    const rounded = Math.round(n / 50) * 50;
    return `${rounded} 字`;
  }
  return `${n} 字`;
}

function joinToolPhrase(toolName, chineseSuffix) {
  const sep = /[A-Za-z0-9]$/.test(toolName) ? " " : "";
  return `${toolName}${sep}${chineseSuffix}`;
}

export function getPersonaProfile(skinId) {
  const id = String(skinId || "").trim().toLowerCase();
  if (id === "capybara" || id === "rilakkuma" || id === "usagi" || id === "hellokitty") {
    return PERSONA_LINES[id];
  }
  return PERSONA_LINES.default;
}

function defaultPrefs() {
  return {
    mode: "gentle", // gentle | ai_only | off
    breakReminder: true,
  };
}

function normalizePrefs(raw) {
  const base = defaultPrefs();
  if (!raw || typeof raw !== "object") return base;
  const mode = ENCOURAGE_MODES.includes(raw.mode) ? raw.mode : base.mode;
  const breakReminder = typeof raw.breakReminder === "boolean" ? raw.breakReminder : base.breakReminder;
  return { mode, breakReminder };
}

function normalizeDaily(raw, expectedDate) {
  if (!raw || typeof raw !== "object" || raw.date !== expectedDate) {
    return { date: expectedDate, milestones: [] };
  }
  const list = Array.isArray(raw.milestones)
    ? [...new Set(raw.milestones.filter((m) => typeof m === "string" && m.trim()))]
    : [];
  return { date: expectedDate, milestones: list };
}

export function createEncourageEngine({
  storage = null,
  now = () => Date.now(),
  random = () => Math.random(),
  typingQuietMs = TYPING_QUIET_MS,
  dailyCooldownMs = DAILY_COOLDOWN_MS,
  aiCooldownMs = AI_CHEER_COOLDOWN_MS,
  focusIdleResetMs = FOCUS_IDLE_RESET_MS,
  breakReminderMs = BREAK_REMINDER_MS,
  greetingUptimeMs = GREETING_UPTIME_MS,
  petComboMin = PET_COMBO_MIN,
  petPraiseChance = PET_PRAISE_CHANCE,
  onMilestoneRecorded = null,
} = {}) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);

  function readPrefs() {
    if (!store) return defaultPrefs();
    try {
      const raw = store.getItem(ENCOURAGE_PREFS_KEY);
      if (!raw) return defaultPrefs();
      return normalizePrefs(JSON.parse(raw));
    } catch {
      return defaultPrefs();
    }
  }

  function writePrefs(next) {
    if (!store) return;
    try {
      store.setItem(ENCOURAGE_PREFS_KEY, JSON.stringify(next));
    } catch {}
  }

  function readDaily(dateStr) {
    if (!store) return { date: dateStr, milestones: [] };
    try {
      const raw = store.getItem(ENCOURAGE_DAILY_KEY);
      if (!raw) return { date: dateStr, milestones: [] };
      return normalizeDaily(JSON.parse(raw), dateStr);
    } catch {
      return { date: dateStr, milestones: [] };
    }
  }

  function writeDaily(next) {
    if (!store) return;
    try {
      store.setItem(ENCOURAGE_DAILY_KEY, JSON.stringify(next));
    } catch {}
  }

  let prefs = readPrefs();
  let daily = readDaily(formatDateKey(now()));
  let lastDailyEmitAt = 0;
  let lastAiCheerAt = 0;
  let lastPetRollAt = 0;
  let petLineCursor = 0;

  let focusSession = {
    activeStartAt: 0,
    lastActivityAt: 0,
    accumulatedMs: 0,
    nextReminderMs: breakReminderMs,
  };

  function ensureDaily(t = now()) {
    const curDate = formatDateKey(t);
    if (daily.date !== curDate) {
      daily = readDaily(curDate);
      writeDaily(daily);
    }
    return daily;
  }

  function hasDailyMilestone(id, externalMilestones = null, t = now()) {
    ensureDaily(t);
    if (daily.milestones.includes(id)) return true;
    if (Array.isArray(externalMilestones) && externalMilestones.includes(id)) return true;
    return false;
  }

  function recordDailyMilestones(ids, t = now()) {
    ensureDaily(t);
    let changed = false;
    for (const id of ids) {
      const key = String(id || "").trim();
      if (!key) continue;
      if (!daily.milestones.includes(key)) {
        daily.milestones.push(key);
        changed = true;
      }
      if (typeof onMilestoneRecorded === "function") {
        try {
          onMilestoneRecorded(key);
        } catch {}
      }
    }
    if (changed) writeDaily(daily);
  }

  function resetFocusSession() {
    focusSession = {
      activeStartAt: 0,
      lastActivityAt: 0,
      accumulatedMs: 0,
      nextReminderMs: breakReminderMs,
    };
  }

  function getPrefs() {
    return { ...prefs };
  }

  function setPrefs(patch = {}) {
    if (!patch || typeof patch !== "object") return getPrefs();
    const next = {
      mode: ENCOURAGE_MODES.includes(patch.mode) ? patch.mode : prefs.mode,
      breakReminder: typeof patch.breakReminder === "boolean" ? patch.breakReminder : prefs.breakReminder,
    };
    prefs = next;
    writePrefs(prefs);
    return getPrefs();
  }

  function setMode(mode) {
    return setPrefs({ mode });
  }

  function setBreakReminder(enabled) {
    return setPrefs({ breakReminder: !!enabled });
  }

  /**
   * 统一零打扰静默门控：
   * - kind === "ai_done" 在 gentle / ai_only 下生效，走 90s 独立冷却，无需 2s 敲键停顿；
   * - 其余日常类（milestone / peak_kpm / break / greeting / pet_combo）仅在 gentle 下生效，
   *   必须满足敲键短停顿 ≥ 2s 与 8 分钟全局冷却；
   * - 任一打扰态（OBS / 密码护盾 / 隐私模式 / 拖拽中 / 控制中心展开 / 入睡未唤醒 / 外部自定义气泡）一律返回 false。
   */
  function canEmit(ctx = {}) {
    const kind = ctx.kind || "daily";
    if (prefs.mode === "off") return false;
    if (prefs.mode === "ai_only" && kind !== "ai_done") return false;
    if (kind === "break" && !prefs.breakReminder) return false;

    if (ctx.isObs || ctx.shield || ctx.privacy || ctx.dragging || ctx.menuOpen) {
      return false;
    }
    if (ctx.sleeping && !ctx.wokenByEvent) {
      return false;
    }
    if (ctx.hasExternalMessage) {
      return false;
    }

    const t = now();
    if (kind === "ai_done") {
      if (lastAiCheerAt > 0 && t - lastAiCheerAt < aiCooldownMs) {
        return false;
      }
      return true;
    }

    const idleSinceKeyMs = Number.isFinite(ctx.idleSinceKeyMs) ? ctx.idleSinceKeyMs : Infinity;
    if (idleSinceKeyMs < typingQuietMs) {
      return false;
    }
    if (lastDailyEmitAt > 0 && t - lastDailyEmitAt < dailyCooldownMs) {
      return false;
    }
    return true;
  }

  /**
   * 场景 1：AI 完工欢呼 + 成就感播报
   */
  function onAiDone(event = {}, ctx = {}) {
    const hasExternalMessage = !!(ctx.hasExternalMessage || event.hasExternalMessage);
    if (!canEmit({ ...ctx, kind: "ai_done", hasExternalMessage })) {
      return null;
    }

    const t = now();
    const toolName = String(event.toolName || "AI").trim() || "AI";
    const rounds = Math.max(0, Math.floor(Number(event.todayRounds) || 0));
    const directChars = Math.max(0, Math.round(Number(event.outputChars) || 0));
    const tokenChars =
      Number(event.outputTokens) > 0 ? Math.max(1, Math.round(Number(event.outputTokens) * 0.8)) : 0;
    const approxChars = directChars > 0 ? directChars : tokenChars;

    let text = "";
    if (approxChars >= 80) {
      const wordsStr = formatApproxWords(approxChars);
      text =
        rounds >= 2
          ? joinToolPhrase(toolName, `刚帮你搞定了约 ${wordsStr}，今天第 ${rounds} 轮啦 ✨`)
          : joinToolPhrase(toolName, `刚帮你搞定了约 ${wordsStr}，快去验收成果吧 ✨`);
    } else if (rounds >= 2) {
      text = joinToolPhrase(toolName, `搞定啦，今天第 ${rounds} 轮协同达成 🎉`);
    } else {
      text = joinToolPhrase(toolName, "搞定啦，快去验收成果吧 🎉");
    }

    lastAiCheerAt = t;
    return {
      kind: "ai_done",
      tone: "cheer",
      sender: toolName,
      text,
      durationMs: 5200,
      effect: "celebrate",
    };
  }

  /**
   * 场景 2：敲字 / 峰值手速里程碑夸夸（当日去重）
   */
  function checkMilestones(snapshot = {}, ctx = {}) {
    const t = now();
    ensureDaily(t);
    const keys = Math.max(0, Math.floor(Number(snapshot.keys) || 0));
    const peakKpm = Math.max(0, Math.floor(Number(snapshot.peakKpm) || 0));
    const externalMilestones = Array.isArray(snapshot.milestones) ? snapshot.milestones : null;
    const persona = getPersonaProfile(snapshot.skinId ?? ctx.skinId);

    // 优先检查最高已达成但尚未触发的敲键档位
    let targetThreshold = 0;
    for (const threshold of KEY_MILESTONES) {
      if (keys >= threshold && !hasDailyMilestone(`keys:${threshold}`, externalMilestones, t)) {
        targetThreshold = threshold;
      }
    }

    if (targetThreshold > 0) {
      if (!canEmit({ ...ctx, kind: "milestone" })) {
        return null;
      }
      // 跨过多个档位时合并标记，避免先弹高档位再补弹过期低档位
      const toMark = KEY_MILESTONES.filter((th) => th <= targetThreshold).map((th) => `keys:${th}`);
      recordDailyMilestones(toMark, t);
      lastDailyEmitAt = t;
      const copyFn = KEY_MILESTONE_COPY[targetThreshold];
      const text = copyFn
        ? copyFn(persona.milestoneTag)
        : `今天已经敲满 ${targetThreshold.toLocaleString()} 键啦 ${persona.milestoneTag}`;
      return {
        kind: "milestone",
        milestoneId: `keys:${targetThreshold}`,
        threshold: targetThreshold,
        tone: "cheer",
        sender: "",
        text,
        durationMs: 5200,
        effect: "happy",
      };
    }

    // 其次检查单日峰值手速刷新（>= 120 KPM，每日最多触发一次）
    const allowPeak = snapshot.peakKpmRefreshed !== false;
    if (allowPeak && peakKpm >= PEAK_KPM_MIN_THRESHOLD && !hasDailyMilestone("peak_kpm", externalMilestones, t)) {
      if (!canEmit({ ...ctx, kind: "peak_kpm" })) {
        return null;
      }
      recordDailyMilestones(["peak_kpm"], t);
      lastDailyEmitAt = t;
      return {
        kind: "peak_kpm",
        milestoneId: "peak_kpm",
        peakKpm,
        tone: "cheer",
        sender: "",
        text: `刚才手速飙到 ${peakKpm} KPM！灵感在线的感觉真棒 ⚡`,
        durationMs: 5000,
        effect: "happy",
      };
    }

    return null;
  }

  /**
   * 场景 3：连续专注会话追踪 + 50 分钟温柔久坐/喝水提醒
   */
  function recordActivity(atMs = now()) {
    const t = Number.isFinite(atMs) ? atMs : now();
    if (focusSession.lastActivityAt <= 0) {
      focusSession = {
        activeStartAt: t,
        lastActivityAt: t,
        accumulatedMs: 0,
        nextReminderMs: breakReminderMs,
      };
      return { deltaMs: 0, accumulatedMs: 0, focusMins: 0, rested: false };
    }

    const gap = t - focusSession.lastActivityAt;
    if (gap <= 0) {
      return {
        deltaMs: 0,
        accumulatedMs: focusSession.accumulatedMs,
        focusMins: Math.floor(focusSession.accumulatedMs / 60_000),
        rested: false,
      };
    }

    if (gap > focusIdleResetMs) {
      focusSession = {
        activeStartAt: t,
        lastActivityAt: t,
        accumulatedMs: 0,
        nextReminderMs: breakReminderMs,
      };
      return { deltaMs: 0, accumulatedMs: 0, focusMins: 0, rested: true };
    }

    focusSession.accumulatedMs += gap;
    focusSession.lastActivityAt = t;
    return {
      deltaMs: gap,
      accumulatedMs: focusSession.accumulatedMs,
      focusMins: Math.floor(focusSession.accumulatedMs / 60_000),
      rested: false,
    };
  }

  function refreshFocusIdle(atMs = now()) {
    if (focusSession.lastActivityAt > 0 && atMs - focusSession.lastActivityAt > focusIdleResetMs) {
      resetFocusSession();
      return true;
    }
    return false;
  }

  function checkFocusBreak(info = {}, ctx = {}) {
    const t = now();
    if (refreshFocusIdle(t)) return null;
    if (focusSession.lastActivityAt <= 0) return null;

    const tailMs = Math.min(Math.max(0, t - focusSession.lastActivityAt), 15_000);
    const effectiveMs = focusSession.accumulatedMs + tailMs;
    if (effectiveMs < focusSession.nextReminderMs) {
      return null;
    }

    if (!canEmit({ ...ctx, kind: "break" })) {
      return null;
    }

    const stepMins = Math.max(1, Math.round(breakReminderMs / 60_000));
    const reachedMins = Math.max(stepMins, Math.floor(effectiveMs / breakReminderMs) * stepMins);
    while (focusSession.nextReminderMs <= effectiveMs) {
      focusSession.nextReminderMs += breakReminderMs;
    }
    lastDailyEmitAt = t;

    const text =
      reachedMins <= stepMins
        ? `已经专注 ${reachedMins} 分钟啦，起来喝口水、眨眨眼歇一下吧 💧`
        : `已经连续专注 ${reachedMins} 分钟啦，起身伸个懒腰、喝口水歇一下吧 💧`;

    return {
      kind: "break",
      focusMins: reachedMins,
      tone: "info",
      sender: "",
      text,
      durationMs: 7000,
      effect: "none",
    };
  }

  function acknowledgeBreak(atMs = now()) {
    const t = Number.isFinite(atMs) ? atMs : now();
    focusSession = {
      activeStartAt: focusSession.lastActivityAt > 0 ? t : 0,
      lastActivityAt: focusSession.lastActivityAt > 0 ? t : 0,
      accumulatedMs: 0,
      nextReminderMs: breakReminderMs,
    };
  }

  /**
   * 场景 4A：当日首次活跃温暖问候（启动 10 秒后，当日仅一次）
   */
  function checkDailyGreeting(info = {}, ctx = {}) {
    const t = now();
    ensureDaily(t);
    const externalMilestones = Array.isArray(info.milestones) ? info.milestones : null;
    if (hasDailyMilestone("greeting", externalMilestones, t)) {
      return null;
    }

    const uptimeMs = Math.max(0, Number(info.uptimeMs) || 0);
    if (uptimeMs < greetingUptimeMs) {
      return null;
    }

    if (!canEmit({ ...ctx, kind: "greeting" })) {
      return null;
    }

    const persona = getPersonaProfile(info.skinId ?? ctx.skinId);
    const streakDays = Math.max(1, Math.floor(Number(info.streakDays) || 1));
    const hi = timeGreeting(t);
    const text =
      streakDays >= 2
        ? persona.greetingWithStreak(hi, streakDays)
        : persona.greetingFirst(hi);

    recordDailyMilestones(["greeting"], t);
    lastDailyEmitAt = t;
    return {
      kind: "greeting",
      milestoneId: "greeting",
      streakDays,
      tone: "cheer",
      sender: "",
      text,
      durationMs: 5200,
      effect: "hearts",
    };
  }

  /**
   * 场景 4B：摸头连击（combo >= 3）低频掉落角色专属夸夸
   */
  function onPetHead(info = {}, ctx = {}) {
    const combo = Math.max(0, Math.floor(Number(info.combo) || 0));
    if (combo < petComboMin) return null;

    if (!canEmit({ ...ctx, kind: "pet_combo" })) {
      return null;
    }

    const t = now();
    if (lastPetRollAt > 0 && t - lastPetRollAt < PET_BURST_DEBOUNCE_MS) {
      return null;
    }
    lastPetRollAt = t;

    const roll = Number(random());
    if (!(roll < petPraiseChance)) {
      return null;
    }

    const persona = getPersonaProfile(info.skinId ?? ctx.skinId);
    const lines = persona.petPraise;
    const text = lines[petLineCursor % lines.length];
    petLineCursor += 1;
    lastDailyEmitAt = t;

    return {
      kind: "pet_combo",
      combo,
      tone: "cheer",
      sender: "",
      text,
      durationMs: 4200,
      effect: "hearts",
    };
  }

  function getFocusSession() {
    refreshFocusIdle(now());
    return { ...focusSession };
  }

  function getState() {
    ensureDaily(now());
    return {
      prefs: getPrefs(),
      daily: { date: daily.date, milestones: [...daily.milestones] },
      lastDailyEmitAt,
      lastAiCheerAt,
      focusSession: getFocusSession(),
    };
  }

  return {
    getPrefs,
    setPrefs,
    setMode,
    setBreakReminder,
    canEmit,
    onAiDone,
    checkMilestones,
    recordActivity,
    checkFocusBreak,
    acknowledgeBreak,
    checkDailyGreeting,
    onPetHead,
    getFocusSession,
    getState,
  };
}

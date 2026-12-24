// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Local-first notes used by the pet menu.
 *
 * The store deliberately keeps only bounded plain text. A temporary key is
 * written before the live key so a failed localStorage write never destroys
 * the previous snapshot. No network or native file permission is involved.
 */

export const QUICK_NOTES_KEY = "vibepaw.quickNotes.v1";
export const QUICK_NOTES_TEMP_KEY = `${QUICK_NOTES_KEY}.tmp`;
export const MAX_QUICK_NOTES = 200;
export const MAX_NOTE_TITLE = 120;
export const MAX_NOTE_BODY = 8_000;

function text(value, max) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function finiteTime(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

export function normalizeQuickNote(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  const body = text(raw.body, MAX_NOTE_BODY);
  const title = text(raw.title, MAX_NOTE_TITLE);
  if (!body && !title) return null;
  const createdAt = finiteTime(raw.createdAt, now);
  return {
    id: text(raw.id, 80) || `note-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    body,
    createdAt,
    updatedAt: finiteTime(raw.updatedAt, createdAt),
  };
}

function sortNotes(notes) {
  return notes
    .slice(0, MAX_QUICK_NOTES)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export function readQuickNotes(storage, now = Date.now()) {
  if (!storage || typeof storage.getItem !== "function") return [];
  let raw;
  try {
    raw = storage.getItem(QUICK_NOTES_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : parsed?.notes;
    if (!Array.isArray(items)) return [];
    const seen = new Set();
    return sortNotes(
      items
        .map((item) => normalizeQuickNote(item, now))
        .filter((item) => item && !seen.has(item.id) && seen.add(item.id)),
    );
  } catch {
    return [];
  }
}

export function writeQuickNotes(storage, notes) {
  if (!storage || typeof storage.setItem !== "function") return false;
  const clean = sortNotes(
    (Array.isArray(notes) ? notes : [])
      .map((item) => normalizeQuickNote(item))
      .filter(Boolean),
  );
  const serialized = JSON.stringify({ version: 1, notes: clean });
  if (serialized.length > 512 * 1024) return false;
  try {
    storage.setItem(QUICK_NOTES_TEMP_KEY, serialized);
    storage.setItem(QUICK_NOTES_KEY, serialized);
    storage.removeItem?.(QUICK_NOTES_TEMP_KEY);
    return true;
  } catch {
    try { storage.removeItem?.(QUICK_NOTES_TEMP_KEY); } catch {}
    return false;
  }
}

export function createQuickNotesStore(storage, { now = () => Date.now(), id = () => `note-${now()}-${Math.random().toString(36).slice(2, 8)}` } = {}) {
  let notes = readQuickNotes(storage, now());

  const persist = () => writeQuickNotes(storage, notes);
  const list = () => notes.map((item) => ({ ...item }));
  const get = (noteId) => notes.find((item) => item.id === noteId) || null;

  return {
    list,
    get,
    upsert(input = {}) {
      const stamp = now();
      const existing = input.id ? get(input.id) : null;
      const next = normalizeQuickNote(
        {
          ...(existing || {}),
          ...input,
          id: existing?.id || input.id || id(),
          createdAt: existing?.createdAt || input.createdAt || stamp,
          updatedAt: stamp,
        },
        stamp,
      );
      if (!next) return null;
      const previous = notes;
      notes = sortNotes([next, ...notes.filter((item) => item.id !== next.id)]);
      if (!persist()) {
        notes = previous;
        return null;
      }
      return { ...next };
    },
    remove(noteId) {
      const before = notes.length;
      const previous = notes;
      notes = notes.filter((item) => item.id !== noteId);
      if (notes.length === before) return false;
      if (!persist()) {
        notes = previous;
        return false;
      }
      return true;
    },
    clear() {
      const previous = notes;
      notes = [];
      if (!persist()) {
        notes = previous;
        return false;
      }
      return true;
    },
    reload() {
      notes = readQuickNotes(storage, now());
      return list();
    },
  };
}

// ── 升级版云朵提醒 / 自然语言时间解析 / 番茄钟预设 / 置顶待办 / 下班倒计时 ─────────

export const CLOUD_REMINDERS_KEY = "vibepaw.cloudReminders.v1";
export const CLOUD_REMINDERS_TEMP_KEY = `${CLOUD_REMINDERS_KEY}.tmp`;
export const MAX_ACTIVE_TIMERS = 3;
export const MAX_CLOUD_TODOS = 3;

export const REMINDER_PRESETS = Object.freeze([
  Object.freeze({ id: "noodle", label: "3m 泡面", minutes: 3, text: "泡面好啦，快开动~" }),
  Object.freeze({ id: "nap", label: "15m 小歇", minutes: 15, text: "小歇时间到，伸个懒腰吧" }),
  Object.freeze({ id: "pomodoro", label: "25m 番茄", minutes: 25, text: "25分钟专注完成，休息一下！" }),
  Object.freeze({ id: "break", label: "45m 休息", minutes: 45, text: "坐满45分钟啦，起身喝口水~" }),
]);

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function parseCnOrNum(raw) {
  const s = String(raw || "").trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === "半") return 0.5;
  if (s === "十") return 10;
  if (s.includes("十")) {
    const [hi, lo] = s.split("十");
    const tens = hi ? (CN_DIGITS[hi] ?? NaN) : 1;
    const ones = lo ? (CN_DIGITS[lo] ?? NaN) : 0;
    return Number.isFinite(tens) && Number.isFinite(ones) ? tens * 10 + ones : NaN;
  }
  return CN_DIGITS[s] ?? NaN;
}

/**
 * 解析中文/英文快捷倒计时与闹钟短语：
 * - 相对时长：「10分看锅」「25分钟后番茄」「1小时30分开会」「半小时喝水」「30秒」「15m 休息」
 * - 绝对时刻：「18:30 吃饭」「明天下午3点开会」「今晚10点半睡觉」「下午3点15分站会」
 * - 普通短语：识别为可勾选/置顶的待办事项（todo）
 */
export function parseQuickReminder(rawInput, now = Date.now()) {
  const clean = text(rawInput, 120);
  if (!clean) return null;

  // 1. 复合相对时长：例如「1小时30分复盘」
  const hmMatch = clean.match(/^(\d+|[一二两三四五六七八九十]+)\s*(?:个?小时|时|h)\s*(\d+|[一二两三四五六七八九十]+|半)\s*(?:分钟?|分|m)(?:钟)?(?:后)?\s*(.*)$/i);
  if (hmMatch) {
    const h = parseCnOrNum(hmMatch[1]);
    const m = hmMatch[2] === "半" ? 30 : parseCnOrNum(hmMatch[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && (h > 0 || m > 0)) {
      const durationMs = Math.round((h * 60 + m) * 60_000);
      const label = text(hmMatch[3], 60) || `${h}小时${m}分提醒`;
      return { kind: "timer", dueAt: now + durationMs, durationMs, text: label };
    }
  }

  // 2. 「半小时后...」
  const halfHourMatch = clean.match(/^半\s*(?:个?小时|时)(?:后)?\s*(.*)$/);
  if (halfHourMatch) {
    const durationMs = 30 * 60_000;
    return { kind: "timer", dueAt: now + durationMs, durationMs, text: text(halfHourMatch[1], 60) || "半小时提醒" };
  }

  // 3. 单单位相对时长（开头）：「10分看锅」「25m 专注」「1.5小时开会」「30秒」
  const relMatch = clean.match(/^(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个)?(小时|时|分钟|分|秒钟|秒|hr|hrs|h|min|mins|m|sec|secs|s)(?:后)?\s*(.*)$/i);
  if (relMatch) {
    const amount = parseCnOrNum(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (Number.isFinite(amount) && amount > 0) {
      let mult = 60_000;
      if (unit === "小时" || unit === "时" || unit === "h" || unit === "hr" || unit === "hrs") mult = 3_600_000;
      else if (unit === "秒" || unit === "秒钟" || unit === "s" || unit === "sec" || unit === "secs") mult = 1_000;
      const durationMs = Math.max(1_000, Math.min(72 * 3_600_000, Math.round(amount * mult)));
      const label = text(relMatch[3], 60) || `${relMatch[1]}${relMatch[2]}提醒`;
      return { kind: "timer", dueAt: now + durationMs, durationMs, text: label };
    }
  }

  // 4. 绝对时刻：「明天下午3点半开会」「今晚10点睡觉」「18:30 吃饭」「下午3点15分站会」
  const clockMatch = clean.match(/^(今天|今日|明天|明日|明早|明晚|今晚|今早)?\s*(凌晨|早上|早|上午|中午|下午|傍晚|晚上|晚)?\s*(\d{1,2}|[一二两三四五六七八九十]+)\s*(?:[:：]|点)(?:(\d{1,2}|[一二两三四五六七八九十]+|半|一刻|三刻)(?:分)?)?\s*(.*)$/);
  if (clockMatch) {
    const dayWord = clockMatch[1] || "";
    const periodWord = clockMatch[2] || (dayWord === "明早" || dayWord === "今早" ? "早" : dayWord === "今晚" || dayWord === "明晚" ? "晚" : "");
    let hour = parseCnOrNum(clockMatch[3]);
    let minute = 0;
    const minToken = clockMatch[4] || "";
    if (minToken === "半") minute = 30;
    else if (minToken === "一刻") minute = 15;
    else if (minToken === "三刻") minute = 45;
    else if (minToken) minute = parseCnOrNum(minToken);

    if (Number.isFinite(hour) && Number.isFinite(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if ((periodWord === "下午" || periodWord === "傍晚" || periodWord === "晚上" || periodWord === "晚") && hour >= 1 && hour <= 11) {
        hour += 12;
      } else if (periodWord === "中午" && hour >= 1 && hour <= 4) {
        hour += 12;
      } else if (periodWord === "凌晨" && hour === 12) {
        hour = 0;
      }
      const target = new Date(now);
      target.setSeconds(0, 0);
      target.setHours(hour, minute, 0, 0);
      const forceTomorrow = dayWord === "明天" || dayWord === "明日" || dayWord === "明早" || dayWord === "明晚";
      if (forceTomorrow) {
        target.setDate(target.getDate() + 1);
      } else if (target.getTime() <= now) {
        target.setDate(target.getDate() + 1);
      }
      const dueAt = target.getTime();
      const label = text(clockMatch[5], 60) || `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} 提醒`;
      return { kind: "timer", dueAt, durationMs: Math.max(1000, dueAt - now), text: label };
    }
  }

  return { kind: "todo", text: clean.slice(0, 60) };
}

export function formatCountdownShort(ms) {
  const sec = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return `${String(min).padStart(2, "0")}:${String(remSec).padStart(2, "0")}`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin ? `${hr}h ${remMin}m` : `${hr}h`;
}

function dateKeyLocal(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function computeOffworkRemaining(offwork, now = Date.now()) {
  if (!offwork || !offwork.enabled) {
    return { active: false, label: "", remainingMs: 0, reached: false };
  }
  const d = new Date(now);
  const today = dateKeyLocal(now);
  if (offwork.skipDate === today) {
    return { active: false, label: "今日已跳过下班倒计时", remainingMs: 0, reached: false };
  }
  const dow = d.getDay();
  if (offwork.cycle === "workday" && (dow === 0 || dow === 6)) {
    return { active: false, label: "周末好好休息~", remainingMs: 0, reached: false };
  }
  const m = String(offwork.time || "18:30").match(/^(\d{1,2}):(\d{2})$/);
  const hh = m ? Math.min(23, Math.max(0, Number(m[1]))) : 18;
  const mm = m ? Math.min(59, Math.max(0, Number(m[2]))) : 30;
  const target = new Date(now);
  target.setHours(hh, mm, 0, 0);
  const diff = target.getTime() - now;
  if (diff <= 0) {
    return { active: true, label: "下班时间到啦！", remainingMs: 0, reached: true };
  }
  const prefix = text(offwork.bubbleText, 24) || "距下班";
  return {
    active: true,
    label: `${prefix} ${formatCountdownShort(diff)}`,
    remainingMs: diff,
    reached: false,
  };
}

export const CLOUD_STYLES = Object.freeze(["handdrawn", "bamboo", "minimal"]);
export const CLOUD_SIZES = Object.freeze(["sm", "md", "lg"]);

export const DEFAULT_CLOUD_REMINDERS = Object.freeze({
  version: 1,
  enabled: true,
  appearance: Object.freeze({
    style: "handdrawn",
    size: "md",
  }),
  timers: [],
  todos: [],
  offwork: Object.freeze({
    enabled: true,
    time: "18:30",
    bubbleText: "距下班",
    showMode: "soon",
    cycle: "workday",
    skipDate: "",
    notifiedDate: "",
  }),
  habits: Object.freeze({
    waterMin: 60,
    lastWaterAt: 0,
    mealEnabled: false,
    mealLunch: "12:00",
    mealDinner: "18:30",
    lastLunchDate: "",
    lastDinnerDate: "",
    standMin: 45,
    lastStandAt: 0,
    sleepTime: "",
    lastSleepDate: "",
    withAction: true,
  }),
});

function normalizeClockHm(raw, fallback) {
  const m = String(raw || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  return `${String(Math.min(23, Math.max(0, Number(m[1])))).padStart(2, "0")}:${String(Math.min(59, Math.max(0, Number(m[2])))).padStart(2, "0")}`;
}

export function normalizeCloudReminders(raw, now = Date.now()) {
  const src = raw && typeof raw === "object" ? raw : {};
  const enabled = src.enabled === undefined ? true : !!src.enabled;
  const rawApp = src.appearance && typeof src.appearance === "object" ? src.appearance : {};
  const appearance = {
    style: CLOUD_STYLES.includes(rawApp.style) ? rawApp.style : "handdrawn",
    size: CLOUD_SIZES.includes(rawApp.size) ? rawApp.size : "md",
  };
  const timers = (Array.isArray(src.timers) ? src.timers : [])
    .map((t) => {
      if (!t || typeof t !== "object") return null;
      const dueAt = finiteTime(t.dueAt, 0);
      const label = text(t.text, 60);
      if (!dueAt || !label) return null;
      return {
        id: text(t.id, 60) || `tm-${now}-${Math.random().toString(36).slice(2, 7)}`,
        text: label,
        dueAt,
        createdAt: finiteTime(t.createdAt, now),
        fired: !!t.fired,
      };
    })
    .filter(Boolean)
    .slice(0, MAX_ACTIVE_TIMERS);

  let foundPin = false;
  const todos = (Array.isArray(src.todos) ? src.todos : [])
    .map((t) => {
      if (!t || typeof t !== "object") return null;
      const label = text(t.text, 60);
      if (!label) return null;
      const done = !!t.done;
      const pinned = !done && !!t.pinned && !foundPin;
      if (pinned) foundPin = true;
      return {
        id: text(t.id, 60) || `td-${now}-${Math.random().toString(36).slice(2, 7)}`,
        text: label,
        done,
        pinned,
        createdAt: finiteTime(t.createdAt, now),
      };
    })
    .filter(Boolean)
    .slice(0, MAX_CLOUD_TODOS);

  const rawOff = src.offwork && typeof src.offwork === "object" ? src.offwork : {};
  const offTime = normalizeClockHm(rawOff.time, "18:30");
  const offwork = {
    enabled: rawOff.enabled === undefined ? true : !!rawOff.enabled,
    time: offTime,
    bubbleText: text(rawOff.bubbleText, 24) || "距下班",
    showMode: rawOff.showMode === "always" ? "always" : "soon",
    cycle: rawOff.cycle === "everyday" ? "everyday" : "workday",
    skipDate: text(rawOff.skipDate, 12),
    notifiedDate: text(rawOff.notifiedDate, 12),
  };

  const rawHab = src.habits && typeof src.habits === "object" ? src.habits : {};
  const waterMin =
    rawHab.waterMin === undefined
      ? 60
      : [0, 30, 45, 60, 90, 120].includes(Number(rawHab.waterMin))
        ? Number(rawHab.waterMin)
        : 0;
  const standMin =
    rawHab.standMin === undefined
      ? 45
      : [0, 30, 45, 60, 90].includes(Number(rawHab.standMin))
        ? Number(rawHab.standMin)
        : 0;
  const habits = {
    waterMin,
    lastWaterAt: finiteTime(rawHab.lastWaterAt, now),
    mealEnabled: !!rawHab.mealEnabled,
    mealLunch: normalizeClockHm(rawHab.mealLunch, "12:00"),
    mealDinner: normalizeClockHm(rawHab.mealDinner, "18:30"),
    lastLunchDate: text(rawHab.lastLunchDate, 12),
    lastDinnerDate: text(rawHab.lastDinnerDate, 12),
    standMin,
    lastStandAt: finiteTime(rawHab.lastStandAt, now),
    sleepTime: normalizeClockHm(rawHab.sleepTime, ""),
    lastSleepDate: text(rawHab.lastSleepDate, 12),
    withAction: rawHab.withAction === undefined ? true : !!rawHab.withAction,
  };

  return { version: 1, enabled, appearance, timers, todos, offwork, habits };
}

export function readCloudReminders(storage, now = Date.now()) {
  if (!storage || typeof storage.getItem !== "function") return normalizeCloudReminders(null, now);
  try {
    const raw = storage.getItem(CLOUD_REMINDERS_KEY);
    if (!raw) return normalizeCloudReminders(null, now);
    return normalizeCloudReminders(JSON.parse(raw), now);
  } catch {
    return normalizeCloudReminders(null, now);
  }
}

export function writeCloudReminders(storage, state, now = Date.now()) {
  if (!storage || typeof storage.setItem !== "function") return false;
  const clean = normalizeCloudReminders(state, now);
  const serialized = JSON.stringify(clean);
  if (serialized.length > 64 * 1024) return false;
  try {
    storage.setItem(CLOUD_REMINDERS_TEMP_KEY, serialized);
    storage.setItem(CLOUD_REMINDERS_KEY, serialized);
    storage.removeItem?.(CLOUD_REMINDERS_TEMP_KEY);
    return true;
  } catch {
    try { storage.removeItem?.(CLOUD_REMINDERS_TEMP_KEY); } catch {}
    return false;
  }
}

export function createCloudReminderStore(storage, {
  now = () => Date.now(),
  id = () => `rem-${now()}-${Math.random().toString(36).slice(2, 7)}`,
} = {}) {
  let state = readCloudReminders(storage, now());

  const persist = () => writeCloudReminders(storage, state, now());
  const clone = () => JSON.parse(JSON.stringify(state));

  return {
    getState: clone,
    replaceState(next) {
      state = normalizeCloudReminders(next, now());
      persist();
      return clone();
    },
    reload() {
      state = readCloudReminders(storage, now());
      return clone();
    },
    addInput(rawInput) {
      const ts = now();
      const parsed = parseQuickReminder(rawInput, ts);
      if (!parsed) return null;
      if (parsed.kind === "timer") {
        const active = state.timers.filter((t) => !t.fired);
        const item = { id: id(), text: parsed.text, dueAt: parsed.dueAt, createdAt: ts, fired: false };
        state.timers = [...active.slice(-(MAX_ACTIVE_TIMERS - 1)), item];
        persist();
        return { kind: "timer", item };
      }
      const item = { id: id(), text: parsed.text, done: false, pinned: false, createdAt: ts };
      state.todos = [item, ...state.todos].slice(0, MAX_CLOUD_TODOS);
      persist();
      return { kind: "todo", item };
    },
    addPreset(presetId) {
      const preset = REMINDER_PRESETS.find((p) => p.id === presetId);
      if (!preset) return null;
      const ts = now();
      const item = {
        id: id(),
        text: preset.text,
        dueAt: ts + preset.minutes * 60_000,
        createdAt: ts,
        fired: false,
      };
      const active = state.timers.filter((t) => !t.fired);
      state.timers = [...active.slice(-(MAX_ACTIVE_TIMERS - 1)), item];
      persist();
      return item;
    },
    removeTimer(timerId) {
      const before = state.timers.length;
      state.timers = state.timers.filter((t) => t.id !== timerId);
      if (state.timers.length === before) return false;
      persist();
      return true;
    },
    toggleTodo(todoId) {
      const item = state.todos.find((t) => t.id === todoId);
      if (!item) return false;
      item.done = !item.done;
      if (item.done) item.pinned = false;
      persist();
      return true;
    },
    togglePinTodo(todoId) {
      const target = state.todos.find((t) => t.id === todoId && !t.done);
      if (!target) return false;
      const nextPin = !target.pinned;
      for (const t of state.todos) t.pinned = false;
      target.pinned = nextPin;
      persist();
      return true;
    },
    removeTodo(todoId) {
      const before = state.todos.length;
      state.todos = state.todos.filter((t) => t.id !== todoId);
      if (state.todos.length === before) return false;
      persist();
      return true;
    },
    setOffwork(patch = {}) {
      state = normalizeCloudReminders({ ...state, offwork: { ...state.offwork, ...patch } }, now());
      persist();
      return { ...state.offwork };
    },
    skipOffworkToday() {
      const today = dateKeyLocal(now());
      state.offwork.skipDate = state.offwork.skipDate === today ? "" : today;
      persist();
      return { ...state.offwork };
    },
    setEnabled(enabled) {
      state = normalizeCloudReminders({ ...state, enabled: !!enabled }, now());
      persist();
      return state.enabled;
    },
    setAppearance(patch = {}) {
      state = normalizeCloudReminders({ ...state, appearance: { ...state.appearance, ...patch } }, now());
      persist();
      return { ...state.appearance };
    },
    setHabits(patch = {}) {
      state = normalizeCloudReminders({ ...state, habits: { ...state.habits, ...patch } }, now());
      persist();
      return { ...state.habits };
    },
    tick(ts = now()) {
      const dueEvents = [];
      let dirty = false;

      if (!state.enabled) {
        return {
          dueEvents,
          pinnedText: "",
          offwork: computeOffworkRemaining(state.offwork, ts),
          appearance: { ...state.appearance },
          enabled: false,
        };
      }

      // 1. 到点倒计时 / 闹钟
      for (const t of state.timers) {
        if (!t.fired && ts >= t.dueAt) {
          t.fired = true;
          dirty = true;
          dueEvents.push({ kind: "timer", id: t.id, title: "☁️ 时间到啦", body: t.text });
        }
      }
      // 自动清理已响超过 30 秒的定时器
      const pruned = state.timers.filter((t) => !t.fired || ts - t.dueAt < 30_000);
      if (pruned.length !== state.timers.length) {
        state.timers = pruned;
        dirty = true;
      }

      // 2. 下班倒计时到点提醒
      const off = computeOffworkRemaining(state.offwork, ts);
      const today = dateKeyLocal(ts);
      if (off.reached && state.offwork.notifiedDate !== today) {
        state.offwork.notifiedDate = today;
        dirty = true;
        dueEvents.push({ kind: "offwork", id: `offwork-${today}`, title: "☁️ 下班啦！", body: "辛苦一整天，快收拾回家吧~", action: "hum" });
      }

      // 3. 喝水提醒
      if (state.habits.waterMin > 0) {
        const intervalMs = state.habits.waterMin * 60_000;
        if (ts - state.habits.lastWaterAt >= intervalMs) {
          state.habits.lastWaterAt = ts;
          dirty = true;
          dueEvents.push({ kind: "water", id: `water-${ts}`, title: "☁️ 喝水时间", body: "记得喝一口温水，保护嗓子~", action: "tea" });
        }
      }

      // 4. 吃饭提醒（午饭 / 晚饭）
      if (state.habits.mealEnabled) {
        for (const [key, field, title, body] of [
          [state.habits.mealLunch, "lastLunchDate", "☁️ 午饭时间到", "干饭不积极思想有问题，记得按时吃午饭~"],
          [state.habits.mealDinner, "lastDinnerDate", "☁️ 晚饭时间到", "辛苦啦，记得好好吃顿晚饭哦~"],
        ]) {
          if (key && state.habits[field] !== today) {
            const [mh, mm] = key.split(":").map(Number);
            const target = new Date(ts);
            target.setHours(mh, mm, 0, 0);
            if (ts >= target.getTime() && ts - target.getTime() <= 15 * 60_000) {
              state.habits[field] = today;
              dirty = true;
              dueEvents.push({ kind: "meal", id: `${field}-${today}`, title, body, action: "eat" });
            }
          }
        }
      }

      // 5. 起来活动提醒
      if (state.habits.standMin > 0) {
        const intervalMs = state.habits.standMin * 60_000;
        if (ts - state.habits.lastStandAt >= intervalMs) {
          state.habits.lastStandAt = ts;
          dirty = true;
          dueEvents.push({ kind: "stand", id: `stand-${ts}`, title: "☁️ 起来活动一下", body: "久坐啦，伸个懒腰眺望远处歇歇眼~", action: "yawn" });
        }
      }

      // 6. 早睡提醒
      if (state.habits.sleepTime && state.habits.lastSleepDate !== today) {
        const [sh, sm] = state.habits.sleepTime.split(":").map(Number);
        const target = new Date(ts);
        target.setHours(sh, sm, 0, 0);
        if (ts >= target.getTime() && ts - target.getTime() <= 15 * 60_000) {
          state.habits.lastSleepDate = today;
          dirty = true;
          dueEvents.push({ kind: "sleep", id: `sleep-${today}`, title: "☁️ 该睡啦", body: "夜深了，早点休息明天更有精神~", action: "sleep" });
        }
      }

      if (dirty) persist();

      // 7. 头顶置顶显示文案优先级：📌置顶待办 > 最近活跃倒计时 > 下班倒计时
      let pinnedText = "";
      const pinnedTodo = state.todos.find((t) => t.pinned && !t.done);
      const nextTimer = state.timers
        .filter((t) => !t.fired && t.dueAt > ts)
        .sort((a, b) => a.dueAt - b.dueAt)[0];
      const offLimitMs = state.offwork.showMode === "always" ? 24 * 3_600_000 : 2 * 3_600_000;
      if (pinnedTodo) {
        pinnedText = `📌 ${pinnedTodo.text}`;
      } else if (nextTimer) {
        pinnedText = `⏱ ${formatCountdownShort(nextTimer.dueAt - ts)} ${nextTimer.text}`;
      } else if (off.active && !off.reached && off.remainingMs <= offLimitMs) {
        pinnedText = `🏠 ${off.label}`;
      }

      return {
        dueEvents,
        pinnedText,
        offwork: off,
        appearance: { ...state.appearance },
        enabled: true,
        withAction: !!state.habits.withAction,
      };
    },
  };
}

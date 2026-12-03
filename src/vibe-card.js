// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const STATS_PREFIX = "vibepaw.stats.";
const MAX_KEEP_DAYS = 7;

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}K`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(2)}K`;
  return String(num);
}

function formatCompactCount(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString();
}

function formatUsd(val) {
  const v = Number(val) || 0;
  if (v >= 100) return `$${Math.round(v)}`;
  if (v >= 10) return `$${v.toFixed(1)}`;
  if (v >= 0.1) return `$${v.toFixed(2)}`;
  if (v > 0) return `$${v.toFixed(3)}`;
  return "$0";
}

function formatDuration(hours) {
  const h = Number(hours) || 0;
  if (h >= 1) return `${h >= 10 ? h.toFixed(1) : h.toFixed(1)}h`;
  const mins = Math.max(1, Math.round(h * 60));
  return `${mins}m`;
}

function emptyDay(date) {
  return {
    date,
    keys: 0,
    peakKpm: 0,
    pets: 0,
    strikes: 0,
    aiRounds: {},
    firstAt: Date.now(),
    lastAt: Date.now(),
  };
}

function pruneOldStats(currentKey) {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STATS_PREFIX)) keys.push(k);
    }
    keys.sort();
    while (keys.length > MAX_KEEP_DAYS) {
      const oldest = keys.shift();
      if (oldest && oldest !== STATS_PREFIX + currentKey) {
        localStorage.removeItem(oldest);
      }
    }
  } catch {}
}

export function computeBadge({ keys = 0, peakKpm = 0, strikes = 0, aiTotal = 0, totalTokens = 0 } = {}) {
  if (totalTokens >= 50_000_000) return "Token 焚烧炉 🔥";
  if (totalTokens >= 10_000_000) return "赛博包工头 👑";
  if (strikes >= 3 || peakKpm >= 260) return "把宠敲罢工了 💢";
  if (totalTokens >= 1_000_000 || keys >= 5000) return "Vibe 架构师 ⚡";
  if (totalTokens >= 100_000 || keys >= 1000 || aiTotal >= 2) return "人机合一中 ✨";
  if (keys >= 100) return "热身写码中 ☕";
  return "佛系陪伴中 🐾";
}

/**
 * 将今日纯本地敲键与 AI Token 数据换算为直观可感的劳动成果与趣味标尺，
 * 供桌面卡片、战报海报与一键分享文案复用，确保展示一致、可信、有成就感。
 */
export function computeVibeAchievements({
  keys = 0,
  peakKpm = 0,
  pets = 0,
  strikes = 0,
  aiTurns = 0,
  totalTokens = 0,
  inputTokens = 0,
  outputTokens = 0,
  cacheTokens = 0,
  perspectiveIndex = 0,
} = {}) {
  const safeKeys = Math.max(0, Number(keys) || 0);
  const safePeak = Math.max(0, Number(peakKpm) || 0);
  const safePets = Math.max(0, Number(pets) || 0);
  const safeStrikes = Math.max(0, Number(strikes) || 0);
  const safeTurns = Math.max(0, Number(aiTurns) || 0);
  const safeTotal = Math.max(0, Number(totalTokens) || 0);
  const safeOut = Math.max(0, Number(outputTokens) || 0);
  const safeCache = Math.max(0, Number(cacheTokens) || 0);
  const safeInput =
    Number(inputTokens) > 0
      ? Math.max(0, Number(inputTokens))
      : Math.max(0, safeTotal - safeOut - safeCache);

  const badge = computeBadge({
    keys: safeKeys,
    peakKpm: safePeak,
    strikes: safeStrikes,
    aiTotal: safeTurns,
    totalTokens: safeTotal,
  });

  // 1) 代码/文档产出估算：AI 输出约 18 tok/行 + 手敲约 38 键/行
  const aiLines = Math.round(safeOut / 18);
  const handLines = Math.round(safeKeys / 38);
  const totalLines = aiLines + handLines;

  // 2) 估省纯手写耗时：每 12,000 output tokens ≈ 1 小时从零编写/排查
  const savedHours = safeOut > 0 ? safeOut / 12_000 : 0;
  const savedWorkdays = savedHours >= 4 ? Number((savedHours / 8).toFixed(1)) : 0;
  const focusMinutes = safeKeys > 0 ? Math.max(1, Math.round(safeKeys / 95)) : 0;

  // 3) 多阶梯文化与工程吞吐标尺（随体量自动升级，不单一重复）
  const books = safeTotal >= 500_000 ? Number((safeTotal / 500_000).toFixed(1)) : 0;
  const harryPotterSets = safeTotal >= 1_500_000 ? Number((safeTotal / 1_500_000).toFixed(1)) : 0;
  const zizhiSets = safeTotal >= 2_500_000 ? Number((safeTotal / 2_500_000).toFixed(1)) : 0;
  const britannicaSets = safeTotal >= 30_000_000 ? Number((safeTotal / 30_000_000).toFixed(1)) : 0;
  const littlePrinceBooks = safeTotal >= 80_000 && safeTotal < 500_000 ? Number((safeTotal / 25_000).toFixed(1)) : 0;
  const articles = safeTotal >= 8_000 && safeTotal < 80_000 ? Math.max(1, Math.round(safeTotal / 8_000)) : 0;
  const linuxKernels = safeTotal >= 5_000_000 ? Number((safeTotal / 5_000_000).toFixed(1)) : 0;
  const miniApps = totalLines >= 600 ? Number((totalLines / 1_200).toFixed(1)) : 0;

  // 4) 等效前沿模型 API 算力价值（$3/M 输入 · $0.30/M 缓存读 · $15/M 输出）
  const apiUsd = (safeInput * 3 + safeCache * 0.3 + safeOut * 15) / 1_000_000;
  const apiCny = Math.round(apiUsd * 7.2);
  const coffees = apiCny >= 12 ? Math.max(1, Math.round(apiCny / 15)) : 0;
  const cacheSavedUsd = (safeCache * 2.7) / 1_000_000;
  const cacheHitPct = safeTotal > 0 ? Math.min(99, Math.round((safeCache / safeTotal) * 100)) : 0;

  // 5) 人机杠杆（每敲 1 键平均撬动 AI 输出字符数，1 output tok ≈ 3 字符）
  const leverage = safeOut > 0 && safeKeys > 0 ? Math.max(1, Math.round((safeOut * 3) / safeKeys)) : 0;

  const hasAi = safeTotal > 0;
  const hasWork = hasAi || safeKeys > 0;

  let perspectives = [];
  let cards = [];
  let compactLine = "今日启程 · 敲键或 AI 对话实时换算成果";
  let stagePlaque = "🐾 桌宠已就位 · 100% 纯本地统计";

  if (hasAi) {
    // 视角 1：按今日吞吐体量自动匹配最契合的文化/阅读标尺
    if (britannicaSets >= 1.5) {
      perspectives.push({
        id: "scale",
        tag: "巨量吞吐",
        prefix: "吞吐相当于 ",
        emphasis: `${britannicaSets} 套《大英百科全书》`,
        suffix: "",
        compact: `≈ ${britannicaSets} 套百科全书`,
      });
    } else if (zizhiSets >= 6) {
      perspectives.push({
        id: "scale",
        tag: "史诗吞吐",
        prefix: "吞吐相当于 ",
        emphasis: `${zizhiSets} 部《资治通鉴》`,
        suffix: "",
        compact: `≈ ${zizhiSets} 部《资治通鉴》`,
      });
    } else if (harryPotterSets >= 2) {
      perspectives.push({
        id: "scale",
        tag: "知识吞吐",
        prefix: "吞吐相当于 ",
        emphasis: `${harryPotterSets} 套《哈利·波特》全集`,
        suffix: "",
        compact: `≈ ${harryPotterSets} 套哈利波特`,
      });
    } else if (books > 0) {
      perspectives.push({
        id: "scale",
        tag: "知识吞吐",
        prefix: "吞吐相当于 ",
        emphasis: `${books} 本《三体》全书`,
        suffix: "",
        compact: `≈ ${books} 本《三体》`,
      });
    } else if (littlePrinceBooks > 0) {
      perspectives.push({
        id: "scale",
        tag: "阅读换算",
        prefix: "AI 吞吐相当于精读 ",
        emphasis: `${littlePrinceBooks} 本《小王子》`,
        suffix: "",
        compact: `≈ ${littlePrinceBooks} 本《小王子》`,
      });
    } else if (articles > 0) {
      perspectives.push({
        id: "scale",
        tag: "阅读换算",
        prefix: "今日 AI 吞吐相当于精读 ",
        emphasis: `${articles} 篇万字长文`,
        suffix: "",
        compact: `≈ ${articles} 篇万字长文`,
      });
    } else {
      perspectives.push({
        id: "scale",
        tag: "代码产出",
        prefix: "今日人机协同输出约 ",
        emphasis: `${formatCompactCount(Math.max(1, totalLines))} 行代码`,
        suffix: "",
        compact: `≈ ${formatCompactCount(Math.max(1, totalLines))} 行产出`,
      });
    }

    // 视角 2：硬核工程师工程规模换算
    if (linuxKernels >= 1) {
      perspectives.push({
        id: "eng",
        tag: "工程量级",
        prefix: "上下文吞吐相当于 ",
        emphasis: `${linuxKernels} 个早期 Linux 内核`,
        suffix: "",
        compact: `≈ ${linuxKernels} 个 Linux 内核`,
      });
    } else if (miniApps >= 0.5) {
      perspectives.push({
        id: "eng",
        tag: "工程量级",
        prefix: "今日产出相当于写完 ",
        emphasis: `${miniApps} 个独立小项目`,
        suffix: "",
        compact: `≈ ${miniApps} 个独立小项目`,
      });
    }

    // 视角 3：省下的纯手写工作日 / 时间自由
    if (savedWorkdays >= 0.8) {
      perspectives.push({
        id: "time",
        tag: "省时自由",
        prefix: "AI 帮你省下纯手写 ",
        emphasis: `约 ${savedWorkdays} 个工作日`,
        suffix: "",
        compact: `省手写 ≈ ${savedWorkdays} 工作日`,
      });
    } else if (savedHours > 0) {
      perspectives.push({
        id: "time",
        tag: "省时自由",
        prefix: "AI 帮你省下纯手写 ",
        emphasis: `约 ${formatDuration(savedHours)}`,
        suffix: "",
        compact: `省手写 ≈ ${formatDuration(savedHours)}`,
      });
    }

    // 视角 4：算力回本 / 咖啡换算
    if (coffees >= 1) {
      perspectives.push({
        id: "roi",
        tag: "算力回本",
        prefix: `今日算力约 ¥${apiCny} · 相当于 `,
        emphasis: `${coffees} 杯日常咖啡`,
        suffix: "",
        compact: `算力 ≈ ${coffees} 杯咖啡`,
      });
    } else if (cacheSavedUsd >= 0.5) {
      perspectives.push({
        id: "roi",
        tag: "缓存省流",
        prefix: `缓存命中 ${cacheHitPct}% · 帮你省下 `,
        emphasis: `约 ${formatUsd(cacheSavedUsd)} 算力`,
        suffix: "",
        compact: `缓存省 ${formatUsd(cacheSavedUsd)}`,
      });
    }

    // 视角 5：人机杠杆倍数
    if (leverage >= 5) {
      perspectives.push({
        id: "leverage",
        tag: "人机杠杆",
        prefix: "每敲 1 键平均撬动 ",
        emphasis: `${leverage.toLocaleString()} 字 AI 输出`,
        suffix: "",
        compact: `1 键撬动 ${leverage.toLocaleString()} 字`,
      });
    }

    // 视角 6：经典《三体》梗保留在轮换池中（当主标尺升级为更大量级时仍可一键切换）
    if (books >= 1 && !perspectives.some((p) => p.emphasis.includes("《三体》"))) {
      perspectives.push({
        id: "threebody",
        tag: "经典标尺",
        prefix: "吞吐相当于 ",
        emphasis: `${books} 本《三体》全书`,
        suffix: "",
        compact: `≈ ${books} 本《三体》`,
      });
    }

    const linesVal = totalLines > 0 ? `≈ ${formatCompactCount(totalLines)} 行` : `≈ ${formatTokens(safeOut)}`;
    const timeVal = savedHours > 0 ? `≈ ${formatDuration(savedHours)}` : `${focusMinutes}m`;
    const timeSub = savedWorkdays >= 0.8 ? `相当于 ${savedWorkdays} 工作日` : "估省纯手写时间";
    const valueVal = `≈ ${formatUsd(apiUsd)}`;
    const valueSub =
      coffees >= 1
        ? `≈ ¥${apiCny} · ${coffees} 杯咖啡`
        : cacheSavedUsd >= 1
          ? `缓存省流 ${formatUsd(cacheSavedUsd)}`
          : `缓存复用 ${cacheHitPct}%`;

    cards = [
      {
        icon: "code",
        label: "代码/文档产出",
        shortLabel: "代码产出",
        value: linesVal,
        sub: miniApps >= 1 ? `约 ${miniApps} 个独立小工具` : safeKeys > 0 ? "AI 协同 + 亲手输出" : "纯 AI 协同生成",
        tone: "sky",
      },
      {
        icon: "clock",
        label: "估省手写耗时",
        shortLabel: "估省手写",
        value: timeVal,
        sub: timeSub,
        tone: "amber",
      },
      {
        icon: "bolt",
        label: "等效算力价值",
        shortLabel: "等效算力",
        value: valueVal,
        sub: valueSub,
        tone: "emerald",
      },
    ];

    stagePlaque =
      leverage >= 5
        ? `⚡ 人机杠杆 ×${leverage.toLocaleString()} · 1 键撬动 ${leverage.toLocaleString()} 字输出`
        : cacheHitPct >= 40
          ? `💎 缓存命中 ${cacheHitPct}% · 省流约 ${formatUsd(cacheSavedUsd)}`
          : `✨ 共 ${safeTurns} 轮协同 · 摸头 ${safePets} 次`;
  } else if (safeKeys > 0) {
    const pages = Math.max(0.1, safeKeys / 600).toFixed(1);
    const shortStories = Number((safeKeys / 2500).toFixed(1));
    perspectives.push({
      id: "hand-pages",
      tag: "手打产出",
      prefix: "纯手打稳步推进 · 已输出约 ",
      emphasis: `${pages} 页代码`,
      suffix: "",
      compact: `手敲 ≈ ${pages} 页 · 专注 ${focusMinutes}m`,
    });
    if (safePeak >= 80) {
      perspectives.push({
        id: "hand-speed",
        tag: "手速爆发",
        prefix: "今日爆发巅峰手速 ",
        emphasis: `${safePeak} KPM`,
        suffix: " · 火力全开",
        compact: `巅峰 ${safePeak} KPM · ${safeKeys} 键`,
      });
    }
    if (shortStories >= 0.5) {
      perspectives.push({
        id: "hand-story",
        tag: "字数换算",
        prefix: "纯手敲字量相当于 ",
        emphasis: `${shortStories} 篇短篇小说`,
        suffix: "",
        compact: `≈ ${shortStories} 篇短篇小说`,
      });
    }
    cards = [
      {
        icon: "code",
        label: "纯手敲产出",
        shortLabel: "手敲产出",
        value: `≈ ${pages} 页`,
        sub: `约 ${formatCompactCount(Math.max(1, handLines))} 行输入`,
        tone: "sky",
      },
      {
        icon: "clock",
        label: "专注击键时长",
        shortLabel: "专注击键",
        value: `≈ ${focusMinutes}m`,
        sub: `峰值手速 ${safePeak} KPM`,
        tone: "amber",
      },
      {
        icon: "bolt",
        label: "桌宠互动陪伴",
        shortLabel: "桌宠互动",
        value: `摸头 ${safePets}`,
        sub: safeStrikes > 0 ? `敲罢工 ${safeStrikes} 次` : "情绪稳定 · 0 罢工",
        tone: "emerald",
      },
    ];
    stagePlaque = `⌨️ 纯手敲 ${safeKeys.toLocaleString()} 键 · 巅峰 ${safePeak} KPM`;
  } else {
    perspectives.push({
      id: "idle",
      tag: "今日收获",
      prefix: "刚开机进入状态 · ",
      emphasis: "开始写码即可实时换算成果",
      suffix: "",
      compact: "敲键或对话实时换算成果",
    });
    cards = [
      { icon: "code", label: "代码/文档产出", shortLabel: "代码产出", value: "待触发", sub: "实时统计产出", tone: "sky" },
      { icon: "clock", label: "估省手写耗时", shortLabel: "估省手写", value: "待触发", sub: "自动换算省时", tone: "amber" },
      { icon: "bolt", label: "等效算力价值", shortLabel: "等效算力", value: "待触发", sub: "纯本地零上传", tone: "emerald" },
    ];
    stagePlaque = "🐾 桌宠已就位 · 100% 纯本地隐私统计";
  }

  const normalizedIdx =
    perspectives.length > 0
      ? ((Math.floor(Number(perspectiveIndex) || 0) % perspectives.length) + perspectives.length) % perspectives.length
      : 0;
  const active = perspectives[normalizedIdx] || perspectives[0];
  compactLine =
    active?.compact ||
    (hasAi
      ? `≈ ${formatCompactCount(Math.max(1, totalLines))} 行 · 省 ${formatDuration(savedHours)}`
      : compactLine);

  return {
    badge,
    hasAi,
    hasWork,
    totalLines,
    savedHours,
    savedWorkdays,
    books,
    articles,
    apiUsd,
    apiCny,
    coffees,
    cacheSavedUsd,
    cacheHitPct,
    leverage,
    perspectives,
    activeIndex: normalizedIdx,
    primary: active,
    headlineFull: `${active.prefix}${active.emphasis}${active.suffix}`,
    cards,
    compactLine,
    stagePlaque,
  };
}

export function buildShareCaption({ stats = {}, aiUsage = null, perspectiveIndex = 0 } = {}) {
  const totalTokens = Number(aiUsage?.total_tokens) || 0;
  const inputTokens = Number(aiUsage?.input_tokens) || 0;
  const outputTokens = Number(aiUsage?.output_tokens) || 0;
  const cacheTokens = Number(aiUsage?.cache_tokens) || 0;
  const aiTurns = Math.max(Number(aiUsage?.total_turns) || 0, Number(stats?.aiTotal) || 0);
  const keys = Number(stats?.keys) || 0;
  const peakKpm = Number(stats?.peakKpm) || 0;

  const ach = computeVibeAchievements({
    keys,
    peakKpm,
    pets: stats?.pets || 0,
    strikes: stats?.strikes || 0,
    aiTurns,
    totalTokens,
    inputTokens,
    outputTokens,
    cacheTokens,
    perspectiveIndex,
  });

  if (ach.hasAi) {
    const parts = [
      `约 ${formatCompactCount(Math.max(1, ach.totalLines))} 行产出`,
      ach.savedHours > 0 ? `估省手写 ${formatDuration(ach.savedHours)}` : "",
      ach.apiUsd >= 0.05 ? `等效算力 ${formatUsd(ach.apiUsd)}` : "",
    ].filter(Boolean);
    return (
      `今日 Vibe Coding 战报 🐾【${ach.badge}】\n` +
      `手敲 ${keys.toLocaleString()} 键撬动 ${formatTokens(totalTokens)} Token（${ach.headlineFull}），换来 ${parts.join(" · ")}！\n` +
      `开源 3D 桌面键鼠宠 VibePaw：https://arongjun.github.io/VibePaw/`
    );
  }
  if (keys > 0) {
    return (
      `今日桌面编码战报 🐾【${ach.badge}】\n` +
      `亲手敲击 ${keys.toLocaleString()} 键（峰值 ${peakKpm} KPM），${ach.headlineFull}！\n` +
      `开源 3D 桌面键鼠宠 VibePaw：https://arongjun.github.io/VibePaw/`
    );
  }
  return (
    `今天由 3D 桌面键鼠宠陪我一起 Vibe Coding 🐾\n` +
    `纯本地统计敲键手速与 AI 算力战报：https://arongjun.github.io/VibePaw/`
  );
}

/**
 * 纯本地统计追踪器：仅统计每日敲键次数/峰值速度/摸头/AI 轮次，绝不记录任何按键内容。
 */
export function createStatsTracker() {
  let day = todayKey();
  let data = emptyDay(day);
  const rolling60s = [];
  const lastAiDoneAt = new Map();
  let saveTimer = 0;

  function load(targetDay) {
    day = targetDay;
    try {
      const raw = localStorage.getItem(STATS_PREFIX + day);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          data = {
            ...emptyDay(day),
            ...parsed,
            date: day,
            aiRounds: parsed.aiRounds && typeof parsed.aiRounds === "object" ? { ...parsed.aiRounds } : {},
          };
          return;
        }
      }
    } catch {}
    data = emptyDay(day);
    pruneOldStats(day);
  }

  function flush() {
    saveTimer = 0;
    try {
      localStorage.setItem(STATS_PREFIX + day, JSON.stringify(data));
    } catch {}
  }

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(flush, 900);
  }

  function ensureToday() {
    const nowDay = todayKey();
    if (nowDay !== day) {
      flush();
      rolling60s.length = 0;
      load(nowDay);
    }
  }

  function trimRolling(nowMs) {
    const cutoff = nowMs - 60_000;
    while (rolling60s.length && rolling60s[0] < cutoff) rolling60s.shift();
  }

  load(day);

  return {
    recordKey() {
      ensureToday();
      const now = Date.now();
      rolling60s.push(now);
      trimRolling(now);
      data.keys += 1;
      if (rolling60s.length > data.peakKpm) data.peakKpm = rolling60s.length;
      data.lastAt = now;
      scheduleSave();
    },

    recordPet() {
      ensureToday();
      data.pets += 1;
      data.lastAt = Date.now();
      scheduleSave();
    },

    recordStrike() {
      ensureToday();
      data.strikes += 1;
      data.lastAt = Date.now();
      scheduleSave();
    },

    recordAiDone(toolName = "AI") {
      ensureToday();
      const key = String(toolName || "AI").trim() || "AI";
      const now = Date.now();
      const prev = lastAiDoneAt.get(key) || 0;
      if (now - prev < 25_000) return;
      lastAiDoneAt.set(key, now);
      data.aiRounds[key] = (data.aiRounds[key] || 0) + 1;
      data.lastAt = now;
      flush();
    },

    getSnapshot() {
      ensureToday();
      const now = Date.now();
      trimRolling(now);
      const entries = Object.entries(data.aiRounds || {}).sort((a, b) => b[1] - a[1]);
      const aiTotal = entries.reduce((sum, [, n]) => sum + n, 0);
      const topAi = entries[0]?.[0] || "待触发";
      const snap = {
        date: data.date,
        keys: data.keys || 0,
        liveKpm: rolling60s.length,
        peakKpm: data.peakKpm || 0,
        pets: data.pets || 0,
        strikes: data.strikes || 0,
        aiTotal,
        topAi,
        aiRounds: { ...data.aiRounds },
      };
      snap.badge = computeBadge(snap);
      return snap;
    },

    flush,
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function hexToRgba(hex, alpha) {
  const m = String(hex || "").trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return `rgba(56, 189, 248, ${alpha})`;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 扫描桌宠画布的非透明像素包围盒，自动裁去四周空白并居中放大，
 * 彻底避免 560×520 原画布左偏、过小或悬浮在空白区的问题。
 */
function extractTightPetSnapshot(petCanvas) {
  if (!petCanvas || !petCanvas.width || !petCanvas.height) return null;
  const w = petCanvas.width;
  const h = petCanvas.height;
  const buf = document.createElement("canvas");
  buf.width = w;
  buf.height = h;
  const bctx = buf.getContext("2d", { willReadFrequently: true });
  if (!bctx) return { canvas: petCanvas, sx: 0, sy: 0, sw: w, sh: h };
  try {
    bctx.drawImage(petCanvas, 0, 0, w, h);
    const { data } = bctx.getImageData(0, 0, w, h);
    const step = Math.max(1, Math.floor(Math.min(w, h) / 280));
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y += step) {
      const row = y * w * 4;
      for (let x = 0; x < w; x += step) {
        if (data[row + x * 4 + 3] > 18) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX > minX + 8 && maxY > minY + 8) {
      const bw = maxX - minX + step;
      const bh = maxY - minY + step;
      const padX = Math.round(bw * 0.035);
      const padY = Math.round(bh * 0.035);
      const sx = Math.max(0, minX - padX);
      const sy = Math.max(0, minY - padY);
      const sw = Math.min(w - sx, bw + padX * 2);
      const sh = Math.min(h - sy, bh + padY * 2);
      return { canvas: buf, sx, sy, sw, sh };
    }
  } catch {}
  return { canvas: petCanvas, sx: 0, sy: 0, sw: w, sh: h };
}

function drawFourPointSparkle(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.14, -r * 0.14, r, 0);
  ctx.quadraticCurveTo(r * 0.14, r * 0.14, 0, r);
  ctx.quadraticCurveTo(-r * 0.14, r * 0.14, -r, 0);
  ctx.quadraticCurveTo(-r * 0.14, -r * 0.14, 0, -r);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

const SKIN_CARD_THEME = {
  dimo: { a: "#0d1b3d", b: "#182d5e", glow: "#38bdf8", accent: "#fbbf24", sub: "迪莫 · Starlight Dimo" },
  doll: { a: "#111f3c", b: "#213c69", glow: "#60a5fa", accent: "#fb7185", sub: "帽兜娃娃 · Hoodie Doll" },
  usagi: { a: "#3a2216", b: "#5d3926", glow: "#fed564", accent: "#fbcac4", sub: "乌萨奇 · YAHA! Usagi" },
  hellokitty: { a: "#4a1224", b: "#781d38", glow: "#ff88aa", accent: "#ffd426", sub: "Hello Kitty · Sanrio Classic" },
  rilakkuma: { a: "#3a2210", b: "#623916", glow: "#ffd829", accent: "#f5a623", sub: "轻松熊 · Honey Cafe Rilakkuma" },
  snow: { a: "#0e1d38", b: "#1b3661", glow: "#7dd3fc", accent: "#fb923c", sub: "雪怪 · Frosty Snow" },
  cat: { a: "#121521", b: "#222636", glow: "#fbbf24", accent: "#f59e0b", sub: "小黑 · Classic Kuro" },
};

const TOOL_COLORS = {
  antigravity: "#38bdf8",
  claude: "#fb923c",
  codex: "#34d399",
};

/**
 * 在离屏 Canvas 上绘制 960x600「今日 Vibe Coding 战报」高清分享 PNG（支持深色极光 / 浅色霜白双风格）。
 */
export function renderVibeCardDataUrl({
  stats,
  aiUsage = null,
  skin,
  petCanvas,
  themeName = "",
  appVersion = "1.5.0",
  posterTheme = "dark",
  perspectiveIndex = 0,
} = {}) {
  const W = 960;
  const H = 600;
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const c = out.getContext("2d");

  const isLight = String(posterTheme || "").toLowerCase() === "light";
  const skinId = skin?.id || "dimo";
  const pal = SKIN_CARD_THEME[skinId] || SKIN_CARD_THEME.dimo;

  const totalTokens = Number(aiUsage?.total_tokens) || 0;
  const inputTokens = Number(aiUsage?.input_tokens) || 0;
  const outputTokens = Number(aiUsage?.output_tokens) || 0;
  const cacheTokens = Number(aiUsage?.cache_tokens) || 0;
  const aiTurns = Math.max(Number(aiUsage?.total_turns) || 0, stats?.aiTotal || 0);
  const tools = Array.isArray(aiUsage?.tools) ? aiUsage.tools : [];
  const topToolName = tools[0]?.name || stats?.topAi || "待触发";
  const keys = stats?.keys || 0;

  const ach = computeVibeAchievements({
    keys,
    peakKpm: stats?.peakKpm || 0,
    pets: stats?.pets || 0,
    strikes: stats?.strikes || 0,
    aiTurns,
    totalTokens,
    inputTokens,
    outputTokens,
    cacheTokens,
    perspectiveIndex,
  });

  const T = isLight
    ? {
        bg0: "#f0f6ff",
        bg1: "#e8f1fc",
        bg2: "#f5eefb",
        glow1: "rgba(56, 189, 248, 0.24)",
        glow2: "rgba(251, 191, 36, 0.22)",
        dotGrid: "rgba(15, 23, 42, 0.045)",
        shellFill: "rgba(255, 255, 255, 0.72)",
        shellStroke: "rgba(255, 255, 255, 0.96)",
        stageTop: "rgba(255, 255, 255, 0.94)",
        stageBot: "rgba(232, 241, 254, 0.86)",
        stageStroke: "rgba(15, 23, 42, 0.09)",
        pedGlow: hexToRgba(pal.glow, 0.28),
        pillBg: "rgba(15, 23, 42, 0.06)",
        pillText: "#334155",
        plaqueBg: "rgba(2, 132, 199, 0.11)",
        plaqueStroke: "rgba(2, 132, 199, 0.25)",
        plaqueText: "#0369a1",
        nameBg: "rgba(255, 255, 255, 0.88)",
        nameStroke: "rgba(15, 23, 42, 0.09)",
        kicker: "#0284c7",
        text1: "#0f172a",
        text2: "#334155",
        text3: "#64748b",
        badgeBg: "rgba(245, 158, 11, 0.16)",
        badgeStroke: "rgba(217, 119, 6, 0.34)",
        badgeText: "#b45309",
        heroGradA: "rgba(255, 255, 255, 0.96)",
        heroGradB: "rgba(235, 245, 255, 0.92)",
        heroStroke: "rgba(2, 132, 199, 0.20)",
        heroDiv: "rgba(15, 23, 42, 0.10)",
        tokLabel: "#0369a1",
        keyLabel: "#b45309",
        payoffBgA: "rgba(255, 251, 235, 0.96)",
        payoffBgB: "rgba(239, 246, 255, 0.94)",
        payoffStroke: "rgba(217, 119, 6, 0.28)",
        payoffTagBg: "rgba(245, 158, 11, 0.18)",
        payoffTagText: "#b45309",
        payoffEmph: "#0369a1",
        payoffColBg: "rgba(255, 255, 255, 0.84)",
        payoffColStroke: "rgba(15, 23, 42, 0.08)",
        cardBg: "rgba(255, 255, 255, 0.84)",
        cardStroke: "rgba(15, 23, 42, 0.09)",
        trackBg: "rgba(15, 23, 42, 0.09)",
        toneSky: "#0284c7",
        toneAmber: "#d97706",
        toneEmerald: "#059669",
        ctaBg: "rgba(2, 132, 199, 0.12)",
        ctaStroke: "rgba(2, 132, 199, 0.28)",
        ctaText: "#0369a1",
      }
    : {
        bg0: "#070c1a",
        bg1: pal.a,
        bg2: pal.b,
        glow1: `${pal.glow}4d`,
        glow2: `${pal.accent}36`,
        dotGrid: "rgba(255, 255, 255, 0.04)",
        shellFill: "rgba(10, 16, 32, 0.56)",
        shellStroke: "rgba(255, 255, 255, 0.16)",
        stageTop: hexToRgba(pal.a, 0.72),
        stageBot: "rgba(8, 12, 24, 0.86)",
        stageStroke: "rgba(255, 255, 255, 0.15)",
        pedGlow: hexToRgba(pal.glow, 0.34),
        pillBg: "rgba(255, 255, 255, 0.08)",
        pillText: "#cbd5e1",
        plaqueBg: "rgba(56, 189, 248, 0.15)",
        plaqueStroke: "rgba(125, 211, 252, 0.30)",
        plaqueText: "#e0f2fe",
        nameBg: "rgba(11, 17, 34, 0.84)",
        nameStroke: "rgba(255, 255, 255, 0.14)",
        kicker: "#7dd3fc",
        text1: "#ffffff",
        text2: "#e2e8f0",
        text3: "#94a3b8",
        badgeBg: `${pal.accent}2e`,
        badgeStroke: `${pal.accent}8c`,
        badgeText: "#fde68a",
        heroGradA: "rgba(56, 189, 248, 0.18)",
        heroGradB: "rgba(99, 102, 241, 0.16)",
        heroStroke: "rgba(125, 211, 252, 0.32)",
        heroDiv: "rgba(255, 255, 255, 0.14)",
        tokLabel: "#bae6fd",
        keyLabel: "#fde68a",
        payoffBgA: "rgba(245, 158, 11, 0.16)",
        payoffBgB: "rgba(56, 189, 248, 0.13)",
        payoffStroke: "rgba(251, 191, 36, 0.36)",
        payoffTagBg: "rgba(245, 158, 11, 0.24)",
        payoffTagText: "#fde68a",
        payoffEmph: "#7dd3fc",
        payoffColBg: "rgba(9, 14, 28, 0.56)",
        payoffColStroke: "rgba(255, 255, 255, 0.11)",
        cardBg: "rgba(15, 23, 42, 0.58)",
        cardStroke: "rgba(255, 255, 255, 0.11)",
        trackBg: "rgba(255, 255, 255, 0.09)",
        toneSky: "#38bdf8",
        toneAmber: "#fbbf24",
        toneEmerald: "#34d399",
        ctaBg: "rgba(56, 189, 248, 0.16)",
        ctaStroke: "rgba(125, 211, 252, 0.34)",
        ctaText: "#bae6fd",
      };

  // 背景氛围渐变
  const bgGrad = c.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, T.bg0);
  bgGrad.addColorStop(0.52, T.bg1);
  bgGrad.addColorStop(1, T.bg2);
  c.fillStyle = bgGrad;
  c.fillRect(0, 0, W, H);

  const glow1 = c.createRadialGradient(205, 290, 20, 205, 290, 330);
  glow1.addColorStop(0, T.glow1);
  glow1.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = glow1;
  c.fillRect(0, 0, W, H);

  const glow2 = c.createRadialGradient(820, 110, 14, 820, 110, 320);
  glow2.addColorStop(0, T.glow2);
  glow2.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = glow2;
  c.fillRect(0, 0, W, H);

  c.fillStyle = T.dotGrid;
  for (let gx = 24; gx < W; gx += 26) {
    for (let gy = 24; gy < H; gy += 26) {
      c.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  // 外层玻璃画框
  drawRoundedRect(c, 20, 20, W - 40, H - 40, 28);
  c.fillStyle = T.shellFill;
  c.fill();
  c.lineWidth = 1.2;
  c.strokeStyle = T.shellStroke;
  c.stroke();

  // ========== 左侧：3D 桌宠收藏展示台 ==========
  const px = 38;
  const py = 38;
  const pw = 340;
  const ph = 524;
  drawRoundedRect(c, px, py, pw, ph, 22);
  const stageBg = c.createLinearGradient(px, py, px, py + ph);
  stageBg.addColorStop(0, T.stageTop);
  stageBg.addColorStop(1, T.stageBot);
  c.fillStyle = stageBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.stageStroke;
  c.stroke();

  // 舞台顶部角标
  c.textBaseline = "middle";
  drawRoundedRect(c, px + 16, py + 16, 146, 26, 13);
  c.fillStyle = T.pillBg;
  c.fill();
  c.textAlign = "left";
  c.font = "700 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.pillText;
  c.fillText("🐾 VibePaw 3D 键鼠宠", px + 26, py + 29);

  c.textAlign = "right";
  c.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
  c.fillStyle = T.text3;
  c.fillText(stats?.date || todayKey(), px + pw - 18, py + 29);

  // 精致手办陈列橱窗（内嵌柔光景深 + 圆弧光环 + 桌面落影 + 自动紧裁居中放大）
  const ax = px + 16;
  const ay = py + 52;
  const aw = pw - 32;
  const ah = ph - 166;
  const acx = ax + aw * 0.5;

  const snapPet = extractTightPetSnapshot(petCanvas);
  let petRect = null;
  if (snapPet && snapPet.sw > 0 && snapPet.sh > 0) {
    const maxPetW = aw - 20;
    const maxPetH = ah - 40;
    const scale = Math.min(maxPetW / snapPet.sw, maxPetH / snapPet.sh);
    const dw = snapPet.sw * scale;
    const dh = snapPet.sh * scale;
    const dx = acx - dw * 0.5;
    // 视觉重心偏稳（居中略沉），底部为桌面台面留出自然纵深
    const dy = Math.max(ay + 18, Math.min(ay + ah - 36 - dh, ay + (ah - 24 - dh) * 0.54));
    petRect = { dx, dy, dw, dh };
  }
  // 桌面地平线精准贴合键盘后沿，让键鼠与角色真正「坐」在陈列台上，不悬空
  const deskY = petRect
    ? Math.max(ay + ah - 110, Math.min(ay + ah - 44, Math.round(petRect.dy + petRect.dh - 26)))
    : ay + ah - 58;

  c.save();
  drawRoundedRect(c, ax, ay, aw, ah, 18);
  c.clip();

  // 橱窗内部柔光渐变壁纸（告别发灰底色）
  const alcoveBg = c.createLinearGradient(ax, ay, ax, ay + ah);
  if (isLight) {
    alcoveBg.addColorStop(0, "#ffffff");
    alcoveBg.addColorStop(0.55, hexToRgba(pal.glow, 0.10));
    alcoveBg.addColorStop(1, hexToRgba(pal.accent, 0.14));
  } else {
    alcoveBg.addColorStop(0, hexToRgba(pal.b, 0.62));
    alcoveBg.addColorStop(0.54, hexToRgba(pal.a, 0.90));
    alcoveBg.addColorStop(1, "#090e1c");
  }
  c.fillStyle = alcoveBg;
  c.fillRect(ax, ay, aw, ah);

  // 主视觉聚光氛围光晕（正对角色中心，柔和立体）
  const haloCy = petRect ? petRect.dy + petRect.dh * 0.42 : ay + ah * 0.43;
  const spotGrad = c.createRadialGradient(acx, haloCy, 12, acx, haloCy, 178);
  spotGrad.addColorStop(0, hexToRgba(pal.glow, isLight ? 0.24 : 0.34));
  spotGrad.addColorStop(0.55, hexToRgba(pal.accent, isLight ? 0.10 : 0.14));
  spotGrad.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = spotGrad;
  c.fillRect(ax, ay, aw, ah);

  // 精致盲盒光环纹饰（克制低透明）
  c.lineWidth = 1;
  c.strokeStyle = isLight ? hexToRgba(pal.accent, 0.18) : hexToRgba(pal.glow, 0.16);
  c.beginPath();
  c.arc(acx, haloCy, 94, 0, Math.PI * 2);
  c.stroke();
  c.strokeStyle = isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.07)";
  c.beginPath();
  c.arc(acx, haloCy, 128, 0, Math.PI * 2);
  c.stroke();

  // 轻盈四角星芒点缀
  const spColor = isLight ? hexToRgba(pal.accent, 0.55) : hexToRgba(pal.glow, 0.58);
  drawFourPointSparkle(c, ax + 34, ay + 40, 6.2, spColor);
  drawFourPointSparkle(c, ax + aw - 36, ay + 52, 5.0, isLight ? hexToRgba(pal.glow, 0.72) : "rgba(255,255,255,0.46)");
  drawFourPointSparkle(c, ax + aw - 52, ay + 26, 3.2, spColor);

  // 底部同色系磨砂桌面陈列台 + 高光棱线（色温与背景统一，不泛灰）
  const shelfGrad = c.createLinearGradient(ax, deskY, ax, ay + ah);
  if (isLight) {
    shelfGrad.addColorStop(0, "rgba(255, 255, 255, 0.90)");
    shelfGrad.addColorStop(1, hexToRgba(pal.accent, 0.12));
  } else {
    shelfGrad.addColorStop(0, hexToRgba(pal.b, 0.44));
    shelfGrad.addColorStop(0.45, hexToRgba(pal.a, 0.76));
    shelfGrad.addColorStop(1, "rgba(7, 10, 20, 0.88)");
  }
  c.fillStyle = shelfGrad;
  c.fillRect(ax, deskY, aw, ay + ah - deskY);

  const edgeGrad = c.createLinearGradient(ax + 12, deskY, ax + aw - 12, deskY);
  edgeGrad.addColorStop(0, "rgba(255,255,255,0)");
  edgeGrad.addColorStop(0.5, isLight ? hexToRgba(pal.accent, 0.45) : hexToRgba(pal.glow, 0.50));
  edgeGrad.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = edgeGrad;
  c.fillRect(ax + 12, deskY, aw - 24, 1.5);

  if (snapPet && petRect) {
    const { dx, dy, dw, dh } = petRect;
    // 真实椭圆接触落影（紧贴键盘底部投影在桌面陈列台上）
    const shadowW = Math.min(aw * 0.86, Math.max(136, dw * 0.86));
    const shadowCy = Math.min(ay + ah - 14, dy + dh - 4);
    c.save();
    c.translate(acx, shadowCy);
    c.scale(1, 0.2);
    const shGrad = c.createRadialGradient(0, 0, 8, 0, 0, shadowW * 0.5);
    shGrad.addColorStop(0, isLight ? "rgba(15, 23, 42, 0.24)" : "rgba(0, 0, 0, 0.66)");
    shGrad.addColorStop(0.62, isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(0, 0, 0, 0.22)");
    shGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    c.fillStyle = shGrad;
    c.beginPath();
    c.arc(0, 0, shadowW * 0.5, 0, Math.PI * 2);
    c.fill();
    c.restore();

    try {
      c.save();
      c.shadowColor = isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(0, 0, 0, 0.44)";
      c.shadowBlur = 16;
      c.shadowOffsetY = 6;
      c.drawImage(
        snapPet.canvas,
        snapPet.sx,
        snapPet.sy,
        snapPet.sw,
        snapPet.sh,
        dx,
        dy,
        dw,
        dh,
      );
      c.restore();
    } catch {}
  }
  c.restore();

  // 橱窗细腻外描边
  drawRoundedRect(c, ax, ay, aw, ah, 18);
  c.lineWidth = 1;
  c.strokeStyle = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.13)";
  c.stroke();

  // 左侧底部：人机杠杆/互动高光条 + 角色铭牌
  drawRoundedRect(c, px + 16, py + ph - 104, pw - 32, 34, 11);
  c.fillStyle = T.plaqueBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.plaqueStroke;
  c.stroke();
  c.textAlign = "center";
  c.font = "650 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.plaqueText;
  c.fillText(ach.stagePlaque, px + pw / 2, py + ph - 87, pw - 48);

  drawRoundedRect(c, px + 16, py + ph - 60, pw - 32, 42, 13);
  c.fillStyle = T.nameBg;
  c.fill();
  c.strokeStyle = T.nameStroke;
  c.stroke();
  c.textAlign = "left";
  c.font = "650 13px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text1;
  c.fillText(pal.sub, px + 28, py + ph - 39);
  if (themeName) {
    c.textAlign = "right";
    c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.kicker;
    c.fillText(`🎨 ${themeName}`, px + pw - 28, py + ph - 39);
  } else {
    c.textAlign = "right";
    c.font = "600 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.text3;
    c.fillText(`摸头 ${stats?.pets || 0} 次`, px + pw - 28, py + ph - 39);
  }

  // ========== 右侧：核心战绩 + 重点突出「今日劳动成果换算」 ==========
  const rx = 402;
  const ry = 42;
  const rw = 520;

  c.textAlign = "left";
  c.font = "700 11px -apple-system, BlinkMacSystemFont, sans-serif";
  c.fillStyle = T.kicker;
  c.fillText("VIBE CODING DAILY REPORT", rx, ry + 11);

  c.font = "800 25px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text1;
  c.fillText("今日桌面编码战报", rx, ry + 40);

  // 荣耀段位徽章
  c.font = "700 12.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const badgeW = Math.max(122, c.measureText(ach.badge).width + 28);
  drawRoundedRect(c, rx + rw - badgeW, ry + 12, badgeW, 32, 16);
  c.fillStyle = T.badgeBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.badgeStroke;
  c.stroke();
  c.fillStyle = T.badgeText;
  c.textAlign = "center";
  c.fillText(ach.badge, rx + rw - badgeW / 2, ry + 28);

  // 1) 双主指标卡：今日消耗 Token + 今日亲手敲键
  const heroY = ry + 66;
  const heroH = 122;
  drawRoundedRect(c, rx, heroY, rw, heroH, 18);
  const heroGrad = c.createLinearGradient(rx, heroY, rx + rw, heroY + heroH);
  heroGrad.addColorStop(0, T.heroGradA);
  heroGrad.addColorStop(1, T.heroGradB);
  c.fillStyle = heroGrad;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.heroStroke;
  c.stroke();

  c.textAlign = "left";
  c.font = "650 12px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.tokLabel;
  c.fillText("今日 AI 消耗 Token（纯本地实测）", rx + 20, heroY + 24);

  const tokGrad = c.createLinearGradient(rx + 20, heroY + 46, rx + 220, heroY + 86);
  tokGrad.addColorStop(0, isLight ? "#0284c7" : "#38bdf8");
  tokGrad.addColorStop(1, isLight ? "#6366f1" : "#818cf8");
  c.font = "850 42px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  c.fillStyle = totalTokens > 0 ? tokGrad : T.text3;
  c.fillText(totalTokens > 0 ? formatTokens(totalTokens) : "0", rx + 20, heroY + 67);

  c.font = "550 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text3;
  c.fillText(
    totalTokens > 0
      ? `输出 ${formatTokens(outputTokens)} · 缓存 ${formatTokens(cacheTokens)} (${ach.cacheHitPct}% 复用)`
      : "使用 Claude / Codex / Antigravity 自动统计",
    rx + 20,
    heroY + 102,
    246,
  );

  // 中间分割线
  c.strokeStyle = T.heroDiv;
  c.beginPath();
  c.moveTo(rx + 278, heroY + 20);
  c.lineTo(rx + 278, heroY + heroH - 20);
  c.stroke();

  c.font = "650 12px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.keyLabel;
  c.fillText("今日亲手敲击按键", rx + 298, heroY + 24);

  c.font = "850 40px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  c.fillStyle = T.text1;
  c.fillText(keys.toLocaleString(), rx + 298, heroY + 67, 200);

  c.font = "550 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text3;
  c.fillText(`巅峰 ${stats?.peakKpm || 0} KPM · ${aiTurns} 轮 AI 协同`, rx + 298, heroY + 102, 206);

  // 2) ★ 核心主角：今日辛勤劳动 · 成果换算卡片
  const payY = heroY + heroH + 14;
  const payH = 166;
  drawRoundedRect(c, rx, payY, rw, payH, 18);
  const payGrad = c.createLinearGradient(rx, payY, rx + rw, payY + payH);
  payGrad.addColorStop(0, T.payoffBgA);
  payGrad.addColorStop(1, T.payoffBgB);
  c.fillStyle = payGrad;
  c.fill();
  c.lineWidth = 1.2;
  c.strokeStyle = T.payoffStroke;
  c.stroke();

  // 左侧高光竖条
  drawRoundedRect(c, rx + 1, payY + 14, 4, payH - 28, 2);
  const stripeGrad = c.createLinearGradient(rx, payY + 14, rx, payY + payH - 14);
  stripeGrad.addColorStop(0, "#fbbf24");
  stripeGrad.addColorStop(1, "#38bdf8");
  c.fillStyle = stripeGrad;
  c.fill();

  // 顶行：动态标签徽标 + 吸睛主换算金句
  const payTagTxt = `🏆 ${ach.primary.tag || "今日劳动成果"}`;
  c.font = "700 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const payTagW = Math.max(92, c.measureText(payTagTxt).width + 20);
  drawRoundedRect(c, rx + 18, payY + 15, payTagW, 24, 8);
  c.fillStyle = T.payoffTagBg;
  c.fill();
  c.textAlign = "center";
  c.fillStyle = T.payoffTagText;
  c.fillText(payTagTxt, rx + 18 + payTagW / 2, payY + 27);

  // 分段高亮主标语（普通文字 + 加亮核心换算值）
  c.textAlign = "left";
  const hx = rx + 26 + payTagW;
  const hy = payY + 27;
  c.font = "650 15px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const pW = c.measureText(ach.primary.prefix).width;
  c.font = "800 16.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const eW = c.measureText(ach.primary.emphasis).width;
  c.font = "650 15px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const sW = ach.primary.suffix ? c.measureText(ach.primary.suffix).width : 0;
  const maxHeadW = rw - (hx - rx) - 16;
  const headScale = pW + eW + sW > maxHeadW ? maxHeadW / (pW + eW + sW) : 1;

  c.save();
  c.translate(hx, hy);
  c.scale(headScale, headScale);
  c.font = "650 15px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text2;
  c.fillText(ach.primary.prefix, 0, 0);
  c.font = "800 16.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.payoffEmph;
  c.fillText(ach.primary.emphasis, pW, 0);
  if (ach.primary.suffix) {
    c.font = "650 15px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.text2;
    c.fillText(ach.primary.suffix, pW + eW, 0);
  }
  c.restore();

  // 3 列具象劳动成果子卡
  const colGap = 10;
  const colW = (rw - 36 - colGap * 2) / 3;
  const colH = 98;
  const colY = payY + 52;
  const toneColors = { sky: T.toneSky, amber: T.toneAmber, emerald: T.toneEmerald };

  ach.cards.forEach((item, idx) => {
    const cx = rx + 18 + idx * (colW + colGap);
    drawRoundedRect(c, cx, colY, colW, colH, 13);
    c.fillStyle = T.payoffColBg;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = T.payoffColStroke;
    c.stroke();

    const dotColor = toneColors[item.tone] || T.toneSky;
    c.beginPath();
    c.arc(cx + 14, colY + 20, 3.8, 0, Math.PI * 2);
    c.fillStyle = dotColor;
    c.fill();

    c.textAlign = "left";
    c.font = "600 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.text3;
    c.fillText(item.label, cx + 23, colY + 20, colW - 30);

    c.font = "850 23px -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', sans-serif";
    c.fillStyle = dotColor;
    c.fillText(item.value, cx + 13, colY + 54, colW - 22);

    c.font = "550 10.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.text3;
    c.fillText(item.sub, cx + 13, colY + 80, colW - 22);
  });

  // 3) AI 战力分布条
  const barY = payY + payH + 14;
  const barH = 84;
  drawRoundedRect(c, rx, barY, rw, barH, 16);
  c.fillStyle = T.cardBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.cardStroke;
  c.stroke();

  c.textAlign = "left";
  c.font = "650 12px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text2;
  c.fillText("AI 战力分布", rx + 18, barY + 22);

  c.textAlign = "right";
  c.font = "550 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text3;
  c.fillText(
    tools.length ? `主力引擎：${topToolName} · 100% 本地统计` : "本地自动探测 9+ AI 助手 · 零上传隐私保护",
    rx + rw - 18,
    barY + 22,
  );

  const trackX = rx + 18;
  const trackY = barY + 38;
  const trackW = rw - 36;
  const trackH = 11;
  drawRoundedRect(c, trackX, trackY, trackW, trackH, 5.5);
  c.fillStyle = T.trackBg;
  c.fill();

  if (tools.length && totalTokens > 0) {
    c.save();
    drawRoundedRect(c, trackX, trackY, trackW, trackH, 5.5);
    c.clip();
    let curX = trackX;
    tools.slice(0, 3).forEach((tool, idx) => {
      const segW = Math.max(8, (tool.total_tokens / totalTokens) * trackW);
      const base = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
      const sg = c.createLinearGradient(curX, trackY, curX + segW, trackY);
      sg.addColorStop(0, base);
      sg.addColorStop(1, isLight ? base : `${base}cc`);
      c.fillStyle = sg;
      c.fillRect(curX, trackY, segW, trackH);
      curX += segW + 2;
    });
    c.restore();

    c.textAlign = "left";
    let lx = trackX;
    tools.slice(0, 3).forEach((tool, idx) => {
      const col = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
      c.beginPath();
      c.arc(lx + 4, barY + 66, 4, 0, Math.PI * 2);
      c.fillStyle = col;
      c.fill();
      c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
      c.fillStyle = T.text2;
      const pct = Math.max(1, Math.round((tool.total_tokens / totalTokens) * 100));
      const label = `${tool.name} ${formatTokens(tool.total_tokens)} (${pct}%)`;
      c.fillText(label, lx + 13, barY + 66);
      lx += Math.min(185, c.measureText(label).width + 26);
    });
  } else {
    c.textAlign = "left";
    c.font = "550 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = T.text3;
    c.fillText("暂无今日 AI Token 记录 — 开始一段 AI 对话后会实时汇总展示", trackX, barY + 66);
  }

  // 4) 底部传播引导水印栏
  const footY = barY + barH + 28;
  c.textAlign = "left";
  c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = T.text3;
  c.fillText(`VibePaw v${appVersion} · 纯本地零上传 · 开源`, rx, footY);

  const ctaTxt = "✨ GitHub · Arongjun/VibePaw";
  c.font = "650 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', ui-monospace, monospace";
  const ctaW = c.measureText(ctaTxt).width + 22;
  drawRoundedRect(c, rx + rw - ctaW, footY - 14, ctaW, 28, 14);
  c.fillStyle = T.ctaBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = T.ctaStroke;
  c.stroke();
  c.textAlign = "center";
  c.fillStyle = T.ctaText;
  c.fillText(ctaTxt, rx + rw - ctaW / 2, footY);

  return out.toDataURL("image/png");
}

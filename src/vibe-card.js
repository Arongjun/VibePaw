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

/**
 * 估算纯手敲有效字数（按中英/代码混合约 2.5 键/字折算，兼顾拼音选字、退格与符号快捷键）。
 */
export function estimateTypedChars(keys) {
  const safe = Math.max(0, Number(keys) || 0);
  if (safe <= 0) return 0;
  return Math.max(1, Math.round(safe / 2.5));
}

/**
 * 估算 AI 输出有效字数（按中英/代码混合约 0.8 等效字/Output Token 折算）。
 */
export function estimateAiOutputChars(outputTokens) {
  const safe = Math.max(0, Number(outputTokens) || 0);
  if (safe <= 0) return 0;
  return Math.max(1, Math.round(safe * 0.8));
}

export function formatChineseWords(n, { compact = false } = {}) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num === 0) return "0 字";
  if (num >= 100_000) return `${(num / 10_000).toFixed(1)}万字`;
  if (num >= 10_000) return `${(num / 10_000).toFixed(compact ? 1 : 2)}万字`;
  if (compact && num >= 1_000) return `${(num / 1_000).toFixed(1)}千字`;
  return `${num.toLocaleString()} 字`;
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

  // 1) 直观字数与代码/文档产出估算：
  //    手敲按中英/代码混合约 2.5 键/字；AI 输出按约 0.8 字/Output Token；
  //    代码行数按 AI 输出约 18 tok/行 + 手敲约 38 键/行（两者同为 ~15 字/行，口径一致）
  const handChars = estimateTypedChars(safeKeys);
  const aiOutputChars = estimateAiOutputChars(safeOut);
  const totalOutputChars = handChars + aiOutputChars;
  const handWordsText = formatChineseWords(handChars);
  const handWordsCompact = formatChineseWords(handChars, { compact: true });
  const aiWordsText = formatChineseWords(aiOutputChars);
  const aiWordsCompact = formatChineseWords(aiOutputChars, { compact: true });
  const totalWordsText = formatChineseWords(totalOutputChars);
  const totalWordsCompact = formatChineseWords(totalOutputChars, { compact: true });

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

  // 5) 人机杠杆（手打 1 字平均撬动 AI 写多少字）
  const leverage = aiOutputChars > 0 && handChars > 0 ? Math.max(1, Math.round(aiOutputChars / handChars)) : 0;

  const hasAi = safeTotal > 0;
  const hasWork = hasAi || safeKeys > 0;

  let perspectives = [];
  let cards = [];
  let compactLine = "今日启程 · 敲键或 AI 对话实时换算成果";
  let stagePlaque = "🐾 桌宠已就位 · 100% 纯本地统计";

  if (hasAi) {
    const wrotePrefix = totalOutputChars > 0 ? `共写 ${totalWordsCompact} · ≈ ` : "吞吐相当于 ";
    const wroteCompactLead = totalOutputChars > 0 ? `共写 ${totalWordsCompact} · ` : "";

    // 视角 1：先锚定实际产出字数，再换算上下文文化/阅读标尺
    if (britannicaSets >= 1.5) {
      perspectives.push({
        id: "scale",
        tag: "巨量吞吐",
        prefix: wrotePrefix,
        emphasis: `${britannicaSets} 套《大英百科》`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${britannicaSets} 套百科`,
      });
    } else if (zizhiSets >= 6) {
      perspectives.push({
        id: "scale",
        tag: "史诗吞吐",
        prefix: wrotePrefix,
        emphasis: `${zizhiSets} 部《资治通鉴》`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${zizhiSets} 部通鉴`,
      });
    } else if (harryPotterSets >= 2) {
      perspectives.push({
        id: "scale",
        tag: "知识吞吐",
        prefix: wrotePrefix,
        emphasis: `${harryPotterSets} 套《哈利·波特》`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${harryPotterSets} 套哈利波特`,
      });
    } else if (books > 0) {
      perspectives.push({
        id: "scale",
        tag: "知识吞吐",
        prefix: wrotePrefix,
        emphasis: `${books} 本《三体》`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${books} 本《三体》`,
      });
    } else if (littlePrinceBooks > 0) {
      perspectives.push({
        id: "scale",
        tag: "阅读换算",
        prefix: wrotePrefix,
        emphasis: `${littlePrinceBooks} 本《小王子》`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${littlePrinceBooks} 本《小王子》`,
      });
    } else if (articles > 0) {
      perspectives.push({
        id: "scale",
        tag: "阅读换算",
        prefix: wrotePrefix,
        emphasis: `${articles} 篇万字长文`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${articles} 篇万字长文`,
      });
    } else {
      perspectives.push({
        id: "scale",
        tag: "字数产出",
        prefix:
          safeKeys > 0 && aiOutputChars > 0
            ? `手打 ${handWordsCompact} + AI 写 ${aiWordsCompact} · `
            : `今日共产出约 ${totalWordsCompact} · `,
        emphasis: `≈ ${formatCompactCount(Math.max(1, totalLines))} 行代码`,
        suffix: "",
        compact: `共写 ${totalWordsCompact} · ≈ ${formatCompactCount(Math.max(1, totalLines))} 行`,
      });
    }

    // 视角 2：直观字数明细（手敲字数 + AI 输出字数 → 行数）
    if (totalOutputChars > 0 && !perspectives.some((p) => p.id === "scale" && p.tag === "字数产出")) {
      perspectives.push({
        id: "words",
        tag: "字数明细",
        prefix:
          safeKeys > 0 && aiOutputChars > 0
            ? `手打 ${handWordsCompact} + AI ${aiWordsCompact} · `
            : `AI 输出约 ${aiWordsCompact} · `,
        emphasis: `约 ${formatCompactCount(Math.max(1, totalLines))} 行代码`,
        suffix: "",
        compact: `共写 ${totalWordsCompact} · ≈ ${formatCompactCount(Math.max(1, totalLines))} 行`,
      });
    }

    // 视角 3：硬核工程师工程规模换算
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
        prefix: `共写 ${totalWordsCompact} · 相当于 `,
        emphasis: `${miniApps} 个独立小项目`,
        suffix: "",
        compact: `≈ ${miniApps} 个独立小项目`,
      });
    }

    // 视角 4：省下的纯手写工作日 / 时间自由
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

    // 视角 5：算力回本 / 咖啡换算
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

    // 视角 6：人机杠杆倍数（手打 1 字撬动 AI 写 N 字）
    if (leverage >= 2) {
      perspectives.push({
        id: "leverage",
        tag: "人机杠杆",
        prefix: "手打 1 字平均撬动 ",
        emphasis: `AI 写 ${leverage.toLocaleString()} 字`,
        suffix: "",
        compact: `1 字撬动 AI ${leverage.toLocaleString()} 字`,
      });
    }

    // 视角 7：经典《三体》梗保留在轮换池中（当主标尺升级为更大量级时仍可一键切换）
    if (books >= 1 && !perspectives.some((p) => p.emphasis.includes("《三体》"))) {
      perspectives.push({
        id: "threebody",
        tag: "经典标尺",
        prefix: wrotePrefix,
        emphasis: `${books} 本《三体》全书`,
        suffix: "",
        compact: `${wroteCompactLead}≈ ${books} 本《三体》`,
      });
    }

    const linesVal = totalLines > 0 ? `≈ ${formatCompactCount(totalLines)} 行` : `≈ ${formatTokens(safeOut)}`;
    const wordsVal = totalOutputChars > 0 ? `≈ ${totalWordsCompact}` : linesVal;
    const outputSub =
      totalLines > 0
        ? `约 ${formatCompactCount(totalLines)} 行代码`
        : safeKeys > 0
          ? `手打 ${handWordsCompact}`
          : "纯 AI 协同生成";
    const outputPosterSub =
      safeKeys > 0 && aiOutputChars > 0
        ? `手 ${handWordsCompact} + AI ${aiWordsCompact} · ≈ ${formatCompactCount(Math.max(1, totalLines))} 行`
        : outputSub;
    const outputTooltip =
      safeKeys > 0 && aiOutputChars > 0
        ? `手打约 ${handWordsText}（${safeKeys.toLocaleString()} 键）+ AI 输出约 ${aiWordsText}，共约 ${totalWordsText}（折合 ≈ ${formatCompactCount(Math.max(1, totalLines))} 行代码/文档）`
        : `今日估算产出约 ${totalWordsText}（折合 ≈ ${formatCompactCount(Math.max(1, totalLines))} 行代码/文档）`;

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
        label: "人机实际产出",
        shortLabel: "人机产出",
        value: wordsVal,
        sub: outputSub,
        posterSub: outputPosterSub,
        tooltip: outputTooltip,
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
      leverage >= 2
        ? `⚡ 人机杠杆 ×${leverage.toLocaleString()} · 手打 1 字撬动 AI 写 ${leverage.toLocaleString()} 字`
        : cacheHitPct >= 40
          ? `💎 缓存命中 ${cacheHitPct}% · 省流约 ${formatUsd(cacheSavedUsd)}`
          : `✨ 共写约 ${totalWordsCompact} · ${safeTurns} 轮协同`;
  } else if (safeKeys > 0) {
    const pages = Math.max(0.1, handChars / 450).toFixed(1);
    const thousandEssays = Number((handChars / 1000).toFixed(1));
    const shortStories = Number((handChars / 2500).toFixed(1));

    if (shortStories >= 1.0) {
      perspectives.push({
        id: "hand-story",
        tag: "手打字量",
        prefix: `手打约 ${handWordsText} · 相当于 `,
        emphasis: `${shortStories} 篇短篇小说`,
        suffix: "",
        compact: `手打 ${handWordsCompact} · ≈ ${shortStories} 篇小说`,
      });
    } else if (thousandEssays >= 0.8) {
      perspectives.push({
        id: "hand-essay",
        tag: "手打字量",
        prefix: `手打约 ${handWordsText} · 相当于 `,
        emphasis: `${thousandEssays} 篇千字长文`,
        suffix: "",
        compact: `手打 ${handWordsCompact} · ≈ ${thousandEssays} 篇千字文`,
      });
    } else {
      perspectives.push({
        id: "hand-code",
        tag: "手打产出",
        prefix: `手打约 ${handWordsText} · 折合约 `,
        emphasis: `${formatCompactCount(Math.max(1, handLines))} 行代码`,
        suffix: "",
        compact: `手打 ${handWordsCompact} · ≈ ${formatCompactCount(Math.max(1, handLines))} 行`,
      });
    }

    if (!perspectives.some((p) => p.id === "hand-code")) {
      perspectives.push({
        id: "hand-code",
        tag: "代码行数",
        prefix: `手打约 ${handWordsText} · 折合约 `,
        emphasis: `${formatCompactCount(Math.max(1, handLines))} 行代码`,
        suffix: `（≈ ${pages} 屏）`,
        compact: `手打 ${handWordsCompact} · ≈ ${formatCompactCount(Math.max(1, handLines))} 行`,
      });
    }
    if (safePeak >= 60) {
      perspectives.push({
        id: "hand-speed",
        tag: "手速爆发",
        prefix: "今日爆发巅峰手速 ",
        emphasis: `${safePeak} KPM`,
        suffix: ` · 专注约 ${focusMinutes}m`,
        compact: `巅峰 ${safePeak} KPM · ${handWordsCompact}`,
      });
    }
    cards = [
      {
        icon: "code",
        label: "手打估算字数",
        shortLabel: "手打字数",
        value: `≈ ${handWordsCompact}`,
        sub: `约 ${formatCompactCount(Math.max(1, handLines))} 行代码`,
        posterSub: `按 2.5 键/字 · 约 ${formatCompactCount(Math.max(1, handLines))} 行`,
        tooltip: `手敲 ${safeKeys.toLocaleString()} 键，按中英/代码混合约 2.5 键/字估算 ≈ ${handWordsText}（折合约 ${formatCompactCount(Math.max(1, handLines))} 行 / ${pages} 屏）`,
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
    stagePlaque = `⌨️ 手敲 ${safeKeys.toLocaleString()} 键 ≈ ${handWordsText} · 巅峰 ${safePeak} KPM`;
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
      { icon: "code", label: "人机实际产出", shortLabel: "人机产出", value: "待触发", sub: "敲键自动估字", tone: "sky" },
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
      ? `共写 ${totalWordsCompact} · 省 ${formatDuration(savedHours)}`
      : compactLine);

  return {
    badge,
    hasAi,
    hasWork,
    handChars,
    aiOutputChars,
    totalOutputChars,
    handWordsText,
    handWordsCompact,
    aiWordsText,
    aiWordsCompact,
    totalWordsText,
    totalWordsCompact,
    handLines,
    aiLines,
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
      ach.totalOutputChars > 0 ? `共写约 ${ach.totalWordsText}` : "",
      `约 ${formatCompactCount(Math.max(1, ach.totalLines))} 行产出`,
      ach.savedHours > 0 ? `估省手写 ${formatDuration(ach.savedHours)}` : "",
      ach.apiUsd >= 0.05 ? `等效算力 ${formatUsd(ach.apiUsd)}` : "",
    ].filter(Boolean);
    const handPart =
      keys > 0
        ? `手敲 ${keys.toLocaleString()} 键（约 ${ach.handWordsText}）撬动`
        : "今日协同撬动";
    return (
      `今日 Vibe Coding 战报 🐾【${ach.badge}】\n` +
      `${handPart} ${formatTokens(totalTokens)} Token（${ach.headlineFull}），换来 ${parts.join(" · ")}！\n` +
      `开源 3D 桌面键鼠宠 VibePaw：https://arongjun.github.io/VibePaw/`
    );
  }
  if (keys > 0) {
    return (
      `今日桌面编码战报 🐾【${ach.badge}】\n` +
      `亲手敲击 ${keys.toLocaleString()} 键（约 ${ach.handWordsText}，峰值 ${peakKpm} KPM），${ach.headlineFull}！\n` +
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

const SKIN_CARD_THEME = {
  dimo: {
    edition: "NO.01 · STARLIGHT",
    cnName: "迪莫",
    enName: "Starlight Dimo",
    dark: {
      mat: "#090c14",
      sheet: "#101521",
      stageA: "#1a243b",
      stageB: "#0c111d",
      accent: "#e2b866",
      glow: "#6ca6e8",
      ink1: "#f5f4f0",
      ink2: "#cfd4de",
      ink3: "#828b9c",
    },
    light: {
      mat: "#e7ebf1",
      sheet: "#f8f9fb",
      stageA: "#ffffff",
      stageB: "#edf2f9",
      accent: "#284b82",
      glow: "#7ca8df",
      ink1: "#181c24",
      ink2: "#3d4656",
      ink3: "#737d8f",
    },
  },
  cat: {
    edition: "NO.02 · KURO NOIR",
    cnName: "小黑",
    enName: "Classic Kuro",
    dark: {
      mat: "#0b0b0d",
      sheet: "#131317",
      stageA: "#242228",
      stageB: "#0f0f12",
      accent: "#dfb058",
      glow: "#e6ba65",
      ink1: "#f5f1e8",
      ink2: "#d0cbc2",
      ink3: "#87827b",
    },
    light: {
      mat: "#e8e4dc",
      sheet: "#f8f6f1",
      stageA: "#ffffff",
      stageB: "#f0ece3",
      accent: "#8c5c17",
      glow: "#d6a954",
      ink1: "#1d1b18",
      ink2: "#47423a",
      ink3: "#7c756b",
    },
  },
  doll: {
    edition: "NO.04 · COZY HOODIE",
    cnName: "帽兜娃娃",
    enName: "Hoodie Doll",
    dark: {
      mat: "#0c0f17",
      sheet: "#141925",
      stageA: "#222b40",
      stageB: "#10141f",
      accent: "#e89282",
      glow: "#7ca5e0",
      ink1: "#f6f2ed",
      ink2: "#d2cdd6",
      ink3: "#888796",
    },
    light: {
      mat: "#ebe7e2",
      sheet: "#f9f7f4",
      stageA: "#ffffff",
      stageB: "#f1ece6",
      accent: "#a84a3d",
      glow: "#7ea1d4",
      ink1: "#1f1c1a",
      ink2: "#4b4540",
      ink3: "#7d766f",
    },
  },
  usagi: {
    edition: "NO.05 · YAHA! SERIES",
    cnName: "乌萨奇",
    enName: "YAHA! Usagi",
    dark: {
      mat: "#100c09",
      sheet: "#191410",
      stageA: "#2f2319",
      stageB: "#14100c",
      accent: "#efc563",
      glow: "#f4cd74",
      ink1: "#faf4ea",
      ink2: "#dad0c3",
      ink3: "#94887a",
    },
    light: {
      mat: "#eee6d8",
      sheet: "#fbf8f1",
      stageA: "#ffffff",
      stageB: "#f5ecd9",
      accent: "#a46212",
      glow: "#ecc25d",
      ink1: "#231c14",
      ink2: "#514537",
      ink3: "#867969",
    },
  },
  hellokitty: {
    edition: "NO.06 · SANRIO CLASSIC",
    cnName: "Hello Kitty",
    enName: "Sanrio Classic",
    dark: {
      mat: "#120b0f",
      sheet: "#1b1117",
      stageA: "#341b27",
      stageB: "#160d12",
      accent: "#f0859f",
      glow: "#f294ab",
      ink1: "#fbf3f5",
      ink2: "#decad0",
      ink3: "#988189",
    },
    light: {
      mat: "#f0e5e8",
      sheet: "#fcf8f9",
      stageA: "#ffffff",
      stageB: "#f7eaee",
      accent: "#b52d52",
      glow: "#ed8fa7",
      ink1: "#24171b",
      ink2: "#543f46",
      ink3: "#8a737b",
    },
  },
  rilakkuma: {
    edition: "NO.07 · HONEY CAFE",
    cnName: "轻松熊",
    enName: "Honey Cafe Rilakkuma",
    dark: {
      mat: "#0f0b08",
      sheet: "#18120d",
      stageA: "#312113",
      stageB: "#130e09",
      accent: "#e6b868",
      glow: "#f0c878",
      ink1: "#f9f3e9",
      ink2: "#d8cec0",
      ink3: "#918475",
    },
    light: {
      mat: "#ede4d5",
      sheet: "#fbf7ef",
      stageA: "#ffffff",
      stageB: "#f3e8d4",
      accent: "#985a14",
      glow: "#e6b65e",
      ink1: "#231910",
      ink2: "#524234",
      ink3: "#877666",
    },
  },
  capybara: {
    edition: "NO.08 · CITRUS ZEN",
    cnName: "水豚噜噜",
    enName: "Citrus Zen Lulu",
    dark: {
      mat: "#110c07",
      sheet: "#1b140d",
      stageA: "#352312",
      stageB: "#140e08",
      accent: "#f7b948",
      glow: "#ffd55a",
      ink1: "#faf4e8",
      ink2: "#dbd0bf",
      ink3: "#948673",
    },
    light: {
      mat: "#f1e9d8",
      sheet: "#fdfaf2",
      stageA: "#ffffff",
      stageB: "#f8eed6",
      accent: "#b85a0c",
      glow: "#f2aa36",
      ink1: "#24190e",
      ink2: "#544332",
      ink3: "#8a7865",
    },
  },
};

const EDITORIAL_TOOL_COLORS_DARK = {
  antigravity: "#d8b46c",
  claude: "#d4856a",
  codex: "#7cb59a",
};

const EDITORIAL_TOOL_COLORS_LIGHT = {
  antigravity: "#9d6b26",
  claude: "#b8563c",
  codex: "#36785d",
};

let cachedGrainDark = null;
let cachedGrainLight = null;

function getPaperGrainTile(isLight) {
  if (isLight && cachedGrainLight) return cachedGrainLight;
  if (!isLight && cachedGrainDark) return cachedGrainDark;
  const tile = document.createElement("canvas");
  tile.width = 96;
  tile.height = 96;
  const g = tile.getContext("2d");
  if (!g) return tile;
  const img = g.createImageData(96, 96);
  const d = img.data;
  // 确定性伪随机细颗粒纸纹，消除生硬电子平滑渐变感
  let seed = isLight ? 1337 : 7331;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = (seed >>> 24) & 255;
    if (isLight) {
      const dark = v < 128;
      d[i] = dark ? 40 : 255;
      d[i + 1] = dark ? 32 : 252;
      d[i + 2] = dark ? 24 : 246;
      d[i + 3] = dark ? 6 : 8;
    } else {
      d[i] = 255;
      d[i + 1] = 248;
      d[i + 2] = 236;
      d[i + 3] = v > 140 ? 7 : 0;
    }
  }
  g.putImageData(img, 0, 0);
  if (isLight) cachedGrainLight = tile;
  else cachedGrainDark = tile;
  return tile;
}

function stripEmojiNoise(str) {
  return String(str || "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function drawCornerTicks(ctx, x, y, w, h, len, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  // 左上
  ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
  // 右上
  ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
  // 左下
  ctx.moveTo(x, y + h - len); ctx.lineTo(x, y + h); ctx.lineTo(x + len, y + h);
  // 右下
  ctx.moveTo(x + w - len, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}

/**
 * 在离屏 Canvas 上绘制 960x600「今日 Vibe Coding 战报」高清分享 PNG（黑曜典藏 / 纸感画廊双风格）。
 * 采用去 AI 仪表盘化的「左盲盒肖像画幅 + 右杂志瑞士细线网格」排版，配合真实微粒纸纹与角色统一色盘。
 */
export function renderVibeCardDataUrl({
  stats,
  aiUsage = null,
  skin,
  petCanvas,
  themeName = "",
  appVersion = "1.6.3",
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
  const skinId = skin?.id || "capybara";
  const theme = SKIN_CARD_THEME[skinId] || SKIN_CARD_THEME.dimo;
  const pal = isLight ? theme.light : theme.dark;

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

  const hairline = isLight ? "rgba(28, 22, 16, 0.11)" : "rgba(255, 248, 236, 0.11)";
  const hairlineStrong = isLight ? "rgba(28, 22, 16, 0.19)" : "rgba(255, 248, 236, 0.19)";
  const calloutFill = isLight ? hexToRgba(pal.accent, 0.065) : hexToRgba(pal.accent, 0.09);
  const calloutStroke = isLight ? hexToRgba(pal.accent, 0.22) : hexToRgba(pal.accent, 0.26);
  const trackBg = isLight ? "rgba(28, 22, 16, 0.08)" : "rgba(255, 248, 236, 0.09)";
  const toolColors = isLight ? EDITORIAL_TOOL_COLORS_LIGHT : EDITORIAL_TOOL_COLORS_DARK;

  const SANS = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Helvetica Neue', sans-serif";
  const DISPLAY = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', sans-serif";
  const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace";

  // 1) 外框衬底（克制哑光相框留白）
  c.fillStyle = pal.mat;
  c.fillRect(0, 0, W, H);

  // 柔和角落氛围光（极克制，避免霓虹溢出）
  const matAura = c.createRadialGradient(210, 290, 20, 210, 290, 420);
  matAura.addColorStop(0, hexToRgba(pal.glow, isLight ? 0.14 : 0.16));
  matAura.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = matAura;
  c.fillRect(0, 0, W, H);

  // 2) 主体收藏画册卡（一体成型单张卡纸，告别多层套娃）
  const sx = 18;
  const sy = 18;
  const sw = W - 36;
  const sh = H - 36;
  const splitX = 376;

  c.save();
  drawRoundedRect(c, sx, sy, sw, sh, 20);
  c.shadowColor = isLight ? "rgba(24, 18, 12, 0.10)" : "rgba(0, 0, 0, 0.45)";
  c.shadowBlur = 24;
  c.shadowOffsetY = 8;
  c.fillStyle = pal.sheet;
  c.fill();
  c.restore();

  c.save();
  drawRoundedRect(c, sx, sy, sw, sh, 20);
  c.clip();

  // ========== 左侧：盲盒手办肖像画幅（无内框套娃，与右栏以细线书脊相连） ==========
  const leftW = splitX - sx;
  const stageBg = c.createLinearGradient(sx, sy, sx, sy + sh);
  stageBg.addColorStop(0, pal.stageA);
  stageBg.addColorStop(0.68, pal.stageB);
  stageBg.addColorStop(1, pal.sheet);
  c.fillStyle = stageBg;
  c.fillRect(sx, sy, leftW, sh);

  // 顶部栏：极简版次 + 出版日期
  c.textBaseline = "middle";
  c.textAlign = "left";
  c.font = `650 10.5px ${MONO}`;
  c.fillStyle = pal.ink3;
  c.fillText("VIBEPAW · 3D", sx + 26, sy + 28);

  c.textAlign = "right";
  c.font = `500 10.5px ${MONO}`;
  c.fillStyle = pal.ink3;
  const dateDot = String(stats?.date || todayKey()).replace(/-/g, ".");
  c.fillText(dateDot, splitX - 24, sy + 28);

  // 顶部细分割线
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(sx + 24, sy + 46);
  c.lineTo(splitX - 24, sy + 46);
  c.stroke();

  // 中央肖像展台区（y = sy+52 .. sy+sh-104）
  const portTop = sy + 52;
  const portBot = sy + sh - 102;
  const portH = portBot - portTop;
  const acx = sx + leftW * 0.5;

  const snapPet = extractTightPetSnapshot(petCanvas);
  let petRect = null;
  if (snapPet && snapPet.sw > 0 && snapPet.sh > 0) {
    const maxPetW = leftW - 52;
    const maxPetH = portH - 42;
    const scale = Math.min(maxPetW / snapPet.sw, maxPetH / snapPet.sh);
    const dw = snapPet.sw * scale;
    const dh = snapPet.sh * scale;
    const dx = acx - dw * 0.5;
    const dy = Math.max(portTop + 16, Math.min(portBot - 28 - dh, portTop + (portH - 18 - dh) * 0.53));
    petRect = { dx, dy, dw, dh };
  }
  const deskY = petRect
    ? Math.max(portBot - 108, Math.min(portBot - 36, Math.round(petRect.dy + petRect.dh - 26)))
    : portBot - 56;
  const haloCy = petRect ? petRect.dy + petRect.dh * 0.42 : portTop + portH * 0.44;

  // 单一克制棚拍柔光 + 极细画廊定焦圆环
  const spotGrad = c.createRadialGradient(acx, haloCy, 8, acx, haloCy, 172);
  spotGrad.addColorStop(0, hexToRgba(pal.glow, isLight ? 0.22 : 0.26));
  spotGrad.addColorStop(0.55, hexToRgba(pal.accent, isLight ? 0.08 : 0.09));
  spotGrad.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = spotGrad;
  c.fillRect(sx, portTop, leftW, portH);

  c.strokeStyle = hexToRgba(pal.accent, isLight ? 0.20 : 0.18);
  c.lineWidth = 0.85;
  c.beginPath();
  c.arc(acx, haloCy, 114, 0, Math.PI * 2);
  c.stroke();

  // 画廊内框极简定位十字角标
  drawCornerTicks(c, sx + 24, portTop + 8, leftW - 48, portH - 16, 7, hairlineStrong);

  // 同色系桌面台面 + 极细反光地平线
  const shelfGrad = c.createLinearGradient(sx, deskY, sx, portBot);
  if (isLight) {
    shelfGrad.addColorStop(0, hexToRgba(pal.accent, 0.055));
    shelfGrad.addColorStop(1, hexToRgba(pal.accent, 0.015));
  } else {
    shelfGrad.addColorStop(0, hexToRgba(pal.stageA, 0.55));
    shelfGrad.addColorStop(1, "rgba(0, 0, 0, 0.25)");
  }
  c.fillStyle = shelfGrad;
  c.fillRect(sx, deskY, leftW, portBot - deskY);

  const edgeGrad = c.createLinearGradient(sx + 24, deskY, splitX - 24, deskY);
  edgeGrad.addColorStop(0, "rgba(255,255,255,0)");
  edgeGrad.addColorStop(0.5, hexToRgba(pal.accent, isLight ? 0.34 : 0.38));
  edgeGrad.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = edgeGrad;
  c.fillRect(sx + 24, deskY, leftW - 48, 1);

  if (snapPet && petRect) {
    const { dx, dy, dw, dh } = petRect;
    // 紧贴键鼠底部的自然椭圆落影
    const shadowW = Math.min(leftW - 56, Math.max(144, dw * 0.86));
    const shadowCy = Math.min(portBot - 12, dy + dh - 4);
    c.save();
    c.translate(acx, shadowCy);
    c.scale(1, 0.19);
    const shGrad = c.createRadialGradient(0, 0, 8, 0, 0, shadowW * 0.5);
    shGrad.addColorStop(0, isLight ? "rgba(24, 18, 12, 0.22)" : "rgba(0, 0, 0, 0.65)");
    shGrad.addColorStop(0.62, isLight ? "rgba(24, 18, 12, 0.07)" : "rgba(0, 0, 0, 0.20)");
    shGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    c.fillStyle = shGrad;
    c.beginPath();
    c.arc(0, 0, shadowW * 0.5, 0, Math.PI * 2);
    c.fill();
    c.restore();

    try {
      c.save();
      c.shadowColor = isLight ? "rgba(24, 18, 12, 0.12)" : "rgba(0, 0, 0, 0.42)";
      c.shadowBlur = 14;
      c.shadowOffsetY = 5;
      c.drawImage(snapPet.canvas, snapPet.sx, snapPet.sy, snapPet.sw, snapPet.sh, dx, dy, dw, dh);
      c.restore();
    } catch {}
  }

  // 底部画廊铭牌区（去除突兀蓝条，回归出版物收藏铭牌）
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(sx + 24, portBot);
  c.lineTo(splitX - 24, portBot);
  c.stroke();

  const plaqueClean = stripEmojiNoise(ach.stagePlaque);
  c.textAlign = "left";
  c.font = `700 18px ${DISPLAY}`;
  c.fillStyle = pal.ink1;
  c.fillText(theme.cnName, sx + 26, portBot + 28);

  c.textAlign = "right";
  c.font = `500 10.5px ${MONO}`;
  c.fillStyle = pal.accent;
  c.fillText(themeName ? themeName : theme.edition, splitX - 24, portBot + 29, 175);

  c.textAlign = "left";
  c.font = `500 11px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText(theme.enName, sx + 26, portBot + 51, leftW - 110);

  c.textAlign = "right";
  c.font = `500 11px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText(`摸头 ${stats?.pets || 0} 次`, splitX - 24, portBot + 51);

  // 铭牌底部极简杠杆/亮点注脚
  c.strokeStyle = hairline;
  c.beginPath();
  c.moveTo(sx + 24, portBot + 67);
  c.lineTo(splitX - 24, portBot + 67);
  c.stroke();
  c.textAlign = "left";
  c.font = `550 11px ${SANS}`;
  c.fillStyle = pal.ink2;
  c.fillText(plaqueClean, sx + 26, portBot + 84, leftW - 52);

  // 书脊中线（左右两栏唯一分界线）
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(splitX, sy + 18);
  c.lineTo(splitX, sy + sh - 18);
  c.stroke();

  // ========== 右侧：瑞士网格杂志战报区（零嵌套盒、纯排版层级） ==========
  const rx = splitX + 34;
  const rw = sx + sw - 30 - rx; // ~502px

  // 1) 刊头 Masthead
  const headY = sy + 28;
  c.textAlign = "left";
  c.font = `650 10.5px ${MONO}`;
  c.fillStyle = pal.accent;
  c.fillText("VIBE CODING · DAILY ARCHIVE", rx, headY);

  c.font = `800 26px ${DISPLAY}`;
  c.fillStyle = pal.ink1;
  c.fillText("今日桌面编码战报", rx, headY + 32);

  // 右上角印章式段位铭牌（去 Emoji、克制线框 + 几何菱形）
  const badgeClean = stripEmojiNoise(ach.badge) || "桌面拍档";
  c.font = `650 11.5px ${SANS}`;
  const badgeTextW = c.measureText(badgeClean).width;
  const badgeW = Math.max(96, badgeTextW + 34);
  const badgeX = rx + rw - badgeW;
  const badgeY = headY + 12;
  drawRoundedRect(c, badgeX, badgeY, badgeW, 28, 7);
  c.fillStyle = calloutFill;
  c.fill();
  c.lineWidth = 0.9;
  c.strokeStyle = calloutStroke;
  c.stroke();

  // 极简几何菱形印记
  c.save();
  c.translate(badgeX + 13, badgeY + 14);
  c.rotate(Math.PI / 4);
  c.fillStyle = pal.accent;
  c.fillRect(-3, -3, 6, 6);
  c.restore();

  c.textAlign = "left";
  c.fillStyle = pal.ink1;
  c.fillText(badgeClean, badgeX + 23, badgeY + 14.5);

  const rule1Y = sy + 94;
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(rx, rule1Y);
  c.lineTo(rx + rw, rule1Y);
  c.stroke();

  // 2) 核心双数字雕塑区（去渐变盒，纯字体体量与呼吸感）
  const numTop = rule1Y + 24;
  const numSplitX = rx + 298;

  c.textAlign = "left";
  c.font = `600 11px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText("今日 AI 实测吞吐 · TOKEN", rx, numTop);

  c.font = `800 48px ${DISPLAY}`;
  c.fillStyle = totalTokens > 0 ? pal.ink1 : pal.ink3;
  c.fillText(totalTokens > 0 ? formatTokens(totalTokens) : "0", rx, numTop + 44, 284);

  c.font = `500 11.5px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText(
    totalTokens > 0
      ? `输出 ${formatTokens(outputTokens)}${ach.aiOutputChars > 0 ? `（写 ≈ ${ach.aiWordsCompact}）` : ""} · 缓存 ${ach.cacheHitPct}% 复用`
      : "使用 Claude / Codex / Antigravity 自动统计",
    rx,
    numTop + 82,
    284,
  );

  // 竖直细线分隔
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(numSplitX, numTop - 4);
  c.lineTo(numSplitX, numTop + 90);
  c.stroke();

  const keyX = numSplitX + 24;
  c.font = `600 11px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText("亲手敲击按键", keyX, numTop);

  c.font = `800 48px ${DISPLAY}`;
  c.fillStyle = pal.accent;
  c.fillText(keys.toLocaleString(), keyX, numTop + 44, rx + rw - keyX);

  c.font = `500 11.5px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText(
    keys > 0
      ? `约 ${ach.handWordsText} · 巅峰 ${stats?.peakKpm || 0} KPM · ${aiTurns} 轮协同`
      : `巅峰 ${stats?.peakKpm || 0} KPM · ${aiTurns} 轮协同`,
    keyX,
    numTop + 82,
    rx + rw - keyX,
  );

  const rule2Y = numTop + 106;
  c.strokeStyle = hairline;
  c.beginPath();
  c.moveTo(rx, rule2Y);
  c.lineTo(rx + rw, rule2Y);
  c.stroke();

  // 3) 杂志金句条 + 开放式三栏数据（去发光竖条、去三套娃盒子、去彩点）
  const quoteY = rule2Y + 18;
  const quoteH = 44;
  drawRoundedRect(c, rx, quoteY, rw, quoteH, 10);
  c.fillStyle = calloutFill;
  c.fill();
  c.lineWidth = 0.75;
  c.strokeStyle = calloutStroke;
  c.stroke();

  const payTagTxt = stripEmojiNoise(ach.primary.tag || "今日成果");
  c.font = `700 10.5px ${SANS}`;
  const payTagW = Math.max(66, c.measureText(payTagTxt).width + 18);
  drawRoundedRect(c, rx + 12, quoteY + 11, payTagW, 22, 5);
  c.fillStyle = isLight ? hexToRgba(pal.accent, 0.14) : hexToRgba(pal.accent, 0.20);
  c.fill();
  c.textAlign = "center";
  c.fillStyle = pal.accent;
  c.fillText(payTagTxt, rx + 12 + payTagW / 2, quoteY + 22.5);

  // 金句分段渲染（强调词使用角色主色 + 细腻底划线，克制高级）
  c.textAlign = "left";
  const hx = rx + 22 + payTagW;
  const hy = quoteY + 22.5;
  c.font = `600 14.5px ${SANS}`;
  const pW = c.measureText(ach.primary.prefix).width;
  c.font = `750 15.5px ${SANS}`;
  const eW = c.measureText(ach.primary.emphasis).width;
  c.font = `600 14.5px ${SANS}`;
  const sW = ach.primary.suffix ? c.measureText(ach.primary.suffix).width : 0;
  const maxHeadW = rw - (hx - rx) - 14;
  const headScale = pW + eW + sW > maxHeadW ? maxHeadW / (pW + eW + sW) : 1;

  c.save();
  c.translate(hx, hy);
  c.scale(headScale, headScale);
  c.font = `600 14.5px ${SANS}`;
  c.fillStyle = pal.ink2;
  c.fillText(ach.primary.prefix, 0, 0);

  // 强调词下方细腻书摘荧光底线
  c.fillStyle = hexToRgba(pal.accent, isLight ? 0.20 : 0.22);
  c.fillRect(pW - 1, 6, eW + 2, 3);

  c.font = `750 15.5px ${SANS}`;
  c.fillStyle = pal.ink1;
  c.fillText(ach.primary.emphasis, pW, 0);
  if (ach.primary.suffix) {
    c.font = `600 14.5px ${SANS}`;
    c.fillStyle = pal.ink2;
    c.fillText(ach.primary.suffix, pW + eW, 0);
  }
  c.restore();

  // 三列开放式排版指标（仅用 2 条细竖线分隔，零套娃盒、零彩点）
  const colY = quoteY + quoteH + 22;
  const colW = rw / 3;
  ach.cards.forEach((item, idx) => {
    const cx = rx + idx * colW;
    const padL = idx === 0 ? 2 : 16;
    if (idx > 0) {
      c.strokeStyle = hairline;
      c.lineWidth = 0.75;
      c.beginPath();
      c.moveTo(cx, colY - 2);
      c.lineTo(cx, colY + 66);
      c.stroke();
    }
    c.textAlign = "left";
    c.font = `550 11px ${SANS}`;
    c.fillStyle = pal.ink3;
    c.fillText(item.label, cx + padL, colY + 6, colW - padL - 8);

    c.font = `800 24px ${DISPLAY}`;
    c.fillStyle = idx === 0 ? pal.ink1 : idx === 1 ? pal.accent : pal.ink1;
    c.fillText(item.value, cx + padL, colY + 36, colW - padL - 8);

    c.font = `500 10.5px ${SANS}`;
    c.fillStyle = pal.ink3;
    c.fillText(item.posterSub || item.sub, cx + padL, colY + 60, colW - padL - 8);
  });

  const rule3Y = colY + 84;
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(rx, rule3Y);
  c.lineTo(rx + rw, rule3Y);
  c.stroke();

  // 4) 极简 AI 引擎分布条（无多余圆角盒子，配色与卡片浑然一体）
  const barTop = rule3Y + 20;
  c.textAlign = "left";
  c.font = `600 11.5px ${SANS}`;
  c.fillStyle = pal.ink2;
  c.fillText("AI 引擎分布", rx, barTop);

  c.textAlign = "right";
  c.font = `500 11px ${SANS}`;
  c.fillStyle = pal.ink3;
  c.fillText(
    tools.length ? `主力 ${topToolName} · 100% 本地统计` : "自动探测 9+ 本机 AI 助手 · 零上传",
    rx + rw,
    barTop,
  );

  const trackY = barTop + 16;
  const trackH = 7;
  drawRoundedRect(c, rx, trackY, rw, trackH, 3.5);
  c.fillStyle = trackBg;
  c.fill();

  if (tools.length && totalTokens > 0) {
    c.save();
    drawRoundedRect(c, rx, trackY, rw, trackH, 3.5);
    c.clip();
    let curX = rx;
    const paletteFallback = [pal.accent, pal.glow, pal.ink3];
    tools.slice(0, 3).forEach((tool, idx) => {
      const segW = Math.max(8, (tool.total_tokens / totalTokens) * rw);
      c.fillStyle = toolColors[tool.id] || paletteFallback[idx % paletteFallback.length];
      c.fillRect(curX, trackY, segW, trackH);
      curX += segW + 2;
    });
    c.restore();

    c.textAlign = "left";
    let lx = rx;
    const paletteLegendFallback = [pal.accent, pal.glow, pal.ink3];
    tools.slice(0, 3).forEach((tool, idx) => {
      const col = toolColors[tool.id] || paletteLegendFallback[idx % paletteLegendFallback.length];
      drawRoundedRect(c, lx, barTop + 37, 7, 7, 2);
      c.fillStyle = col;
      c.fill();
      c.font = `550 11px ${SANS}`;
      c.fillStyle = pal.ink2;
      const pct = Math.max(1, Math.round((tool.total_tokens / totalTokens) * 100));
      const label = `${tool.name} ${formatTokens(tool.total_tokens)} (${pct}%)`;
      c.fillText(label, lx + 12, barTop + 41);
      lx += Math.min(182, c.measureText(label).width + 26);
    });
  } else {
    c.textAlign = "left";
    c.font = `500 11px ${SANS}`;
    c.fillStyle = pal.ink3;
    c.fillText("暂无今日 AI Token 记录 — 开始一段 AI 对话后会实时汇总展示", rx, barTop + 41);
  }

  // 5) 底部出版物版权页脚（极简精炼）
  const footRuleY = sy + sh - 52;
  c.strokeStyle = hairline;
  c.lineWidth = 0.75;
  c.beginPath();
  c.moveTo(rx, footRuleY);
  c.lineTo(rx + rw, footRuleY);
  c.stroke();

  const footY = sy + sh - 26;
  c.textAlign = "left";
  c.font = `500 10.5px ${MONO}`;
  c.fillStyle = pal.ink3;
  c.fillText(`VIBEPAW v${appVersion} · LOCAL ONLY · GPL-3.0`, rx, footY);

  const ctaTxt = "GitHub · Arongjun/VibePaw ↗";
  c.font = `600 11px ${MONO}`;
  const ctaW = c.measureText(ctaTxt).width + 22;
  drawRoundedRect(c, rx + rw - ctaW, footY - 12, ctaW, 24, 6);
  c.fillStyle = calloutFill;
  c.fill();
  c.lineWidth = 0.8;
  c.strokeStyle = calloutStroke;
  c.stroke();
  c.textAlign = "center";
  c.fillStyle = pal.ink2;
  c.fillText(ctaTxt, rx + rw - ctaW / 2, footY + 0.5);

  // 6) 全局微颗粒纸感/哑光胶片噪点层（赋予实体印刷质感）
  const grainPat = c.createPattern(getPaperGrainTile(isLight), "repeat");
  if (grainPat) {
    c.fillStyle = grainPat;
    c.fillRect(sx, sy, sw, sh);
  }

  c.restore();

  // 主画册外缘极细描边
  drawRoundedRect(c, sx, sy, sw, sh, 20);
  c.lineWidth = 1;
  c.strokeStyle = hairlineStrong;
  c.stroke();

  return out.toDataURL("image/png");
}

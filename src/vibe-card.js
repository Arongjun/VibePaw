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

function computeBadge({ keys, peakKpm, strikes, aiTotal, totalTokens = 0 }) {
  if (totalTokens >= 50_000_000) return "Token 焚烧炉 🔥";
  if (totalTokens >= 10_000_000) return "赛博包工头 👑";
  if (strikes >= 3 || peakKpm >= 260) return "把宠敲罢工了 💢";
  if (totalTokens >= 1_000_000 || keys >= 5000) return "Vibe 架构师 ⚡";
  if (totalTokens >= 100_000 || keys >= 1000 || aiTotal >= 2) return "人机合一中 ✨";
  if (keys >= 100) return "热身写码中 ☕";
  return "佛系陪伴中 🐾";
}

function computeFunFact({ totalTokens = 0, outputTokens = 0, keys = 0 }) {
  if (totalTokens >= 500_000) {
    const books = Math.max(0.1, totalTokens / 500_000).toFixed(1);
    return `≈ 今日 AI 吞吐量相当于 ${books} 本《三体》全书`;
  }
  if (outputTokens >= 3000) {
    return `≈ AI 帮你生成了约 ${Math.round(outputTokens / 18).toLocaleString()} 行代码`;
  }
  if (totalTokens > 0) {
    return `AI 帮写约 ${formatTokens(outputTokens)} · 缓存复用省流 ${formatTokens(totalTokens - outputTokens)}`;
  }
  if (keys >= 200) {
    return `今天全靠纯手打，已输出约 ${(keys / 600).toFixed(1)} 页代码`;
  }
  return "刚开机进入状态，桌宠陪你一起 Vibe Coding";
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

const SKIN_CARD_THEME = {
  dimo: { a: "#0f1e42", b: "#1d3870", glow: "#5c9ff5", accent: "#fecc33", sub: "迪莫 · Starlight Dimo" },
  doll: { a: "#132240", b: "#264676", glow: "#68a8f0", accent: "#f87171", sub: "帽兜娃娃 · Hoodie Doll" },
  snow: { a: "#101f3d", b: "#1f3e6e", glow: "#7dd3fc", accent: "#fb923c", sub: "雪怪 · Frosty Snow" },
  cat: { a: "#141620", b: "#262833", glow: "#f2c43a", accent: "#f59e0b", sub: "小黑 · Classic Kuro" },
};

const TOOL_COLORS = {
  antigravity: "#38bdf8",
  claude: "#fb923c",
  codex: "#34d399",
};

/**
 * 在离屏 Canvas 上绘制 960x600「今日 Vibe Coding 战报」高清分享 PNG（返回 dataURL）。
 */
export function renderVibeCardDataUrl({
  stats,
  aiUsage = null,
  skin,
  petCanvas,
  themeName = "",
  appVersion = "1.2.0",
} = {}) {
  const W = 960;
  const H = 600;
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const c = out.getContext("2d");

  const skinId = skin?.id || "dimo";
  const pal = SKIN_CARD_THEME[skinId] || SKIN_CARD_THEME.dimo;

  const totalTokens = Number(aiUsage?.total_tokens) || 0;
  const outputTokens = Number(aiUsage?.output_tokens) || 0;
  const cacheTokens = Number(aiUsage?.cache_tokens) || 0;
  const aiTurns = Math.max(Number(aiUsage?.total_turns) || 0, stats?.aiTotal || 0);
  const tools = Array.isArray(aiUsage?.tools) ? aiUsage.tools : [];
  const topToolName = tools[0]?.name || stats?.topAi || "待触发";
  const keys = stats?.keys || 0;

  // 含 AI 量（按每轮人机协同约 4 键估算与总 Token 吞吐换算展示）
  const aiRatio =
    totalTokens + keys > 0
      ? Math.min(99, Math.max(1, Math.round((totalTokens / (totalTokens + Math.max(1, keys * 6))) * 100)))
      : 0;
  const badgeText = computeBadge({
    keys,
    peakKpm: stats?.peakKpm || 0,
    strikes: stats?.strikes || 0,
    aiTotal: aiTurns,
    totalTokens,
  });
  const funFact = computeFunFact({ totalTokens, outputTokens, keys });

  // 背景深色极光渐变
  const bgGrad = c.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, "#080e1f");
  bgGrad.addColorStop(0.5, pal.a);
  bgGrad.addColorStop(1, pal.b);
  c.fillStyle = bgGrad;
  c.fillRect(0, 0, W, H);

  // 光晕与点阵纹理
  const glow1 = c.createRadialGradient(210, 290, 20, 210, 290, 320);
  glow1.addColorStop(0, `${pal.glow}55`);
  glow1.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = glow1;
  c.fillRect(0, 0, W, H);

  const glow2 = c.createRadialGradient(820, 95, 10, 820, 95, 300);
  glow2.addColorStop(0, `${pal.accent}33`);
  glow2.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = glow2;
  c.fillRect(0, 0, W, H);

  c.fillStyle = "rgba(255, 255, 255, 0.045)";
  for (let gx = 24; gx < W; gx += 26) {
    for (let gy = 24; gy < H; gy += 26) {
      c.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  // 外层玻璃卡片框架
  drawRoundedRect(c, 22, 22, W - 44, H - 44, 26);
  c.fillStyle = "rgba(10, 16, 32, 0.48)";
  c.fill();
  c.lineWidth = 1.2;
  c.strokeStyle = "rgba(255, 255, 255, 0.16)";
  c.stroke();

  // 左侧：3D 桌宠实时快照展示区 + 趣味金句条
  const px = 42;
  const py = 42;
  const pw = 344;
  const ph = 516;
  drawRoundedRect(c, px, py, pw, ph, 20);
  const stageBg = c.createLinearGradient(px, py, px, py + ph);
  stageBg.addColorStop(0, "rgba(255, 255, 255, 0.08)");
  stageBg.addColorStop(1, "rgba(10, 16, 32, 0.62)");
  c.fillStyle = stageBg;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = "rgba(255, 255, 255, 0.14)";
  c.stroke();

  c.save();
  drawRoundedRect(c, px, py, pw, ph, 20);
  c.clip();
  const pedGlow = c.createRadialGradient(px + pw / 2, py + ph * 0.66, 12, px + pw / 2, py + ph * 0.66, 175);
  pedGlow.addColorStop(0, `${pal.glow}68`);
  pedGlow.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = pedGlow;
  c.fillRect(px, py, pw, ph);

  if (petCanvas && petCanvas.width > 0 && petCanvas.height > 0) {
    const scale = Math.min((pw - 18) / petCanvas.width, (ph - 148) / petCanvas.height);
    const dw = petCanvas.width * scale;
    const dh = petCanvas.height * scale;
    const dx = px + (pw - dw) * 0.5;
    const dy = py + (ph - 106 - dh) * 0.5 + 8;
    try {
      c.drawImage(petCanvas, dx, dy, dw, dh);
    } catch {}
  }
  c.restore();

  // 左侧底部趣味换算标语 + 角色名称条
  c.textBaseline = "middle";
  drawRoundedRect(c, px + 16, py + ph - 102, pw - 32, 34, 10);
  c.fillStyle = "rgba(56, 189, 248, 0.14)";
  c.fill();
  c.strokeStyle = "rgba(125, 211, 252, 0.28)";
  c.stroke();
  c.textAlign = "center";
  c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#e0f2fe";
  c.fillText(funFact, px + pw / 2, py + ph - 85, pw - 48);

  drawRoundedRect(c, px + 16, py + ph - 58, pw - 32, 40, 12);
  c.fillStyle = "rgba(15, 23, 42, 0.80)";
  c.fill();
  c.strokeStyle = "rgba(255, 255, 255, 0.14)";
  c.stroke();
  c.textAlign = "left";
  c.font = "600 13px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#f8fafc";
  c.fillText(pal.sub, px + 28, py + ph - 38);
  if (themeName) {
    c.textAlign = "right";
    c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = "#7dd3fc";
    c.fillText(`🎨 ${themeName}`, px + pw - 28, py + ph - 38);
  }

  // 右侧：高传播力战报遥测区
  const rx = 410;
  const ry = 46;
  const rw = 508;

  c.textAlign = "left";
  c.font = "700 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
  c.fillStyle = "#7dd3fc";
  c.fillText("VIBE CODING DAILY REPORT", rx, ry + 12);

  c.font = "800 26px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#ffffff";
  c.fillText("今日桌面编码战报", rx, ry + 42);

  c.font = "700 12.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  const badgeW = Math.max(118, c.measureText(badgeText).width + 26);
  drawRoundedRect(c, rx + rw - badgeW, ry + 2, badgeW, 30, 15);
  c.fillStyle = `${pal.accent}33`;
  c.fill();
  c.strokeStyle = `${pal.accent}99`;
  c.stroke();
  c.fillStyle = "#fef3c7";
  c.textAlign = "center";
  c.fillText(badgeText, rx + rw - badgeW / 2, ry + 17);

  c.textAlign = "right";
  c.font = "500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace";
  c.fillStyle = "rgba(226, 232, 240, 0.72)";
  c.fillText(stats?.date || todayKey(), rx + rw, ry + 47);

  // 双主指标Hero卡：今日 AI Token 消耗 + 今日敲键数
  const heroY = ry + 72;
  const heroH = 136;
  drawRoundedRect(c, rx, heroY, rw, heroH, 18);
  const heroGrad = c.createLinearGradient(rx, heroY, rx + rw, heroY + heroH);
  heroGrad.addColorStop(0, "rgba(56, 189, 248, 0.20)");
  heroGrad.addColorStop(0.55, "rgba(37, 99, 235, 0.14)");
  heroGrad.addColorStop(1, "rgba(139, 92, 246, 0.16)");
  c.fillStyle = heroGrad;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = "rgba(125, 211, 252, 0.36)";
  c.stroke();

  // 左半：今日消耗 Token
  c.textAlign = "left";
  c.font = "600 12.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#bae6fd";
  c.fillText("今日 AI 消耗 Token（本地实测）", rx + 20, heroY + 26);

  c.font = "800 44px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  c.fillStyle = totalTokens > 0 ? "#ffffff" : "#94a3b8";
  c.fillText(totalTokens > 0 ? formatTokens(totalTokens) : "0", rx + 20, heroY + 74);

  c.font = "500 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "rgba(226, 232, 240, 0.80)";
  c.fillText(
    totalTokens > 0
      ? `输出 ${formatTokens(outputTokens)} · 缓存 ${formatTokens(cacheTokens)}`
      : "使用 Claude / Codex / Antigravity 自动统计",
    rx + 20,
    heroY + 112,
  );

  // 分割线
  c.strokeStyle = "rgba(255, 255, 255, 0.14)";
  c.beginPath();
  c.moveTo(rx + 268, heroY + 20);
  c.lineTo(rx + 268, heroY + heroH - 20);
  c.stroke();

  // 右半：今日手敲按键 + 含 AI 量
  c.font = "600 12.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#fde68a";
  c.fillText("今日亲手敲击按键", rx + 288, heroY + 26);

  c.font = "800 42px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  c.fillStyle = "#ffffff";
  const keyStr = keys.toLocaleString();
  c.fillText(keyStr, rx + 288, heroY + 74, 175);

  c.font = "500 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "rgba(226, 232, 240, 0.80)";
  c.fillText(`巅峰 ${stats?.peakKpm || 0} KPM · 含 AI 量 ${aiRatio}%`, rx + 288, heroY + 112);

  // 中间条：AI 算力分布对比进度条
  const barCardY = heroY + heroH + 14;
  const barCardH = 88;
  drawRoundedRect(c, rx, barCardY, rw, barCardH, 16);
  c.fillStyle = "rgba(15, 23, 42, 0.56)";
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = "rgba(255, 255, 255, 0.11)";
  c.stroke();

  c.textAlign = "left";
  c.font = "600 12px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#cbd5e1";
  c.fillText("AI 战力分布", rx + 18, barCardY + 23);

  c.textAlign = "right";
  c.font = "500 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "#94a3b8";
  c.fillText(
    tools.length ? `主力引擎：${topToolName} · 共 ${aiTurns} 次交互` : "本地自动探测 9+ AI 助手（绝不上传内容）",
    rx + rw - 18,
    barCardY + 23,
  );

  // 堆叠条形图
  const trackX = rx + 18;
  const trackY = barCardY + 41;
  const trackW = rw - 36;
  const trackH = 12;
  drawRoundedRect(c, trackX, trackY, trackW, trackH, 6);
  c.fillStyle = "rgba(255, 255, 255, 0.08)";
  c.fill();

  if (tools.length && totalTokens > 0) {
    c.save();
    drawRoundedRect(c, trackX, trackY, trackW, trackH, 6);
    c.clip();
    let curX = trackX;
    tools.slice(0, 3).forEach((tool, idx) => {
      const segW = Math.max(8, (tool.total_tokens / totalTokens) * trackW);
      c.fillStyle = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
      c.fillRect(curX, trackY, segW, trackH);
      curX += segW + 1.5;
    });
    c.restore();

    // 图例文字
    c.textAlign = "left";
    let lx = trackX;
    tools.slice(0, 3).forEach((tool, idx) => {
      const col = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
      c.beginPath();
      c.arc(lx + 4, barCardY + 70, 4, 0, Math.PI * 2);
      c.fillStyle = col;
      c.fill();
      c.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
      c.fillStyle = "#e2e8f0";
      const pct = Math.max(1, Math.round((tool.total_tokens / totalTokens) * 100));
      const label = `${tool.name} ${formatTokens(tool.total_tokens)} (${pct}%)`;
      c.fillText(label, lx + 13, barCardY + 70);
      lx += Math.min(180, c.measureText(label).width + 28);
    });
  } else {
    c.textAlign = "left";
    c.font = "500 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = "#94a3b8";
    c.fillText("暂无今日 AI Token 记录 — 开始一段 AI 对话后会实时汇总展示", trackX, barCardY + 70);
  }

  // 底部 3 栏小卡片
  const tiles = [
    {
      label: "AI 对话轮次",
      value: `${aiTurns} 轮`,
      sub: `主力 · ${topToolName}`,
      tint: "#38bdf8",
    },
    {
      label: "桌宠治愈互动",
      value: `摸头 ${stats?.pets || 0}`,
      sub: (stats?.strikes || 0) > 0 ? `被敲罢工 ${stats.strikes} 次` : "情绪稳定 · 0 罢工",
      tint: "#f472b6",
    },
    {
      label: "隐私零上传",
      value: "100% 本地",
      sub: "输密码自动捂眼熔断",
      tint: "#4ade80",
    },
  ];

  const tileGap = 12;
  const tileW = (rw - tileGap * 2) / 3;
  const tileH = 112;
  const gridY = barCardY + barCardH + 14;

  tiles.forEach((tile, i) => {
    const tx = rx + i * (tileW + tileGap);
    const ty = gridY;
    drawRoundedRect(c, tx, ty, tileW, tileH, 16);
    c.fillStyle = "rgba(15, 23, 42, 0.56)";
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = "rgba(255, 255, 255, 0.11)";
    c.stroke();

    c.beginPath();
    c.arc(tx + 16, ty + 23, 4, 0, Math.PI * 2);
    c.fillStyle = tile.tint;
    c.fill();

    c.textAlign = "left";
    c.font = "500 11.5px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = "#cbd5e1";
    c.fillText(tile.label, tx + 26, ty + 24);

    c.font = "800 22px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = "#f8fafc";
    c.fillText(tile.value, tx + 15, ty + 58, tileW - 26);

    c.font = "500 11px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    c.fillStyle = "rgba(203, 213, 225, 0.72)";
    c.fillText(tile.sub, tx + 15, ty + 88, tileW - 26);
  });

  // 底部品牌水印栏
  const footY = gridY + tileH + 26;
  c.textAlign = "left";
  c.font = "600 12px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
  c.fillStyle = "rgba(226, 232, 240, 0.78)";
  c.fillText(`VibePaw v${appVersion} · Open Source (GPL-3.0)`, rx, footY);

  c.textAlign = "right";
  c.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
  c.fillStyle = "#7dd3fc";
  c.fillText("arongjun.github.io/VibePaw", rx + rw, footY);

  return out.toDataURL("image/png");
}

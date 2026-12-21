// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { buildShareCaption, computeVibeAchievements, formatTokens, getEditorialToolColor, getEditorialToolLabel, todayKey } from "./vibe-card.js";

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});

const STATS_PREFIX = "vibepaw.stats.";
const PAYOFF_IDX_KEY = "vibepaw.payoffIdx";
const SVG_NS = "http://www.w3.org/2000/svg";
const THEME_MODES = ["auto", "light", "dark"];
const TOOL_COLORS = { antigravity: "#c99a4c", claude: "#c87158", codex: "#5f9c80", orca: "#2da89b", cursor: "var(--vw-cursor-color)", grok: "var(--vw-grok-color)" };

const rankEl = document.getElementById("vw-rank");
const keysEl = document.getElementById("vw-keys");
const keysWordsEl = document.getElementById("vw-keys-words");
const keysSubEl = document.getElementById("vw-keys-sub");
const tokensEl = document.getElementById("vw-tokens");
const tokensWordsEl = document.getElementById("vw-tokens-words");
const tokensSubEl = document.getElementById("vw-tokens-sub");
const trackEl = document.getElementById("vw-track");
const legendEl = document.getElementById("vw-legend");
const leverageEl = document.getElementById("vw-leverage");
const payoffEl = document.getElementById("vw-payoff");
const payoffTagEl = document.getElementById("vw-payoff-tag");
const payoffHeadEl = document.getElementById("vw-payoff-head");
const payoffCycleEl = document.getElementById("vw-payoff-cycle");
const payoffGridEl = document.getElementById("vw-payoff-grid");
const toolsEl = document.querySelector(".vw-tools");
const drawerEl = document.getElementById("vw-drawer");

const btnShare = document.getElementById("btn-share");
const btnFootShare = document.getElementById("btn-foot-share");
const btnFootCopy = document.getElementById("btn-foot-copy");
const btnFootCopyTxt = document.getElementById("btn-foot-copy-txt");
const btnTheme = document.getElementById("btn-theme");
const btnSize = document.getElementById("btn-size");
const btnTop = document.getElementById("btn-top");
const btnOpts = document.getElementById("btn-opts");
const btnClose = document.getElementById("btn-close");
const vwdClose = document.getElementById("vwd-close");

const themeSegEl = document.getElementById("vw-theme-seg");
const optOpacity = document.getElementById("opt-opacity");
const optOpacityVal = document.getElementById("opt-opacity-val");
const optAutoOpen = document.getElementById("opt-auto-open");
const optOnTop = document.getElementById("opt-on-top");
const optCompact = document.getElementById("opt-compact");

const darkMql = window.matchMedia?.("(prefers-color-scheme: dark)");
let osThemeHint = null;
let prefs = { auto_open: false, always_on_top: false, compact: false, theme: "auto", opacity: 92 };
let aiUsage = null;
let demoStats = null;
let perspectiveIdx = (() => {
  try { return Math.max(0, Number(localStorage.getItem(PAYOFF_IDX_KEY)) || 0); } catch { return 0; }
})();
let lastShareCaption = "";
let copyFeedbackTimer = 0;

function normalizeThemeMode(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "light" || s === "frost") return "light";
  if (s === "dark" || s === "obsidian") return "dark";
  return "auto";
}

function normalizeOpacity(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 92;
  return Math.max(65, Math.min(100, Math.round(n)));
}

function detectSystemTheme() {
  if (osThemeHint === "light" || osThemeHint === "dark") return osThemeHint;
  return darkMql?.matches ? "dark" : "light";
}

function resolvedTheme() {
  const mode = normalizeThemeMode(prefs.theme);
  return mode === "auto" ? detectSystemTheme() : mode;
}

function buildThemeIcon(mode) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  if (mode === "light") {
    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("cx", "8");
    c.setAttribute("cy", "8");
    c.setAttribute("r", "2.8");
    svg.appendChild(c);
    const rays = document.createElementNS(SVG_NS, "path");
    rays.setAttribute("d", "M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1");
    svg.appendChild(rays);
  } else if (mode === "dark") {
    const moon = document.createElementNS(SVG_NS, "path");
    moon.setAttribute("d", "M12.8 9.8A5.2 5.2 0 0 1 6.2 3.2a5.4 5.4 0 1 0 6.6 6.6z");
    svg.appendChild(moon);
  } else {
    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("cx", "8");
    c.setAttribute("cy", "8");
    c.setAttribute("r", "5.4");
    svg.appendChild(c);
    const half = document.createElementNS(SVG_NS, "path");
    half.setAttribute("d", "M8 2.6a5.4 5.4 0 0 1 0 10.8V2.6z");
    half.setAttribute("fill", "currentColor");
    half.setAttribute("stroke", "none");
    svg.appendChild(half);
  }
  return svg;
}

function applyAppearance() {
  const mode = normalizeThemeMode(prefs.theme);
  const opacity = normalizeOpacity(prefs.opacity);
  prefs.theme = mode;
  prefs.opacity = opacity;

  const resolved = resolvedTheme();
  document.body.classList.toggle("resolved-light", resolved === "light");
  document.body.classList.toggle("resolved-dark", resolved !== "light");
  document.documentElement.style.setProperty("--card-alpha", (opacity / 100).toFixed(2));
  for (const id of ["cursor", "grok"]) {
    document.documentElement.style.setProperty(`--vw-${id}-color`, getEditorialToolColor(id, resolved));
  }

  if (btnTheme) {
    btnTheme.replaceChildren(buildThemeIcon(mode));
    const resolvedCn = resolved === "light" ? "浅色" : "深色";
    btnTheme.title =
      mode === "auto"
        ? `外观：跟随系统（当前${resolvedCn}）· 点击切换`
        : mode === "light"
          ? "外观：浅色模式 · 点击切换"
          : "外观：深色模式 · 点击切换";
    btnTheme.classList.toggle("active", mode !== "auto");
  }
  if (themeSegEl) {
    themeSegEl.querySelectorAll("[data-theme]").forEach((btn) => {
      const on = btn.dataset.theme === mode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
    });
  }
  if (optOpacity) optOpacity.value = String(opacity);
  if (optOpacityVal) optOpacityVal.textContent = `${opacity}%`;
}

function readLocalStats() {
  if (demoStats) return demoStats;
  const fallback = { keys: 0, clicks: 0, peakKpm: 0, pets: 0, strikes: 0, focusMins: 0, streakDays: 0, milestones: [], aiRounds: {} };
  try {
    const raw = localStorage.getItem(STATS_PREFIX + todayKey());
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? { ...fallback, ...parsed } : fallback;
  } catch {
    return fallback;
  }
}

function applyPrefs(next) {
  if (!next) return;
  prefs = {
    ...prefs,
    ...next,
    theme: normalizeThemeMode(next.theme ?? prefs.theme),
    opacity: normalizeOpacity(next.opacity ?? prefs.opacity),
  };
  applyAppearance();
  document.body.classList.toggle("compact", !!prefs.compact);
  btnTop.classList.toggle("active", !!prefs.always_on_top);
  btnTop.title = prefs.always_on_top ? "当前：悬浮置顶（点击贴合桌面）" : "当前：贴合桌面层（点击悬浮置顶）";
  optAutoOpen.checked = !!prefs.auto_open;
  optOnTop.checked = !!prefs.always_on_top;
  optCompact.checked = !!prefs.compact;
}

let lastRenderSig = "";

function renderMetrics(force = false) {
  const st = readLocalStats();
  const keys = Number(st.keys) || 0;
  const clicks = Number(st.clicks) || 0;
  const peakKpm = Number(st.peakKpm) || 0;
  const pets = Number(st.pets) || 0;
  const strikes = Number(st.strikes) || 0;
  const focusMins = Number(st.focusMins) || 0;
  const streakDays = Number(st.streakDays) || 0;
  const aiRoundsTotal = Object.values(st.aiRounds || {}).reduce((a, b) => a + (Number(b) || 0), 0);

  const totalTokens = Number(aiUsage?.total_tokens) || 0;
  const inputTokens = Number(aiUsage?.input_tokens) || 0;
  const outputTokens = Number(aiUsage?.output_tokens) || 0;
  const cacheTokens = Number(aiUsage?.cache_tokens) || 0;
  const aiTurns = Math.max(Number(aiUsage?.total_turns) || 0, aiRoundsTotal);
  const tools = Array.isArray(aiUsage?.tools) ? aiUsage.tools : [];
  const compact = document.body.classList.contains("compact") ? 1 : 0;
  const toolsSig = tools.slice(0, 3).map((t) => `${t.id}:${t.name}:${t.total_tokens}`).join(",");
  const sig = `${st.date || ""}|${keys}|${clicks}|${peakKpm}|${pets}|${strikes}|${focusMins}|${streakDays}|${aiTurns}|${totalTokens}|${outputTokens}|${cacheTokens}|${toolsSig}|${perspectiveIdx}|${compact}`;
  if (!force && sig === lastRenderSig) return;
  lastRenderSig = sig;

  const ach = computeVibeAchievements({
    keys,
    clicks,
    peakKpm,
    pets,
    strikes,
    focusMins,
    streakDays,
    aiTurns,
    totalTokens,
    inputTokens,
    outputTokens,
    cacheTokens,
    estCostUsd: aiUsage?.est_cost_usd ?? null,
    cacheSavedUsd: aiUsage?.cache_saved_usd ?? null,
    perspectiveIndex: perspectiveIdx,
  });

  lastShareCaption = buildShareCaption({
    stats: { ...st, aiTotal: aiTurns },
    aiUsage,
    perspectiveIndex: ach.activeIndex,
  });

  const cleanBadge = String(ach.badge || "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, "").trim() || "桌面拍档";
  rankEl.textContent = cleanBadge;
  rankEl.title = cleanBadge;

  keysEl.textContent = keys.toLocaleString();
  if (keysWordsEl) {
    if (keys > 0 && ach.handChars > 0) {
      keysWordsEl.hidden = false;
      keysWordsEl.textContent = `≈${ach.handWordsCompact}`;
      keysWordsEl.title = `按中英/代码混合约 2.5 键/字估算：${keys.toLocaleString()} 键 ≈ ${ach.handWordsText}（约 ${ach.handLines} 行输入）`;
    } else {
      keysWordsEl.hidden = true;
    }
  }
  keysSubEl.textContent =
    clicks > 0
      ? `峰值 ${peakKpm} KPM · 点击 ${clicks.toLocaleString()}`
      : focusMins > 0
        ? `峰值 ${peakKpm} KPM · 专注 ${focusMins}m`
        : `峰值 ${peakKpm} KPM · 摸头 ${pets}`;
  keysSubEl.title =
    keys > 0 || clicks > 0
      ? `今日手敲 ${keys.toLocaleString()} 键（约 ${ach.handWordsText}）· 鼠标点击 ${clicks.toLocaleString()} 次 · 峰值 ${peakKpm} KPM · 摸头 ${pets}`
      : keysSubEl.textContent;

  tokensEl.textContent = totalTokens > 0 ? formatTokens(totalTokens) : "0";
  if (tokensWordsEl) {
    if (outputTokens > 0 && ach.aiOutputChars > 0) {
      tokensWordsEl.hidden = false;
      tokensWordsEl.textContent = `写${ach.aiWordsCompact}`;
      tokensWordsEl.title = `AI 今日共输出 ${formatTokens(outputTokens)} Token，按约 0.8 字/Token 估算约 ${ach.aiWordsText}（约 ${ach.aiLines} 行代码/文档）`;
    } else {
      tokensWordsEl.hidden = true;
    }
  }
  tokensSubEl.textContent =
    totalTokens > 0
      ? `入 ${formatTokens(ach.inputTokens)} · 缓 ${formatTokens(ach.cacheTokens)} · 出 ${formatTokens(ach.outputTokens)}`
      : focusMins > 0
        ? `专注 ${focusMins}m · 自动汇总 AI`
        : streakDays >= 2
          ? `陪伴第 ${streakDays} 天 · 自动汇总 AI`
          : "使用 Claude / Codex / Grok CLI 等自动汇总";
  tokensSubEl.title =
    totalTokens > 0
      ? `总计 ${formatTokens(totalTokens)} Token（${aiTurns} 次调用）· 新增输入 ${formatTokens(ach.inputTokens)} · 缓存复用 ${formatTokens(ach.cacheTokens)} (${ach.cacheHitPct}%) · 模型输出 ${formatTokens(ach.outputTokens)}`
      : tokensSubEl.textContent;

  if (tools.length && totalTokens > 0) {
    trackEl.replaceChildren(
      ...tools.slice(0, 3).map((tool, idx) => {
        const seg = document.createElement("div");
        seg.className = "vw-seg";
        const pct = Math.max(4, Math.round((tool.total_tokens / totalTokens) * 100));
        const baseColor = TOOL_COLORS[tool.id] || (idx === 0 ? "#c99a4c" : "#8b7c6e");
        seg.style.width = `${pct}%`;
        seg.style.background = baseColor;
        seg.title = `${getEditorialToolLabel(tool)}: ${formatTokens(tool.total_tokens)} (${pct}%)`;
        return seg;
      }),
    );
    legendEl.replaceChildren(
      ...tools.slice(0, 3).map((tool, idx) => {
        const item = document.createElement("span");
        item.className = "vw-leg-item";
        const dot = document.createElement("i");
        dot.className = "vw-leg-dot";
        dot.style.background = TOOL_COLORS[tool.id] || (idx === 0 ? "#c99a4c" : "#8b7c6e");
        const pct = Math.max(1, Math.round((tool.total_tokens / totalTokens) * 100));
        item.append(dot, document.createTextNode(`${getEditorialToolLabel(tool)} ${pct}%`));
        return item;
      }),
    );
  } else {
    trackEl.replaceChildren();
    legendEl.textContent =
      focusMins > 0 || clicks > 0
        ? `今日专注 ${focusMins}m · 鼠标点击 ${clicks.toLocaleString()} 次`
        : "等待本机 Claude / Codex / Antigravity / Orca / Grok CLI 对话活动…";
  }

  if (leverageEl) {
    if (ach.leverage >= 2) {
      leverageEl.hidden = false;
      leverageEl.textContent = `1字⇄AI ${ach.leverage.toLocaleString()}字`;
      leverageEl.title = `手打约 ${ach.handWordsText}，撬动 AI 输出约 ${ach.aiWordsText}（平均手打 1 字撬动 AI 写 ${ach.leverage.toLocaleString()} 字）`;
    } else if (aiTurns > 0) {
      leverageEl.hidden = false;
      leverageEl.textContent = `共 ${aiTurns} 轮`;
      leverageEl.title = `今日累计完成 ${aiTurns} 轮 AI 协同交互`;
    } else if (streakDays >= 2) {
      leverageEl.hidden = false;
      leverageEl.textContent = `陪伴第 ${streakDays} 天`;
      leverageEl.title = `已连续陪伴第 ${streakDays} 天`;
    } else {
      leverageEl.hidden = true;
    }
  }

  // 渲染「今日劳动成果换算」高光区（多阶梯多角度可切换）
  const pList = ach.perspectives.length ? ach.perspectives : [ach.primary];
  const curP = ach.primary;
  if (payoffTagEl) payoffTagEl.textContent = curP.tag || "今日收获";
  if (payoffCycleEl) {
    payoffCycleEl.hidden = pList.length <= 1;
    payoffCycleEl.textContent = `${ach.activeIndex + 1}/${pList.length} ↻`;
  }
  if (document.body.classList.contains("compact")) {
    payoffHeadEl.textContent = ach.compactLine;
  } else {
    const emph = document.createElement("strong");
    emph.textContent = curP.emphasis;
    payoffHeadEl.replaceChildren(
      document.createTextNode(curP.prefix),
      emph,
      document.createTextNode(curP.suffix || ""),
    );
  }
  payoffHeadEl.title = `${curP.prefix}${curP.emphasis}${curP.suffix || ""}（点击切换 ${pList.length} 种成果换算视角）`;

  payoffGridEl.replaceChildren(
    ...ach.cards.map((c) => {
      const chip = document.createElement("div");
      chip.className = `vwp-chip tone-${c.tone || "sky"}`;
      chip.title = c.tooltip || `${c.label}：${c.value}（${c.sub}）`;
      const v = document.createElement("strong");
      v.className = "vwp-chip-val";
      v.textContent = c.value;
      const l = document.createElement("span");
      l.className = "vwp-chip-lbl";
      l.textContent = c.shortLabel || c.label;
      chip.append(v, l);
      return chip;
    }),
  );
}

async function refreshAiTokens() {
  if (!T || demoStats) return;
  const d = new Date();
  const sinceMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  aiUsage = await invoke("get_daily_ai_usage", { sinceMs }).catch(() => aiUsage);
  renderMetrics();
}

async function updateOpts(patch) {
  if (patch.theme !== undefined || patch.opacity !== undefined) {
    applyPrefs({ ...prefs, ...patch });
  }
  if (!T) {
    applyPrefs({ ...prefs, ...patch });
    renderMetrics();
    return;
  }
  const next = await invoke("set_vibe_widget_options", patch).catch(() => null);
  if (next) {
    applyPrefs(next);
    renderMetrics();
  }
}

function openShareReport() {
  invoke("request_vibe_card_refresh", { posterTheme: resolvedTheme(), nextAngle: false }).catch(() => {});
}

async function copyShareCaption() {
  const text = lastShareCaption || buildShareCaption({ stats: readLocalStats(), aiUsage });
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    btnFootCopy?.classList.add("copied");
    if (btnFootCopyTxt) btnFootCopyTxt.textContent = "已复制 ✓";
    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(() => {
      btnFootCopy?.classList.remove("copied");
      if (btnFootCopyTxt) btnFootCopyTxt.textContent = "复制文案";
    }, 1800);
  } catch {}
}

btnShare.addEventListener("click", openShareReport);
btnFootShare?.addEventListener("click", openShareReport);
btnFootCopy?.addEventListener("click", copyShareCaption);
document.querySelector(".vw-promo")?.addEventListener("click", (e) => {
  if (!T) return;
  e.preventDefault();
  invoke("open_external_url", { url: "https://vibepaw.app" }).catch(() => {});
});
payoffEl?.addEventListener("click", () => {
  perspectiveIdx += 1;
  try { localStorage.setItem(PAYOFF_IDX_KEY, String(perspectiveIdx)); } catch {}
  renderMetrics();
});

btnTheme.addEventListener("click", () => {
  const idx = THEME_MODES.indexOf(normalizeThemeMode(prefs.theme));
  updateOpts({ theme: THEME_MODES[(idx + 1) % THEME_MODES.length] });
});
themeSegEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-theme]");
  if (!btn) return;
  updateOpts({ theme: btn.dataset.theme });
});
let opacitySaveTimer = 0;
optOpacity?.addEventListener("input", () => {
  const v = normalizeOpacity(optOpacity.value);
  prefs.opacity = v;
  applyAppearance();
  clearTimeout(opacitySaveTimer);
  opacitySaveTimer = setTimeout(() => updateOpts({ opacity: v }), 160);
});
optOpacity?.addEventListener("change", () => {
  clearTimeout(opacitySaveTimer);
  updateOpts({ opacity: normalizeOpacity(optOpacity.value) });
});

btnSize.addEventListener("click", () => updateOpts({ compact: !prefs.compact }));
btnTop.addEventListener("click", () => updateOpts({ alwaysOnTop: !prefs.always_on_top }));
btnOpts.addEventListener("click", () => {
  drawerEl.hidden = !drawerEl.hidden;
  toolsEl.classList.toggle("force-show", !drawerEl.hidden);
});
vwdClose.addEventListener("click", () => {
  drawerEl.hidden = true;
  toolsEl.classList.remove("force-show");
});
btnClose.addEventListener("click", () => T?.window?.getCurrentWindow?.().close?.());

optAutoOpen.addEventListener("change", () => updateOpts({ autoOpen: optAutoOpen.checked }));
optOnTop.addEventListener("change", () => updateOpts({ alwaysOnTop: optOnTop.checked }));
optCompact.addEventListener("change", () => updateOpts({ compact: optCompact.checked }));
drawerEl.addEventListener("click", (e) => {
  const b = e.target.closest("[data-snap]");
  if (b) updateOpts({ snap: b.dataset.snap });
});

let moveTimer = 0;
if (T?.window?.getCurrentWindow) {
  try {
    const win = T.window.getCurrentWindow();
    win.theme?.().then((t) => {
      if (t === "light" || t === "dark") {
        osThemeHint = t;
        applyAppearance();
      }
    }).catch(() => {});
    win.onThemeChanged?.(({ payload }) => {
      if (payload === "light" || payload === "dark") {
        osThemeHint = payload;
        applyAppearance();
      }
    }).catch?.(() => {});
    win.onMoved(async ({ payload }) => {
      clearTimeout(moveTimer);
      moveTimer = setTimeout(async () => {
        const f = (await win.scaleFactor().catch(() => 1)) || 1;
        invoke("set_vibe_widget_options", { pos: [payload.x / f, payload.y / f] }).catch(() => {});
      }, 350);
    });
  } catch {}
}
darkMql?.addEventListener?.("change", (e) => {
  osThemeHint = e.matches ? "dark" : "light";
  applyAppearance();
});

document.getElementById("vw-card")?.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || e.target.closest("button, a, input, select, textarea, label, .vw-drawer, .vw-payoff")) return;
  e.preventDefault();
  invoke("start_drag").catch(() => {});
});

window.addEventListener("storage", (e) => {
  if (e.key === PAYOFF_IDX_KEY) {
    perspectiveIdx = Math.max(0, Number(e.newValue) || 0);
    renderMetrics();
  } else if (e.key && e.key.startsWith(STATS_PREFIX)) {
    renderMetrics();
  }
});
listen("vibe-widget-prefs", (e) => {
  applyPrefs(e.payload);
  renderMetrics();
});

window.__VIBEPAW_VIBE_WIDGET_DEBUG = {
  setDemo: (st, usage, nextPrefs) => {
    demoStats = st || null;
    if (usage !== undefined) aiUsage = usage;
    if (nextPrefs) applyPrefs(nextPrefs);
    renderMetrics();
  },
  openDrawer: (on = true) => {
    drawerEl.hidden = !on;
    toolsEl.classList.toggle("force-show", !!on);
  },
  setSystemTheme: (t) => {
    osThemeHint = t === "light" || t === "dark" ? t : null;
    applyAppearance();
  },
  cyclePerspective: () => {
    perspectiveIdx += 1;
    renderMetrics();
  },
};

applyAppearance();
if (T) {
  invoke("get_vibe_widget_prefs").then((p) => {
    applyPrefs(p);
    renderMetrics();
  }).catch(() => {});
  refreshAiTokens();
}
renderMetrics(true);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    renderMetrics(true);
    refreshAiTokens();
  }
});
setInterval(() => {
  if (!document.hidden) renderMetrics();
}, 1500);
setInterval(() => {
  if (!document.hidden) refreshAiTokens();
}, 15000);

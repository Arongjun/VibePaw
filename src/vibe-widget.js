// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const emit = T?.event?.emit ?? (async () => {});
const listen = T?.event?.listen ?? (async () => () => {});

const STATS_PREFIX = "vibepaw.stats.";
const THEMES = ["aurora", "frost", "obsidian"];
const TOOL_COLORS = { antigravity: "#38bdf8", claude: "#fb923c", codex: "#34d399" };

const rankEl = document.getElementById("vw-rank");
const keysEl = document.getElementById("vw-keys");
const keysSubEl = document.getElementById("vw-keys-sub");
const tokensEl = document.getElementById("vw-tokens");
const tokensSubEl = document.getElementById("vw-tokens-sub");
const trackEl = document.getElementById("vw-track");
const legendEl = document.getElementById("vw-legend");
const factEl = document.getElementById("vw-fact");
const toolsEl = document.querySelector(".vw-tools");
const drawerEl = document.getElementById("vw-drawer");

const btnShare = document.getElementById("btn-share");
const btnTheme = document.getElementById("btn-theme");
const btnSize = document.getElementById("btn-size");
const btnTop = document.getElementById("btn-top");
const btnOpts = document.getElementById("btn-opts");
const btnClose = document.getElementById("btn-close");
const vwdClose = document.getElementById("vwd-close");

const optAutoOpen = document.getElementById("opt-auto-open");
const optOnTop = document.getElementById("opt-on-top");
const optCompact = document.getElementById("opt-compact");

let prefs = { auto_open: false, always_on_top: false, compact: false, theme: "aurora" };
let aiUsage = null;
let demoStats = null;

function todayKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}K`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(2)}K`;
  return String(num);
}

function readLocalStats() {
  if (demoStats) return demoStats;
  try {
    const raw = localStorage.getItem(STATS_PREFIX + todayKey());
    if (!raw) return { keys: 0, peakKpm: 0, pets: 0, strikes: 0, aiRounds: {} };
    return JSON.parse(raw) || { keys: 0, peakKpm: 0, pets: 0, strikes: 0, aiRounds: {} };
  } catch {
    return { keys: 0, peakKpm: 0, pets: 0, strikes: 0, aiRounds: {} };
  }
}

function computeRank(keys, peakKpm, strikes, aiTotal, totalTokens) {
  if (totalTokens >= 50_000_000) return "Token 焚烧炉 🔥";
  if (totalTokens >= 10_000_000) return "赛博包工头 👑";
  if (strikes >= 3 || peakKpm >= 260) return "把宠敲罢工了 💢";
  if (totalTokens >= 1_000_000 || keys >= 5000) return "Vibe 架构师 ⚡";
  if (totalTokens >= 100_000 || keys >= 1000 || aiTotal >= 2) return "人机合一中 ✨";
  if (keys >= 100) return "热身写码中 ☕";
  return "佛系陪伴中 🐾";
}

function applyPrefs(next) {
  if (!next) return;
  prefs = { ...prefs, ...next };
  const theme = THEMES.includes(prefs.theme) ? prefs.theme : "aurora";
  document.body.classList.remove("theme-aurora", "theme-frost", "theme-obsidian");
  document.body.classList.add(`theme-${theme}`);
  document.body.classList.toggle("compact", !!prefs.compact);
  btnTop.classList.toggle("active", !!prefs.always_on_top);
  btnTop.title = prefs.always_on_top ? "当前：悬浮置顶（点击贴合桌面）" : "当前：贴合桌面层（点击悬浮置顶）";
  optAutoOpen.checked = !!prefs.auto_open;
  optOnTop.checked = !!prefs.always_on_top;
  optCompact.checked = !!prefs.compact;
}

function renderMetrics() {
  const st = readLocalStats();
  const keys = Number(st.keys) || 0;
  const peakKpm = Number(st.peakKpm) || 0;
  const pets = Number(st.pets) || 0;
  const strikes = Number(st.strikes) || 0;
  const aiRoundsTotal = Object.values(st.aiRounds || {}).reduce((a, b) => a + (Number(b) || 0), 0);

  const totalTokens = Number(aiUsage?.total_tokens) || 0;
  const outputTokens = Number(aiUsage?.output_tokens) || 0;
  const cacheTokens = Number(aiUsage?.cache_tokens) || 0;
  const aiTurns = Math.max(Number(aiUsage?.total_turns) || 0, aiRoundsTotal);
  const tools = Array.isArray(aiUsage?.tools) ? aiUsage.tools : [];

  const rank = computeRank(keys, peakKpm, strikes, aiTurns, totalTokens);
  rankEl.textContent = rank;
  rankEl.title = rank;

  keysEl.textContent = keys.toLocaleString();
  keysSubEl.textContent = `峰值 ${peakKpm} KPM · 摸头 ${pets}`;
  keysSubEl.title = keysSubEl.textContent;

  tokensEl.textContent = totalTokens > 0 ? fmtTokens(totalTokens) : "0";
  tokensSubEl.textContent =
    totalTokens > 0
      ? `输出 ${fmtTokens(outputTokens)} · 缓存 ${fmtTokens(cacheTokens)}`
      : "使用 Claude / Codex 自动汇总";
  tokensSubEl.title = tokensSubEl.textContent;

  if (tools.length && totalTokens > 0) {
    trackEl.replaceChildren(
      ...tools.slice(0, 3).map((tool, idx) => {
        const seg = document.createElement("div");
        seg.className = "vw-seg";
        const pct = Math.max(4, Math.round((tool.total_tokens / totalTokens) * 100));
        seg.style.width = `${pct}%`;
        seg.style.background = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
        seg.title = `${tool.name}: ${fmtTokens(tool.total_tokens)} (${pct}%)`;
        return seg;
      }),
    );
    legendEl.replaceChildren(
      ...tools.slice(0, 3).map((tool, idx) => {
        const item = document.createElement("span");
        item.className = "vw-leg-item";
        const dot = document.createElement("i");
        dot.className = "vw-leg-dot";
        dot.style.background = TOOL_COLORS[tool.id] || (idx === 0 ? "#38bdf8" : "#a855f7");
        const pct = Math.max(1, Math.round((tool.total_tokens / totalTokens) * 100));
        item.append(dot, document.createTextNode(`${tool.name} ${pct}%`));
        return item;
      }),
    );
  } else {
    trackEl.replaceChildren();
    legendEl.textContent = "等待本机 Claude / Codex / Antigravity 对话活动…";
  }

  let fact = "刚开机进入状态，桌宠陪你一起 Vibe Coding";
  if (totalTokens >= 500_000) fact = `≈ AI 吞吐量相当于 ${(totalTokens / 500_000).toFixed(1)} 本《三体》全书`;
  else if (outputTokens >= 3000) fact = `≈ AI 帮你生成了约 ${Math.round(outputTokens / 18).toLocaleString()} 行代码`;
  else if (totalTokens > 0) fact = `AI 帮写约 ${fmtTokens(outputTokens)} · 省流缓存 ${fmtTokens(cacheTokens)}`;
  else if (keys >= 200) fact = `纯手打输出约 ${(keys / 600).toFixed(1)} 页代码`;
  factEl.textContent = fact;
  factEl.title = fact;
}

async function refreshAiTokens() {
  if (!T || demoStats) return;
  const d = new Date();
  const sinceMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  aiUsage = await invoke("get_daily_ai_usage", { sinceMs }).catch(() => aiUsage);
  renderMetrics();
}

async function updateOpts(patch) {
  if (!T) {
    applyPrefs({ ...prefs, ...patch });
    return;
  }
  const next = await invoke("set_vibe_widget_options", patch).catch(() => null);
  if (next) applyPrefs(next);
}

btnShare.addEventListener("click", () => emit("pet-command", "action:vibe-card"));
btnTheme.addEventListener("click", () => {
  const idx = THEMES.indexOf(prefs.theme);
  updateOpts({ theme: THEMES[(idx + 1) % THEMES.length] });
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
    win.onMoved(async ({ payload }) => {
      clearTimeout(moveTimer);
      moveTimer = setTimeout(async () => {
        const f = (await win.scaleFactor().catch(() => 1)) || 1;
        invoke("set_vibe_widget_options", { pos: [payload.x / f, payload.y / f] }).catch(() => {});
      }, 350);
    });
  } catch {}
}

document.getElementById("vw-card")?.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || e.target.closest("button, a, input, select, textarea, label, .vw-drawer")) return;
  e.preventDefault();
  invoke("start_drag").catch(() => {});
});

window.addEventListener("storage", (e) => {
  if (e.key && e.key.startsWith(STATS_PREFIX)) renderMetrics();
});
listen("vibe-widget-prefs", (e) => applyPrefs(e.payload));

window.__VIBEPAW_VIBE_WIDGET_DEBUG = {
  setDemo: (st, usage, nextPrefs) => {
    demoStats = st || null;
    if (usage !== undefined) aiUsage = usage;
    if (nextPrefs) applyPrefs(nextPrefs);
    renderMetrics();
  },
};

if (T) {
  invoke("get_vibe_widget_prefs").then((p) => applyPrefs(p)).catch(() => {});
  refreshAiTokens();
}
renderMetrics();
setInterval(renderMetrics, 1500);
setInterval(refreshAiTokens, 15000);

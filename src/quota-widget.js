// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});

const listEl = document.getElementById("qw-list");
const advisorEl = document.getElementById("qw-advisor");
const advTag = document.getElementById("adv-tag");
const advHeadline = document.getElementById("adv-headline");
const advReason = document.getElementById("adv-reason");
const advTip = document.getElementById("adv-tip");
const tabsWrapEl = document.getElementById("qw-tabs-wrap");
const tabsEl = document.getElementById("qw-tabs");
const btnTabsPrev = document.getElementById("qw-tabs-prev");
const btnTabsNext = document.getElementById("qw-tabs-next");

const guideDrawer = document.getElementById("qw-guide-drawer");
const editorDrawer = document.getElementById("qw-editor-drawer");
const btnTheme = document.getElementById("btn-theme");
const btnGuide = document.getElementById("btn-guide");
const btnCompact = document.getElementById("btn-compact");
const btnTop = document.getElementById("btn-top");
const btnRefresh = document.getElementById("btn-refresh");
const btnClose = document.getElementById("btn-close");
const btnAdd = document.getElementById("btn-add");

const themeSegEl = document.getElementById("qw-theme-seg");
const optOpacity = document.getElementById("opt-opacity");
const optOpacityVal = document.getElementById("opt-opacity-val");
const optAutoOpen = document.getElementById("opt-auto-open");
const optOnTop = document.getElementById("opt-on-top");
const optCompact = document.getElementById("opt-compact");

const edForm = document.getElementById("ed-form");
const edId = document.getElementById("ed-id");
const edProvider = document.getElementById("ed-provider");
const edName = document.getElementById("ed-name");
const edAccount = document.getElementById("ed-account");
const edPlan = document.getElementById("ed-plan");
const edStrengths = document.getElementById("ed-strengths");
const edQuotaKnown = document.getElementById("ed-quota-known");
const edQuotaFields = document.getElementById("ed-quota-fields");
const edPct = document.getElementById("ed-pct");
const edCycle = document.getElementById("ed-cycle");
const edResetHours = document.getElementById("ed-reset-hours");
const edRcEnabled = document.getElementById("ed-rc-enabled");
const edRcFields = document.getElementById("ed-rc-fields");
const edRcLabel = document.getElementById("ed-rc-label");
const edRcCount = document.getElementById("ed-rc-count");
const edRcExpDt = document.getElementById("ed-rc-exp-dt");
const edRcCdHours = document.getElementById("ed-rc-cd-hours");
const edDelete = document.getElementById("ed-delete");
const edTitle = document.getElementById("ed-title");
const edDiscoveredWrap = document.getElementById("ed-discovered-wrap");
const edDiscoveredList = document.getElementById("ed-discovered-list");

const EDITORIAL_PROVIDER_COLORS = {
  codex: "#5f9c80",
  antigravity: "#c99a4c",
  claude: "#c87158",
  devin: "#5c87ad",
  workbuddy: "#7b8db8",
  trae: "#b97182",
  doubao: "#6b8ca8",
  cursor: "#917eb0",
  copilot: "#6f8a8c",
};

function editorialProviderColor(item) {
  const key = String(item?.provider || item?.id || "").toLowerCase();
  if (EDITORIAL_PROVIDER_COLORS[key]) return EDITORIAL_PROVIDER_COLORS[key];
  for (const [k, v] of Object.entries(EDITORIAL_PROVIDER_COLORS)) {
    if (key.includes(k)) return v;
  }
  return "#c99a4c";
}

const TEMPLATES = {
  codex: { provider: "codex", name: "Codex", plan: "Pro · 5h/7d 窗", color: "#5f9c80", cycle: "5h", resetHours: 5, strengths: "快速迭代 / 终端工程" },
  antigravity: { provider: "antigravity", name: "Antigravity", plan: "Google AI Pro", color: "#c99a4c", cycle: "5h", resetHours: 5, strengths: "全栈深度任务 / 长上下文" },
  claude: { provider: "claude", name: "Claude Code", plan: "Max · 5h 窗口", color: "#c87158", cycle: "5h", resetHours: 5, strengths: "复杂重构 / 架构决策", rc: true },
  devin: { provider: "devin", name: "Devin", plan: "7天周期", color: "#5c87ad", cycle: "weekly", resetHours: 24 * 7, strengths: "异步 PR / 远程重构" },
  workbuddy: { provider: "workbuddy", name: "WorkBuddy", plan: "积分套餐", color: "#7b8db8", cycle: "monthly", resetHours: 24 * 15, strengths: "多端协同 / 积分池" },
  trae: { provider: "trae", name: "Trae CN", plan: "Credits 月度积分", color: "#b97182", cycle: "monthly", resetHours: 24 * 15, strengths: "IDE 多文件协作" },
  doubao: { provider: "doubao", name: "豆包", plan: "桌面端", color: "#6b8ca8", cycle: "daily", resetHours: 24, strengths: "日常对话 / 长文档辅助" },
};

const PROVIDER_LABELS = {
  codex: "Codex",
  devin: "Devin",
  workbuddy: "WorkBuddy",
  trae: "Trae",
  antigravity: "Antigravity",
  claude: "Claude",
  doubao: "豆包",
  cursor: "Cursor",
};

const SVG_NS = "http://www.w3.org/2000/svg";
let dashboard = null;
let skewMs = 0;
let activeFilter = "all";
let isNewMode = false;

function makeSvg(paths, viewBox = "0 0 16 16") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

function todaySinceMs() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function toDatetimeLocalValue(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatClock(ms) {
  if (!ms || ms <= 0) return "已刷新";
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}天 ${h}小时`;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatTokens(n) {
  if (!n || n <= 0) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatUsd(v) {
  if (!v || v <= 0.004) return "";
  return `$${v.toFixed(2)}`;
}

const THEME_MODES = ["auto", "light", "dark"];
const darkMql = window.matchMedia?.("(prefers-color-scheme: dark)");
let osThemeHint = null;
let currentThemeMode = "auto";
let currentOpacity = 92;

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

function applyAppearance(themeMode = currentThemeMode, opacity = currentOpacity) {
  currentThemeMode = normalizeThemeMode(themeMode);
  currentOpacity = normalizeOpacity(opacity);
  const resolved = currentThemeMode === "auto" ? detectSystemTheme() : currentThemeMode;

  document.body.classList.toggle("resolved-light", resolved === "light");
  document.body.classList.toggle("resolved-dark", resolved !== "light");
  document.documentElement.style.setProperty("--card-alpha", (currentOpacity / 100).toFixed(2));

  if (btnTheme) {
    btnTheme.replaceChildren(buildThemeIcon(currentThemeMode));
    const resolvedCn = resolved === "light" ? "浅色" : "深色";
    btnTheme.title =
      currentThemeMode === "auto"
        ? `外观：跟随系统（当前${resolvedCn}）· 点击切换`
        : currentThemeMode === "light"
          ? "外观：浅色模式 · 点击切换"
          : "外观：深色模式 · 点击切换";
    btnTheme.classList.toggle("on", currentThemeMode !== "auto");
  }
  if (themeSegEl) {
    themeSegEl.querySelectorAll("[data-theme]").forEach((btn) => {
      const on = btn.dataset.theme === currentThemeMode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
    });
  }
  if (optOpacity) optOpacity.value = String(currentOpacity);
  if (optOpacityVal) optOpacityVal.textContent = `${currentOpacity}%`;
}

function pctToneClass(pct, stale = false) {
  if (stale) return " tone-stale";
  if (pct <= 15) return " tone-low";
  if (pct <= 35) return " tone-warn";
  return "";
}

function barColor(pct, fallback) {
  if (pct <= 15) return "#c95d57";
  if (pct <= 35) return "#d49338";
  return fallback || "#c99a4c";
}

function barFillBackground(pct, fallback, stale = false) {
  if (stale) return "#7c7267";
  return barColor(pct, fallback);
}

function isExpiringSoon(item, now) {
  const THREE_D = 3 * 86400_000;
  const SEVEN_D = 7 * 86400_000;
  if (item.reset_at_ms > now && item.reset_at_ms - now <= THREE_D && item.remaining_pct > 10) return true;
  if (item.expiring_at_ms > now && item.expiring_at_ms - now <= SEVEN_D) return true;
  const rcExp = item.reset_card?.enabled && item.reset_card?.count > 0 ? item.reset_card?.expires_at_ms : 0;
  return !!(rcExp && rcExp > now && rcExp - now <= SEVEN_D);
}

function syncWidgetPrefsUI(prefs) {
  if (!prefs) return;
  document.body.classList.toggle("compact", !!prefs.compact);
  btnCompact.classList.toggle("on", !!prefs.compact);
  btnTop.classList.toggle("on", !!prefs.always_on_top);
  btnTop.title = prefs.always_on_top ? "当前：置顶悬浮（点击改贴桌面）" : "当前：贴桌面层级（点击置顶）";
  optAutoOpen.checked = !!prefs.auto_open;
  optOnTop.checked = !!prefs.always_on_top;
  optCompact.checked = !!prefs.compact;
  applyAppearance(prefs.theme ?? currentThemeMode, prefs.opacity ?? currentOpacity);
}

function syncTabsScrollUI() {
  if (!tabsEl || tabsWrapEl?.hidden) return;
  const maxScroll = Math.max(0, tabsEl.scrollWidth - tabsEl.clientWidth);
  const canLeft = tabsEl.scrollLeft > 2;
  const canRight = maxScroll - tabsEl.scrollLeft > 2;
  tabsEl.classList.toggle("is-scrollable", maxScroll > 2);
  tabsEl.classList.toggle("can-left", canLeft);
  tabsEl.classList.toggle("can-right", canRight);
  if (btnTabsPrev) btnTabsPrev.hidden = !canLeft;
  if (btnTabsNext) btnTabsNext.hidden = !canRight;
}

function buildFilterTabs(allItems, now) {
  const tabs = [{ id: "all", label: "全部", count: allItems.length }];
  const expCount = allItems.filter((x) => isExpiringSoon(x, now)).length;
  if (expCount > 0) tabs.push({ id: "expiring", label: "快过期", count: expCount });
  const rcCount = allItems.filter((x) => x.reset_card?.enabled && x.reset_card.count > 0).length;
  if (rcCount > 0) tabs.push({ id: "reset-card", label: "有重置卡", count: rcCount });

  const provOrder = [];
  for (const it of allItems) {
    const p = it.provider || "custom";
    if (!provOrder.includes(p)) provOrder.push(p);
  }
  for (const p of provOrder) {
    const cnt = allItems.filter((x) => (x.provider || "custom") === p).length;
    tabs.push({ id: `p:${p}`, label: PROVIDER_LABELS[p] || p, count: cnt });
  }

  if (!tabs.some((t) => t.id === activeFilter)) activeFilter = "all";
  const prevScrollLeft = tabsEl.scrollLeft;
  tabsEl.replaceChildren(
    ...tabs.map((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tab-btn${activeFilter === t.id ? " active" : ""}`;
      btn.dataset.filter = t.id;
      const lbl = document.createTextNode(`${t.label} `);
      const num = document.createElement("span");
      num.textContent = String(t.count);
      btn.append(lbl, num);
      return btn;
    }),
  );
  tabsEl.scrollLeft = prevScrollLeft;
  syncTabsScrollUI();
  requestAnimationFrame(syncTabsScrollUI);
}

function renderDashboard(data) {
  if (!data) return;
  dashboard = data;
  skewMs = (data.now_ms || Date.now()) - Date.now();
  syncWidgetPrefsUI(data.widget);

  const now = Date.now() + skewMs;
  const rec = data.recommendation || {};
  advisorEl.className = `qw-advisor ${rec.urgency || "good"}`;
  advTag.textContent = rec.urgency === "urgent" ? "防浪费优先" : rec.urgency === "low" ? "待刷新" : "本地规划";
  advHeadline.textContent = rec.headline || "AI 额度规划";
  advHeadline.title = advHeadline.textContent;
  advReason.textContent = rec.reason || "";
  advReason.title = advReason.textContent;
  if (rec.secondary_tip) {
    advTip.hidden = false;
    advTip.textContent = rec.secondary_tip;
    advTip.title = advTip.textContent;
  } else {
    advTip.hidden = true;
    advTip.title = "";
  }

  const allItems = Array.isArray(data.items) ? data.items : [];
  tabsWrapEl.hidden = !!data.widget?.compact || allItems.length <= 4;
  if (!tabsWrapEl.hidden) {
    buildFilterTabs(allItems, now);
  } else if (activeFilter !== "all") {
    activeFilter = "all";
  }

  let filtered = allItems;
  if (!data.widget?.compact && !tabsWrapEl.hidden) {
    if (activeFilter === "expiring") filtered = allItems.filter((x) => isExpiringSoon(x, now));
    else if (activeFilter === "reset-card") filtered = allItems.filter((x) => x.reset_card?.enabled && x.reset_card.count > 0);
    else if (activeFilter.startsWith("p:")) {
      const prov = activeFilter.slice(2);
      filtered = allItems.filter((x) => (x.provider || "custom") === prov);
    }
  }
  const items = data.widget?.compact ? allItems.slice(0, 2) : filtered;

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "qw-empty";
    empty.textContent = "该筛选下暂无账号，点「全部」查看或点左下角添加。";
    listEl.replaceChildren(empty);
    return;
  }

  listEl.replaceChildren(
    ...items.map((item) => {
      const known = !!item.quota_known;
      const stale = !!item.stale;
      const pct = Math.max(0, Math.min(100, Math.round(item.remaining_pct || 0)));
      const hasFutureReset = item.reset_at_ms && item.reset_at_ms > now;
      const leftMs = hasFutureReset ? item.reset_at_ms - now : 0;
      const isUrgent = known && !stale && pct >= 15 && hasFutureReset && leftMs <= 6 * 3600 * 1000;

      const card = document.createElement("article");
      card.className = `q-item${isUrgent ? " urgent-item" : ""}${stale ? " is-stale-item" : ""}`;

      // Row 1: 名称 + 套餐 + 当前标签 + 来源状态标签 + 百分比或本地实时指标
      const top = document.createElement("div");
      top.className = "qi-top";

      const title = document.createElement("div");
      title.className = "qi-title";
      const dot = document.createElement("i");
      dot.className = "qi-dot";
      const itemColor = editorialProviderColor(item);
      dot.style.background = itemColor;
      const nm = document.createElement("span");
      nm.className = "qi-name";
      nm.textContent = item.name;
      nm.title = item.name;
      title.append(dot, nm);

      if (item.plan) {
        const pl = document.createElement("span");
        pl.className = "qi-plan";
        pl.textContent = item.plan;
        pl.title = item.plan;
        title.append(pl);
      }
      if (item.is_active) {
        const actPill = document.createElement("span");
        actPill.className = "qi-active-pill";
        actPill.textContent = "当前";
        title.append(actPill);
      }

      const right = document.createElement("div");
      right.className = "qi-right";
      const src = document.createElement("span");
      if (stale) {
        src.className = "qi-src stale";
        src.textContent = "待切号";
        src.title = "此账号上次缓存周期已过期，切回该账号后自动更新";
      } else if (item.provider === "antigravity" && !known) {
        src.className = "qi-src shield";
        src.textContent = "防封保护";
        src.title = item.note || "Google 反代风控严格，默认纯本地观测 Token";
      } else {
        src.className = `qi-src${item.source === "local-live" ? " live" : item.source === "manual" ? " manual" : ""}`;
        src.textContent = item.source === "local-live" ? "实测" : item.source === "manual" ? "校准" : "本地";
      }
      right.append(src);

      if (known) {
        const pctEl = document.createElement("span");
        pctEl.className = `qi-pct${pctToneClass(pct, stale)}`;
        pctEl.textContent = `${pct}%`;
        right.append(pctEl);
      } else {
        const metricEl = document.createElement("span");
        metricEl.className = "qi-metric";
        const tok = formatTokens(item.used_today_tokens);
        const usd = formatUsd(item.used_today_usd);
        metricEl.textContent = usd || (tok ? `今日 ${tok}` : "在线");
        right.append(metricEl);
      }
      top.append(title, right);
      card.append(top);

      // Row 2: 账号身份行（邮箱 + 明细如 已用286/500积分 / $10余额 + 可点击 +N 历史号）
      if (item.account_label || item.usage_detail || item.extra_accounts_count > 0) {
        const accRow = document.createElement("div");
        accRow.className = "qi-account";
        accRow.append(makeSvg(["M12 13.5a4 4 0 0 0-8 0", "M8 7.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z"]));
        const accText = document.createElement("span");
        accText.className = "qi-acc-text";
        accText.textContent = item.account_label || "本地账号";
        accText.title = accText.textContent;
        accRow.append(accText);

        if (item.usage_detail) {
          const detEl = document.createElement("span");
          detEl.className = "qi-detail";
          detEl.textContent = item.usage_detail;
          detEl.title = detEl.textContent;
          accRow.append(detEl);
        }
        if (item.extra_accounts_count > 0) {
          const exBadge = document.createElement("button");
          exBadge.type = "button";
          exBadge.className = "qi-extra-acc";
          exBadge.textContent = `+${item.extra_accounts_count} 历史号`;
          exBadge.title = "点击查看本机发现的其他账号";
          exBadge.addEventListener("click", () => openEditor(null, "add", item.provider));
          accRow.append(exBadge);
        }
        card.append(accRow);
      }

      // Row 3: 已知百分比显示进度条（含次窗口迷你条）；未知百分比显示本地 Token 摘要 + 「设额度」
      if (known) {
        const barRow = document.createElement("div");
        barRow.className = "qi-bar-row";
        const track = document.createElement("div");
        track.className = "qi-track";
        const fill = document.createElement("div");
        fill.className = "qi-fill";
        fill.style.width = `${pct}%`;
        fill.style.background = barFillBackground(pct, itemColor, stale);
        if (stale) fill.style.opacity = "0.42";
        track.append(fill);
        barRow.append(track);
        card.append(barRow);

        if (item.secondary_window) {
          const sw = item.secondary_window;
          const swPct = Math.max(0, Math.min(100, Math.round(sw.remaining_pct || 0)));
          const secRow = document.createElement("div");
          secRow.className = "qi-sec-win";

          const swLbl = document.createElement("span");
          swLbl.className = "qi-sec-lbl";
          const swLeft = sw.reset_at_ms > now ? ` · 剩 ${formatClock(sw.reset_at_ms - now)}` : "";
          swLbl.textContent = `${sw.label || "次窗口"}${swLeft}`;

          const swTrack = document.createElement("div");
          swTrack.className = "qi-sec-track";
          const swFill = document.createElement("div");
          swFill.className = "qi-sec-fill";
          swFill.style.width = `${swPct}%`;
          swFill.style.background = barFillBackground(swPct, itemColor, false);
          swTrack.append(swFill);

          const swPctEl = document.createElement("span");
          swPctEl.className = `qi-sec-pct${pctToneClass(swPct, false)}`;
          swPctEl.textContent = `${swPct}%`;

          secRow.append(swLbl, swTrack, swPctEl);
          card.append(secRow);
        }
      } else {
        const obsRow = document.createElement("div");
        obsRow.className = "qi-obs-row";
        const stat = document.createElement("span");
        stat.className = "qi-obs-stat";
        stat.title = item.note || "官方未在本地落盘百分比，为防封号不走反代；点「设额度」可手动同步余量";
        const winTok = formatTokens(item.used_window_tokens);
        const dayTok = formatTokens(item.used_today_tokens);
        if (winTok) stat.textContent = `近 5h 消耗 ${winTok}${dayTok && dayTok !== winTok ? ` · 今日 ${dayTok}` : ""}`;
        else if (dayTok) stat.textContent = `今日消耗 ${dayTok}`;
        else stat.textContent = item.provider === "antigravity" ? "防封纯本地统计 · 无近期 5h 消耗" : "未上报百分比 · 纯本地统计";

        const calBtn = document.createElement("button");
        calBtn.type = "button";
        calBtn.className = "btn-calibrate";
        calBtn.textContent = "设额度";
        calBtn.title = "手动填写该账号当前剩余百分比与重置时间";
        calBtn.addEventListener("click", () => openEditor(item, "calibrate"));

        obsRow.append(stat, calBtn);
        card.append(obsRow);
      }

      // Row 4: 重置倒计时 + 重置卡 + 临期积分提醒 + 悬浮微调
      const foot = document.createElement("div");
      foot.className = "qi-foot";

      const timers = document.createElement("div");
      timers.className = "qi-timers";

      const clock = document.createElement("span");
      clock.className = `qi-reset-clock${hasFutureReset && leftMs <= 3 * 3600 * 1000 ? " soon" : ""}`;
      clock.append(makeSvg(["M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3z", "M8 5.2v2.9l1.9 1.1"]));
      const clockTxt = document.createElement("span");
      clockTxt.className = "qi-clock-txt";
      clockTxt.dataset.resetMs = String(item.reset_at_ms || 0);
      const fallbackLbl = stale
        ? "切回该账号自动刷新"
        : item.provider === "antigravity" && !known
          ? "本地 5h 窗口 · 无远程探测"
          : item.window_label || (known ? "窗口已重置" : "纯本地观测");
      clockTxt.dataset.fallbackLabel = fallbackLbl;
      clockTxt.textContent = hasFutureReset ? `重置 ${formatClock(leftMs)}` : fallbackLbl;
      clock.append(clockTxt);
      timers.append(clock);

      const rc = item.reset_card;
      if (rc?.enabled) {
        const chip = document.createElement("span");
        chip.className = "qi-rc-chip";
        const cdMs = rc.cooldown_until_ms && rc.cooldown_until_ms > now ? rc.cooldown_until_ms - now : 0;
        const expMs = rc.expires_at_ms && rc.expires_at_ms > now ? rc.expires_at_ms - now : 0;
        const rcText = document.createElement("span");
        rcText.className = "qi-rc-clock";
        rcText.title = "点击修改重置卡次数或过期时间";
        rcText.dataset.expMs = String(rc.expires_at_ms || 0);
        rcText.dataset.cdMs = String(rc.cooldown_until_ms || 0);
        rcText.dataset.rcLabel = rc.label || "重置卡";
        rcText.dataset.rcCount = String(rc.count || 0);
        if (cdMs > 0) rcText.textContent = `冷却 ${formatClock(cdMs)}`;
        else if (rc.count > 0 && expMs > 0) rcText.textContent = `${rc.label || "重置卡"} ×${rc.count} · ${formatClock(expMs)} 过期`;
        else rcText.textContent = `${rc.label || "重置卡"} ×${rc.count || 0}`;
        rcText.addEventListener("click", () => openEditor(item, "reset-card"));
        chip.append(rcText);

        if (rc.count > 0 && cdMs === 0) {
          const useBtn = document.createElement("button");
          useBtn.type = "button";
          useBtn.className = "rc-use-btn";
          useBtn.textContent = "用卡";
          useBtn.addEventListener("click", () => useResetCard(item.id));
          chip.append(useBtn);
        }
        timers.append(chip);
      } else {
        const addRcBtn = document.createElement("button");
        addRcBtn.type = "button";
        addRcBtn.className = "qi-rc-add";
        addRcBtn.textContent = "+ 重置卡";
        addRcBtn.title = "记录该账号的重置卡次数与过期时间";
        addRcBtn.addEventListener("click", () => openEditor(item, "reset-card"));
        timers.append(addRcBtn);
      }

      if (item.expiring_hint) {
        const expPill = document.createElement("span");
        expPill.className = "qi-exp-pill";
        expPill.textContent = item.expiring_hint;
        timers.append(expPill);
      }

      const actions = document.createElement("div");
      actions.className = "qi-actions";

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "mini-step";
      edit.title = "编辑备注 / 校准额度 / 重置卡";
      edit.append(makeSvg(["M11.2 2.4l2.4 2.4-7.6 7.6-2.8.4.4-2.8 7.6-7.6z"]));
      edit.addEventListener("click", () => openEditor(item, "edit"));
      actions.append(edit);

      foot.append(timers, actions);
      card.append(foot);
      return card;
    }),
  );
}

async function refresh() {
  if (!T) return;
  const data = await invoke("get_ai_quotas", { sinceMs: todaySinceMs() }).catch(() => null);
  if (data) renderDashboard(data);
}

async function addDiscoveredExtra(extra) {
  if (T) {
    const res = await invoke("save_ai_quota_item", { item: extra, sinceMs: todaySinceMs() }).catch(() => null);
    if (res) renderDashboard(res);
  } else if (dashboard) {
    const items = [...(dashboard.items || []), extra];
    const discovered_extras = (dashboard.discovered_extras || []).filter((x) => x.id !== extra.id);
    renderDashboard({ ...dashboard, items, discovered_extras });
  }
  editorDrawer.hidden = true;
}

async function useResetCard(id) {
  if (!T) return;
  const res = await invoke("use_ai_reset_card", { id, sinceMs: todaySinceMs() }).catch((err) => {
    advTip.hidden = false;
    advTip.textContent = String(err);
    return null;
  });
  if (res) renderDashboard(res);
}

function openGuide(show = true) {
  editorDrawer.hidden = true;
  guideDrawer.hidden = !show;
  btnGuide.classList.toggle("on", show);
}

function syncEditorFieldStates() {
  edQuotaFields.hidden = !edQuotaKnown.checked;
  edRcFields.hidden = !edRcEnabled.checked;
}

function renderDiscoveredExtras(focusProvider = null) {
  const extras = Array.isArray(dashboard?.discovered_extras) ? dashboard.discovered_extras : [];
  if (!isNewMode || extras.length === 0) {
    edDiscoveredWrap.hidden = true;
    edDiscoveredList.replaceChildren();
    return;
  }
  const sorted = focusProvider
    ? [...extras].sort((a, b) => (b.provider === focusProvider ? 1 : 0) - (a.provider === focusProvider ? 1 : 0))
    : extras;

  edDiscoveredWrap.hidden = false;
  edDiscoveredList.replaceChildren(
    ...sorted.map((ex) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "discovered-chip";
      const pctStr = ex.quota_known ? ` · ${Math.round(ex.remaining_pct)}%` : "";
      const acc = ex.account_label ? ` (${ex.account_label})` : "";
      btn.textContent = `+ ${ex.name}${acc}${pctStr}`;
      btn.title = ex.usage_detail || ex.note || "点选加入主面板";
      btn.addEventListener("click", () => addDiscoveredExtra(ex));
      return btn;
    }),
  );
}

function openEditor(item = null, mode = "edit", focusProvider = null) {
  guideDrawer.hidden = true;
  btnGuide.classList.remove("on");
  isNewMode = !item;

  const now = Date.now() + skewMs;
  edTitle.textContent =
    mode === "reset-card"
      ? `重置卡 · ${item?.name || ""}`
      : mode === "calibrate"
        ? `设额度 · ${item?.name || ""}`
        : item
          ? `编辑 · ${item.name}`
          : "添加账号 / 本机发现";

  edId.value = item?.id || "";
  edProvider.value = item?.provider || focusProvider || "custom";
  edName.value = item?.name || (focusProvider && TEMPLATES[focusProvider]?.name) || "";
  edAccount.value = item?.account_label || "";
  edPlan.value = item?.plan || (focusProvider && TEMPLATES[focusProvider]?.plan) || "";
  edStrengths.value = item?.strengths || (focusProvider && TEMPLATES[focusProvider]?.strengths) || "";

  const know = mode === "calibrate" ? true : item ? !!item.quota_known : true;
  edQuotaKnown.checked = know;
  edPct.value = String(Math.round(item?.quota_known ? item.remaining_pct : 80));
  edCycle.value = item?.cycle || "5h";
  const hrs = item?.reset_at_ms && item.reset_at_ms > now ? (item.reset_at_ms - now) / 3600000 : 5;
  edResetHours.value = String(Math.max(0.5, Number(hrs.toFixed(1))));
  edDelete.hidden = !item;

  const rc = item?.reset_card;
  edRcEnabled.checked = mode === "reset-card" ? true : !!rc?.enabled;
  edRcLabel.value = rc?.label || "额度重置卡";
  edRcCount.value = String(rc?.count ?? 1);
  const expMs = rc?.expires_at_ms && rc.expires_at_ms > now ? rc.expires_at_ms : now + 18 * 3600_000;
  edRcExpDt.value = toDatetimeLocalValue(expMs);
  edRcCdHours.value = String(rc?.cooldown_hours ?? 120);

  renderDiscoveredExtras(focusProvider);
  syncEditorFieldStates();
  editorDrawer.hidden = false;

  requestAnimationFrame(() => {
    if (mode === "reset-card") {
      edRcFields.scrollIntoView({ block: "nearest", behavior: "smooth" });
      edRcCount.focus();
    } else if (mode === "calibrate") {
      edQuotaFields.scrollIntoView({ block: "nearest", behavior: "smooth" });
      edPct.focus();
    }
  });
}

edQuotaKnown.addEventListener("change", syncEditorFieldStates);
edRcEnabled.addEventListener("change", syncEditorFieldStates);

document.getElementById("ed-pct-presets").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pct]");
  if (!btn) return;
  edPct.value = btn.dataset.pct;
});

document.getElementById("ed-rc-presets").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-exp-hours]");
  if (!btn) return;
  const hrs = Number(btn.dataset.expHours) || 24;
  edRcExpDt.value = toDatetimeLocalValue(Date.now() + skewMs + hrs * 3600_000);
});

document.getElementById("ed-templates").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tpl]");
  if (!btn) return;
  const tpl = TEMPLATES[btn.dataset.tpl];
  if (!tpl) return;
  if (isNewMode) edId.value = "";
  edProvider.value = tpl.provider;
  edName.value = tpl.name;
  edPlan.value = tpl.plan;
  edCycle.value = tpl.cycle;
  edResetHours.value = String(tpl.resetHours);
  edStrengths.value = tpl.strengths;
  edRcEnabled.checked = !!tpl.rc;
  if (tpl.rc && !edRcExpDt.value) {
    edRcExpDt.value = toDatetimeLocalValue(Date.now() + skewMs + 18 * 3600_000);
  }
  syncEditorFieldStates();
});

edForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const now = Date.now() + skewMs;
  const existing = edId.value ? dashboard?.items?.find((x) => x.id === edId.value) : null;
  const prov = (edProvider.value || existing?.provider || "custom").toLowerCase();
  const tplColor = Object.values(TEMPLATES).find((t) => t.provider === prov)?.color || "#38bdf8";
  const know = edQuotaKnown.checked;
  const resetHrs = Math.max(0.1, Number(edResetHours.value) || 5);
  const parsedExp = edRcExpDt.value ? new Date(edRcExpDt.value).getTime() : NaN;
  const expMs = Number.isFinite(parsedExp) && parsedExp > now ? Math.round(parsedExp) : Math.round(now + 18 * 3600_000);

  const payload = {
    id: edId.value || `${prov}::${Date.now()}`,
    provider: prov,
    account_id: existing?.account_id || edAccount.value.trim() || `${Date.now()}`,
    account_label: edAccount.value.trim(),
    is_active: existing?.is_active ?? false,
    name: edName.value.trim(),
    plan: edPlan.value.trim() || "订阅账号",
    color: existing?.color || tplColor,
    remaining_pct: know ? Math.max(0, Math.min(100, Number(edPct.value) || 0)) : 0,
    quota_known: know,
    cycle: edCycle.value,
    window_label: know ? `${edCycle.value} 窗` : existing?.window_label || "纯本地观测",
    reset_at_ms: know ? Math.round(now + resetHrs * 3600_000) : existing?.reset_at_ms || 0,
    auto_reset: know,
    secondary_window: existing?.secondary_window || null,
    reset_card: edRcEnabled.checked
      ? {
          enabled: true,
          label: edRcLabel.value.trim() || "额度重置卡",
          count: Math.max(0, Number(edRcCount.value) || 0),
          expires_at_ms: expMs,
          cooldown_until_ms: existing?.reset_card?.cooldown_until_ms || null,
          cooldown_hours: Math.max(0, Number(edRcCdHours.value) || 0),
        }
      : null,
    strengths: edStrengths.value.trim(),
    source: know ? "manual" : existing?.source || "manual",
    used_today_tokens: existing?.used_today_tokens || 0,
    used_window_tokens: existing?.used_window_tokens || 0,
    used_today_usd: existing?.used_today_usd || 0,
    extra_accounts_count: existing?.extra_accounts_count || 0,
    last_seen_ms: now,
    usage_detail: existing?.usage_detail || "",
    expiring_hint: existing?.expiring_hint || "",
    expiring_at_ms: existing?.expiring_at_ms || 0,
    data_origin: "manual",
    stale: false,
    note: existing?.note || "",
  };

  if (T) {
    const res = await invoke("save_ai_quota_item", { item: payload, sinceMs: todaySinceMs() }).catch(() => null);
    if (res) renderDashboard(res);
  } else if (dashboard) {
    const idx = dashboard.items.findIndex((x) => x.id === payload.id);
    const items = idx >= 0 ? dashboard.items.map((x) => (x.id === payload.id ? payload : x)) : [...dashboard.items, payload];
    renderDashboard({ ...dashboard, items });
  }
  editorDrawer.hidden = true;
});

edDelete.addEventListener("click", async () => {
  const id = edId.value;
  if (!id || !T) return;
  const res = await invoke("delete_ai_quota_item", { id, sinceMs: todaySinceMs() }).catch(() => null);
  if (res) renderDashboard(res);
  editorDrawer.hidden = true;
});

document.getElementById("ed-cancel").addEventListener("click", () => {
  editorDrawer.hidden = true;
});
document.getElementById("guide-close").addEventListener("click", () => openGuide(false));

let suppressTabClickUntil = 0;

tabsEl.addEventListener("click", (e) => {
  if (Date.now() < suppressTabClickUntil) return;
  const btn = e.target.closest("[data-filter]");
  if (!btn) return;
  activeFilter = btn.dataset.filter || "all";
  if (dashboard) renderDashboard(dashboard);
  requestAnimationFrame(() => {
    tabsEl.querySelector(".tab-btn.active")?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    syncTabsScrollUI();
  });
});

tabsEl.addEventListener(
  "wheel",
  (e) => {
    if (tabsEl.scrollWidth <= tabsEl.clientWidth + 1) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? tabsEl.clientWidth : 1;
      e.preventDefault();
      tabsEl.scrollLeft += e.deltaY * unit;
      syncTabsScrollUI();
    }
  },
  { passive: false },
);

let tabDragState = null;
tabsEl.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || tabsEl.scrollWidth <= tabsEl.clientWidth + 1) return;
  tabDragState = { startX: e.clientX, startScrollLeft: tabsEl.scrollLeft, moved: false };
});
window.addEventListener("mousemove", (e) => {
  if (!tabDragState) return;
  const dx = e.clientX - tabDragState.startX;
  if (!tabDragState.moved && Math.abs(dx) > 4) {
    tabDragState.moved = true;
    tabsEl.classList.add("is-dragging");
  }
  if (tabDragState.moved) {
    tabsEl.scrollLeft = tabDragState.startScrollLeft - dx;
    syncTabsScrollUI();
  }
});
window.addEventListener("mouseup", () => {
  if (!tabDragState) return;
  if (tabDragState.moved) {
    suppressTabClickUntil = Date.now() + 80;
    tabsEl.classList.remove("is-dragging");
  }
  tabDragState = null;
});

function scrollTabsBy(dir) {
  const step = Math.max(120, Math.round(tabsEl.clientWidth * 0.65));
  tabsEl.scrollBy({ left: dir * step, behavior: "smooth" });
}
btnTabsPrev?.addEventListener("click", () => scrollTabsBy(-1));
btnTabsNext?.addEventListener("click", () => scrollTabsBy(1));
tabsEl.addEventListener("scroll", syncTabsScrollUI, { passive: true });
window.addEventListener("resize", syncTabsScrollUI);
if (typeof ResizeObserver === "function") {
  new ResizeObserver(syncTabsScrollUI).observe(tabsEl);
}

btnGuide.addEventListener("click", () => openGuide(guideDrawer.hidden));
btnAdd.addEventListener("click", () => openEditor(null, "add"));
btnRefresh.addEventListener("click", refresh);
btnClose.addEventListener("click", () => T?.window?.getCurrentWindow?.().close?.());

async function updateWidgetOpts(opts, appearanceOnly = false) {
  if (opts.theme !== undefined || opts.opacity !== undefined) {
    applyAppearance(opts.theme ?? currentThemeMode, opts.opacity ?? currentOpacity);
  }
  if (!T) {
    if (dashboard) {
      dashboard.widget = { ...dashboard.widget, ...opts };
      if (appearanceOnly) syncWidgetPrefsUI(dashboard.widget);
      else renderDashboard(dashboard);
    }
    return;
  }
  const prefs = await invoke("set_quota_widget_options", opts).catch(() => null);
  if (prefs) {
    if (dashboard) dashboard.widget = prefs;
    if (appearanceOnly || !dashboard) syncWidgetPrefsUI(prefs);
    else renderDashboard(dashboard);
  }
}

btnTheme?.addEventListener("click", () => {
  const idx = THEME_MODES.indexOf(currentThemeMode);
  const next = THEME_MODES[(idx + 1) % THEME_MODES.length];
  updateWidgetOpts({ theme: next }, true);
});
themeSegEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-theme]");
  if (!btn) return;
  updateWidgetOpts({ theme: btn.dataset.theme }, true);
});
let opacitySaveTimer = 0;
optOpacity?.addEventListener("input", () => {
  const v = normalizeOpacity(optOpacity.value);
  applyAppearance(currentThemeMode, v);
  clearTimeout(opacitySaveTimer);
  opacitySaveTimer = setTimeout(() => updateWidgetOpts({ opacity: v }, true), 160);
});
optOpacity?.addEventListener("change", () => {
  clearTimeout(opacitySaveTimer);
  updateWidgetOpts({ opacity: normalizeOpacity(optOpacity.value) }, true);
});

btnCompact.addEventListener("click", () => updateWidgetOpts({ compact: !document.body.classList.contains("compact") }));
btnTop.addEventListener("click", () => updateWidgetOpts({ alwaysOnTop: !dashboard?.widget?.always_on_top }));
optAutoOpen.addEventListener("change", () => updateWidgetOpts({ autoOpen: optAutoOpen.checked }));
optOnTop.addEventListener("change", () => updateWidgetOpts({ alwaysOnTop: optOnTop.checked }));
optCompact.addEventListener("change", () => updateWidgetOpts({ compact: optCompact.checked }));

guideDrawer.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-snap]");
  if (btn) updateWidgetOpts({ snap: btn.dataset.snap });
});

let moveSaveTimer = 0;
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
      clearTimeout(moveSaveTimer);
      moveSaveTimer = setTimeout(async () => {
        const f = (await win.scaleFactor().catch(() => 1)) || 1;
        invoke("set_quota_widget_options", { pos: [payload.x / f, payload.y / f] }).catch(() => {});
      }, 350);
    });
  } catch {}
}
darkMql?.addEventListener?.("change", (e) => {
  osThemeHint = e.matches ? "dark" : "light";
  applyAppearance();
});

document.querySelector(".qw-head")?.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || e.target.closest("button, a, input, select, textarea, label")) return;
  e.preventDefault();
  invoke("start_drag").catch(() => {});
});

function tickQuotaClocks() {
  if (document.hidden) return;
  const now = Date.now() + skewMs;
  document.querySelectorAll(".qi-clock-txt").forEach((el) => {
    const ms = Number(el.dataset.resetMs || 0);
    const parent = el.closest(".qi-reset-clock");
    if (ms > now) {
      const left = ms - now;
      const next = `重置 ${formatClock(left)}`;
      if (el.textContent !== next) el.textContent = next;
      parent?.classList.toggle("soon", left <= 3 * 3600 * 1000);
    } else {
      const next = el.dataset.fallbackLabel || "纯本地观测";
      if (el.textContent !== next) el.textContent = next;
      parent?.classList.remove("soon");
    }
  });
  document.querySelectorAll(".qi-rc-clock").forEach((el) => {
    const cd = Number(el.dataset.cdMs || 0);
    const exp = Number(el.dataset.expMs || 0);
    const lbl = el.dataset.rcLabel || "重置卡";
    const cnt = Number(el.dataset.rcCount || 0);
    if (cd > now) {
      const next = `冷却 ${formatClock(cd - now)}`;
      if (el.textContent !== next) el.textContent = next;
    } else if (cnt > 0 && exp > now) {
      const next = `${lbl} ×${cnt} · ${formatClock(exp - now)} 过期`;
      if (el.textContent !== next) el.textContent = next;
    }
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) tickQuotaClocks();
});
setInterval(tickQuotaClocks, 1000);

listen("quota-widget-mode", (e) => {
  const mode = e.payload;
  if (mode === "guide") openGuide(true);
  else if (mode === "add") openEditor(null, "add");
  else openGuide(false);
  refresh();
});

window.__VIBEPAW_WIDGET_DEBUG = {
  setDashboard: (data) => renderDashboard(data),
  openGuide: (on = true) => openGuide(on),
  openEditor: (item = null, mode = "add") => openEditor(item, mode),
  setCompact: (on) => updateWidgetOpts({ compact: !!on }),
  setTheme: (theme) => updateWidgetOpts({ theme }, true),
  setOpacity: (opacity) => updateWidgetOpts({ opacity }, true),
  setSystemTheme: (t) => {
    osThemeHint = t === "light" || t === "dark" ? t : null;
    applyAppearance();
  },
};

applyAppearance();

const initMode = new URLSearchParams(location.search).get("mode");
if (initMode === "guide") openGuide(true);
else if (initMode === "add") openEditor(null, "add");

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!editorDrawer.hidden) editorDrawer.hidden = true;
    else if (!guideDrawer.hidden) openGuide(false);
  }
});

if (T) refresh();

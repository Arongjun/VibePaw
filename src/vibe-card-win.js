// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});

const imgEl = document.getElementById("vc-img");
const summaryEl = document.getElementById("vc-summary");
const statusEl = document.getElementById("vc-status");
const themeSegEl = document.getElementById("vc-theme-seg");
const btnNextAngle = document.getElementById("btn-next-angle");
const btnAngleTxt = document.getElementById("btn-angle-txt");
const btnWeChat = document.getElementById("btn-wechat");
const btnQQ = document.getElementById("btn-qq");
const btnCopyCaption = document.getElementById("btn-copy-caption");
const btnCopy = document.getElementById("btn-copy");
const btnSave = document.getElementById("btn-save");
const btnRefresh = document.getElementById("btn-refresh");

const darkMql = window.matchMedia?.("(prefers-color-scheme: dark)");
let osThemeHint = null;
let latestCaption = "";
let currentPosterTheme = "dark";
let lastAppliedRevision = 0;
let refreshPollTimer = 0;
let pendingRefreshTargetRev = 0;

const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
statusEl.textContent = isMac
  ? "提示：点「分享到微信 / QQ」会自动把高清战报图片写入剪贴板并唤起客户端，按 ⌘V 直接发出；也可一键复制晒图配文！"
  : "提示：点「分享到微信 / QQ」会自动复制高清战报图片到剪贴板，按 Ctrl+V 直接发出；也可一键复制晒图配文！";

function applyWindowTheme() {
  const resolved =
    osThemeHint === "light" || osThemeHint === "dark"
      ? osThemeHint
      : darkMql?.matches === false
        ? "light"
        : "dark";
  document.body.classList.toggle("resolved-light", resolved === "light");
  document.body.classList.toggle("resolved-dark", resolved !== "light");
}

function syncPosterThemeSeg(theme) {
  currentPosterTheme = theme === "light" ? "light" : "dark";
  themeSegEl?.querySelectorAll("[data-poster-theme]").forEach((btn) => {
    const on = btn.dataset.posterTheme === currentPosterTheme;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-checked", String(on));
  });
}

function setStatus(text, kind = "") {
  statusEl.className = kind ? `vc-status ${kind}` : "vc-status";
  statusEl.textContent = text;
}

function stopRefreshPoll() {
  if (refreshPollTimer) {
    window.clearInterval(refreshPollTimer);
    refreshPollTimer = 0;
  }
}

function applyPayload(p, { fromRefresh = false } = {}) {
  if (!p) return false;
  const rev = Number(p.revision) || 0;
  if (rev > 0 && rev < lastAppliedRevision) return false;
  if (rev > lastAppliedRevision) lastAppliedRevision = rev;
  if (rev > pendingRefreshTargetRev && pendingRefreshTargetRev > 0) {
    pendingRefreshTargetRev = 0;
    stopRefreshPoll();
  }
  if (p.data_url) imgEl.src = p.data_url;
  if (p.summary) summaryEl.textContent = p.summary;
  if (typeof p.caption === "string") latestCaption = p.caption;
  if (p.poster_theme) syncPosterThemeSeg(p.poster_theme);
  if (btnAngleTxt) {
    btnAngleTxt.textContent = p.angle_label ? `换句换算 ${p.angle_label}` : "换句换算";
  }
  if (fromRefresh) {
    setStatus("已刷新最新战报数据与成果换算！", "ok");
  }
  return true;
}

async function pullLatestPayload({ fromRefresh = false, minRevision = 0 } = {}) {
  if (!T) return false;
  try {
    const p = await invoke("get_vibe_card_payload");
    if (!p) return false;
    const rev = Number(p.revision) || 0;
    if (minRevision > 0 && rev > 0 && rev < minRevision) return false;
    return applyPayload(p, { fromRefresh });
  } catch {
    return false;
  }
}

async function triggerLiveRefresh({ posterTheme, nextAngle, statusText }) {
  const beforeRev = lastAppliedRevision;
  pendingRefreshTargetRev = beforeRev;
  setStatus(statusText);
  stopRefreshPoll();
  try {
    await invoke("request_vibe_card_refresh", { posterTheme, nextAngle });
  } catch (err) {
    setStatus(String(err || "切换战报失败，请重试"), "err");
    return;
  }
  // Windows WebView2 若偶发事件队列延迟，通过轻量修订号轮询兜底保证实时切换不卡死
  const startedAt = Date.now();
  refreshPollTimer = window.setInterval(async () => {
    if (lastAppliedRevision > beforeRev) {
      stopRefreshPoll();
      return;
    }
    const ok = await pullLatestPayload({ fromRefresh: true, minRevision: beforeRev + 1 });
    if (ok || Date.now() - startedAt >= 3200) {
      stopRefreshPoll();
    }
  }, 120);
}

async function copyImage() {
  try {
    await invoke("copy_vibe_card_image");
    setStatus(`已复制高清战报图片到剪贴板，按 ${isMac ? "⌘V" : "Ctrl+V"} 可直接粘贴分享！`, "ok");
  } catch (err) {
    setStatus(String(err || "复制失败"), "err");
  }
}

async function copyCaption() {
  const text =
    latestCaption ||
    `今日 Vibe Coding 战报 🐾\n${summaryEl.textContent}\n开源 3D 桌面键鼠宠 VibePaw：https://vibepaw.app`;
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
    setStatus("已复制今日晒图配文（含成果换算与 VibePaw 主页链接），发图时一起粘贴更出圈！", "ok");
  } catch (err) {
    setStatus(String(err || "复制配文失败"), "err");
  }
}

async function shareTo(target) {
  try {
    const msg = await invoke("share_vibe_card", { target });
    if (msg) setStatus(msg, "ok");
  } catch (err) {
    setStatus(String(err || "分享失败"), "err");
  }
}

btnWeChat.addEventListener("click", () => shareTo("wechat"));
btnQQ.addEventListener("click", () => shareTo("qq"));
btnCopyCaption?.addEventListener("click", copyCaption);
btnCopy.addEventListener("click", copyImage);

btnSave.addEventListener("click", async () => {
  try {
    const saved = await invoke("save_and_reveal_vibe_card");
    setStatus(`已保存并打开所在文件夹：${saved}`, "ok");
  } catch (err) {
    setStatus(String(err || "保存失败"), "err");
  }
});

btnRefresh.addEventListener("click", () => {
  void triggerLiveRefresh({
    posterTheme: currentPosterTheme,
    nextAngle: false,
    statusText: "正在刷新实时 Token 统计与桌宠快照…",
  });
});

btnNextAngle?.addEventListener("click", () => {
  void triggerLiveRefresh({
    posterTheme: currentPosterTheme,
    nextAngle: true,
    statusText: "正在切换另一种成果换算视角…",
  });
});

themeSegEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-poster-theme]");
  if (!btn) return;
  const nextTheme = btn.dataset.posterTheme === "light" ? "light" : "dark";
  syncPosterThemeSeg(nextTheme);
  void triggerLiveRefresh({
    posterTheme: nextTheme,
    nextAngle: false,
    statusText: `正在切换为「${nextTheme === "light" ? "纸感画廊" : "黑曜典藏"}」海报风格…`,
  });
});

if (T?.window?.getCurrentWindow) {
  try {
    const win = T.window.getCurrentWindow();
    win.theme?.().then((t) => {
      if (t === "light" || t === "dark") {
        osThemeHint = t;
        applyWindowTheme();
      }
    }).catch(() => {});
    win.onThemeChanged?.(({ payload }) => {
      if (payload === "light" || payload === "dark") {
        osThemeHint = payload;
        applyWindowTheme();
      }
    }).catch?.(() => {});
  } catch {}
}
darkMql?.addEventListener?.("change", (e) => {
  osThemeHint = e.matches ? "dark" : "light";
  applyWindowTheme();
});

window.addEventListener("beforeunload", stopRefreshPoll);

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    T?.window?.getCurrentWindow?.().close?.();
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
    e.preventDefault();
    copyImage();
  }
});

window.__VIBEPAW_CARD_PREVIEW = {
  setPayload: applyPayload,
  setStatus,
  setWindowTheme: (t) => {
    osThemeHint = t === "light" || t === "dark" ? t : null;
    applyWindowTheme();
  },
};

listen("vibe-card-updated", (e) => {
  const p = e?.payload;
  if (p && typeof p === "object" && p.data_url) {
    applyPayload(p, { fromRefresh: true });
    return;
  }
  const targetRev = Number(p?.revision) || 0;
  void pullLatestPayload({ fromRefresh: true, minRevision: targetRev });
});

applyWindowTheme();
if (T) {
  void pullLatestPayload({ fromRefresh: false });
}

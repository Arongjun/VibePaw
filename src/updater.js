// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { isUpdateInfoError } from "./updater-scheduler.js";

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});
const curWin = T?.window?.getCurrentWindow?.();
const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
const GITHUB_URL = "https://github.com/Arongjun/VibePaw";

const titleEl = document.getElementById("up-title");
const sourceEl = document.getElementById("up-source");
const subtitleEl = document.getElementById("up-subtitle");
const viewChecking = document.getElementById("view-checking");
const viewNotes = document.getElementById("view-notes");
const notesEl = document.getElementById("up-notes");
const viewProgress = document.getElementById("view-progress");
const progTextEl = document.getElementById("up-progress-text");
const progPctEl = document.getElementById("up-progress-pct");
const progFillEl = document.getElementById("up-progress-fill");
const progSubEl = document.getElementById("up-progress-sub");
const viewState = document.getElementById("view-state");
const stateBadgeEl = document.getElementById("up-state-badge");
const stateTitleEl = document.getElementById("up-state-title");
const stateDescEl = document.getElementById("up-state-desc");
const actionsEl = document.getElementById("up-actions");
const githubBtn = document.getElementById("btn-github");

const S = {
  mode: "checking", // checking | available | downloading | opened | latest | error
  current: "1.6.13",
  version: null,
  notes: "",
  source: null,
  percent: 0,
  downloaded: 0,
  total: null,
  phase: null,
  errorMsg: "",
};

function closeWindow() {
  if (S.mode === "downloading") return;
  if (curWin?.close) curWin.close().catch(() => {});
  else window.close();
}

function showOnly(target) {
  viewChecking.hidden = target !== viewChecking;
  viewNotes.hidden = target !== viewNotes;
  viewProgress.hidden = target !== viewProgress;
  viewState.hidden = target !== viewState;
}

function renderNotes(raw) {
  const clean = String(raw || "").trim();
  if (!clean) {
    notesEl.replaceChildren();
    const p = document.createElement("p");
    p.textContent = "包含稳定性改进、交互体验优化与最新性能提升。";
    notesEl.append(p);
    return;
  }
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => /^[-*•]\s+/.test(l));
  if (bullets.length > 0 && bullets.length >= lines.length - 2) {
    const frag = document.createDocumentFragment();
    const intro = lines.filter((l) => !/^[-*•]\s+/.test(l) && !/^本次更新亮点[:：]?$/.test(l));
    for (const line of intro) {
      const p = document.createElement("p");
      p.textContent = line;
      frag.append(p);
    }
    const ul = document.createElement("ul");
    for (const b of bullets) {
      const li = document.createElement("li");
      li.textContent = b.replace(/^[-*•]\s+/, "");
      ul.append(li);
    }
    frag.append(ul);
    notesEl.replaceChildren(frag);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    frag.append(p);
  }
  notesEl.replaceChildren(frag);
}

function formatBytes(n) {
  if (!n || n <= 0) return "";
  const mb = n / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function makeBtn(label, cls, onClick, disabled = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function render() {
  sourceEl.hidden = !S.source;
  if (S.source) sourceEl.textContent = S.source;

  if (S.mode === "checking") {
    titleEl.textContent = "正在检查更新…";
    subtitleEl.textContent = `当前版本 v${S.current}`;
    showOnly(viewChecking);
    actionsEl.replaceChildren(makeBtn("取消", "btn-secondary", closeWindow));
    return;
  }

  if (S.mode === "available") {
    titleEl.textContent = `发现新版本 VibePaw v${S.version}`;
    subtitleEl.textContent = `当前版本 v${S.current}，可立即下载并安装`;
    renderNotes(S.notes);
    showOnly(viewNotes);
    actionsEl.replaceChildren(
      makeBtn("稍后提醒", "btn-secondary", closeWindow),
      makeBtn("立即更新", "btn-primary", startInstall),
    );
    return;
  }

  if (S.mode === "downloading") {
    titleEl.textContent = S.version ? `正在更新到 v${S.version}` : "正在下载更新";
    subtitleEl.textContent = `当前版本 v${S.current}`;
    const pct = S.percent ?? 0;
    if (S.phase === "installing") {
      progTextEl.textContent = isMac ? "校验完成，正在自动安装新版本…" : "校验完成，正在启动 Windows 安装程序…";
      progPctEl.textContent = "100%";
      progFillEl.style.width = "100%";
      progSubEl.textContent = isMac
        ? "正在原地替换新版并准备自动重启，无需手动拖拽…"
        : "如弹出系统权限确认（UAC），请点击「是」完成静默升级并自动重启";
    } else if (S.phase === "restarting") {
      progTextEl.textContent = "安装完成，正在自动重启 VibePaw…";
      progPctEl.textContent = "100%";
      progFillEl.style.width = "100%";
      progSubEl.textContent = "旧版将自动退出，稍后即以新版本启动";
    } else {
      progTextEl.textContent = "正在下载安装包…";
      progPctEl.textContent = `${pct}%`;
      progFillEl.style.width = `${pct}%`;
      const dl = formatBytes(S.downloaded);
      const tot = formatBytes(S.total);
      progSubEl.textContent = dl && tot ? `已下载 ${dl} / ${tot}（${S.source || "镜像加速"}）` : `已启用${S.source || "镜像加速"}并自动校验签名`;
    }
    showOnly(viewProgress);
    actionsEl.replaceChildren(
      makeBtn(S.phase === "restarting" ? "正在重启…" : "正在更新…", "btn-secondary", () => {}, true),
    );
    return;
  }

  if (S.mode === "opened") {
    titleEl.textContent = isMac ? "安装镜像已打开" : "安装程序已启动";
    subtitleEl.textContent = S.version ? `VibePaw v${S.version} 已准备就绪` : `当前版本 v${S.current}`;
    stateBadgeEl.className = "up-state-badge ok";
    stateBadgeEl.textContent = "✓";
    stateTitleEl.textContent = isMac
      ? "旧版即将自动退出，直接拖入「应用程序」替换即可"
      : "请按系统提示完成 VibePaw 安装升级";
    stateDescEl.textContent = isMac
      ? "旧版会自动退出，替换时不会再提示「正在使用中」。"
      : "如弹出管理员权限确认请点击「是」，安装完成后将自动启动新版本。";
    showOnly(viewState);
    actionsEl.replaceChildren(makeBtn("完成", "btn-primary", closeWindow));
    return;
  }

  if (S.mode === "latest") {
    titleEl.textContent = "已是最新版本";
    subtitleEl.textContent = `VibePaw v${S.current} 当前已是最新版`;
    stateBadgeEl.className = "up-state-badge ok";
    stateBadgeEl.textContent = "✓";
    stateTitleEl.textContent = "当前版本无需更新";
    stateDescEl.textContent = "有新版本发布时会在菜单中提醒你。";
    showOnly(viewState);
    actionsEl.replaceChildren(
      makeBtn("重新检查", "btn-secondary", () => runCheck()),
      makeBtn("好", "btn-primary", closeWindow),
    );
    return;
  }

  // error
  titleEl.textContent = "检查或更新失败";
  subtitleEl.textContent = `当前版本 v${S.current}`;
  stateBadgeEl.className = "up-state-badge err";
  stateBadgeEl.textContent = "!";
  stateTitleEl.textContent = "未能完成本次更新操作";
  stateDescEl.textContent = S.errorMsg || "请检查网络连接或前往 GitHub Releases 手动下载。";
  showOnly(viewState);
  actionsEl.replaceChildren(
    makeBtn("关闭", "btn-secondary", closeWindow),
    makeBtn("重试", "btn-primary", () => (S.version ? startInstall() : runCheck())),
  );
}

function applyUpdateInfo(res) {
  if (!res) return;
  if (res.current) S.current = res.current;
  S.source = res.source || null;
  if (res.available) {
    S.mode = "available";
    S.version = res.version;
    S.notes = res.notes || "";
    S.errorMsg = "";
  } else {
    const msg = res.message || "";
    const isErr = isUpdateInfoError(res);
    S.version = null;
    S.notes = "";
    if (isErr) {
      S.mode = "error";
      S.errorMsg = msg || "检查更新失败，请检查网络或代理后重试";
    } else {
      S.mode = "latest";
      S.errorMsg = "";
    }
  }
  render();
}

async function runCheck() {
  if (S.mode === "downloading") return;
  S.mode = "checking";
  S.errorMsg = "";
  render();
  try {
    const res = await invoke("check_for_update", { manual: true });
    applyUpdateInfo(res);
  } catch (err) {
    S.mode = "error";
    S.errorMsg = String(err || "检查更新失败，请稍后重试");
    render();
  }
}

async function startInstall() {
  if (S.mode === "downloading") return;
  S.mode = "downloading";
  S.phase = "downloading";
  S.percent = 0;
  S.downloaded = 0;
  S.total = null;
  S.errorMsg = "";
  render();
  try {
    await invoke("install_update");
    if (S.phase !== "restarting") {
      S.mode = "opened";
      render();
    }
  } catch (err) {
    S.mode = "error";
    S.errorMsg = String(err || "安装界面打开失败，请重试");
    render();
  }
}

githubBtn.addEventListener("click", () => {
  if (T) invoke("open_external_url", { url: GITHUB_URL }).catch(() => {});
  else window.open(GITHUB_URL, "_blank");
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeWindow();
});

const params = new URLSearchParams(location.search);
const preview = params.get("preview");

if (preview) {
  S.current = "1.1.0";
  S.source = preview === "error" ? null : "镜像加速";
  if (preview === "checking") {
    S.mode = "checking";
  } else if (preview === "available") {
    S.mode = "available";
    S.version = "1.1.1";
    S.notes = [
      "- 检查更新改为独立屏幕居中弹窗，状态栏或菜单触发一目了然",
      "- 优化 3D 键盘渲染（InstancedMesh + 字符图集）并支持高低配自适应稳帧",
      "- 新增迪莫分部位鼠标点击互动与星光反馈",
    ].join("\n");
  } else if (preview === "downloading") {
    S.mode = "downloading";
    S.version = "1.1.1";
    S.phase = "downloading";
    S.percent = 64;
    S.downloaded = 7.4 * 1024 * 1024;
    S.total = 11.6 * 1024 * 1024;
  } else if (preview === "opened") {
    S.mode = "opened";
    S.version = "1.1.1";
  } else if (preview === "latest") {
    S.mode = "latest";
  } else if (preview === "error") {
    S.mode = "error";
    S.errorMsg = "连接更新服务器超时，请检查网络后重试。";
  }
  render();
} else {
  (async () => {
    await listen("update-progress", (e) => {
      const p = e.payload || {};
      if (p.phase === "opened") {
        S.mode = "opened";
        S.phase = "opened";
        S.percent = 100;
        render();
        return;
      }
      if (p.phase === "restarting") {
        S.mode = "downloading";
        S.phase = "restarting";
        S.percent = 100;
        render();
        return;
      }
      S.mode = "downloading";
      S.phase = p.phase || "downloading";
      if (typeof p.percent === "number") S.percent = p.percent;
      if (typeof p.downloaded === "number") S.downloaded = p.downloaded;
      if (typeof p.total === "number") S.total = p.total;
      render();
    });

    await listen("update-status", (e) => {
      if (S.mode !== "downloading") applyUpdateInfo(e.payload);
    });

    await listen("updater-trigger", (e) => {
      if (e.payload?.autoCheck && S.mode !== "downloading") runCheck();
    });

    const snap = await invoke("get_updater_snapshot").catch(() => null);
    if (snap?.current) S.current = snap.current;
    if (snap?.installing) {
      S.mode = "downloading";
      S.phase = snap.phase || "downloading";
      S.percent = snap.percent ?? 0;
      S.version = snap.info?.version || null;
      S.source = snap.info?.source || null;
      render();
      return;
    }
    if (snap?.info) applyUpdateInfo(snap.info);

    const autoCheck = params.get("autoCheck") !== "0" && (snap ? snap.auto_check !== false : true);
    if (autoCheck || !snap?.info) {
      runCheck();
    }
  })();
}

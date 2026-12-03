// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});

const menuEl = document.getElementById("menu");
const scaleValue = document.getElementById("scale-value");
const menuMoreEl = document.getElementById("menu-more");
const moreBtn = menuEl.querySelector('[data-act="toggle-more"]');
const aiListEl = document.getElementById("ai-menu-list");

const darkMql = window.matchMedia?.("(prefers-color-scheme: dark)");
const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
let osThemeHint = null;
let moreOpen = false;

function applyMenuTheme() {
  const resolved =
    osThemeHint === "light" || osThemeHint === "dark"
      ? osThemeHint
      : darkMql?.matches
        ? "dark"
        : "light";
  document.body.classList.toggle("resolved-dark", resolved === "dark");
  document.body.classList.toggle("resolved-light", resolved !== "dark");
}

{
  const quitKbd = menuEl.querySelector("[data-quit-kbd]");
  if (quitKbd && !isMac) quitKbd.textContent = "Ctrl+Shift+Q";
  const bossKbd = menuEl.querySelector("[data-boss-kbd]");
  if (bossKbd && !isMac) bossKbd.textContent = "Ctrl+Shift+H";
  const pasteKbd = menuEl.querySelector("[data-paste-kbd]");
  if (pasteKbd && !isMac) pasteKbd.textContent = "Ctrl+V";
  if (!isMac) {
    const qLbl = menuEl.querySelector("[data-lbl-quota-card]");
    const vLbl = menuEl.querySelector("[data-lbl-vibe-card]");
    const bLbl = menuEl.querySelector("[data-lbl-both-cards]");
    const cLbl = menuEl.querySelector("[data-lbl-close-cards]");
    if (qLbl) qLbl.textContent = "AI 额度组件";
    if (vLbl) vLbl.textContent = "今日战况组件";
    if (bLbl) bLbl.textContent = "双小组件同屏显示";
    if (cLbl) cLbl.textContent = "关闭全部桌面小组件";
  }
}

if (T?.window?.getCurrentWindow) {
  try {
    const win = T.window.getCurrentWindow();
    win.theme?.().then((t) => {
      if (t === "light" || t === "dark") {
        osThemeHint = t;
        applyMenuTheme();
      }
    }).catch(() => {});
    win.onThemeChanged?.(({ payload }) => {
      if (payload === "light" || payload === "dark") {
        osThemeHint = payload;
        applyMenuTheme();
      }
    }).catch?.(() => {});
  } catch {}
}
darkMql?.addEventListener?.("change", (e) => {
  osThemeHint = e.matches ? "dark" : "light";
  applyMenuTheme();
});
applyMenuTheme();

function syncMenuHeight() {
  if (!T) return;
  requestAnimationFrame(() => {
    const h = Math.ceil((menuEl.scrollHeight || 420) + 34);
    invoke("resize_pet_menu", { height: h }).catch(() => {});
  });
}

function applyState(st) {
  if (!st || typeof st !== "object") return;
  const verEl = document.getElementById("app-version");
  if (verEl) {
    verEl.textContent = `v${st.appVersion || "1.5.2"}`;
    verEl.classList.toggle("has-update", !!st.updateInfo?.available);
  }
  menuEl.querySelectorAll("[data-skin]").forEach((el) => {
    const on = !st.activeCustomPetId && el.dataset.skin === st.skin;
    el.classList.toggle("active", on);
    el.setAttribute("aria-checked", String(on));
  });

  const cpBar = document.getElementById("custom-pets-bar");
  const customPets = Array.isArray(st.customPets) ? st.customPets : [];
  if (cpBar) {
    if (!customPets.length) {
      cpBar.hidden = true;
      cpBar.innerHTML = "";
    } else {
      cpBar.hidden = false;
      cpBar.replaceChildren(
        ...customPets.map((cp) => {
          const wrap = document.createElement("div");
          wrap.className = `cp-chip${cp.id === st.activeCustomPetId ? " active" : ""}`;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "cp-chip-btn";
          btn.dataset.act = "custom-pet";
          btn.dataset.petId = cp.id;
          btn.title = `切换到工坊角色：${cp.name}`;
          const dot = document.createElement("i");
          dot.className = "cp-dot";
          dot.style.background = cp.color || "#38bdf8";
          const lbl = document.createElement("span");
          lbl.textContent = cp.name;
          btn.append(dot, lbl);

          const del = document.createElement("button");
          del.type = "button";
          del.className = "cp-del";
          del.dataset.act = "custom-pet-del";
          del.dataset.petId = cp.id;
          del.title = "移除该角色";
          del.textContent = "×";
          wrap.append(btn, del);
          return wrap;
        }),
      );
    }
  }
  if (scaleValue) scaleValue.textContent = `${Math.round((st.scale || 1) * 100)}%`;
  const down = menuEl.querySelector('[data-act="size-down"]');
  const up = menuEl.querySelector('[data-act="size-up"]');
  if (down) down.disabled = st.canSizeDown === false;
  if (up) up.disabled = st.canSizeUp === false;

  const toggles = st.toggles || {};
  menuEl.querySelectorAll("[data-toggle]").forEach((el) => {
    const on = !!toggles[el.dataset.toggle];
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });

  const themeResetBtn = document.getElementById("menu-theme-reset");
  const themeLabelEl = document.getElementById("theme-label");
  const themeKbdEl = document.getElementById("theme-kbd");
  if (themeResetBtn) themeResetBtn.hidden = !st.customThemeName;
  if (themeLabelEl) themeLabelEl.textContent = st.customThemeName ? `主题：${st.customThemeName}` : "导入角色 / 主题文件";
  if (themeKbdEl) themeKbdEl.textContent = st.customThemeName ? "已应用" : "JSON";

  if (typeof st.menuMoreOpen === "boolean") {
    moreOpen = st.menuMoreOpen;
  }
  if (menuMoreEl) menuMoreEl.hidden = !moreOpen;
  if (moreBtn) moreBtn.setAttribute("aria-expanded", String(moreOpen));

  const aiCountEl = document.getElementById("ai-menu-count");
  if (aiCountEl) {
    const total = st.aiCount || 0;
    aiCountEl.hidden = total === 0;
    aiCountEl.textContent = String(total);
    aiCountEl.classList.toggle("working", !!st.aiWorkingOnly);
  }

  const items = Array.isArray(st.aiItems) ? st.aiItems : [];
  if (aiListEl) {
    if (!items.length) {
      aiListEl.hidden = true;
      aiListEl.innerHTML = "";
    } else {
      aiListEl.hidden = false;
      aiListEl.replaceChildren(
        ...items.map((s) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.act = "ai-focus";
          btn.dataset.aiId = s.id;
          const dot = document.createElement("i");
          dot.className = "ai-dot";
          dot.style.background = s.state === "attention" ? "#f59e0b" : "#38bdf8";
          const nm = document.createElement("span");
          nm.textContent = s.name;
          const dt = document.createElement("span");
          dt.className = "ai-detail";
          dt.textContent = s.detail || "";
          btn.title = s.detail ? `${s.name} · ${s.detail}` : s.name;
          btn.append(dot, nm, dt);
          return btn;
        }),
      );
    }
  }

  const upBtn = document.getElementById("menu-update");
  const upLabel = document.getElementById("update-label");
  const upBadge = document.getElementById("update-badge");
  if (upBtn && upLabel && upBadge) {
    const u = st.updateInfo;
    upBtn.classList.toggle("update-ready", !!u?.available);
    upBadge.hidden = !u?.available;
    if (u?.installing) {
      upLabel.textContent =
        u.phase === "opened"
          ? (isMac ? "安装镜像已打开…" : "安装程序已启动…")
          : u.phase === "restarting"
            ? "安装完成，正在重启…"
            : u.phase === "installing"
              ? (isMac ? "正在自动安装更新…" : "正在启动安装程序…")
              : u.percent != null
                ? `正在下载更新 ${u.percent}%…`
                : "正在下载更新…";
    } else if (u?.checking) {
      upLabel.textContent = "正在检查更新…";
    } else if (u?.available && u.version) {
      upLabel.textContent = `升级到 v${u.version}`;
    } else if (u?.message) {
      upLabel.textContent = u.message;
    } else {
      upLabel.textContent = "检查更新";
    }
    upBtn.title = upLabel.textContent;
  }

  const permEl = menuEl.querySelector("[data-perm]");
  if (permEl) permEl.hidden = !!st.permission;

  syncMenuHeight();
}

const KEEP_OPEN_ACTS = new Set(["size-down", "size-up", "size-reset", "toggle-more", "perm", "custom-pet-del"]);

menuEl.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  const act = t.dataset.act;
  if (act === "toggle-more") {
    moreOpen = !moreOpen;
    if (menuMoreEl) menuMoreEl.hidden = !moreOpen;
    if (moreBtn) moreBtn.setAttribute("aria-expanded", String(moreOpen));
    syncMenuHeight();
    invoke("dispatch_pet_menu_action", { payload: { act: "toggle-more", open: moreOpen } }).catch(() => {});
    return;
  }

  const payload = { act };
  if (t.dataset.skin) payload.skin = t.dataset.skin;
  if (t.dataset.aiId) payload.aiId = t.dataset.aiId;
  if (t.dataset.petId) payload.petId = t.dataset.petId;
  invoke("dispatch_pet_menu_action", { payload }).catch(() => {});
  if (!KEEP_OPEN_ACTS.has(act) && T) {
    invoke("close_pet_menu").catch(() => {});
  }
});

if (scaleValue) {
  scaleValue.addEventListener("dblclick", () => {
    invoke("dispatch_pet_menu_action", { payload: { act: "size-reset" } }).catch(() => {});
  });
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && T) {
    invoke("close_pet_menu").catch(() => {});
  }
});

listen("pet-menu-state", (e) => applyState(e.payload));

window.__VIBEPAW_MENU_DEBUG = {
  applyState,
  setTheme: (t) => {
    osThemeHint = t === "light" || t === "dark" ? t : null;
    applyMenuTheme();
  },
};

if (T) {
  invoke("get_pet_menu_state").then((st) => applyState(st)).catch(() => {});
}

// SPDX-License-Identifier: GPL-3.0-only
const tauriCore = window.__TAURI__?.core;
const tauriEvent = window.__TAURI__?.event;

const descEl = document.getElementById("pg-desc");
const openBtn = document.getElementById("pg-open");
const recheckBtn = document.getElementById("pg-recheck");
const closeBtn = document.getElementById("pg-close");

let needsRestart = false;

async function closeGuide() {
  try {
    await tauriCore?.invoke("close_permission_guide");
  } catch (_) {}
}

openBtn?.addEventListener("click", async () => {
  try {
    await tauriCore?.invoke("open_accessibility_settings");
  } catch (_) {}
  if (descEl) {
    descEl.textContent = "开启开关后点右侧生效（若原本已开，请先关再开）。";
  }
});

recheckBtn?.addEventListener("click", async () => {
  if (!recheckBtn) return;

  if (needsRestart) {
    recheckBtn.disabled = true;
    recheckBtn.textContent = "正在重启…";
    try {
      await tauriCore?.invoke("relaunch_app");
    } catch (_) {
      recheckBtn.disabled = false;
      recheckBtn.textContent = "重启生效";
    }
    return;
  }

  recheckBtn.disabled = true;
  recheckBtn.textContent = "检测中…";
  try {
    const trusted = await tauriCore?.invoke("accessibility_trusted", { prompt: false });
    if (trusted) {
      try {
        await tauriEvent?.emitTo("main", "pet-permission", { accessibility: true });
      } catch (_) {}
      await closeGuide();
      return;
    }
  } catch (_) {}

  needsRestart = true;
  recheckBtn.disabled = false;
  recheckBtn.classList.add("is-warn");
  recheckBtn.textContent = "重启生效";
  if (descEl) {
    descEl.textContent = "权限尚未生效，确认开关已开后点击「重启生效」。";
  }
});

closeBtn?.addEventListener("click", closeGuide);

tauriEvent?.listen("pet-permission", (event) => {
  if (event?.payload?.accessibility) {
    void closeGuide();
  }
});

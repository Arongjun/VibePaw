// SPDX-License-Identifier: GPL-3.0-only
const tauriCore = window.__TAURI__?.core;
const tauriEvent = window.__TAURI__?.event;

const hintEl = document.getElementById("pg-hint");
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
  if (hintEl) {
    hintEl.innerHTML =
      "已同时打开「输入监控」与访达！把高亮的 <b>VibePaw</b> 拖进列表（若原本已有旧的，先点左下角 <b>−</b> 删掉再拖）。";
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
    const trusted = await tauriCore?.invoke("accessibility_trusted");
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
  if (hintEl) {
    hintEl.innerHTML =
      "macOS 授权后通常需重启一次才能生效；确认已拖入并打开开关后，直接点右侧 <b>重启生效</b>。";
  }
});

closeBtn?.addEventListener("click", closeGuide);

tauriEvent?.listen("pet-permission", (event) => {
  if (event?.payload?.accessibility) {
    void closeGuide();
  }
});

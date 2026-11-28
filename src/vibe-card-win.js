// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => null);
const listen = T?.event?.listen ?? (async () => () => {});

const imgEl = document.getElementById("vc-img");
const summaryEl = document.getElementById("vc-summary");
const statusEl = document.getElementById("vc-status");
const btnWeChat = document.getElementById("btn-wechat");
const btnQQ = document.getElementById("btn-qq");
const btnCopy = document.getElementById("btn-copy");
const btnSave = document.getElementById("btn-save");
const btnRefresh = document.getElementById("btn-refresh");

const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
statusEl.textContent = isMac
  ? "提示：点「分享到微信 / QQ」会自动把高清战报图片写入剪贴板并唤起客户端，按 ⌘V 直接发出！"
  : "提示：点「分享到微信 / QQ」会自动复制高清战报图片到剪贴板，切过去按 Ctrl+V 直接发出！";

function setStatus(text, kind = "") {
  statusEl.className = kind ? `vc-status ${kind}` : "vc-status";
  statusEl.textContent = text;
}

function applyPayload(p) {
  if (!p) return;
  if (p.data_url) imgEl.src = p.data_url;
  if (p.summary) summaryEl.textContent = p.summary;
}

async function copyImage() {
  try {
    await invoke("copy_vibe_card_image");
    setStatus(`已复制高清战报图片到剪贴板，按 ${isMac ? "⌘V" : "Ctrl+V"} 可直接粘贴分享！`, "ok");
  } catch (err) {
    setStatus(String(err || "复制失败"), "err");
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
btnCopy.addEventListener("click", copyImage);

btnSave.addEventListener("click", async () => {
  try {
    const saved = await invoke("save_and_reveal_vibe_card");
    setStatus(`已保存并打开所在文件夹：${saved}`, "ok");
  } catch (err) {
    setStatus(String(err || "保存失败"), "err");
  }
});

btnRefresh.addEventListener("click", async () => {
  setStatus("正在刷新实时 Token 统计与桌宠快照…");
  await invoke("request_vibe_card_refresh").catch(() => {});
});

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
};

listen("vibe-card-updated", (e) => {
  applyPayload(e.payload);
  setStatus("已刷新最新战报数据！", "ok");
});

if (T) {
  invoke("get_vibe_card_payload").then(applyPayload).catch(() => {});
}

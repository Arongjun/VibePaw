// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// Keep the compact menu clickable even when a hotkey is reserved or already in use.
// The tray and both WebViews share the native registration result, not a guessed OS.
export async function syncShortcutHints(menu, invoke) {
  let registered;
  try {
    registered = await invoke("get_shortcut_status");
  } catch { /* No verified shortcuts: keep plain action labels. */ }

  const quit = menu.querySelector('[data-act="quit"]');
  const peek = menu.querySelector("[data-boss-btn]");
  const quitKey = registered?.quit === "Ctrl+Shift+Q" ? registered.quit : "";
  const peekKey = registered?.peek === "Cmd+Shift+H" ? "⇧⌘H" :
    registered?.peek === "Ctrl+Shift+H" ? registered.peek : "";
  if (quit) quit.title = quitKey ? `退出 VibePaw (${quitKey})` : "退出 VibePaw";
  if (peek) peek.title = peekKey ? `贴边躲猫猫（${peekKey}）：再按一次恢复` : "贴边躲猫猫：再次点击恢复";
}

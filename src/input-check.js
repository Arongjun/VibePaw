// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// Pure local feedback. No hook status, labels, coordinates or past sessions.
export function inputCheckCopy({ pointer, keyboard, tapped, hidden, expired, mac, en } = {}) {
  const t = (zh, english) => en ? english : zh;
  const confirmed = keyboard && tapped && !hidden;
  const success = !!(pointer && confirmed);
  const done = !!(success || expired || (pointer && keyboard && hidden));
  const mouse = pointer ? t("鼠标已动", "Mouse ✓")
    : expired ? t("未见鼠标移动", "No movement") : t("等鼠标移动", "Move mouse");
  const key = keyboard ? t("已收到按键", "Key received")
    : expired ? t("未收到按键", "No key yet") : t("等按键", "Type a letter");
  let hint;
  if (confirmed) hint = t("宠物已做出敲键动作", "Pet typing shown");
  else if (hidden) hint = t("键盘已隐藏，可在菜单打开", "Keyboard hidden · enable in menu");
  else if (keyboard) hint = expired
    ? t("未确认敲键动作，试试其他角色", "No tap seen · try another pet")
    : t("等待宠物敲键", "Waiting for the pet to type");
  else if (expired) hint = mac
    ? t("检查系统「输入监控」后再试", "Check Input Monitoring and retry")
    : t("换个普通文本框再试", "Retry in a plain text box");
  else hint = t("请在普通文本框里打字", "Use a non-password text box");
  return { text: mouse + " · " + key + "\n" + hint, done, tone: success ? "success" : done ? "warn" : "info" };
}

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// 3D 键盘宠入口：小黑、迪莫、雪怪、帽兜娃娃各自一份独立实现，互不影响。
//   小黑     -> ./live3d-cat.js
//   迪莫     -> ./live3d-dimo.js
//   雪怪     -> ./live3d-snow.js
//   帽兜娃娃 -> ./live3d-doll.js
import { createCatLive } from "./live3d-cat.js";
import { createDimoLive } from "./live3d-dimo.js";
import { createSnowLive } from "./live3d-snow.js";
import { createDollLive } from "./live3d-doll.js";
import { createCustomLive } from "./live3d-custom.js";

export function createLiveCat(canvas, design = "dimo", blueprint = null) {
  if (design === "dimo") return createDimoLive(canvas);
  if (design === "snow") return createSnowLive(canvas);
  if (design === "doll") return createDollLive(canvas);
  if (design === "custom") return createCustomLive(canvas, blueprint);
  return createCatLive(canvas);
}

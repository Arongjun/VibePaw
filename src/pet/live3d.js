// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// 3D 键盘宠按需动态加载入口：只加载当前激活皮肤的 3D 引擎，显著降低启动内存、包解析耗时与空闲功耗。
//   小黑        -> ./live3d-cat.js
//   迪莫        -> ./live3d-dimo.js
//   雪怪        -> ./live3d-snow.js
//   帽兜娃娃    -> ./live3d-doll.js
//   乌萨奇      -> ./live3d-usagi.js
//   Hello Kitty -> ./live3d-hellokitty.js
//   轻松熊      -> ./live3d-rilakkuma.js
//   水豚噜噜    -> ./live3d-capybara.js
const SKIN_LOADERS = {
  dimo: () => import("./live3d-dimo.js").then((m) => m.createDimoLive),
  snow: () => import("./live3d-snow.js").then((m) => m.createSnowLive),
  doll: () => import("./live3d-doll.js").then((m) => m.createDollLive),
  usagi: () => import("./live3d-usagi.js").then((m) => m.createUsagiLive),
  hellokitty: () => import("./live3d-hellokitty.js").then((m) => m.createHelloKittyLive),
  rilakkuma: () => import("./live3d-rilakkuma.js").then((m) => m.createRilakkumaLive),
  capybara: () => import("./live3d-capybara.js").then((m) => m.createCapybaraLive),
  custom: () => import("./live3d-custom.js").then((m) => m.createCustomLive),
  cat: () => import("./live3d-cat.js").then((m) => m.createCatLive),
};

export async function createLiveCat(canvas, design = "capybara", blueprint = null) {
  const loader = SKIN_LOADERS[design] || SKIN_LOADERS.cat;
  const create = await loader();
  return design === "custom" ? create(canvas, blueprint) : create(canvas);
}

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// 3D 键盘宠按需动态加载入口：只加载当前激活皮肤的 3D 引擎，显著降低启动内存、包解析耗时与空闲功耗。
//   小黑        -> ./live3d-cat.js（原有 3D 小黑）
//   小黑 · 2D   -> ./live2d-xiaohei.js（独立 Canvas2D 黑猫 + 键盘）
//   迪莫        -> ./live3d-dimo.js
//   圣诞奶蛙    -> ./live3d-naiwa.js（旧版帽兜娃娃 doll / hoodie 与 santa_naiwa 别名平滑迁移至此）
//   乌萨奇      -> ./live3d-usagi.js
//   Hello Kitty -> ./live3d-hellokitty.js
//   轻松熊      -> ./live3d-rilakkuma.js
//   水豚噜噜    -> ./live3d-capybara.js
const SKIN_LOADERS = {
  dimo: () => import("./live3d-dimo.js").then((m) => m.createDimoLive),
  naiwa: () => import("./live3d-naiwa.js").then((m) => m.createNaiwaLive),
  usagi: () => import("./live3d-usagi.js").then((m) => m.createUsagiLive),
  hellokitty: () => import("./live3d-hellokitty.js").then((m) => m.createHelloKittyLive),
  rilakkuma: () => import("./live3d-rilakkuma.js").then((m) => m.createRilakkumaLive),
  capybara: () => import("./live3d-capybara.js").then((m) => m.createCapybaraLive),
  custom: () => import("./live3d-custom.js").then((m) => m.createCustomLive),
  cat: () => import("./live3d-cat.js").then((m) => m.createCatLive),
  xiaohei2d: () => import("./live2d-xiaohei.js").then((m) => m.createXiaoheiLive),
};

// 已下线的旧 3D 皮肤 ID → 现役皮肤（老用户持久化的 doll / hoodie 自动加载圣诞奶蛙，绝不白屏）
export const LEGACY_LIVE3D_ALIASES = Object.freeze({ doll: "naiwa", hoodie: "naiwa", santa_naiwa: "naiwa" });

export async function createLiveCat(canvas, design = "capybara", blueprint = null) {
  design = LEGACY_LIVE3D_ALIASES[design] || design;
  const loader = SKIN_LOADERS[design] || SKIN_LOADERS.capybara;
  const create = await loader();
  return design === "custom" ? create(canvas, blueprint) : create(canvas);
}

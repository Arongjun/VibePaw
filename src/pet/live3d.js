// 3D 键盘宠入口：小黑和迪莫各自一份独立实现，改其中一个不会影响另一个。
//   小黑 -> ./live3d-cat.js
//   迪莫 -> ./live3d-dimo.js
import { createCatLive } from "./live3d-cat.js";
import { createDimoLive } from "./live3d-dimo.js";

export function createLiveCat(canvas, design = "dimo") {
  return design === "dimo" ? createDimoLive(canvas) : createCatLive(canvas);
}

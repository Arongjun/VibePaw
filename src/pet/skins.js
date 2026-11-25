/**
 * skins.js — 皮肤定义（两个皮肤都是 3D：小黑 live3d-cat.js、迪莫 live3d-dimo.js）
 * live3d：对应的 3D 实现；accent / dust / zzz：界面和键盘的配色；
 * paw：前爪状态机（paws.js）用的休息、悬停、揣爪位置（基准 560×520 的局部坐标）；
 * baseY：宠物脚底在基准窗口里的 y；tucked：爪子平时揣在胸前（小黑），不放在键盘后沿（迪莫）。
 */
export const SKINS = [
  {
    id: "cat",
    name: "小黑",
    tag: "小黑 · 一体",
    live3d: "cat",
    baseY: 378,
    tucked: true,
    accent: {
      main: "#4E9BF0",
      soft: "#BFE0FF",
      line: "rgba(50,124,206,0.8)",
      text: "#17569C",
      glow: "94,178,246",
    },
    dust: "255,214,102",
    zzz: "#5FA6E8",
    paw: {
      restX: 22, restY: 12,
      hoverX: 42, hoverY: 32,
      curlX: 34, curlY: -28,
    },
  },
  {
    id: "dimo",
    name: "迪莫",
    tag: "迪莫 · 光系",
    live3d: "dimo",
    baseY: 378,
    accent: {
      main: "#5C9FF5",
      soft: "#C9E4FF",
      line: "rgba(44,108,192,0.8)",
      text: "#1F4F8E",
      glow: "254,204,51",
    },
    dust: "254,204,51",
    zzz: "#4C8FE8",
    paw: {
      restX: 22, restY: 12,
      hoverX: 42, hoverY: 32,
      curlX: 34, curlY: -28,
    },
  },
];

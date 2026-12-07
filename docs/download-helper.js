// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 官网 & 创意工坊智能高速下载助手（零依赖、纯静态、浏览器 & Node 单测通用）：
 * - 自动识别 macOS (Apple Silicon / Intel / 未知芯片)、Windows、Linux 与移动设备（iOS / Android）
 * - 异步非阻塞拉取 https://dl.vibepaw.app/latest/downloads.json（默认 2.8s 超时）
 * - 严格校验所有下载地址必须为 https://dl.vibepaw.app/ 或 https://github.com/Arongjun/VibePaw/
 * - 当 R2 尚未上传、返回非 200、CORS 异常或超时时，完全静默无报错地保持/回退到 GitHub Releases
 */

export const WEBSITE_URL = "https://vibepaw.app";
export const WORKSHOP_URL = "https://vibepaw.app/workshop";
export const DOWNLOAD_MANIFEST_URL = "https://dl.vibepaw.app/latest/downloads.json";
export const GITHUB_RELEASES_LATEST_URL = "https://github.com/Arongjun/VibePaw/releases/latest";
export const DEFAULT_FETCH_TIMEOUT_MS = 2800;

const VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * 校验外部下载地址是否处于严格白名单内：
 * 仅放行 https://dl.vibepaw.app/... 与 https://github.com/Arongjun/VibePaw/...
 * 拒绝非 HTTPS、显式端口、userinfo、控制字符、反斜杠及路径穿越（..）。
 */
export function isAllowedDownloadUrl(raw) {
  if (typeof raw !== "string") return false;
  if (!raw || raw.length > 512) return false;
  if (/[\s\r\n\t\0\\]/.test(raw) || raw.includes("..") || /%2e/i.test(raw)) return false;

  let decodedRaw = raw;
  try {
    decodedRaw = decodeURIComponent(raw);
  } catch {
    return false;
  }
  if (decodedRaw.includes("..") || decodedRaw.includes("\\")) return false;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.port) return false;

  if (parsed.hostname === "dl.vibepaw.app") {
    return parsed.pathname.startsWith("/") && parsed.pathname.length > 1;
  }
  if (parsed.hostname === "github.com") {
    return parsed.pathname.startsWith("/Arongjun/VibePaw/");
  }
  return false;
}

/**
 * 将版本号格式化为统一的 `vX.Y.Z` 展示标签；异常/非法字符串返回空串。
 */
export function formatVersionTag(raw) {
  if (typeof raw !== "string") return "";
  const m = raw.trim().match(VERSION_RE);
  return m ? `v${m[1]}` : "";
}

/**
 * 尝试读取浏览器 WebGL 渲染器字符串用于辅助区分 macOS Apple Silicon 与 Intel。
 * 任何环境异常（无 DOM、WebGL 禁用、沙箱限制）均安全返回空串。
 */
export function probeWebGlRenderer(doc = typeof document !== "undefined" ? document : null) {
  if (!doc || typeof doc.createElement !== "function") return "";
  try {
    const canvas = doc.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return "";
    const debugInfo = gl.getExtension?.("WEBGL_debug_renderer_info");
    const renderer = debugInfo
      ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    return typeof renderer === "string" ? renderer : "";
  } catch {
    return "";
  }
}

function classifyMacRenderer(renderer) {
  if (typeof renderer !== "string" || !renderer.trim()) return "unknown";
  if (/Apple\s+(?:M\d|GPU)/i.test(renderer)) return "arm64";
  if (/\b(?:Intel|AMD|Radeon|NVIDIA|GeForce)\b/i.test(renderer)) return "x64";
  return "unknown";
}

/**
 * 检测当前访问者平台与架构（支持传入模拟 env 以便 Node 单元测试）。
 * @returns {Promise<{ os: "macos"|"windows"|"linux"|"mobile"|"unknown", arch: "arm64"|"x64"|"unknown", confidentArch: boolean, mobileKind?: "ios"|"android"|"other" }>}
 */
export async function detectPlatform(env = null) {
  const nav = env || (typeof navigator !== "undefined" ? navigator : {});
  const ua = String(nav.userAgent || "");
  const plat = String(nav.platform || "");
  const maxTouchPoints = Number(nav.maxTouchPoints) || 0;
  const uaData = nav.userAgentData || null;
  const uaDataPlatform = String(uaData?.platform || "");

  let highEntropyArch = "";
  if (uaData && typeof uaData.getHighEntropyValues === "function") {
    try {
      const vals = await uaData.getHighEntropyValues(["architecture", "platform"]);
      if (vals && typeof vals.architecture === "string") {
        highEntropyArch = vals.architecture;
      }
    } catch {
      // 忽略权限策略或旧浏览器拒绝
    }
  }

  // 1. 优先判定移动设备（Android UA 含 Linux，iPadOS 13+ Safari 伪装为 Macintosh）
  if (
    /iPhone|iPad|iPod/i.test(ua) ||
    /^iOS$/i.test(uaDataPlatform) ||
    ((/Macintosh/i.test(ua) || /MacIntel/i.test(plat)) && maxTouchPoints > 1)
  ) {
    return { os: "mobile", mobileKind: "ios", arch: "unknown", confidentArch: false };
  }
  if (/Android/i.test(ua) || /^Android$/i.test(uaDataPlatform)) {
    return { os: "mobile", mobileKind: "android", arch: "unknown", confidentArch: false };
  }
  if (uaData?.mobile === true || /Mobile|HarmonyOS|OpenHarmony/i.test(ua)) {
    return { os: "mobile", mobileKind: "other", arch: "unknown", confidentArch: false };
  }

  // 2. Windows
  if (/Windows|Win32|Win64|WOW64/i.test(ua) || /Win/i.test(plat) || /^Windows$/i.test(uaDataPlatform)) {
    const isArm = /^arm/i.test(highEntropyArch) || /\b(?:ARM64|aarch64)\b/i.test(ua);
    return { os: "windows", arch: isArm ? "arm64" : "x64", confidentArch: true };
  }

  // 3. macOS（结合 Client Hints -> UA 显式标识 -> WebGL 渲染器辅助判定 M 芯片 vs Intel）
  if (
    /Macintosh|Mac OS X|macOS/i.test(ua) ||
    /Mac/i.test(plat) ||
    /^macOS$/i.test(uaDataPlatform)
  ) {
    if (/^arm|aarch64/i.test(highEntropyArch)) {
      return { os: "macos", arch: "arm64", confidentArch: true };
    }
    if (/^x86|x64|intel/i.test(highEntropyArch)) {
      return { os: "macos", arch: "x64", confidentArch: true };
    }
    if (/\b(?:arm64|aarch64|Apple Silicon)\b/i.test(ua)) {
      return { os: "macos", arch: "arm64", confidentArch: true };
    }

    const renderer =
      env && Object.prototype.hasOwnProperty.call(env, "webglRenderer")
        ? String(env.webglRenderer || "")
        : probeWebGlRenderer();
    const gpuArch = classifyMacRenderer(renderer);
    if (gpuArch === "arm64" || gpuArch === "x64") {
      return { os: "macos", arch: gpuArch, confidentArch: true };
    }

    // Safari / Firefox 隐私保护模式下 UA 固定为 Intel Mac OS X，不能轻信 UA 中的 "Intel"
    return { os: "macos", arch: "unknown", confidentArch: false };
  }

  // 4. Linux / ChromeOS
  if (/Linux|X11|CrOS/i.test(ua) || /Linux/i.test(plat) || /^(?:Linux|Chrome OS)$/i.test(uaDataPlatform)) {
    return { os: "linux", arch: "unknown", confidentArch: false };
  }

  return { os: "unknown", arch: "unknown", confidentArch: false };
}

/**
 * 解析并安全清洗 downloads.json 清单；仅保留通过严格白名单校验的下载地址。
 * 若清单无效或不包含任何有效安装包地址，返回 null 以便调用方平滑回退 GitHub Releases。
 */
export function parseDownloadManifest(raw) {
  if (!raw || typeof raw !== "object") return null;

  const downloadsRaw = raw.downloads && typeof raw.downloads === "object" ? raw.downloads : {};
  const aliasesRaw = raw.aliases && typeof raw.aliases === "object" ? raw.aliases : {};

  const pickSafe = (key) => {
    const primary = downloadsRaw[key];
    if (isAllowedDownloadUrl(primary)) return primary.trim();
    const alias = aliasesRaw[key];
    if (isAllowedDownloadUrl(alias)) return alias.trim();
    return "";
  };

  const downloads = {
    mac_arm64: pickSafe("mac_arm64"),
    mac_intel: pickSafe("mac_intel"),
    windows_x64: pickSafe("windows_x64"),
  };

  if (!downloads.mac_arm64 && !downloads.mac_intel && !downloads.windows_x64) {
    return null;
  }

  const versionTag = formatVersionTag(raw.version) || formatVersionTag(raw.tag);
  return {
    version: versionTag ? versionTag.slice(1) : "",
    versionTag,
    pubDate: typeof raw.pub_date === "string" ? raw.pub_date : "",
    downloads,
  };
}

/**
 * 异步拉取 https://dl.vibepaw.app/latest/downloads.json（静默容错、短超时，绝不抛错）。
 */
export async function fetchDownloadManifest({
  url = DOWNLOAD_MANIFEST_URL,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  fetchImpl = typeof fetch === "function" ? fetch : null,
} = {}) {
  if (!fetchImpl || !isAllowedDownloadUrl(url)) return null;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = 0;
  if (controller && timeoutMs > 0) {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {}
    }, timeoutMs);
  }

  try {
    const res = await fetchImpl(url, {
      method: "GET",
      credentials: "omit",
      signal: controller?.signal,
    });
    if (!res || !res.ok) return null;
    const json = await res.json();
    return parseDownloadManifest(json);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 根据平台检测结果、已清洗的 R2 清单（可为 null）和当前语言，生成完整按钮链接、文案与备选平台入口。
 */
export function resolveDownloadPlan(platformInfo, manifest, lang = "zh") {
  const isEn = lang === "en";
  const info = platformInfo || { os: "unknown", arch: "unknown", confidentArch: false };
  const dl = manifest?.downloads || {};
  const vTag = manifest?.versionTag || "";
  const vSuffix = vTag ? ` · ${vTag}` : "";

  const altEntries = [];
  const pushAlt = (id, labelZh, labelEn, href, isDirect = true) => {
    if (!href) return;
    altEntries.push({ id, label: isEn ? labelEn : labelZh, href, isDirect });
  };

  // 移动端：不强推桌面安装包，引导查看桌面版发布页并支持一键复制网址到电脑
  if (info.os === "mobile") {
    pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);
    return {
      href: GITHUB_RELEASES_LATEST_URL,
      isDirect: false,
      versionTag: vTag,
      platformKey: "mobile",
      heroLabel: isEn
        ? `💻 View Desktop Releases (Mac / Win${vSuffix})`
        : `💻 查看桌面版发布页 (Mac / Win${vSuffix})`,
      navLabel: isEn ? "Desktop Releases" : "桌面版发布页",
      workshopLabel: isEn ? "💻 Desktop Releases" : "💻 查看桌面版 (Mac / Win)",
      hintText: isEn
        ? "Desktop app runs on macOS & Windows — sculpt here on mobile or copy vibepaw.app to download on your computer."
        : "桌面宠支持 macOS / Windows，手机可畅玩 3D 创意工坊，或复制 vibepaw.app 到电脑高速下载",
      copySiteOnMobile: true,
      alternates: altEntries,
    };
  }

  // Linux：不强推 macOS/Windows 安装包
  if (info.os === "linux") {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (Apple Silicon)", "macOS (Apple Silicon)", dl.mac_arm64, true);
    if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
    if (dl.windows_x64) pushAlt("windows_x64", "Windows (x64)", "Windows (x64)", dl.windows_x64, true);
    pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);
    return {
      href: GITHUB_RELEASES_LATEST_URL,
      isDirect: false,
      versionTag: vTag,
      platformKey: "linux",
      heroLabel: isEn
        ? `💻 View Releases (macOS / Windows${vSuffix})`
        : `💻 查看桌面版发布页 (macOS / Windows${vSuffix})`,
      navLabel: isEn ? "View Releases" : "查看发布页",
      workshopLabel: isEn ? "💻 View Releases (Mac / Win)" : "💻 查看发布页 (Mac / Win)",
      hintText: isEn
        ? "Prebuilt desktop installers support macOS & Windows; the browser playground & 3D Workshop work right here."
        : "桌面安装包目前提供 macOS / Windows 版本；浏览器试玩与 3D 创意工坊可直接在当前设备体验",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // macOS (Intel)
  if (info.os === "macos" && info.arch === "x64" && dl.mac_intel) {
    if (dl.mac_arm64) pushAlt("mac_arm64", "Apple Silicon (M 芯片)", "Apple Silicon", dl.mac_arm64, true);
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows", dl.windows_x64, true);
    pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);
    return {
      href: dl.mac_intel,
      isDirect: true,
      versionTag: vTag,
      platformKey: "mac_intel",
      heroLabel: isEn
        ? `⬇ Download macOS (Intel)${vSuffix}`
        : `⬇ 下载 macOS (Intel)${vSuffix}`,
      navLabel: isEn ? `Download macOS${vSuffix}` : `下载 macOS${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Download macOS (Intel)${vSuffix}`
        : `⬇ 下载 macOS (Intel)${vSuffix}`,
      hintText: isEn
        ? "Direct CDN mirror · Apple Silicon & Windows builds below"
        : "高速专线直连 · 亦可按需选择下方其他平台安装包",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // macOS (Apple Silicon 或未知芯片默认推荐 Apple Silicon 并在下方醒目提供 Intel 直选)
  if (info.os === "macos" && dl.mac_arm64) {
    const archUncertain = !info.confidentArch || info.arch === "unknown";
    if (dl.mac_intel) {
      pushAlt(
        "mac_intel",
        archUncertain ? "Intel Mac (.dmg)" : "macOS Intel",
        archUncertain ? "Intel Mac (.dmg)" : "macOS Intel",
        dl.mac_intel,
        true,
      );
    }
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows", dl.windows_x64, true);
    pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);
    return {
      href: dl.mac_arm64,
      isDirect: true,
      versionTag: vTag,
      platformKey: "mac_arm64",
      heroLabel: isEn
        ? `⬇ Download macOS (Apple Silicon)${vSuffix}`
        : `⬇ 下载 macOS (Apple Silicon)${vSuffix}`,
      navLabel: isEn ? `Download macOS${vSuffix}` : `下载 macOS${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Download macOS (M-Series)${vSuffix}`
        : `⬇ 下载 macOS (M 芯片)${vSuffix}`,
      hintText: archUncertain
        ? (isEn
            ? "Direct CDN mirror · Recommended for Apple Silicon (M1–M4); Intel Mac users pick Intel below"
            : "高速专线直连 · 默认推荐 M 芯片版，Intel Mac 请直接点击下方 Intel 版")
        : (isEn
            ? "Direct CDN mirror · Native Apple Silicon .dmg installer"
            : "高速专线直连 · 原生 Apple Silicon .dmg 安装包"),
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // Windows
  if (info.os === "windows" && dl.windows_x64) {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (Apple Silicon)", "macOS (Apple Silicon)", dl.mac_arm64, true);
    if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
    pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);
    return {
      href: dl.windows_x64,
      isDirect: true,
      versionTag: vTag,
      platformKey: "windows_x64",
      heroLabel: isEn
        ? `⬇ Download for Windows${vSuffix}`
        : `⬇ 高速直连下载 Windows 版${vSuffix}`,
      navLabel: isEn ? `Download Windows${vSuffix}` : `下载 Windows${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Download Windows${vSuffix}`
        : `⬇ 下载 Windows 版${vSuffix}`,
      hintText: isEn
        ? "Direct CDN mirror · Windows 10 / 11 (x64) native installer"
        : "高速专线直连 · Windows 10 / 11 (x64) 原生安装向导",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // 回退模式（R2 尚未就绪 / 未知系统 / 对应平台缺失）：平滑保持 GitHub Releases Latest，无报错无闪烁
  if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (Apple Silicon)", "macOS (Apple Silicon)", dl.mac_arm64, true);
  if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
  if (dl.windows_x64) pushAlt("windows_x64", "Windows (x64)", "Windows (x64)", dl.windows_x64, true);
  pushAlt("releases", "GitHub Releases", "GitHub Releases", GITHUB_RELEASES_LATEST_URL, false);

  return {
    href: GITHUB_RELEASES_LATEST_URL,
    isDirect: false,
    versionTag: vTag,
    platformKey: "fallback",
    heroLabel: isEn
      ? `⬇ Download Desktop App${vSuffix}`
      : `⬇ 免费下载桌面版${vSuffix}`,
    navLabel: isEn ? `Download App${vSuffix}` : `下载桌面版${vSuffix}`,
    workshopLabel: isEn ? `⬇ Download Desktop App${vSuffix}` : `⬇ 下载桌面端 (Mac/Win)${vSuffix}`,
    hintText: isEn
      ? "Supports macOS (Apple Silicon & Intel) and Windows 10/11 · Open Source GPL-3.0"
      : "支持 macOS (Apple Silicon / Intel) 与 Windows 10/11 · 开源免费 GPL-3.0",
    copySiteOnMobile: false,
    alternates: altEntries,
  };
}

/**
 * 将解析后的链接安全应用到 <a> 按钮元素（直连安装包移除 target=_blank 避免空白页签，网页链接保留安全属性）。
 */
export function applyDownloadAnchor(el, plan, label) {
  if (!el || !plan) return;
  el.href = plan.href;
  if (typeof label === "string" && label) {
    el.textContent = label;
  }
  if (plan.isDirect) {
    el.removeAttribute("target");
    el.setAttribute("rel", "noopener");
  } else {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener");
  }
}

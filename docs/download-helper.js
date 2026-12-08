// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 官网 & 创意工坊智能高速下载助手（零依赖、纯静态、浏览器 & Node 单测通用）：
 * - 自动识别 macOS (Apple Silicon / Intel / 未知芯片)、Windows、Linux 与移动设备（iOS / Android）
 * - 内置受 scripts/check.mjs 版本校验保护的 BUILTIN_FALLBACK_MANIFEST（dl.vibepaw.app 直链），
 *   0ms 同步生效：即使 downloads.json 断网或超时，也绝不退回 GitHub Releases
 * - 同时后台异步拉取 https://dl.vibepaw.app/latest/downloads.json（默认 6s 超时），拉到新版本后静默热更新
 * - 严格校验所有外部下载地址必须为 https://dl.vibepaw.app/ 或 https://github.com/Arongjun/VibePaw/
 */

export const WEBSITE_URL = "https://vibepaw.app";
export const WEBSITE_DOWNLOADS_URL = "https://vibepaw.app/#downloads";
export const DOWNLOADS_SECTION_HASH = "#downloads";
export const WORKSHOP_URL = "https://vibepaw.app/workshop";
export const DOWNLOAD_MANIFEST_URL = "https://dl.vibepaw.app/latest/downloads.json";
export const GITHUB_RELEASES_LATEST_URL = "https://github.com/Arongjun/VibePaw/releases/latest";
export const DEFAULT_FETCH_TIMEOUT_MS = 6000;

export const BUILTIN_FALLBACK_MANIFEST = Object.freeze({
  version: "1.6.10",
  tag: "v1.6.10",
  versionTag: "v1.6.10",
  pubDate: "",
  source: "builtin-fallback",
  downloads: Object.freeze({
    mac_arm64: "https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_aarch64.dmg",
    mac_intel: "https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_x64.dmg",
    windows_x64: "https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_x64-setup.exe",
  }),
});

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
 * 从安全下载 URL 提取展示用安装包文件名（如 VibePaw_1.6.10_aarch64.dmg）。
 */
export function extractFilenameFromUrl(raw) {
  if (typeof raw !== "string" || !raw) return "";
  try {
    const parsed = new URL(raw);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  } catch {
    return "";
  }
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

function detectPlatformCore(nav, highEntropyArch, env) {
  const ua = String(nav.userAgent || "");
  const plat = String(nav.platform || "");
  const maxTouchPoints = Number(nav.maxTouchPoints) || 0;
  const uaData = nav.userAgentData || null;
  const uaDataPlatform = String(uaData?.platform || "");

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
 * 同步 0ms 平台快速检测（用于页面首帧立即渲染直连下载按钮，无需等待异步 Client Hints）。
 */
export function detectPlatformSync(env = null) {
  const nav = env || (typeof navigator !== "undefined" ? navigator : {});
  return detectPlatformCore(nav, "", env);
}

/**
 * 检测当前访问者平台与架构（支持传入模拟 env 以便 Node 单元测试）。
 * @returns {Promise<{ os: "macos"|"windows"|"linux"|"mobile"|"unknown", arch: "arm64"|"x64"|"unknown", confidentArch: boolean, mobileKind?: "ios"|"android"|"other" }>}
 */
export async function detectPlatform(env = null) {
  const nav = env || (typeof navigator !== "undefined" ? navigator : {});
  const uaData = nav.userAgentData || null;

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

  return detectPlatformCore(nav, highEntropyArch, env);
}

/**
 * 解析并安全清洗 downloads.json 清单；仅保留通过严格白名单校验的下载地址。
 * 若清单无效或不包含任何有效安装包地址，返回 null，调用方将自动保持内置 BUILTIN_FALLBACK_MANIFEST。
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

  const versionTag = formatVersionTag(raw.version) || formatVersionTag(raw.tag) || formatVersionTag(raw.versionTag);
  return {
    version: versionTag ? versionTag.slice(1) : "",
    versionTag,
    pubDate: typeof raw.pub_date === "string" ? raw.pub_date : (typeof raw.pubDate === "string" ? raw.pubDate : ""),
    downloads,
  };
}

/**
 * 获取当前有效直连清单：若传入清单缺失或无任何有效直链，自动使用内置 BUILTIN_FALLBACK_MANIFEST。
 */
export function getEffectiveManifest(manifest) {
  const parsed = parseDownloadManifest(manifest);
  return parsed || BUILTIN_FALLBACK_MANIFEST;
}

/**
 * 返回全平台直连卡片所需的 3 条规范化下载条目（单平台缺失时由 BUILTIN_FALLBACK_MANIFEST 补齐）。
 */
export function getDownloadCards(manifest = BUILTIN_FALLBACK_MANIFEST) {
  const effective = getEffectiveManifest(manifest);
  const vTag = effective.versionTag || BUILTIN_FALLBACK_MANIFEST.versionTag;
  const fallbackDl = BUILTIN_FALLBACK_MANIFEST.downloads;
  const keys = ["mac_arm64", "mac_intel", "windows_x64"];
  return keys.map((key) => {
    const href = effective.downloads[key] || fallbackDl[key];
    return {
      key,
      href,
      filename: extractFilenameFromUrl(href),
      versionTag: effective.downloads[key] ? vTag : BUILTIN_FALLBACK_MANIFEST.versionTag,
    };
  });
}

/**
 * 异步拉取 https://dl.vibepaw.app/latest/downloads.json（静默容错、默认 6s 超时，绝不抛错）。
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

function resolveDownloadsTarget(rawHref) {
  if (typeof rawHref !== "string") return DOWNLOADS_SECTION_HASH;
  const trimmed = rawHref.trim();
  if (trimmed.startsWith("#") && trimmed.length > 1) return trimmed;
  if (trimmed === WEBSITE_DOWNLOADS_URL || trimmed.startsWith(`${WEBSITE_URL}/#`)) return trimmed;
  return DOWNLOADS_SECTION_HASH;
}

/**
 * 根据平台检测结果、已清洗的直连清单（传 null 时自动回落至内置 BUILTIN_FALLBACK_MANIFEST）和当前语言，
 * 生成完整按钮链接、文案与备选平台入口。所有平台主按钮均绝不回退强跳 GitHub Releases。
 */
export function resolveDownloadPlan(platformInfo, manifest = BUILTIN_FALLBACK_MANIFEST, lang = "zh", options = {}) {
  const isEn = lang === "en";
  const info = platformInfo || { os: "unknown", arch: "unknown", confidentArch: false };
  const effectiveManifest = getEffectiveManifest(manifest);
  const dl = effectiveManifest.downloads;
  const vTag = effectiveManifest.versionTag || BUILTIN_FALLBACK_MANIFEST.versionTag;
  const vSuffix = vTag ? ` · ${vTag}` : "";
  const downloadsTarget = resolveDownloadsTarget(options?.downloadsHref);
  const isAnchorTarget = downloadsTarget.startsWith("#");

  const altEntries = [];
  const pushAlt = (id, labelZh, labelEn, href, isDirect = true) => {
    if (!href) return;
    altEntries.push({ id, label: isEn ? labelEn : labelZh, href, isDirect });
  };
  const pushGithubBackup = () => {
    pushAlt("releases", "GitHub 备用", "GitHub Mirror", GITHUB_RELEASES_LATEST_URL, false);
  };

  // 移动端：引导至站内 #downloads 全平台直连下载区，保留复制网址 + 3 条 dl.vibepaw.app 直链
  if (info.os === "mobile") {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (M 芯片)", "macOS (Apple Silicon)", dl.mac_arm64, true);
    if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows (x64)", dl.windows_x64, true);
    pushGithubBackup();
    return {
      href: downloadsTarget,
      isDirect: false,
      isAnchor: isAnchorTarget,
      versionTag: vTag,
      platformKey: "mobile",
      recommendedCard: "",
      heroLabel: isEn
        ? `⬇ Direct Downloads (Mac / Win${vSuffix})`
        : `⬇ 查看全平台直连下载${vSuffix}`,
      navLabel: isEn ? "Downloads" : "直连下载",
      workshopLabel: isEn ? "⬇ Direct Downloads (Mac / Win)" : "⬇ 查看全平台直连 (Mac / Win)",
      hintText: isEn
        ? "Direct Mirror (no proxy needed) · Sculpt here on mobile, or copy vibepaw.app / installer links for your computer."
        : "国内免代理高速直连 · 手机可先畅玩 3D 捏宠工坊，或复制网址与直链到电脑下载",
      copySiteOnMobile: true,
      alternates: altEntries,
    };
  }

  // Linux：不强推 macOS/Windows 安装包，也不强跳 GitHub，引导至 #downloads 查看全平台直连
  if (info.os === "linux") {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (M 芯片)", "macOS (Apple Silicon)", dl.mac_arm64, true);
    if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows (x64)", dl.windows_x64, true);
    pushGithubBackup();
    return {
      href: downloadsTarget,
      isDirect: false,
      isAnchor: isAnchorTarget,
      versionTag: vTag,
      platformKey: "linux",
      recommendedCard: "",
      heroLabel: isEn
        ? `⬇ Direct Downloads (Mac / Win${vSuffix})`
        : `⬇ 查看全平台免代理直连${vSuffix}`,
      navLabel: isEn ? "Downloads" : "直连下载",
      workshopLabel: isEn ? "⬇ Direct Downloads (Mac / Win)" : "⬇ 全平台直连下载 (Mac / Win)",
      hintText: isEn
        ? "Direct Mirror installers support macOS & Windows; the browser playground & 3D Workshop work right here."
        : "桌面安装包提供 macOS / Windows 免代理高速直连；浏览器试玩与 3D 捏宠工坊可直接在当前设备体验",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // macOS (Intel)
  if (info.os === "macos" && info.arch === "x64" && dl.mac_intel) {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (M 芯片)", "Apple Silicon", dl.mac_arm64, true);
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows", dl.windows_x64, true);
    pushGithubBackup();
    return {
      href: dl.mac_intel,
      isDirect: true,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "mac_intel",
      recommendedCard: "mac_intel",
      heroLabel: isEn
        ? `⬇ Direct Mirror · macOS (Intel)${vSuffix}`
        : `⬇ 免代理直连 · macOS (Intel)${vSuffix}`,
      navLabel: isEn ? `Download macOS${vSuffix}` : `下载 macOS${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Direct Mirror · macOS (Intel)${vSuffix}`
        : `⬇ 直连下载 macOS (Intel)${vSuffix}`,
      hintText: isEn
        ? "Direct Mirror · Global edge download for Intel Macs, no proxy needed"
        : "国内免代理高速直连 · Cloudflare 边缘加速，Intel Mac 点击即下",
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
        archUncertain ? "Intel Mac (.dmg)" : "macOS (Intel)",
        archUncertain ? "Intel Mac (.dmg)" : "macOS (Intel)",
        dl.mac_intel,
        true,
      );
    }
    if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows", dl.windows_x64, true);
    pushGithubBackup();
    return {
      href: dl.mac_arm64,
      isDirect: true,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "mac_arm64",
      recommendedCard: "mac_arm64",
      heroLabel: isEn
        ? `⬇ Direct Mirror · macOS (Apple Silicon)${vSuffix}`
        : `⬇ 免代理直连 · macOS (M 芯片)${vSuffix}`,
      navLabel: isEn ? `Download macOS${vSuffix}` : `下载 macOS${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Direct Mirror · macOS (M-Series)${vSuffix}`
        : `⬇ 直连下载 macOS (M 芯片)${vSuffix}`,
      hintText: archUncertain
        ? (isEn
            ? "Direct Mirror · Recommended for Apple Silicon (M1–M4); Intel Mac users pick Intel below"
            : "国内免代理高速直连 · 默认推荐 M 芯片版，Intel Mac 请直接点下方 Intel 版")
        : (isEn
            ? "Direct Mirror · Native Apple Silicon .dmg via global edge CDN"
            : "国内免代理高速直连 · 原生 Apple Silicon .dmg 安装包，无需梯子"),
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // Windows
  if (info.os === "windows" && dl.windows_x64) {
    if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (M 芯片)", "macOS (Apple Silicon)", dl.mac_arm64, true);
    if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
    pushGithubBackup();
    return {
      href: dl.windows_x64,
      isDirect: true,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "windows_x64",
      recommendedCard: "windows_x64",
      heroLabel: isEn
        ? `⬇ Direct Mirror · Windows${vSuffix}`
        : `⬇ 免代理直连 · Windows 版${vSuffix}`,
      navLabel: isEn ? `Download Windows${vSuffix}` : `下载 Windows${vSuffix}`,
      workshopLabel: isEn
        ? `⬇ Direct Mirror · Windows${vSuffix}`
        : `⬇ 直连下载 Windows 版${vSuffix}`,
      hintText: isEn
        ? "Direct Mirror · Windows 10 / 11 (x64) native installer, no proxy needed"
        : "国内免代理高速直连 · Windows 10 / 11 (x64) 原生安装向导，无需梯子",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // 未知平台 / 对应平台直链缺失：引导至 #downloads 全平台直连区，绝不强跳 GitHub
  if (dl.mac_arm64) pushAlt("mac_arm64", "macOS (M 芯片)", "macOS (Apple Silicon)", dl.mac_arm64, true);
  if (dl.mac_intel) pushAlt("mac_intel", "macOS (Intel)", "macOS (Intel)", dl.mac_intel, true);
  if (dl.windows_x64) pushAlt("windows_x64", "Windows 版", "Windows (x64)", dl.windows_x64, true);
  pushGithubBackup();

  return {
    href: downloadsTarget,
    isDirect: false,
    isAnchor: isAnchorTarget,
    versionTag: vTag,
    platformKey: "fallback",
    recommendedCard: "",
    heroLabel: isEn
      ? `⬇ Direct Mirror Downloads${vSuffix}`
      : `⬇ 免代理高速直连下载${vSuffix}`,
    navLabel: isEn ? `Downloads${vSuffix}` : `直连下载${vSuffix}`,
    workshopLabel: isEn ? `⬇ Direct Downloads (Mac / Win)${vSuffix}` : `⬇ 免代理直连下载 (Mac / Win)${vSuffix}`,
    hintText: isEn
      ? "Direct Mirror · Native builds for macOS (Apple Silicon / Intel) and Windows 10/11"
      : "国内免代理高速直连 · 支持 macOS (Apple Silicon / Intel) 与 Windows 10/11",
    copySiteOnMobile: false,
    alternates: altEntries,
  };
}

/**
 * 将解析后的链接安全应用到 <a> 按钮元素：
 * - 页内锚点（#downloads）：移除 target 与 rel，平滑滚动到下载区
 * - 直连安装包（dl.vibepaw.app）：移除 target=_blank 避免空白页签，保留 rel=noopener
 * - 外部页面链接：保留 target=_blank rel=noopener
 */
export function applyDownloadAnchor(el, plan, label) {
  if (!el || !plan) return;
  el.href = plan.href;
  if (typeof label === "string" && label) {
    el.textContent = label;
  }
  const isAnchor = Boolean(plan.isAnchor) || (typeof plan.href === "string" && plan.href.startsWith("#"));
  if (isAnchor) {
    el.removeAttribute("target");
    el.removeAttribute("rel");
  } else if (plan.isDirect) {
    el.removeAttribute("target");
    el.setAttribute("rel", "noopener");
  } else {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener");
  }
}

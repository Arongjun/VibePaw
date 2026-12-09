// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 官网 & 创意工坊双通道智能下载助手（零依赖、纯静态、浏览器 & Node 单测通用）：
 * - 自动识别 macOS (Apple Silicon / Intel / 未知芯片)、Windows、Linux 与移动设备（iOS / Android）
 * - 默认优先展示「GitHub Releases 官方精确安装包」，紧跟并列提供「国内优化直连 (dl.vibepaw.app)」免梯子通道
 * - 内置受 scripts/check.mjs 版本校验保护的 BUILTIN_FALLBACK_MANIFEST，0ms 同步生效
 * - 同时后台异步拉取 https://dl.vibepaw.app/latest/downloads.json（默认 6s 超时），拉到新版本后
 *   自动同步更新 GitHub Releases 精确版本包与国内优化直连链接
 * - 严格校验所有外部下载地址必须为 https://dl.vibepaw.app/ 或 https://github.com/Arongjun/VibePaw/
 */

export const WEBSITE_URL = "https://vibepaw.app";
export const WEBSITE_DOWNLOADS_URL = "https://vibepaw.app/#downloads";
export const DOWNLOADS_SECTION_HASH = "#downloads";
export const WORKSHOP_URL = "https://vibepaw.app/workshop";
export const DOWNLOAD_MANIFEST_URL = "https://dl.vibepaw.app/latest/downloads.json";
export const GITHUB_RELEASES_LATEST_URL = "https://github.com/Arongjun/VibePaw/releases/latest";
export const GITHUB_RELEASE_DOWNLOAD_BASE = "https://github.com/Arongjun/VibePaw/releases/download";
export const DEFAULT_FETCH_TIMEOUT_MS = 6000;

export const BUILTIN_FALLBACK_MANIFEST = Object.freeze({
  version: "1.6.14",
  tag: "v1.6.14",
  versionTag: "v1.6.14",
  pubDate: "",
  source: "builtin-fallback",
  downloads: Object.freeze({
    mac_arm64: "https://dl.vibepaw.app/releases/v1.6.14/VibePaw_1.6.14_aarch64.dmg",
    mac_intel: "https://dl.vibepaw.app/releases/v1.6.14/VibePaw_1.6.14_x64.dmg",
    windows_x64: "https://dl.vibepaw.app/releases/v1.6.14/VibePaw_1.6.14_x64-setup.exe",
  }),
  githubDownloads: Object.freeze({
    mac_arm64: "https://github.com/Arongjun/VibePaw/releases/download/v1.6.14/VibePaw_1.6.14_aarch64.dmg",
    mac_intel: "https://github.com/Arongjun/VibePaw/releases/download/v1.6.14/VibePaw_1.6.14_x64.dmg",
    windows_x64: "https://github.com/Arongjun/VibePaw/releases/download/v1.6.14/VibePaw_1.6.14_x64-setup.exe",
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
 * 按版本号生成三平台精确 GitHub Releases 安装包直链。
 */
export function buildGithubDownloads(rawVersion) {
  const vTag = formatVersionTag(rawVersion);
  if (!vTag) {
    return {
      mac_arm64: "",
      mac_intel: "",
      windows_x64: "",
    };
  }
  const ver = vTag.slice(1);
  return {
    mac_arm64: `${GITHUB_RELEASE_DOWNLOAD_BASE}/${vTag}/VibePaw_${ver}_aarch64.dmg`,
    mac_intel: `${GITHUB_RELEASE_DOWNLOAD_BASE}/${vTag}/VibePaw_${ver}_x64.dmg`,
    windows_x64: `${GITHUB_RELEASE_DOWNLOAD_BASE}/${vTag}/VibePaw_${ver}_x64-setup.exe`,
  };
}

/**
 * 从安全下载 URL 提取展示用安装包文件名（如 VibePaw_1.6.14_aarch64.dmg）。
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
 * 自动按最新版本号派生对应的精确 GitHub Releases 下载地址。
 * 若清单无效或不包含任何有效安装包地址，返回 null，调用方将自动保持内置 BUILTIN_FALLBACK_MANIFEST。
 */
export function parseDownloadManifest(raw) {
  if (!raw || typeof raw !== "object") return null;

  const downloadsRaw = raw.downloads && typeof raw.downloads === "object" ? raw.downloads : {};
  const aliasesRaw = raw.aliases && typeof raw.aliases === "object" ? raw.aliases : {};
  const githubRaw =
    raw.githubDownloads && typeof raw.githubDownloads === "object"
      ? raw.githubDownloads
      : (raw.github_downloads && typeof raw.github_downloads === "object" ? raw.github_downloads : {});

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
  const derivedGithub = buildGithubDownloads(versionTag);
  const pickSafeGithub = (key) => {
    const explicit = githubRaw[key];
    if (isAllowedDownloadUrl(explicit)) return explicit.trim();
    const derived = derivedGithub[key];
    if (isAllowedDownloadUrl(derived)) return derived;
    return "";
  };

  return {
    version: versionTag ? versionTag.slice(1) : "",
    versionTag,
    pubDate: typeof raw.pub_date === "string" ? raw.pub_date : (typeof raw.pubDate === "string" ? raw.pubDate : ""),
    downloads,
    githubDownloads: {
      mac_arm64: pickSafeGithub("mac_arm64"),
      mac_intel: pickSafeGithub("mac_intel"),
      windows_x64: pickSafeGithub("windows_x64"),
    },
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
 * 返回全平台双通道卡片所需的 3 条规范化下载条目（优先 GitHub 官方精确安装包，并列附带 dl.vibepaw.app 国内优化直连；单平台缺失时由 BUILTIN_FALLBACK_MANIFEST 补齐）。
 */
export function getDownloadCards(manifest = BUILTIN_FALLBACK_MANIFEST) {
  const effective = getEffectiveManifest(manifest);
  const vTag = effective.versionTag || BUILTIN_FALLBACK_MANIFEST.versionTag;
  const fallbackDl = BUILTIN_FALLBACK_MANIFEST.downloads;
  const fallbackGh = BUILTIN_FALLBACK_MANIFEST.githubDownloads;
  const derivedForVersion = buildGithubDownloads(vTag);
  const keys = ["mac_arm64", "mac_intel", "windows_x64"];

  return keys.map((key) => {
    const hasDirect = Boolean(effective.downloads[key]);
    const directHref = effective.downloads[key] || fallbackDl[key];
    const ghExplicit = effective.githubDownloads?.[key];
    const githubHref = hasDirect
      ? ((isAllowedDownloadUrl(ghExplicit) && ghExplicit) || derivedForVersion[key] || fallbackGh[key] || GITHUB_RELEASES_LATEST_URL)
      : (fallbackGh[key] || GITHUB_RELEASES_LATEST_URL);
    return {
      key,
      href: githubHref,
      githubHref,
      directHref,
      filename: extractFilenameFromUrl(githubHref) || extractFilenameFromUrl(directHref),
      versionTag: hasDirect ? vTag : BUILTIN_FALLBACK_MANIFEST.versionTag,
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
 * 根据平台检测结果、已清洗的下载清单（传 null 时自动回落至内置 BUILTIN_FALLBACK_MANIFEST）和当前语言，
 * 生成「优先 GitHub 官方下载 + 并列国内优化直连 (dl.vibepaw.app)」双通道按钮链接、精简不折行文案与次级平台入口。
 */
export function resolveDownloadPlan(platformInfo, manifest = BUILTIN_FALLBACK_MANIFEST, lang = "zh", options = {}) {
  const isEn = lang === "en";
  const info = platformInfo || { os: "unknown", arch: "unknown", confidentArch: false };
  const effectiveManifest = getEffectiveManifest(manifest);
  const dl = effectiveManifest.downloads;
  const gh = effectiveManifest.githubDownloads || BUILTIN_FALLBACK_MANIFEST.githubDownloads;
  const vTag = effectiveManifest.versionTag || BUILTIN_FALLBACK_MANIFEST.versionTag;
  const vSuffix = vTag ? ` · ${vTag}` : "";
  const downloadsTarget = resolveDownloadsTarget(options?.downloadsHref);
  const isAnchorTarget = downloadsTarget.startsWith("#");
  const directLabel = isEn ? "⚡ Direct CDN Mirror" : "⚡ 国内优化直连";
  const githubReleasesLabel = "GitHub Releases";
  const githubOfficialLabel = isEn ? "GitHub Official" : "GitHub 官方下载";

  const pickGhHref = (key) => {
    const candidate = gh?.[key];
    if (isAllowedDownloadUrl(candidate)) return candidate;
    const fallbackCandidate = BUILTIN_FALLBACK_MANIFEST.githubDownloads?.[key];
    return isAllowedDownloadUrl(fallbackCandidate) ? fallbackCandidate : GITHUB_RELEASES_LATEST_URL;
  };
  const pickDirectHref = (key) => {
    const candidate = dl?.[key];
    return isAllowedDownloadUrl(candidate) ? candidate : "";
  };

  const altEntries = [];
  const pushAlt = (id, labelZh, labelEn, href, { isDirect = false, isAnchor = false, directHref = "" } = {}) => {
    if (!href) return;
    const entry = { id, label: isEn ? labelEn : labelZh, href, isDirect, isAnchor };
    if (directHref) entry.directHref = directHref;
    altEntries.push(entry);
  };
  const pushAllDownloads = () => {
    pushAlt("all_downloads", "全部下载通道", "All Downloads", downloadsTarget, {
      isDirect: false,
      isAnchor: isAnchorTarget,
    });
  };
  const pushPlatformAlt = (key, labelZh, labelEn) => {
    const ghHref = pickGhHref(key);
    const dirHref = pickDirectHref(key);
    if (ghHref) {
      pushAlt(key, labelZh, labelEn, ghHref, { isDirect: false, isAnchor: false, directHref: dirHref });
    } else if (dirHref) {
      pushAlt(key, labelZh, labelEn, dirHref, { isDirect: true, isAnchor: false, directHref: dirHref });
    }
  };

  // 移动端：首屏主按钮引导至站内 #downloads 全平台下载区，并列保留 GitHub Releases，零强制跳转死链
  if (info.os === "mobile") {
    pushPlatformAlt("mac_arm64", "macOS (M 芯片)", "macOS (M-Series)");
    pushPlatformAlt("mac_intel", "macOS (Intel)", "macOS (Intel)");
    pushPlatformAlt("windows_x64", "Windows 版", "Windows");
    pushAllDownloads();
    return {
      href: downloadsTarget,
      githubHref: GITHUB_RELEASES_LATEST_URL,
      githubLabel: githubReleasesLabel,
      directHref: "",
      directLabel,
      secondaryHref: GITHUB_RELEASES_LATEST_URL,
      secondaryLabel: githubReleasesLabel,
      secondaryIsDirect: false,
      isGithubPrimary: false,
      isDirect: false,
      isAnchor: isAnchorTarget,
      versionTag: vTag,
      platformKey: "mobile",
      recommendedCard: "",
      heroLabel: isEn ? "⬇ All Downloads" : "⬇ 查看全平台下载",
      navLabel: isEn ? "Downloads" : "下载中心",
      workshopLabel: isEn ? "⬇ All Downloads (Mac / Win)" : "⬇ 全平台下载 (Mac / Win)",
      hintText: isEn
        ? "Official GitHub Releases & direct CDN mirror · Sculpt on mobile now, or copy vibepaw.app for desktop."
        : "默认优先 GitHub 官方源，也提供国内优化直连 · 手机可先畅玩 3D 捏宠工坊，或复制网址到电脑下载",
      copySiteOnMobile: true,
      alternates: altEntries,
    };
  }

  // Linux：首屏主按钮引导至站内 #downloads 全平台下载区，并列保留 GitHub Releases，零强制跳转死链
  if (info.os === "linux") {
    pushPlatformAlt("mac_arm64", "macOS (M 芯片)", "macOS (M-Series)");
    pushPlatformAlt("mac_intel", "macOS (Intel)", "macOS (Intel)");
    pushPlatformAlt("windows_x64", "Windows 版", "Windows");
    pushAllDownloads();
    return {
      href: downloadsTarget,
      githubHref: GITHUB_RELEASES_LATEST_URL,
      githubLabel: githubReleasesLabel,
      directHref: "",
      directLabel,
      secondaryHref: GITHUB_RELEASES_LATEST_URL,
      secondaryLabel: githubReleasesLabel,
      secondaryIsDirect: false,
      isGithubPrimary: false,
      isDirect: false,
      isAnchor: isAnchorTarget,
      versionTag: vTag,
      platformKey: "linux",
      recommendedCard: "",
      heroLabel: isEn ? "⬇ All Downloads" : "⬇ 查看全平台下载",
      navLabel: isEn ? "Downloads" : "下载中心",
      workshopLabel: isEn ? "⬇ All Downloads (Mac / Win)" : "⬇ 全平台下载 (Mac / Win)",
      hintText: isEn
        ? "Official GitHub Releases & direct CDN mirror for macOS & Windows · Browser playground & 3D Workshop run right here."
        : "桌面端支持 macOS / Windows（优先 GitHub 官方源，并附国内优化直连）；浏览器试玩与 3D 工坊可直接体验",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // macOS (Intel)：主按钮优先 GitHub 精确安装包，次按钮并列提供国内优化直连
  if (info.os === "macos" && info.arch === "x64" && (gh.mac_intel || dl.mac_intel)) {
    const ghHref = pickGhHref("mac_intel");
    const directHref = pickDirectHref("mac_intel") || BUILTIN_FALLBACK_MANIFEST.downloads.mac_intel;
    pushPlatformAlt("mac_arm64", "macOS (M 芯片)", "macOS (M-Series)");
    pushPlatformAlt("windows_x64", "Windows 版", "Windows");
    pushAllDownloads();
    return {
      href: ghHref,
      githubHref: ghHref,
      githubLabel: githubOfficialLabel,
      directHref,
      directLabel,
      secondaryHref: directHref,
      secondaryLabel: directLabel,
      secondaryIsDirect: true,
      isGithubPrimary: true,
      isDirect: false,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "mac_intel",
      recommendedCard: "mac_intel",
      heroLabel: isEn ? "⬇ GitHub · macOS (Intel)" : "⬇ GitHub 下载 · macOS (Intel)",
      navLabel: isEn ? `Download${vSuffix}` : `GitHub 下载${vSuffix}`,
      workshopLabel: isEn ? `⬇ GitHub · macOS (Intel)${vSuffix}` : `⬇ GitHub 下载 macOS (Intel)${vSuffix}`,
      hintText: isEn
        ? "Official GitHub Releases first — or click 'Direct CDN Mirror' on the right for proxy-free download · Intel Mac .dmg"
        : "默认优先 GitHub 官方源，国内无代理可直接点右侧「国内优化直连」免梯子下载 · Intel Mac .dmg",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // macOS (Apple Silicon 或未知芯片默认推荐 Apple Silicon 并在下方醒目提供 Intel 直选)
  if (info.os === "macos" && (gh.mac_arm64 || dl.mac_arm64)) {
    const archUncertain = !info.confidentArch || info.arch === "unknown";
    const ghHref = pickGhHref("mac_arm64");
    const directHref = pickDirectHref("mac_arm64") || BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64;
    pushPlatformAlt(
      "mac_intel",
      archUncertain ? "Intel Mac (.dmg)" : "macOS (Intel)",
      archUncertain ? "Intel Mac (.dmg)" : "macOS (Intel)",
    );
    pushPlatformAlt("windows_x64", "Windows 版", "Windows");
    pushAllDownloads();
    return {
      href: ghHref,
      githubHref: ghHref,
      githubLabel: githubOfficialLabel,
      directHref,
      directLabel,
      secondaryHref: directHref,
      secondaryLabel: directLabel,
      secondaryIsDirect: true,
      isGithubPrimary: true,
      isDirect: false,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "mac_arm64",
      recommendedCard: "mac_arm64",
      heroLabel: isEn ? "⬇ GitHub · macOS (M-Series)" : "⬇ GitHub 下载 · macOS (M 芯片)",
      navLabel: isEn ? `Download${vSuffix}` : `GitHub 下载${vSuffix}`,
      workshopLabel: isEn ? `⬇ GitHub · macOS (M-Series)${vSuffix}` : `⬇ GitHub 下载 macOS (M 芯片)${vSuffix}`,
      hintText: archUncertain
        ? (isEn
            ? "Official GitHub Releases first — or use 'Direct CDN Mirror' on the right · Recommended for M1–M4; Intel Mac below"
            : "默认优先 GitHub 官方源，国内无代理可直接点右侧「国内优化直连」免梯子下载（默认 M 芯片，Intel Mac 请选下方）")
        : (isEn
            ? "Official GitHub Releases first — or use 'Direct CDN Mirror' on the right for proxy-free download"
            : "默认优先 GitHub 官方源，国内无代理可直接点右侧「国内优化直连」免梯子下载"),
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // Windows：主按钮优先 GitHub 精确安装包，次按钮并列提供国内优化直连
  if (info.os === "windows" && (gh.windows_x64 || dl.windows_x64)) {
    const ghHref = pickGhHref("windows_x64");
    const directHref = pickDirectHref("windows_x64") || BUILTIN_FALLBACK_MANIFEST.downloads.windows_x64;
    pushPlatformAlt("mac_arm64", "macOS (M 芯片)", "macOS (M-Series)");
    pushPlatformAlt("mac_intel", "macOS (Intel)", "macOS (Intel)");
    pushAllDownloads();
    return {
      href: ghHref,
      githubHref: ghHref,
      githubLabel: githubOfficialLabel,
      directHref,
      directLabel,
      secondaryHref: directHref,
      secondaryLabel: directLabel,
      secondaryIsDirect: true,
      isGithubPrimary: true,
      isDirect: false,
      isAnchor: false,
      versionTag: vTag,
      platformKey: "windows_x64",
      recommendedCard: "windows_x64",
      heroLabel: isEn ? "⬇ GitHub · Windows" : "⬇ GitHub 下载 · Windows 版",
      navLabel: isEn ? `Download${vSuffix}` : `GitHub 下载${vSuffix}`,
      workshopLabel: isEn ? `⬇ GitHub · Windows${vSuffix}` : `⬇ GitHub 下载 Windows 版${vSuffix}`,
      hintText: isEn
        ? "Official GitHub Releases first — or use 'Direct CDN Mirror' on the right for proxy-free download"
        : "默认优先 GitHub 官方源，国内无代理可直接点右侧「国内优化直连」免梯子下载",
      copySiteOnMobile: false,
      alternates: altEntries,
    };
  }

  // 未知平台：引导至 #downloads 全平台下载区，同时旁边提供 GitHub Releases
  pushPlatformAlt("mac_arm64", "macOS (M 芯片)", "macOS (M-Series)");
  pushPlatformAlt("mac_intel", "macOS (Intel)", "macOS (Intel)");
  pushPlatformAlt("windows_x64", "Windows 版", "Windows");
  pushAllDownloads();

  return {
    href: downloadsTarget,
    githubHref: GITHUB_RELEASES_LATEST_URL,
    githubLabel: githubReleasesLabel,
    directHref: "",
    directLabel,
    secondaryHref: GITHUB_RELEASES_LATEST_URL,
    secondaryLabel: githubReleasesLabel,
    secondaryIsDirect: false,
    isGithubPrimary: false,
    isDirect: false,
    isAnchor: isAnchorTarget,
    versionTag: vTag,
    platformKey: "fallback",
    recommendedCard: "",
    heroLabel: isEn ? "⬇ All Downloads" : "⬇ 查看全平台下载",
    navLabel: isEn ? `Downloads${vSuffix}` : `下载中心${vSuffix}`,
    workshopLabel: isEn ? `⬇ All Downloads (Mac / Win)${vSuffix}` : `⬇ 全平台下载 (Mac / Win)${vSuffix}`,
    hintText: isEn
      ? "Official GitHub Releases & direct CDN mirror · Native builds for macOS (M1–M4 / Intel) & Windows 10/11"
      : "默认优先 GitHub 官方源，同时提供国内优化直连（免梯子）· 支持 macOS (M 芯片 / Intel) 与 Windows 10/11",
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

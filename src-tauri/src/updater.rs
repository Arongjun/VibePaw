// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! VibePaw 在线升级、多镜像加速回退与自动安装重启模块。

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::broadcast;

const OFFICIAL_DL_HOST: &str = "dl.vibepaw.app";
const OFFICIAL_LATEST_URL: &str = "https://dl.vibepaw.app/latest/latest.json";
const OFFICIAL_RELEASES_PREFIX: &str = "https://dl.vibepaw.app/releases/";
pub const OFFICIAL_WORKSHOP_URL: &str = "https://vibepaw.app/workshop";
const GITHUB_RELEASES_DOWNLOAD_PREFIX: &str =
    "https://github.com/Arongjun/VibePaw/releases/download/";
const RELEASE_LATEST_URL: &str =
    "https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json";

/// GitHub 镜像加速回退前缀顺序（自有专线不可用时依次回退，最后直连 GitHub）
const GITHUB_MIRROR_PREFIXES: &[&str] = &[
    "https://gh-proxy.com/",
    "https://ghfast.top/",
];

/// 自有专线使用 5s 超时，兼顾国内弱网抖动与快速多镜像并发收敛
const OFFICIAL_CHECK_TIMEOUT: Duration = Duration::from_secs(5);
const FALLBACK_CHECK_TIMEOUT: Duration = Duration::from_secs(6);
/// 已发现更新的缓存有效期（10 分钟）；超时或用户手动打开时重新核验最新版本，避免滞留在中间版本
const AVAILABLE_CACHE_TTL: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdateRoute {
    /// 自有 Cloudflare R2 专线直连（`https://dl.vibepaw.app/...`）
    OfficialDirect,
    /// GitHub 镜像前缀代理（如 `https://gh-proxy.com/`、`https://ghfast.top/` 或 `VIBEPAW_UPDATE_MIRROR`）
    GithubMirror(String),
    /// GitHub Releases 官方直连兜底
    GithubDirect,
}

impl UpdateRoute {
    fn check_endpoint(&self) -> String {
        match self {
            UpdateRoute::OfficialDirect => OFFICIAL_LATEST_URL.to_string(),
            UpdateRoute::GithubMirror(prefix) => build_mirror_url(prefix, RELEASE_LATEST_URL),
            UpdateRoute::GithubDirect => RELEASE_LATEST_URL.to_string(),
        }
    }

    fn check_timeout(&self) -> Duration {
        match self {
            UpdateRoute::OfficialDirect => OFFICIAL_CHECK_TIMEOUT,
            UpdateRoute::GithubMirror(_) | UpdateRoute::GithubDirect => FALLBACK_CHECK_TIMEOUT,
        }
    }

    fn label(&self) -> &'static str {
        match self {
            UpdateRoute::OfficialDirect => "官方专线",
            UpdateRoute::GithubMirror(_) => "镜像加速",
            UpdateRoute::GithubDirect => "GitHub 直连",
        }
    }
}

#[derive(Clone)]
pub struct CachedUpdate {
    pub update: Update,
    pub route: UpdateRoute,
}

#[derive(Default)]
pub struct UpdaterInner {
    pub cached: Option<CachedUpdate>,
    pub last_info: Option<UpdateInfo>,
    pub last_checked_at: Option<Instant>,
    pub available_checked_at: Option<Instant>,
    pub inflight_check: Option<broadcast::Sender<UpdateInfo>>,
    pub installing: bool,
    pub phase: Option<String>,
    pub percent: Option<u8>,
    pub auto_check: bool,
}

impl UpdaterInner {
    fn is_available_cache_stale(&self, now: Instant) -> bool {
        let Some(info) = self.last_info.as_ref() else {
            return false;
        };
        if !info.available {
            return false;
        }
        self.available_checked_at
            .map(|checked| now.saturating_duration_since(checked) >= AVAILABLE_CACHE_TTL)
            .unwrap_or(true)
    }

    fn should_auto_check_on_open(&self, now: Instant) -> bool {
        if self.installing {
            return false;
        }
        match self.last_info.as_ref() {
            None => true,
            Some(info) => !info.available || self.is_available_cache_stale(now),
        }
    }
}

#[derive(Default)]
pub struct PendingUpdate(pub Mutex<UpdaterInner>);

pub fn should_auto_check_on_open(pending: &PendingUpdate) -> bool {
    pending
        .0
        .lock()
        .ok()
        .map(|guard| guard.should_auto_check_on_open(Instant::now()))
        .unwrap_or(true)
}

#[derive(Clone, Serialize)]
pub struct UpdaterSnapshot {
    pub current: String,
    pub info: Option<UpdateInfo>,
    pub installing: bool,
    pub phase: Option<String>,
    pub percent: Option<u8>,
    pub auto_check: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub error: bool,
    pub current: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub source: Option<String>,
    pub message: String,
    pub checked_at_ms: Option<u64>,
}

#[derive(Clone, Serialize)]
pub struct UpdateProgress {
    pub phase: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub finished: bool,
}

fn ensure_trailing_slash(prefix: &str) -> String {
    if prefix.is_empty() || prefix.ends_with('/') {
        prefix.to_string()
    } else {
        format!("{prefix}/")
    }
}

fn has_unsafe_url_chars(raw: &str) -> bool {
    raw.bytes()
        .any(|b| b.is_ascii_control() || b.is_ascii_whitespace() || b == b'\\')
}

/// 严格校验 URL 是否属于自有下载专线 `https://dl.vibepaw.app`（拒绝非 HTTPS、子域伪造、userinfo、显式端口等）。
fn is_official_dl_url(raw: &str) -> bool {
    if has_unsafe_url_chars(raw) {
        return false;
    }
    let Some(after_host) = raw.strip_prefix("https://dl.vibepaw.app") else {
        return false;
    };
    if !after_host.is_empty() && !after_host.starts_with('/') {
        return false;
    }
    let Ok(parsed) = Url::parse(raw) else {
        return false;
    };
    parsed.scheme() == "https"
        && parsed.host_str() == Some(OFFICIAL_DL_HOST)
        && parsed.port().is_none()
        && parsed.username().is_empty()
        && parsed.password().is_none()
}

/// 将自有专线 `https://dl.vibepaw.app/releases/<tag>/<filename>` 安全映射回对应的 GitHub Release 资产直链，
/// 用于专线下载失败时回退到 GitHub 镜像链（下载产物仍由 minisign 公钥强制验签）。
fn official_dl_to_github_url(raw: &str) -> Option<String> {
    if !is_official_dl_url(raw) {
        return None;
    }
    let rest = raw.strip_prefix(OFFICIAL_RELEASES_PREFIX)?;
    if rest.contains('?') || rest.contains('#') {
        return None;
    }
    let (tag, filename) = rest.split_once('/')?;
    if tag.is_empty()
        || filename.is_empty()
        || filename.contains('/')
        || tag == "."
        || tag == ".."
        || filename == "."
        || filename == ".."
    {
        return None;
    }
    Some(format!("{GITHUB_RELEASES_DOWNLOAD_PREFIX}{tag}/{filename}"))
}

fn strip_known_mirror(raw: &str) -> &str {
    if let Some(rest) = raw.strip_prefix("https://") {
        if let Some(idx) = rest.find("https://github.com/") {
            return &rest[idx..];
        }
    }
    raw
}

fn build_mirror_url(prefix: &str, raw: &str) -> String {
    // 自有专线直连地址绝不再套一层 GitHub 代理前缀（如 gh-proxy.com）
    if is_official_dl_url(raw) {
        return raw.to_string();
    }
    let clean = strip_known_mirror(raw);
    if prefix.is_empty() || !clean.starts_with("https://github.com/") {
        clean.to_string()
    } else {
        format!("{}{}", ensure_trailing_slash(prefix), clean)
    }
}

fn parse_custom_mirror_route(raw: &str) -> Option<UpdateRoute> {
    let trimmed = raw.trim();
    if !trimmed.starts_with("https://") || has_unsafe_url_chars(trimmed) {
        return None;
    }
    if is_official_dl_url(trimmed) {
        return Some(UpdateRoute::OfficialDirect);
    }
    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https"
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return None;
    }
    Some(UpdateRoute::GithubMirror(ensure_trailing_slash(trimmed)))
}

/// 脱敏日志中的 URL：仅保留 host + path，剔除 userinfo、query、fragment 及内嵌镜像 URL 中的凭据/查询串。
fn sanitize_url_for_log(raw: &str) -> String {
    let Ok(parsed) = Url::parse(raw) else {
        return "<invalid-url>".to_string();
    };
    let host = parsed.host_str().unwrap_or("<unknown>");
    let raw_path = parsed.path();
    let stripped_path = raw_path
        .split(['?', '#'])
        .next()
        .unwrap_or(raw_path);
    // 若镜像路径中内嵌了 `https://user:pass@host/...`，剔除内嵌 userinfo
    let safe_path = if let Some(scheme_idx) = stripped_path.find("://") {
        let after_scheme = &stripped_path[scheme_idx + 3..];
        let next_slash = after_scheme.find('/').unwrap_or(after_scheme.len());
        let authority = &after_scheme[..next_slash];
        if let Some(at_idx) = authority.rfind('@') {
            format!(
                "{}{}{}",
                &stripped_path[..scheme_idx + 3],
                &authority[at_idx + 1..],
                &after_scheme[next_slash..]
            )
        } else {
            stripped_path.to_string()
        }
    } else {
        stripped_path.to_string()
    };
    format!("{host}{safe_path}")
}

/// 将底层传输或校验异常归类为简短枚举标签，避免在日志或错误提示中泄露原始 URL、凭据或底层传输堆栈。
fn summarize_error_category(err: &str) -> &'static str {
    let low = err.to_lowercase();
    if low.contains("timed out") || low.contains("timeout") {
        "timeout"
    } else if is_targets_not_found_error(err) {
        "targets_not_found"
    } else if low.contains("signed version")
        || low.contains("requiresignedversion")
        || low.contains("signature")
        || low.contains("minisign")
        || low.contains("key id")
    {
        "signature_verification_failed"
    } else if low.contains("could not fetch a valid release json")
        || low.contains("releasenotfound")
    {
        "release_not_found"
    } else if low.contains("json") || low.contains("deserialize") || low.contains("semver") {
        "invalid_manifest"
    } else if low.contains("tls") || low.contains("ssl") || low.contains("cert") {
        "tls_error"
    } else if low.contains("dns")
        || low.contains("connect")
        || low.contains("network")
        || low.contains("reqwest")
        || low.contains("hyper")
        || low.contains("sending request")
    {
        "network_error"
    } else {
        "updater_error"
    }
}

fn classify_download_error(err: &str) -> String {
    match summarize_error_category(err) {
        "signature_verification_failed" => "安装包签名或版本校验失败，已拒绝安装".to_string(),
        "timeout" => "安装包下载超时，请稍后重试".to_string(),
        "tls_error" => "安全连接建立失败，请检查系统时间或网络代理后重试".to_string(),
        _ => "安装包下载失败，请检查网络或代理后重试".to_string(),
    }
}

fn ordered_routes_with(
    preferred: Option<&UpdateRoute>,
    custom_env: Option<&str>,
) -> Vec<UpdateRoute> {
    let mut list: Vec<UpdateRoute> = Vec::with_capacity(GITHUB_MIRROR_PREFIXES.len() + 4);
    let mut push_unique = |route: UpdateRoute| {
        if !list.iter().any(|existing| existing == &route) {
            list.push(route);
        }
    };

    if let Some(pref) = preferred {
        push_unique(pref.clone());
    }
    if let Some(custom) = custom_env.and_then(parse_custom_mirror_route) {
        push_unique(custom);
    }
    push_unique(UpdateRoute::OfficialDirect);
    for &p in GITHUB_MIRROR_PREFIXES {
        push_unique(UpdateRoute::GithubMirror(ensure_trailing_slash(p)));
    }
    push_unique(UpdateRoute::GithubDirect);
    list
}

fn ordered_routes(preferred: Option<&UpdateRoute>) -> Vec<UpdateRoute> {
    let env_val = std::env::var("VIBEPAW_UPDATE_MIRROR")
        .or_else(|_| std::env::var("KEYPET_UPDATE_MIRROR"))
        .ok();
    ordered_routes_with(preferred, env_val.as_deref())
}

fn download_candidates_with(
    raw_download_url: &str,
    preferred: Option<&UpdateRoute>,
    custom_env: Option<&str>,
) -> Vec<(UpdateRoute, String)> {
    let routes = ordered_routes_with(preferred, custom_env);
    let mut candidates: Vec<(UpdateRoute, String)> = Vec::with_capacity(routes.len());
    let mut push_unique = |route: UpdateRoute, url: String| {
        if !candidates.iter().any(|(_, existing)| existing == &url) {
            candidates.push((route, url));
        }
    };

    if is_official_dl_url(raw_download_url) {
        // 1. 优先自有专线直连，绝不套 gh-proxy.com / ghfast.top 前缀
        push_unique(UpdateRoute::OfficialDirect, raw_download_url.to_string());
        // 2. 若符合标准 /releases/<tag>/<filename> 路径，专线失败时可回退到 GitHub 镜像链
        if let Some(github_url) = official_dl_to_github_url(raw_download_url) {
            for route in routes {
                match route {
                    UpdateRoute::OfficialDirect => {}
                    UpdateRoute::GithubMirror(ref prefix) => {
                        let url = build_mirror_url(prefix, &github_url);
                        push_unique(route, url);
                    }
                    UpdateRoute::GithubDirect => {
                        push_unique(route, github_url.clone());
                    }
                }
            }
        }
        return candidates;
    }

    let clean = strip_known_mirror(raw_download_url);
    if clean.starts_with("https://github.com/") {
        for route in routes {
            match route {
                // download_url 为 GitHub 资产时沿用原 GitHub 镜像与直连策略
                UpdateRoute::OfficialDirect => {}
                UpdateRoute::GithubMirror(ref prefix) => {
                    let url = build_mirror_url(prefix, clean);
                    push_unique(route, url);
                }
                UpdateRoute::GithubDirect => {
                    push_unique(route, clean.to_string());
                }
            }
        }
        return candidates;
    }

    // 兜底：非 GitHub / 非自有专线直链保持原样，不拼接 GitHub 代理前缀
    push_unique(UpdateRoute::GithubDirect, clean.to_string());
    candidates
}

fn download_candidates(
    raw_download_url: &str,
    preferred: Option<&UpdateRoute>,
) -> Vec<(UpdateRoute, String)> {
    let env_val = std::env::var("VIBEPAW_UPDATE_MIRROR")
        .or_else(|_| std::env::var("KEYPET_UPDATE_MIRROR"))
        .ok();
    download_candidates_with(raw_download_url, preferred, env_val.as_deref())
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_targets_not_found_error(err: &str) -> bool {
    let low = err.to_lowercase();
    low.contains("platforms` object")
        || low.contains("targetsnotfound")
        || low.contains("targetnotfound")
        || (low.contains("platform") && low.contains("not found"))
}

fn classify_check_error(err: &str) -> String {
    let low = err.to_lowercase();
    if low.contains("timed out") || low.contains("timeout") {
        "连接更新服务器超时，请稍后重试".to_string()
    } else if is_targets_not_found_error(err) {
        "新版本安装包正在同步中，请稍后重试".to_string()
    } else {
        "检查更新失败，请检查网络或代理后重试".to_string()
    }
}

#[derive(Debug, PartialEq, Eq)]
enum RouteCheckOutcome<T> {
    Available { version: String, item: T },
    UpToDate,
    Failed(String),
}

fn parse_semver(raw: &str) -> Option<semver::Version> {
    semver::Version::parse(raw.trim().trim_start_matches('v')).ok()
}

/// 在多镜像探测结果中选出最高可用版本：
/// - 永不因主线路缓存滞后返回 `UpToDate` (`Ok(None)`) 或 `TargetsNotFound` 而提前短路；
/// - 使用 `semver::Version` 比较所有有效候选并始终选择最高版本，版本号相同则优先 `OfficialDirect`（国内专线直连）；
/// - 仅当至少一个镜像返回有效清单且版本 <= 当前版本（`UpToDate`）且无任何更高版本时，才判定为已是最新；
/// - 若所有线路均失败，返回 `Err`（绝不伪装成「已是最新版本」）。
fn select_best_update_candidate<T>(
    outcomes: Vec<(UpdateRoute, RouteCheckOutcome<T>)>,
) -> Result<(Option<T>, UpdateRoute), String> {
    let mut best_available: Option<(UpdateRoute, Option<semver::Version>, String, T)> = None;
    let mut up_to_date_route: Option<UpdateRoute> = None;
    let mut first_error: Option<String> = None;
    let mut targets_not_found_error: Option<String> = None;

    for (route, outcome) in outcomes {
        match outcome {
            RouteCheckOutcome::Available { version, item } => {
                let parsed = parse_semver(&version);
                let should_replace = match &best_available {
                    None => true,
                    Some((best_route, best_parsed, best_raw, _)) => match (&parsed, best_parsed) {
                        (Some(cand_v), Some(best_v)) => {
                            if cand_v > best_v {
                                true
                            } else if cand_v == best_v {
                                matches!(route, UpdateRoute::OfficialDirect)
                                    && !matches!(best_route, UpdateRoute::OfficialDirect)
                            } else {
                                false
                            }
                        }
                        (Some(_), None) => true,
                        (None, Some(_)) => false,
                        (None, None) => {
                            if version != *best_raw {
                                version > *best_raw
                            } else {
                                matches!(route, UpdateRoute::OfficialDirect)
                                    && !matches!(best_route, UpdateRoute::OfficialDirect)
                            }
                        }
                    },
                };
                if should_replace {
                    best_available = Some((route, parsed, version, item));
                }
            }
            RouteCheckOutcome::UpToDate => {
                if up_to_date_route.is_none() || matches!(route, UpdateRoute::OfficialDirect) {
                    up_to_date_route = Some(route);
                }
            }
            RouteCheckOutcome::Failed(err) => {
                if !err.is_empty() {
                    if targets_not_found_error.is_none() && is_targets_not_found_error(&err) {
                        targets_not_found_error = Some(err.clone());
                    }
                    if first_error.is_none() {
                        first_error = Some(err);
                    }
                }
            }
        }
    }

    if let Some((route, _, _, item)) = best_available {
        return Ok((Some(item), route));
    }
    if let Some(route) = up_to_date_route {
        return Ok((None, route));
    }
    Err(targets_not_found_error
        .or(first_error)
        .unwrap_or_else(|| "更新器初始化失败".to_string()))
}

fn build_update_info(
    current: String,
    result: Result<(Option<(&str, Option<String>)>, UpdateRoute), String>,
    checked_at_ms: u64,
) -> UpdateInfo {
    match result {
        Ok((Some((version, notes)), route)) => UpdateInfo {
            available: true,
            error: false,
            current,
            version: Some(version.to_string()),
            notes,
            source: Some(route.label().to_string()),
            message: format!("发现新版本 v{version}"),
            checked_at_ms: Some(checked_at_ms),
        },
        Ok((None, route)) => UpdateInfo {
            available: false,
            error: false,
            current,
            version: None,
            notes: None,
            source: Some(route.label().to_string()),
            message: "已是最新版本".to_string(),
            checked_at_ms: Some(checked_at_ms),
        },
        Err(err) => UpdateInfo {
            available: false,
            error: true,
            current,
            version: None,
            notes: None,
            source: None,
            message: classify_check_error(&err),
            checked_at_ms: Some(checked_at_ms),
        },
    }
}

fn emit_phase(app: &AppHandle, phase: &str, percent: Option<u8>, finished: bool) {
    if let Some(pending) = app.try_state::<PendingUpdate>() {
        if let Ok(mut guard) = pending.0.lock() {
            guard.installing = !finished;
            guard.phase = Some(phase.to_string());
            if percent.is_some() {
                guard.percent = percent;
            }
        }
    }
    let _ = app.emit(
        "update-progress",
        UpdateProgress {
            phase: phase.to_string(),
            downloaded: 0,
            total: None,
            percent,
            finished,
        },
    );
}

async fn check_single_route(
    app: &AppHandle,
    route: UpdateRoute,
    force_refresh: bool,
) -> (UpdateRoute, RouteCheckOutcome<CachedUpdate>) {
    let endpoint_str = route.check_endpoint();
    let Ok(url) = Url::parse(&endpoint_str) else {
        return (route, RouteCheckOutcome::Failed("无效的更新地址".to_string()));
    };
    let mut builder_res = app.updater_builder().endpoints(vec![url]);
    if force_refresh {
        // 仅在用户主动手动检查时发送 no-cache，后台轮询依赖边缘 60s s-maxage 缓存避免放大回源
        builder_res = builder_res
            .and_then(|b| b.header("Cache-Control", "no-cache"))
            .and_then(|b| b.header("Pragma", "no-cache"));
    }
    let updater = match builder_res.and_then(|b| b.timeout(route.check_timeout()).build()) {
        Ok(u) => u,
        Err(e) => {
            return (route, RouteCheckOutcome::Failed(e.to_string()));
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let cached = CachedUpdate {
                update,
                route: route.clone(),
            };
            (
                route,
                RouteCheckOutcome::Available {
                    version,
                    item: cached,
                },
            )
        }
        Ok(None) => (route, RouteCheckOutcome::UpToDate),
        Err(e) => {
            let err_str = e.to_string();
            eprintln!(
                "[updater] route '{}' ({}) failed: {}",
                route.label(),
                sanitize_url_for_log(&endpoint_str),
                summarize_error_category(&err_str)
            );
            (route, RouteCheckOutcome::Failed(err_str))
        }
    }
}

async fn check_across_mirrors(
    app: &AppHandle,
    force_refresh: bool,
) -> Result<(Option<CachedUpdate>, UpdateRoute), String> {
    let routes = ordered_routes(None);
    let outcomes = futures_util::future::join_all(
        routes
            .into_iter()
            .map(|route| check_single_route(app, route, force_refresh)),
    )
    .await;
    select_best_update_candidate(outcomes)
}

async fn download_with_mirrors(
    app: &AppHandle,
    base_update: &Update,
    preferred_route: &UpdateRoute,
) -> Result<Vec<u8>, String> {
    let mut last_err = String::new();
    for (route, dl_str) in download_candidates(base_update.download_url.as_str(), Some(preferred_route))
    {
        let Ok(dl_url) = Url::parse(&dl_str) else {
            continue;
        };

        let mut candidate = base_update.clone();
        candidate.download_url = dl_url;
        candidate.timeout = Some(Duration::from_secs(90));
        // 清单探测附带了 no-cache，下载不可变版本安装包时移除以便走 CDN 缓存加速
        candidate.headers.remove("cache-control");
        candidate.headers.remove("pragma");

        let mut downloaded: u64 = 0;
        let app_prog = app.clone();
        let app_done = app.clone();

        match candidate
            .download(
                move |chunk, total| {
                    downloaded += chunk as u64;
                    let percent = total
                        .filter(|&t| t > 0)
                        .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
                    if let Some(pending) = app_prog.try_state::<PendingUpdate>() {
                        if let Ok(mut guard) = pending.0.lock() {
                            guard.installing = true;
                            guard.phase = Some("downloading".to_string());
                            guard.percent = percent;
                        }
                    }
                    let _ = app_prog.emit(
                        "update-progress",
                        UpdateProgress {
                            phase: "downloading".to_string(),
                            downloaded,
                            total,
                            percent,
                            finished: false,
                        },
                    );
                },
                move || {
                    if let Some(pending) = app_done.try_state::<PendingUpdate>() {
                        if let Ok(mut guard) = pending.0.lock() {
                            guard.phase = Some("downloading".to_string());
                            guard.percent = Some(100);
                        }
                    }
                    let _ = app_done.emit(
                        "update-progress",
                        UpdateProgress {
                            phase: "downloading".to_string(),
                            downloaded,
                            total: None,
                            percent: Some(100),
                            finished: false,
                        },
                    );
                },
            )
            .await
        {
            Ok(bytes) => return Ok(bytes),
            Err(e) => {
                last_err = e.to_string();
                eprintln!(
                    "[updater] download via '{}' ({}) failed: {}",
                    route.label(),
                    sanitize_url_for_log(&dl_str),
                    summarize_error_category(&last_err)
                );
            }
        }
    }
    Err(classify_download_error(&last_err))
}

#[tauri::command]
pub fn get_updater_snapshot(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdaterSnapshot, String> {
    let current = app.package_info().version.to_string();
    let guard = pending.0.lock().map_err(|e| e.to_string())?;
    Ok(UpdaterSnapshot {
        current,
        info: guard.last_info.clone(),
        installing: guard.installing,
        phase: guard.phase.clone(),
        percent: guard.percent,
        auto_check: guard.auto_check,
    })
}

fn open_updater_window_inner(app: &AppHandle, should_check: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("updater") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.center();
        let _ = win.set_focus();
        let _ = win.emit(
            "updater-trigger",
            serde_json::json!({ "autoCheck": should_check }),
        );
        let _ = app.emit_to("main", "updater-visibility", serde_json::json!({ "visible": true }));
        return Ok(());
    }

    let url = if should_check {
        "updater.html?autoCheck=1"
    } else {
        "updater.html?autoCheck=0"
    };
    let win = WebviewWindowBuilder::new(app, "updater", WebviewUrl::App(url.into()))
        .title("VibePaw 软件更新")
        .inner_size(430.0, 320.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .decorations(true)
        .center()
        .always_on_top(false)
        .focused(true)
        .build()
        .map_err(|e| format!("无法打开更新窗口: {e}"))?;
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit_to("main", "updater-visibility", serde_json::json!({ "visible": true }));
    Ok(())
}

/// 供托盘菜单事件回调调用：切到异步工作线程创建窗口，避免 Windows WebView2 死锁。
pub fn open_updater_window_detached(app: AppHandle, auto_check: bool) {
    if let Some(pending) = app.try_state::<PendingUpdate>() {
        if let Ok(mut guard) = pending.0.lock() {
            guard.auto_check = auto_check;
        }
    }
    tauri::async_runtime::spawn(async move {
        let _ = open_updater_window_inner(&app, auto_check);
    });
}

#[tauri::command]
pub async fn open_updater_window(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    auto_check: Option<bool>,
) -> Result<(), String> {
    let should_check = if let Ok(mut guard) = pending.0.lock() {
        let requested = auto_check.unwrap_or_else(|| guard.should_auto_check_on_open(Instant::now()));
        let effective = if guard.installing {
            false
        } else {
            requested || guard.is_available_cache_stale(Instant::now())
        };
        guard.auto_check = effective;
        effective
    } else {
        auto_check.unwrap_or(true)
    };
    open_updater_window_inner(&app, should_check)
}

struct InflightCheckGuard<'a> {
    pending: &'a PendingUpdate,
    completed: bool,
}

impl Drop for InflightCheckGuard<'_> {
    fn drop(&mut self) {
        if !self.completed {
            if let Ok(mut guard) = self.pending.0.lock() {
                guard.inflight_check = None;
            }
        }
    }
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    manual: Option<bool>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let force_refresh = manual.unwrap_or(false);

    // 并发去重：若已有进行中的更新检查，等待并复用同一批多镜像探测结果
    let waiter_rx = {
        let mut guard = pending.0.lock().map_err(|e| e.to_string())?;
        if let Some(tx) = guard.inflight_check.as_ref() {
            Some(tx.subscribe())
        } else {
            let (tx, _rx) = broadcast::channel(1);
            guard.inflight_check = Some(tx);
            None
        }
    };

    if let Some(mut rx) = waiter_rx {
        if let Ok(info) = rx.recv().await {
            return Ok(info);
        }
        // Leader dropped before producing a result; fall through to return last_info or re-run once.
        if let Ok(guard) = pending.0.lock() {
            if let Some(info) = guard.last_info.clone() {
                return Ok(info);
            }
        }
    }

    let mut inflight_guard = InflightCheckGuard {
        pending: pending.inner(),
        completed: false,
    };

    let check_res = check_across_mirrors(&app, force_refresh).await;
    let now = Instant::now();
    let checked_at_ms = now_unix_ms();

    let (info, next_cached) = match check_res {
        Ok((Some(cached), route)) => {
            let version = cached.update.version.clone();
            let notes = cached.update.body.clone();
            let res = build_update_info(current, Ok((Some((&version, notes)), route)), checked_at_ms);
            (res, Some(Some(cached)))
        }
        Ok((None, route)) => {
            let res = build_update_info(current, Ok((None, route)), checked_at_ms);
            (res, Some(None))
        }
        Err(err) => {
            let res = build_update_info(current, Err(err), checked_at_ms);
            (res, None)
        }
    };

    let tx_opt = if let Ok(mut guard) = pending.0.lock() {
        guard.last_checked_at = Some(now);
        match next_cached {
            Some(Some(cached)) => {
                guard.cached = Some(cached);
                guard.available_checked_at = Some(now);
            }
            Some(None) => {
                guard.cached = None;
                guard.available_checked_at = None;
            }
            None => {}
        }
        guard.last_info = Some(info.clone());
        guard.inflight_check.take()
    } else {
        None
    };
    inflight_guard.completed = true;

    if let Some(tx) = tx_opt {
        let _ = tx.send(info.clone());
    }

    let _ = app.emit("update-status", &info);
    Ok(info)
}

async fn resolve_cached_update(
    app: &AppHandle,
    pending: &State<'_, PendingUpdate>,
) -> Result<CachedUpdate, String> {
    let now = Instant::now();
    let (cached_opt, is_stale) = if let Ok(guard) = pending.0.lock() {
        (guard.cached.clone(), guard.is_available_cache_stale(now))
    } else {
        (None, true)
    };
    if let Some(cached) = cached_opt.clone() {
        if !is_stale {
            return Ok(cached);
        }
    }
    match check_across_mirrors(app, true).await {
        Ok((Some(fresh), _)) => {
            if let Ok(mut guard) = pending.0.lock() {
                let t = Instant::now();
                guard.cached = Some(fresh.clone());
                guard.last_checked_at = Some(t);
                guard.available_checked_at = Some(t);
            }
            Ok(fresh)
        }
        Ok((None, _)) => Err("当前已是最新版本".to_string()),
        Err(err) => {
            if let Some(fallback_cached) = cached_opt {
                Ok(fallback_cached)
            } else {
                Err(err)
            }
        }
    }
}

fn dmg_volume_name(version: &str) -> String {
    format!("VibePaw v{version}")
}

/// 判断当前 macOS 可执行文件路径是否适合原地自动替换安装：
/// 必须位于 `.app` 包内，且不能运行在只读挂载卷（`/Volumes/`）或 AppTranslocation 沙盒路径中。
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn resolve_inplace_macos_bundle(exe_path: &std::path::Path) -> Option<std::path::PathBuf> {
    let raw = exe_path.to_string_lossy();
    if raw.starts_with("/Volumes/") || raw.contains("/AppTranslocation/") {
        return None;
    }
    exe_path
        .ancestors()
        .find(|p| p.extension().and_then(|s| s.to_str()) == Some("app"))
        .map(std::path::Path::to_path_buf)
}

#[cfg(target_os = "macos")]
fn spawn_macos_bundle_relaunch(bundle: &std::path::Path) -> std::io::Result<()> {
    use std::process::{Command, Stdio};

    Command::new("/bin/sh")
        .arg("-c")
        .arg(include_str!("macos-relaunch.sh"))
        .arg("vibepaw-relaunch")
        .arg(std::process::id().to_string())
        .arg("/usr/bin/open")
        .arg(bundle)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_macos_dmg_installer(bytes: &[u8], version: &str) -> Result<(), String> {
    use std::os::unix::fs::symlink;
    use std::path::Path;
    use std::process::Command;

    let vol_name = dmg_volume_name(version);
    let mount_path = Path::new("/Volumes").join(&vol_name);
    let _ = Command::new("hdiutil")
        .args(["detach", "-quiet", "-force"])
        .arg(&mount_path)
        .status();

    let work_dir = std::env::temp_dir().join(format!("vibepaw-update-v{version}"));
    let stage_dir = work_dir.join("stage");
    let archive_path = work_dir.join(format!("VibePaw-v{version}.app.tar.gz"));
    let dmg_path = work_dir.join(format!("VibePaw-v{version}.dmg"));

    let _ = std::fs::remove_dir_all(&stage_dir);
    let _ = std::fs::remove_file(&archive_path);
    std::fs::create_dir_all(&stage_dir).map_err(|e| format!("创建临时安装目录失败: {e}"))?;

    std::fs::write(&archive_path, bytes).map_err(|e| format!("写入更新包失败: {e}"))?;

    let tar_status = Command::new("tar")
        .arg("-xzf")
        .arg(&archive_path)
        .arg("-C")
        .arg(&stage_dir)
        .status()
        .map_err(|e| format!("解压更新包失败: {e}"))?;
    if !tar_status.success() {
        return Err("解压更新包失败".to_string());
    }

    let has_app = std::fs::read_dir(&stage_dir)
        .map_err(|e| format!("读取解压目录失败: {e}"))?
        .filter_map(Result::ok)
        .any(|entry| entry.path().extension().and_then(|s| s.to_str()) == Some("app"));
    if !has_app {
        return Err("更新包中未找到应用程序".to_string());
    }

    let apps_link = stage_dir.join("Applications");
    let _ = std::fs::remove_file(&apps_link);
    symlink("/Applications", &apps_link).map_err(|e| format!("创建应用程序快捷方式失败: {e}"))?;

    let create_out = Command::new("hdiutil")
        .arg("create")
        .arg("-volname")
        .arg(&vol_name)
        .arg("-srcfolder")
        .arg(&stage_dir)
        .arg("-ov")
        .args(["-format", "UDRO"])
        .arg(&dmg_path)
        .output()
        .map_err(|e| format!("生成安装镜像失败: {e}"))?;
    let _ = std::fs::remove_dir_all(&stage_dir);
    let _ = std::fs::remove_file(&archive_path);
    if !create_out.status.success() {
        let msg = String::from_utf8_lossy(&create_out.stderr);
        return Err(format!("生成安装镜像失败: {}", msg.trim()));
    }

    let attach_out = Command::new("hdiutil")
        .args(["attach", "-autoopen"])
        .arg(&dmg_path)
        .output()
        .map_err(|e| format!("打开安装镜像失败: {e}"))?;
    if !attach_out.status.success() {
        let msg = String::from_utf8_lossy(&attach_out.stderr);
        return Err(format!("打开安装镜像失败: {}", msg.trim()));
    }

    let _ = Command::new("open").arg(&mount_path).spawn();
    let _ = Command::new("osascript")
        .args(["-e", "tell application \"Finder\" to activate"])
        .spawn();
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    if let Ok(mut guard) = pending.0.lock() {
        guard.installing = true;
        guard.phase = Some("downloading".to_string());
        guard.percent = Some(0);
    }

    let cached = match resolve_cached_update(&app, &pending).await {
        Ok(c) => c,
        Err(e) => {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
    };
    let bytes = match download_with_mirrors(&app, &cached.update, &cached.route).await {
        Ok(b) => b,
        Err(e) => {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
    };

    emit_phase(&app, "installing", Some(100), false);

    #[cfg(target_os = "macos")]
    {
        // 优先走 APFS 原子原地替换 + 自动退出并重启新版，零拖拽、绝不提示「正在使用中」
        let bundle_opt = std::env::current_exe()
            .ok()
            .and_then(|exe| resolve_inplace_macos_bundle(&exe));

        if let Some(bundle) = bundle_opt {
            let update_for_install = cached.update.clone();
            let bytes_for_install = bytes.clone();
            let inplace_res = tauri::async_runtime::spawn_blocking(move || {
                update_for_install.install(&bytes_for_install)
            })
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r.map_err(|e| e.to_string()));

            if inplace_res.is_ok() {
                // The update is already on disk. If the handoff cannot be
                // started, leave this instance open and tell the user how to relaunch.
                if let Err(err) = spawn_macos_bundle_relaunch(&bundle) {
                    eprintln!("[updater] could not start macOS relaunch helper: {err}");
                    if let Ok(mut guard) = pending.0.lock() {
                        guard.cached = None;
                        guard.installing = false;
                        guard.phase = None;
                        guard.percent = None;
                    }
                    return Err("新版本已安装，但没能自动重启。请退出 VibePaw 后，从原来的安装位置重新打开。".to_string());
                }
                if let Ok(mut guard) = pending.0.lock() {
                    guard.cached = None;
                }
                emit_phase(&app, "restarting", Some(100), true);
                if let Some(win) = app.get_webview_window("updater") {
                    let _ = win.hide();
                }
                crate::hard_quit(&app);
                return Ok(());
            } else if let Err(err) = inplace_res {
                eprintln!(
                    "[updater] macOS in-place install failed ({}), falling back to DMG",
                    summarize_error_category(&err)
                );
            }
        }

        // 兜底（如直接从只读 DMG / AppTranslocation 运行）：打开安装镜像、关闭更新窗并自动退出旧进程，
        // 既不会遮挡访达「替换」确认窗，也不会提示「项目 VibePaw 正在使用中」
        if let Err(e) = open_macos_dmg_installer(&bytes, &cached.update.version) {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
        if let Ok(mut guard) = pending.0.lock() {
            guard.cached = None;
            guard.installing = false;
            guard.phase = Some("opened".to_string());
            guard.percent = Some(100);
        }
        emit_phase(&app, "opened", Some(100), true);
        if let Some(win) = app.get_webview_window("updater") {
            let _ = win.set_always_on_top(false);
            let _ = win.hide();
        }
        let quit_app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(650));
            crate::hard_quit(&quit_app);
        });
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Err(e) = cached.update.install(&bytes) {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(format!("自动安装失败（如弹出系统权限确认请点击「是」）: {e}"));
        }

        if let Ok(mut guard) = pending.0.lock() {
            guard.cached = None;
            guard.installing = false;
            guard.phase = Some("restarting".to_string());
            guard.percent = Some(100);
        }

        emit_phase(&app, "restarting", Some(100), true);
        app.restart();
    }
}

fn is_valid_share_token(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= 8192
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_allowed_vibepaw_app_url(url: &str) -> bool {
    if has_unsafe_url_chars(url) {
        return false;
    }
    let Some(after_host) = url.strip_prefix("https://vibepaw.app") else {
        return false;
    };
    // 严格校验主机名边界：拒绝 vibepaw.app.evil.com、vibepaw.app@evil.com、显式端口等绕过
    if !after_host.is_empty()
        && !after_host.starts_with('/')
        && !after_host.starts_with('?')
        && !after_host.starts_with('#')
    {
        return false;
    }
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("vibepaw.app")
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return false;
    }

    let split_idx = after_host.find(['?', '#']).unwrap_or(after_host.len());
    let raw_path = &after_host[..split_idx];
    let raw_suffix = &after_host[split_idx..];

    if !matches!(
        raw_path,
        "" | "/" | "/index.html" | "/workshop" | "/workshop.html" | "/plaza" | "/plaza.html"
    ) {
        return false;
    }

    if raw_suffix.is_empty() {
        return true;
    }
    if let Some(code) = raw_suffix.strip_prefix("#pet=vp1.") {
        return is_valid_share_token(code);
    }
    if let Some(code) = raw_suffix.strip_prefix("?pet=vp1.") {
        return is_valid_share_token(code);
    }
    if let Some(code) = raw_suffix.strip_prefix("#vibe=") {
        return is_valid_share_token(code);
    }
    if let Some(code) = raw_suffix.strip_prefix("?adopt=") {
        return crate::plaza::is_valid_plaza_code(code);
    }
    false
}

fn is_allowed_external_url(url: &str) -> bool {
    if has_unsafe_url_chars(url) {
        return false;
    }
    if matches!(
        url,
        "https://github.com/Arongjun/VibePaw"
            | "https://github.com/Arongjun/VibePaw/releases"
            | "https://github.com/Arongjun/KeyPet"
            | "https://arongjun.github.io/VibePaw"
            | "https://arongjun.github.io/VibePaw/"
            | "https://arongjun.github.io/VibePaw/workshop.html"
    ) {
        return true;
    }
    if let Some(code) =
        url.strip_prefix("https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.")
    {
        return is_valid_share_token(code);
    }
    if let Some(code) =
        url.strip_prefix("https://arongjun.github.io/VibePaw/workshop.html?pet=vp1.")
    {
        return is_valid_share_token(code);
    }
    is_allowed_vibepaw_app_url(url)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    if !is_allowed_external_url(&url) {
        return Err("不允许打开该链接".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let url = HSTRING::from(url);
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &url,
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize <= 32 {
            return Err("无法打开系统浏览器".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_mirror_url, build_update_info, classify_check_error, classify_download_error,
        dmg_volume_name, download_candidates_with, is_allowed_external_url, is_official_dl_url,
        official_dl_to_github_url, ordered_routes_with, parse_custom_mirror_route,
        resolve_inplace_macos_bundle, sanitize_url_for_log, select_best_update_candidate,
        summarize_error_category, RouteCheckOutcome, UpdateRoute, UpdaterInner,
        AVAILABLE_CACHE_TTL, FALLBACK_CHECK_TIMEOUT, OFFICIAL_CHECK_TIMEOUT, OFFICIAL_LATEST_URL,
        OFFICIAL_WORKSHOP_URL, RELEASE_LATEST_URL,
    };
    use std::path::Path;
    use std::time::{Duration, Instant};

    #[test]
    fn dmg_volume_name_formats_version() {
        assert_eq!(dmg_volume_name("1.2.0"), "VibePaw v1.2.0");
    }

    #[test]
    fn build_mirror_url_wraps_deduplicates_and_preserves_official_dl() {
        let orig = "https://github.com/Arongjun/VibePaw/releases/download/v1.2.0/VibePaw.tar.gz";
        assert_eq!(build_mirror_url("", orig), orig);
        assert_eq!(
            build_mirror_url("https://gh-proxy.com", orig),
            format!("https://gh-proxy.com/{orig}")
        );
        let wrapped = format!("https://ghfast.top/{orig}");
        assert_eq!(
            build_mirror_url("https://gh-proxy.com/", &wrapped),
            format!("https://gh-proxy.com/{orig}")
        );
        assert_eq!(build_mirror_url("", &wrapped), orig);

        // 自有专线直链绝不套一层 gh-proxy.com / ghfast.top
        let official =
            "https://dl.vibepaw.app/releases/v1.6.3/VibePaw_aarch64.app.tar.gz";
        assert_eq!(build_mirror_url("https://gh-proxy.com/", official), official);
        assert_eq!(build_mirror_url("https://ghfast.top", official), official);
        assert_eq!(build_mirror_url("", official), official);
    }

    #[test]
    fn official_dl_detection_and_github_mapping_are_strict() {
        assert!(is_official_dl_url("https://dl.vibepaw.app"));
        assert!(is_official_dl_url("https://dl.vibepaw.app/latest/latest.json"));
        assert!(is_official_dl_url(
            "https://dl.vibepaw.app/releases/v1.6.3/VibePaw_aarch64.app.tar.gz"
        ));

        // 严格拒绝伪造域名 / 非 HTTPS / userinfo / 端口 / 控制字符
        assert!(!is_official_dl_url("http://dl.vibepaw.app/latest/latest.json"));
        assert!(!is_official_dl_url(
            "https://dl.vibepaw.app.evil.com/latest/latest.json"
        ));
        assert!(!is_official_dl_url(
            "https://dl.vibepaw.app@evil.com/latest/latest.json"
        ));
        assert!(!is_official_dl_url(
            "https://dl.vibepaw.app:8443/latest/latest.json"
        ));
        assert!(!is_official_dl_url("https://evil.dl.vibepaw.app/latest/latest.json"));

        assert_eq!(
            official_dl_to_github_url(
                "https://dl.vibepaw.app/releases/v1.6.3/VibePaw_aarch64.app.tar.gz"
            )
            .as_deref(),
            Some("https://github.com/Arongjun/VibePaw/releases/download/v1.6.3/VibePaw_aarch64.app.tar.gz")
        );
        assert_eq!(
            official_dl_to_github_url(
                "https://dl.vibepaw.app/releases/v1.6.3/VibePaw_1.6.3_x64-setup.exe"
            )
            .as_deref(),
            Some("https://github.com/Arongjun/VibePaw/releases/download/v1.6.3/VibePaw_1.6.3_x64-setup.exe")
        );
        // 非标准路径、目录穿越、附带查询参数均不映射
        assert_eq!(
            official_dl_to_github_url("https://dl.vibepaw.app/latest/latest.json"),
            None
        );
        assert_eq!(
            official_dl_to_github_url("https://dl.vibepaw.app/releases/v1.6.3/sub/file.tar.gz"),
            None
        );
        assert_eq!(
            official_dl_to_github_url("https://dl.vibepaw.app/releases/../v1.6.3/file.tar.gz"),
            None
        );
        assert_eq!(
            official_dl_to_github_url("https://dl.vibepaw.app/releases/v1.6.3/file.tar.gz?x=1"),
            None
        );
    }

    #[test]
    fn ordered_routes_prioritizes_official_direct_and_supports_env_override() {
        // 默认顺序：自有专线 -> gh-proxy -> ghfast -> GitHub 直连
        let default_routes = ordered_routes_with(None, None);
        assert_eq!(
            default_routes,
            vec![
                UpdateRoute::OfficialDirect,
                UpdateRoute::GithubMirror("https://gh-proxy.com/".to_string()),
                UpdateRoute::GithubMirror("https://ghfast.top/".to_string()),
                UpdateRoute::GithubDirect,
            ]
        );
        assert_eq!(default_routes[0].check_endpoint(), OFFICIAL_LATEST_URL);
        assert_eq!(
            default_routes[1].check_endpoint(),
            format!("https://gh-proxy.com/{RELEASE_LATEST_URL}")
        );
        assert_eq!(default_routes[3].check_endpoint(), RELEASE_LATEST_URL);
        assert!(default_routes[0].check_timeout() < default_routes[1].check_timeout());
        assert_eq!(default_routes[0].check_timeout(), OFFICIAL_CHECK_TIMEOUT);
        assert_eq!(default_routes[1].check_timeout(), FALLBACK_CHECK_TIMEOUT);

        // VIBEPAW_UPDATE_MIRROR 环境变量保持最高覆盖优先级
        let custom_routes = ordered_routes_with(None, Some("https://my-mirror.example.com"));
        assert_eq!(
            custom_routes.first(),
            Some(&UpdateRoute::GithubMirror(
                "https://my-mirror.example.com/".to_string()
            ))
        );
        assert_eq!(custom_routes.get(1), Some(&UpdateRoute::OfficialDirect));
        assert_eq!(custom_routes.last(), Some(&UpdateRoute::GithubDirect));

        // 环境变量指向 dl.vibepaw.app 时识别为 OfficialDirect 且不重复
        let official_env = ordered_routes_with(None, Some("https://dl.vibepaw.app/"));
        assert_eq!(official_env.first(), Some(&UpdateRoute::OfficialDirect));
        assert_eq!(
            official_env
                .iter()
                .filter(|r| **r == UpdateRoute::OfficialDirect)
                .count(),
            1
        );

        // preferred 线路排在最前并自动去重
        let ghfast = UpdateRoute::GithubMirror("https://ghfast.top/".to_string());
        let preferred_routes = ordered_routes_with(Some(&ghfast), None);
        assert_eq!(preferred_routes.first(), Some(&ghfast));
        assert_eq!(preferred_routes.last(), Some(&UpdateRoute::GithubDirect));
        assert_eq!(
            preferred_routes.iter().filter(|r| *r == &ghfast).count(),
            1
        );
    }

    #[test]
    fn download_candidates_handle_official_direct_and_fallback_cleanly() {
        // 1. 自有专线资产：首选直连（不套代理），失败时回退到对应 GitHub Release 镜像链
        let official_asset =
            "https://dl.vibepaw.app/releases/v1.6.3/VibePaw_aarch64.app.tar.gz";
        let expected_gh =
            "https://github.com/Arongjun/VibePaw/releases/download/v1.6.3/VibePaw_aarch64.app.tar.gz";
        let cands = download_candidates_with(
            official_asset,
            Some(&UpdateRoute::OfficialDirect),
            None,
        );
        let urls: Vec<&str> = cands.iter().map(|(_, u)| u.as_str()).collect();
        assert_eq!(
            urls,
            vec![
                official_asset,
                &format!("https://gh-proxy.com/{expected_gh}"),
                &format!("https://ghfast.top/{expected_gh}"),
                expected_gh,
            ]
        );
        assert!(urls.iter().all(|u| !u.contains("gh-proxy.com/https://dl.vibepaw.app")));
        assert!(urls.iter().all(|u| !u.contains("ghfast.top/https://dl.vibepaw.app")));

        // 2. 自有专线非标准路径：仅直连，不套代理也不错误拼接
        let custom_official = "https://dl.vibepaw.app/custom/VibePaw.tar.gz";
        let custom_cands = download_candidates_with(
            custom_official,
            Some(&UpdateRoute::OfficialDirect),
            None,
        );
        assert_eq!(
            custom_cands,
            vec![(UpdateRoute::OfficialDirect, custom_official.to_string())]
        );

        // 3. GitHub 资产（如专线未部署回退后拿到的 latest.json）：沿用原镜像策略，不盲试专线
        let preferred = UpdateRoute::GithubMirror("https://ghfast.top/".to_string());
        let gh_cands = download_candidates_with(expected_gh, Some(&preferred), None);
        let gh_urls: Vec<&str> = gh_cands.iter().map(|(_, u)| u.as_str()).collect();
        assert_eq!(
            gh_urls,
            vec![
                &format!("https://ghfast.top/{expected_gh}"),
                &format!("https://gh-proxy.com/{expected_gh}"),
                expected_gh,
            ]
        );
        assert!(gh_urls.iter().all(|u| !u.contains("dl.vibepaw.app")));
    }

    #[test]
    fn allowed_external_urls_cover_repo_workshop_and_vibepaw_app() {
        // 现有白名单完整保留
        assert!(is_allowed_external_url("https://github.com/Arongjun/VibePaw"));
        assert!(is_allowed_external_url("https://github.com/Arongjun/VibePaw/releases"));
        assert!(is_allowed_external_url("https://github.com/Arongjun/KeyPet"));
        assert!(is_allowed_external_url("https://arongjun.github.io/VibePaw"));
        assert!(is_allowed_external_url("https://arongjun.github.io/VibePaw/"));
        assert!(is_allowed_external_url("https://arongjun.github.io/VibePaw/workshop.html"));
        assert!(is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html?pet=vp1.eyJuIjoiYWJjIn0"
        ));

        // vibepaw.app 正例（含导出常量）
        assert!(is_allowed_external_url(OFFICIAL_WORKSHOP_URL));
        assert!(is_allowed_external_url("https://vibepaw.app"));
        assert!(is_allowed_external_url("https://vibepaw.app/"));
        assert!(is_allowed_external_url("https://vibepaw.app/index.html"));
        assert!(is_allowed_external_url("https://vibepaw.app/workshop"));
        assert!(is_allowed_external_url("https://vibepaw.app/workshop.html"));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/workshop#pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/workshop.html#pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/workshop?pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/workshop.html?pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/#pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/?pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/#vibe=eyJ0aGVtZSI6Im1hdGNoYSJ9"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app#vibe=eyJ0aGVtZSI6Im1hdGNoYSJ9"
        ));
        assert!(is_allowed_external_url(
            "https://vibepaw.app/index.html#vibe=eyJ0aGVtZSI6Im1hdGNoYSJ9"
        ));

        // 反例：空参数 / 非法字符 / 额外参数
        assert!(!is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1."
        ));
        assert!(!is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.abc?evil=1"
        ));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop#pet=vp1."));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop?pet=vp1."));
        assert!(!is_allowed_external_url("https://vibepaw.app/#vibe="));
        assert!(!is_allowed_external_url(
            "https://vibepaw.app/workshop?pet=vp1.abc&evil=1"
        ));
        assert!(!is_allowed_external_url(
            "https://vibepaw.app/workshop#pet=vp1.abc?evil=1"
        ));
        assert!(!is_allowed_external_url(
            "https://vibepaw.app/#vibe=abc&evil=1"
        ));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop?evil=1"));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop#other=1"));

        // 反例：非 HTTPS / 子域与前缀绕过 / userinfo / 端口 / 路径穿越 / 非常规路径
        assert!(!is_allowed_external_url("http://vibepaw.app"));
        assert!(!is_allowed_external_url("http://vibepaw.app/workshop"));
        assert!(!is_allowed_external_url("https://vibepaw.app.evil.com"));
        assert!(!is_allowed_external_url("https://vibepaw.app.evil.com/workshop"));
        assert!(!is_allowed_external_url("https://evil.vibepaw.app/workshop"));
        assert!(!is_allowed_external_url("https://vibepaw.app@evil.com"));
        assert!(!is_allowed_external_url("https://vibepaw.app@evil.com/workshop"));
        assert!(!is_allowed_external_url("https://user@vibepaw.app/workshop"));
        assert!(!is_allowed_external_url("https://vibepaw.app:443/workshop"));
        assert!(!is_allowed_external_url("https://vibepaw.app:8443/workshop"));
        assert!(!is_allowed_external_url("https://vibepaw.app\\@evil.com"));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop\n"));
        assert!(!is_allowed_external_url("https://vibepaw.app/other"));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop-evil"));
        assert!(!is_allowed_external_url("https://vibepaw.app/workshop/../secret"));
        assert!(!is_allowed_external_url("https://example.com/phishing"));
        assert!(!is_allowed_external_url("https://github.com/Arongjun/VibePaw-extra"));
        assert!(!is_allowed_external_url("javascript:alert(1)"));
    }

    #[test]
    fn resolves_inplace_macos_bundle_safely() {
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Applications/VibePaw.app/Contents/MacOS/VibePaw"))
                .as_deref(),
            Some(Path::new("/Applications/VibePaw.app"))
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Volumes/VibePaw v1.4.2/VibePaw.app/Contents/MacOS/VibePaw")),
            None
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new(
                "/private/var/folders/xx/AppTranslocation/abc/d/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            None
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Users/dev/project/target/debug/vibepaw")),
            None
        );
    }

    #[test]
    fn official_check_timeout_is_five_seconds_and_config_drops_legacy_active_flag() {
        assert_eq!(OFFICIAL_CHECK_TIMEOUT, Duration::from_secs(5));
        assert!(OFFICIAL_CHECK_TIMEOUT < FALLBACK_CHECK_TIMEOUT);

        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let conf_text = std::fs::read_to_string(manifest_dir.join("tauri.conf.json")).unwrap();
        let conf: serde_json::Value = serde_json::from_str(&conf_text).unwrap();
        let updater_cfg = conf["plugins"]["updater"]
            .as_object()
            .expect("plugins.updater must be an object");
        assert!(
            !updater_cfg.contains_key("active"),
            "plugins.updater must not contain obsolete Tauri v1 `active` key"
        );
        assert_eq!(
            updater_cfg.get("requireSignedVersion"),
            Some(&serde_json::json!(true)),
            "plugins.updater.requireSignedVersion must be enabled"
        );
    }

    #[test]
    fn custom_mirror_rejects_userinfo_query_fragment_and_sanitizes_log_urls_and_errors() {
        // Valid HTTPS custom mirror accepted
        assert_eq!(
            parse_custom_mirror_route("https://mirror.example.com"),
            Some(UpdateRoute::GithubMirror(
                "https://mirror.example.com/".to_string()
            ))
        );

        // Mirror URLs with userinfo, password, query, or fragment MUST be rejected
        assert_eq!(
            parse_custom_mirror_route("https://user:secret@mirror.example.com/"),
            None
        );
        assert_eq!(
            parse_custom_mirror_route("https://token@mirror.example.com"),
            None
        );
        assert_eq!(
            parse_custom_mirror_route("https://mirror.example.com/?token=secret"),
            None
        );
        assert_eq!(
            parse_custom_mirror_route("https://mirror.example.com/#frag"),
            None
        );
        assert_eq!(
            parse_custom_mirror_route("http://mirror.example.com/"),
            None
        );

        // sanitize_url_for_log strips scheme, userinfo, query, and fragment (host + path only)
        let redacted = sanitize_url_for_log(
            "https://alice:topsecret@dl.vibepaw.app/latest/latest.json?sig=abc#hash",
        );
        assert_eq!(redacted, "dl.vibepaw.app/latest/latest.json");
        assert!(!redacted.contains("alice"));
        assert!(!redacted.contains("topsecret"));
        assert!(!redacted.contains("sig=abc"));

        let embedded = sanitize_url_for_log(
            "https://gh-proxy.com/https://user:pass@github.com/Arongjun/VibePaw/releases/latest/download/latest.json?token=xyz",
        );
        assert!(!embedded.contains("user"));
        assert!(!embedded.contains("pass"));
        assert!(!embedded.contains("token=xyz"));
        assert!(embedded.starts_with("gh-proxy.com/"));

        assert_eq!(sanitize_url_for_log("not a url"), "<invalid-url>");

        // Concise error categories & download messages never leak raw URLs or transport traces
        assert_eq!(
            summarize_error_category("error sending request for url (https://secret@example.com/x): operation timed out"),
            "timeout"
        );
        assert_eq!(
            summarize_error_category("The update signature does not specify the version it was signed for, which `requireSignedVersion` requires."),
            "signature_verification_failed"
        );
        assert_eq!(
            summarize_error_category("Could not fetch a valid release JSON from the remote"),
            "release_not_found"
        );
        let dl_msg = classify_download_error(
            "error sending request for url (https://user:pass@evil.example/pkg?token=123): connection reset",
        );
        assert!(!dl_msg.contains("evil.example"));
        assert!(!dl_msg.contains("token=123"));
        assert!(!dl_msg.contains("user:pass"));
    }

    #[test]
    fn select_best_update_candidate_covers_all_six_multi_mirror_cases() {
        let gh_proxy = UpdateRoute::GithubMirror("https://gh-proxy.com/".to_string());
        let gh_fast = UpdateRoute::GithubMirror("https://ghfast.top/".to_string());

        // Case 1: primary returns stale Ok(None) (UpToDate) + backup has newer version -> selects backup
        let case1 = select_best_update_candidate(vec![
            (UpdateRoute::OfficialDirect, RouteCheckOutcome::UpToDate),
            (
                gh_proxy.clone(),
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "proxy-1.6.13",
                },
            ),
            (
                UpdateRoute::GithubDirect,
                RouteCheckOutcome::Failed("operation timed out".to_string()),
            ),
        ]);
        assert_eq!(case1, Ok((Some("proxy-1.6.13"), gh_proxy.clone())));

        // Case 2: primary returns intermediate version + backup has higher version -> selects higher semver
        let case2 = select_best_update_candidate(vec![
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Available {
                    version: "1.6.12".to_string(),
                    item: "official-1.6.12",
                },
            ),
            (
                gh_proxy.clone(),
                RouteCheckOutcome::Available {
                    version: "1.6.14".to_string(),
                    item: "proxy-1.6.14",
                },
            ),
            (
                UpdateRoute::GithubDirect,
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "github-1.6.13",
                },
            ),
        ]);
        assert_eq!(case2, Ok((Some("proxy-1.6.14"), gh_proxy.clone())));

        // Case 3: primary & backup return same newer version -> prefers OfficialDirect regardless of order
        let case3a = select_best_update_candidate(vec![
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "official-1.6.13",
                },
            ),
            (
                gh_proxy.clone(),
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "proxy-1.6.13",
                },
            ),
        ]);
        assert_eq!(
            case3a,
            Ok((Some("official-1.6.13"), UpdateRoute::OfficialDirect))
        );

        let case3b = select_best_update_candidate(vec![
            (
                gh_proxy.clone(),
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "proxy-1.6.13",
                },
            ),
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "official-1.6.13",
                },
            ),
        ]);
        assert_eq!(
            case3b,
            Ok((Some("official-1.6.13"), UpdateRoute::OfficialDirect))
        );

        // Case 4: primary fails with TargetsNotFound + backup has valid release -> selects backup
        let case4 = select_best_update_candidate(vec![
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Failed(
                    "None of the fallback platforms `[\"darwin-aarch64\", \"darwin-aarch64-app\"]` were found in the response `platforms` object".to_string(),
                ),
            ),
            (
                UpdateRoute::GithubDirect,
                RouteCheckOutcome::Available {
                    version: "1.6.13".to_string(),
                    item: "github-1.6.13",
                },
            ),
        ]);
        assert_eq!(
            case4,
            Ok((Some("github-1.6.13"), UpdateRoute::GithubDirect))
        );

        // Case 5: all routes fail (including URL with /releases/ and ReleaseNotFound) -> Err -> error: true & NEVER "已是最新"
        let case5: Result<(Option<&str>, UpdateRoute), String> = select_best_update_candidate(vec![
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Failed(
                    "Could not fetch a valid release JSON from the remote".to_string(),
                ),
            ),
            (
                gh_proxy.clone(),
                RouteCheckOutcome::Failed(
                    "error sending request for url (https://gh-proxy.com/https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json): connection reset".to_string(),
                ),
            ),
            (
                UpdateRoute::GithubDirect,
                RouteCheckOutcome::Failed(
                    "error sending request for url (https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json): dns error".to_string(),
                ),
            ),
        ]);
        let err_str = case5.expect_err("all-failed routes must return Err");
        let info5 = build_update_info("1.6.12".to_string(), Err(err_str), 1_700_000_000_000);
        assert!(!info5.available);
        assert!(info5.error);
        assert!(
            !info5.message.contains("已是最新"),
            "network/release failure must never be disguised as up-to-date: {}",
            info5.message
        );

        // Case 6: one valid UpToDate (<= current) + other routes timeout -> available: false, error: false
        let case6: Result<(Option<&str>, UpdateRoute), String> = select_best_update_candidate(vec![
            (
                UpdateRoute::OfficialDirect,
                RouteCheckOutcome::Failed("operation timed out".to_string()),
            ),
            (gh_fast.clone(), RouteCheckOutcome::UpToDate),
            (
                UpdateRoute::GithubDirect,
                RouteCheckOutcome::Failed("operation timed out".to_string()),
            ),
        ]);
        assert_eq!(case6, Ok((None, gh_fast.clone())));
        let info6 = build_update_info("1.6.12".to_string(), Ok((None, gh_fast)), 1_700_000_000_000);
        assert!(!info6.available);
        assert!(!info6.error);
        assert_eq!(info6.message, "已是最新版本");
    }

    #[test]
    fn classify_check_error_distinguishes_timeout_targets_and_network_without_fake_latest() {
        // /releases/ URL network failure must NEVER be classified as up-to-date
        let releases_net_err = classify_check_error(
            "error sending request for url (https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json): error trying to connect",
        );
        assert_eq!(releases_net_err, "检查更新失败，请检查网络或代理后重试");
        assert!(!releases_net_err.contains("已是最新"));

        // ReleaseNotFound (HTTP 403/404/429/5xx) must NEVER be classified as up-to-date
        let release_not_found =
            classify_check_error("Could not fetch a valid release JSON from the remote");
        assert_eq!(release_not_found, "检查更新失败，请检查网络或代理后重试");
        assert!(!release_not_found.contains("已是最新"));

        // TargetsNotFound / TargetNotFound -> syncing in progress
        let targets_missing = classify_check_error(
            "None of the fallback platforms `[\"darwin-aarch64\", \"darwin-aarch64-app\"]` were found in the response `platforms` object",
        );
        assert_eq!(targets_missing, "新版本安装包正在同步中，请稍后重试");

        let single_target_missing = classify_check_error(
            "the platform `darwin-aarch64` was not found in the response `platforms` object",
        );
        assert_eq!(single_target_missing, "新版本安装包正在同步中，请稍后重试");

        // Timeout
        let timeout_err = classify_check_error(
            "error sending request for url (https://dl.vibepaw.app/latest/latest.json): operation timed out",
        );
        assert_eq!(timeout_err, "连接更新服务器超时，请稍后重试");
    }

    #[test]
    fn available_cache_expires_after_ten_minutes_and_serializes_error_flag() {
        let t0 = Instant::now();
        let info = build_update_info(
            "1.6.12".to_string(),
            Ok((Some(("1.6.13", None)), UpdateRoute::OfficialDirect)),
            1_700_000_000_000,
        );
        let serialized = serde_json::to_value(&info).unwrap();
        assert_eq!(serialized["available"], serde_json::json!(true));
        assert_eq!(serialized["error"], serde_json::json!(false));
        assert_eq!(serialized["checked_at_ms"], serde_json::json!(1_700_000_000_000u64));

        let mut inner = UpdaterInner::default();
        assert!(inner.should_auto_check_on_open(t0));

        inner.last_info = Some(info);
        inner.available_checked_at = Some(t0);
        // Fresh within 10 minutes: no forced re-check
        assert!(!inner.is_available_cache_stale(t0 + Duration::from_secs(9 * 60 + 59)));
        assert!(!inner.should_auto_check_on_open(t0 + Duration::from_secs(9 * 60 + 59)));

        // At or beyond 10 minutes: stale -> must re-verify
        assert!(inner.is_available_cache_stale(t0 + AVAILABLE_CACHE_TTL));
        assert!(inner.should_auto_check_on_open(t0 + AVAILABLE_CACHE_TTL));

        // While installing, never interrupt with auto-check
        inner.installing = true;
        assert!(!inner.should_auto_check_on_open(t0 + AVAILABLE_CACHE_TTL + Duration::from_secs(60)));
    }
}

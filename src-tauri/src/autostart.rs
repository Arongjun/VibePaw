// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 跨平台开机自启动（macOS LaunchAgent / Windows Run）安全封装。
//!
//! 设计原则：
//! - 默认关闭，绝不在首次安装或启动时擅自写入自启动项；
//! - 每次查询实时调用 `tauri-plugin-autostart` 的 `is_enabled()`（macOS 同步核验 `launchctl` 禁用状态），
//!   防止用户在系统「登录项」或 Windows「任务管理器 → 启动应用」手动关闭后 UI 出现假开关；
//! - 开启前严格校验可执行文件路径，拦截 macOS 挂载 `.dmg`（`/Volumes/`）、Gatekeeper `AppTranslocation`
//!   及 Windows 临时目录（`\Temp\`），避免写入失效路径；
//! - 识别 `--autostart` 冷启动标记并暴露给静默启动门控，杜绝开机弹窗与强抢前台焦点。

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::AutoLaunchManager;

/// 写入系统开机自启动项的静默冷启动参数。
pub const AUTOSTART_ARG: &str = "--autostart";
pub(crate) const AUTOSTART_ENTRY_NAME: &str = "VibePaw";

static SILENT_BOOT_SUPPRESS: AtomicBool = AtomicBool::new(false);

/// 构造 `tauri-plugin-autostart` 实例：
/// - macOS 使用 `LaunchAgent`（对未 Apple 公证安装包最稳，写入 `~/Library/LaunchAgents/VibePaw.plist`）；
/// - Windows 写入当前用户 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`（无需管理员权限）；
/// - 统一附加 `--autostart` 静默冷启动参数。
pub fn build_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    // The plugin defaults to LaunchAgent on macOS.
    tauri_plugin_autostart::Builder::new()
        .app_name(AUTOSTART_ENTRY_NAME)
        .arg(AUTOSTART_ARG)
        .build()
}

/// 检测命令行参数中是否包含 `--autostart` 启动标记。
pub fn is_autostart_launch(args: &[String]) -> bool {
    args.iter().any(|arg| arg == AUTOSTART_ARG)
}

/// 当前进程是否由系统开机自启动拉起（进程生命周期内缓存一次）。
pub fn launched_by_autostart() -> bool {
    static LAUNCHED: OnceLock<bool> = OnceLock::new();
    *LAUNCHED.get_or_init(|| {
        let args: Vec<String> = std::env::args().collect();
        is_autostart_launch(&args)
    })
}

/// 应用启动时初始化静默冷启动门控，返回当前进程是否为 `--autostart` 启动。
pub fn init_launch_mode() -> bool {
    let by_autostart = launched_by_autostart();
    SILENT_BOOT_SUPPRESS.store(by_autostart, Ordering::SeqCst);
    by_autostart
}

/// 是否仍处于开机静默启动的被动弹窗抑制期。
pub fn is_silent_boot_suppressed() -> bool {
    SILENT_BOOT_SUPPRESS.load(Ordering::SeqCst)
}

/// 用户主动点击托盘/菜单交互后，解除开机静默弹窗抑制。
pub fn release_silent_boot_suppression() {
    SILENT_BOOT_SUPPRESS.store(false, Ordering::SeqCst);
}

/// 阻止写入开机自启动的结构化原因码。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AutostartBlockReason {
    /// macOS 直接从挂载的 `.dmg` 卷（`/Volumes/...`）运行。
    DmgVolume,
    /// macOS Gatekeeper 临时随机隔离路径（`AppTranslocation`）。
    AppTranslocation,
    /// Windows（或跨平台）系统临时目录（`\Temp\` / `%TEMP%`）。
    TempDirectory,
    /// 无法获取有效可执行文件路径。
    InvalidPath,
}

impl AutostartBlockReason {
    pub const fn code(self) -> &'static str {
        match self {
            Self::DmgVolume => "dmg_volume",
            Self::AppTranslocation => "app_translocation",
            Self::TempDirectory => "temp_directory",
            Self::InvalidPath => "invalid_path",
        }
    }

    pub const fn message_zh(self) -> &'static str {
        match self {
            Self::DmgVolume => "请先将 VibePaw 拖入「应用程序」文件夹后再开启开机自启动",
            Self::AppTranslocation => {
                "当前正从临时安全隔离路径运行，请先将 VibePaw 拖入「应用程序」文件夹并重新打开后再开启开机自启动"
            }
            Self::TempDirectory => {
                "当前正从系统临时目录运行，请先将 VibePaw 安装或移动到固定目录后再开启开机自启动"
            }
            Self::InvalidPath => "无法识别当前应用安装路径，请重新安装 VibePaw 后再试",
        }
    }

    pub const fn message_en(self) -> &'static str {
        match self {
            Self::DmgVolume => {
                "Please drag VibePaw into the Applications folder before enabling Launch at Login"
            }
            Self::AppTranslocation => {
                "VibePaw is running from a temporary Gatekeeper translocation path. Move it to Applications and relaunch first"
            }
            Self::TempDirectory => {
                "VibePaw is running from a temporary directory. Please install or move it to a permanent folder first"
            }
            Self::InvalidPath => {
                "Unable to determine the current VibePaw executable path. Please reinstall and try again"
            }
        }
    }
}

/// 暴露给前端的开机自启动实时状态快照。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartState {
    pub supported: bool,
    pub enabled: bool,
    pub launched_by_autostart: bool,
    pub can_enable: bool,
    pub block_reason: Option<String>,
    pub block_message: Option<String>,
    pub block_message_en: Option<String>,
}

/// 切换开机自启动失败或被路径安全校验拦截时的结构化错误。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartError {
    pub code: String,
    pub message: String,
    pub message_en: String,
    pub state: AutostartState,
}

fn has_windows_drive_prefix(raw: &str) -> bool {
    let trimmed = raw
        .strip_prefix(r"\\?\")
        .or_else(|| raw.strip_prefix(r"\\.\"))
        .unwrap_or(raw);
    let bytes = trimmed.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn is_windows_temp_path(raw: &str) -> bool {
    let segments: Vec<&str> = raw
        .split(['/', '\\'])
        .filter(|seg| !seg.is_empty())
        .collect();
    // 仅检查目录段（忽略末尾可执行文件名），避免误伤名为 Temp 的文件
    let dir_segments = if segments.len() > 1 {
        &segments[..segments.len() - 1]
    } else {
        &segments[..]
    };
    dir_segments
        .iter()
        .any(|seg| seg.eq_ignore_ascii_case("temp") || seg.eq_ignore_ascii_case("tmp"))
}

/// 校验当前可执行文件路径是否适合写入开机自启动。
///
/// - macOS：拦截 `/Volumes/...`（未拖入应用程序直接从 DMG 运行）与 `AppTranslocation`（Gatekeeper 随机隔离路径）；
/// - Windows：拦截位于系统临时目录（如 `\Temp\` / `%TEMP%`）的路径，放行常规安装目录。
pub fn validate_autostart_exe_path(exe: &Path) -> Result<(), AutostartBlockReason> {
    let raw = exe.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AutostartBlockReason::InvalidPath);
    }

    // 1. macOS Gatekeeper AppTranslocation 临时只读路径
    if trimmed
        .split(['/', '\\'])
        .any(|seg| seg.eq_ignore_ascii_case("apptranslocation"))
    {
        return Err(AutostartBlockReason::AppTranslocation);
    }

    // 2. macOS 挂载 DMG 卷路径（不误伤 `/System/Volumes/Data/...`）
    let unix_lower = trimmed.replace('\\', "/").to_ascii_lowercase();
    if unix_lower == "/volumes"
        || unix_lower.starts_with("/volumes/")
        || unix_lower == "/private/volumes"
        || unix_lower.starts_with("/private/volumes/")
    {
        return Err(AutostartBlockReason::DmgVolume);
    }

    // 3. Windows 临时目录路径检测（在任何宿主平台下都可单测 Windows 路径样本）
    let looks_windows =
        trimmed.contains('\\') || has_windows_drive_prefix(trimmed) || cfg!(target_os = "windows");
    if looks_windows && is_windows_temp_path(trimmed) {
        return Err(AutostartBlockReason::TempDirectory);
    }

    #[cfg(target_os = "windows")]
    {
        let sys_temp = std::env::temp_dir();
        if !sys_temp.as_os_str().is_empty() {
            let norm_exe = trimmed
                .strip_prefix(r"\\?\")
                .unwrap_or(trimmed)
                .replace('/', "\\")
                .to_ascii_lowercase();
            let raw_temp = sys_temp.to_string_lossy();
            let norm_temp = raw_temp
                .strip_prefix(r"\\?\")
                .unwrap_or(raw_temp.as_ref())
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_ascii_lowercase();
            if !norm_temp.is_empty()
                && (norm_exe == norm_temp || norm_exe.starts_with(&format!("{norm_temp}\\")))
            {
                return Err(AutostartBlockReason::TempDirectory);
            }
        }
    }

    Ok(())
}

/// 校验当前运行进程的可执行文件路径（同时检查原始路径与 canonicalize 解析后的真实路径）。
pub fn validate_current_exe() -> Result<(), AutostartBlockReason> {
    let exe = std::env::current_exe().map_err(|_| AutostartBlockReason::InvalidPath)?;
    validate_autostart_exe_path(&exe)?;
    if let Ok(canon) = exe.canonicalize() {
        if canon != exe {
            validate_autostart_exe_path(&canon)?;
        }
    }
    Ok(())
}

/// 根据平台支持度、真实开关状态、冷启动标记与路径校验结果组装前端状态快照。
pub fn build_autostart_state(
    supported: bool,
    enabled: bool,
    launched_by_autostart: bool,
    validation: Result<(), AutostartBlockReason>,
) -> AutostartState {
    match validation {
        Ok(()) => AutostartState {
            supported,
            enabled: supported && enabled,
            launched_by_autostart,
            can_enable: supported,
            block_reason: None,
            block_message: None,
            block_message_en: None,
        },
        Err(reason) => AutostartState {
            supported,
            enabled: supported && enabled,
            launched_by_autostart,
            can_enable: false,
            block_reason: Some(reason.code().to_string()),
            block_message: Some(reason.message_zh().to_string()),
            block_message_en: Some(reason.message_en().to_string()),
        },
    }
}

pub const fn is_platform_supported() -> bool {
    cfg!(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    ))
}

/// 解析 macOS `launchctl print-disabled gui/<uid>` 输出，判断指定 LaunchAgent 标签是否被系统显式禁用。
#[cfg(any(target_os = "macos", test))]
pub(crate) fn parse_launchctl_disabled(output: &str, label: &str) -> bool {
    let quoted = format!("\"{label}\"");
    for line in output.lines() {
        let Some((lhs, rhs)) = line.split_once("=>") else {
            continue;
        };
        if lhs.trim() == quoted {
            let val = rhs.trim();
            return val.eq_ignore_ascii_case("disabled") || val.eq_ignore_ascii_case("true");
        }
    }
    false
}

#[cfg(target_os = "macos")]
extern "C" {
    fn getuid() -> u32;
}

#[cfg(target_os = "macos")]
fn is_launchctl_service_disabled(label: &str) -> bool {
    let uid = unsafe { getuid() };
    let domain = format!("gui/{uid}");
    let Ok(out) = std::process::Command::new("launchctl")
        .args(["print-disabled", &domain])
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_launchctl_disabled(&stdout, label)
}

#[cfg(target_os = "macos")]
fn clear_launchctl_service_disabled(label: &str) {
    if !is_launchctl_service_disabled(label) {
        return;
    }
    let uid = unsafe { getuid() };
    let service = format!("gui/{uid}/{label}");
    let _ = std::process::Command::new("launchctl")
        .args(["enable", &service])
        .status();
}

/// 根据 locale 字符串判断是否偏好英文文案。
pub fn is_english_locale_str(raw: &str) -> bool {
    let norm = raw.trim().to_ascii_lowercase();
    norm == "en" || norm.starts_with("en_") || norm.starts_with("en-")
}

/// 返回托盘「开机自启动」菜单项的中英文标签。
pub const fn tray_menu_label(is_en: bool) -> &'static str {
    if is_en {
        "Launch at Login"
    } else {
        "开机自启动"
    }
}

/// 按系统环境变量推断托盘初始语言标签（默认中文，英文环境回退英文）。
pub fn default_tray_label() -> &'static str {
    for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() && trimmed != "C" && trimmed != "POSIX" {
                return tray_menu_label(is_english_locale_str(trimmed));
            }
        }
    }
    tray_menu_label(false)
}

/// 实时从操作系统读取真实的开机自启动启用状态（绝不使用内存假缓存）。
pub fn read_real_enabled(app: &AppHandle) -> bool {
    if !is_platform_supported() {
        return false;
    }
    let Some(mgr) = app.try_state::<AutoLaunchManager>() else {
        return false;
    };
    let plugin_enabled = mgr.is_enabled().unwrap_or(false);
    if !plugin_enabled {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        if is_launchctl_service_disabled(&app.package_info().name) {
            return false;
        }
    }
    true
}

/// 实时查询完整状态快照并同步托盘勾选状态。
pub fn query_autostart_state(app: &AppHandle) -> AutostartState {
    let supported = is_platform_supported();
    let enabled = read_real_enabled(app);
    let validation = validate_current_exe();
    let state = build_autostart_state(supported, enabled, launched_by_autostart(), validation);
    crate::sync_tray_autostart(app, state.enabled);
    state
}

/// 执行系统级开机自启动切换，并完成实时回读、托盘同步与跨窗口事件广播。
pub fn set_autostart_enabled_inner(
    app: &AppHandle,
    enabled: bool,
) -> Result<AutostartState, AutostartError> {
    if !is_platform_supported() {
        let state = query_autostart_state(app);
        return Err(AutostartError {
            code: "unsupported".to_string(),
            message: "当前系统暂不支持开机自启动".to_string(),
            message_en: "Launch at Login is not supported on this platform".to_string(),
            state,
        });
    }

    if enabled {
        if let Err(reason) = validate_current_exe() {
            let state = query_autostart_state(app);
            let _ = app.emit("autostart-changed", &state);
            return Err(AutostartError {
                code: reason.code().to_string(),
                message: reason.message_zh().to_string(),
                message_en: reason.message_en().to_string(),
                state,
            });
        }
    }

    let Some(mgr) = app.try_state::<AutoLaunchManager>() else {
        let state = query_autostart_state(app);
        let _ = app.emit("autostart-changed", &state);
        return Err(AutostartError {
            code: "unavailable".to_string(),
            message: "开机自启动组件尚未就绪，请重启 VibePaw 后重试".to_string(),
            message_en: "Launch at Login manager is not ready. Please relaunch VibePaw".to_string(),
            state,
        });
    };

    if enabled {
        if let Err(err) = mgr.enable() {
            let state = query_autostart_state(app);
            let _ = app.emit("autostart-changed", &state);
            return Err(AutostartError {
                code: "enable_failed".to_string(),
                message: format!("开启开机自启动失败：{err}"),
                message_en: format!("Failed to enable Launch at Login: {err}"),
                state,
            });
        }
        #[cfg(target_os = "macos")]
        {
            clear_launchctl_service_disabled(&app.package_info().name);
        }
        let state = query_autostart_state(app);
        let _ = app.emit("autostart-changed", &state);
        if !state.enabled {
            return Err(AutostartError {
                code: "verify_failed".to_string(),
                message: "系统未启用开机自启动项，请在系统「登录项 / 启动应用」设置中允许 VibePaw"
                    .to_string(),
                message_en:
                    "Launch at Login was blocked by the OS. Please allow VibePaw in Login Items / Startup Apps"
                        .to_string(),
                state,
            });
        }
        Ok(state)
    } else {
        if let Err(err) = mgr.disable() {
            let state = query_autostart_state(app);
            let _ = app.emit("autostart-changed", &state);
            return Err(AutostartError {
                code: "disable_failed".to_string(),
                message: format!("关闭开机自启动失败：{err}"),
                message_en: format!("Failed to disable Launch at Login: {err}"),
                state,
            });
        }
        let state = query_autostart_state(app);
        let _ = app.emit("autostart-changed", &state);
        Ok(state)
    }
}

/// 系统托盘菜单点击「开机自启动」时调用：按实时系统状态取反切换并双向广播。
pub fn toggle_from_tray(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let current = read_real_enabled(&app);
        if let Err(err) = set_autostart_enabled_inner(&app, !current) {
            let _ = app.emit("autostart-error", &err);
        }
    });
}

#[tauri::command]
pub async fn get_autostart_state(app: AppHandle) -> Result<AutostartState, String> {
    tauri::async_runtime::spawn_blocking(move || query_autostart_state(&app))
        .await
        .map_err(|e| format!("读取开机自启动状态失败: {e}"))
}

pub(crate) fn is_allowed_autostart_caller(caller_label: &str) -> bool {
    matches!(caller_label, "main" | "pet-menu")
}

#[tauri::command]
pub async fn set_autostart_enabled(
    app: AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<AutostartState, AutostartError> {
    if !is_allowed_autostart_caller(window.label()) {
        let state = query_autostart_state(&app);
        return Err(AutostartError {
            code: "unauthorized_caller".to_string(),
            message: format!("未授权窗口禁止修改开机自启动：{}", window.label()),
            message_en: format!(
                "Unauthorized window cannot modify Launch at Login: {}",
                window.label()
            ),
            state,
        });
    }
    let fallback_app = app.clone();
    match tauri::async_runtime::spawn_blocking(move || set_autostart_enabled_inner(&app, enabled))
        .await
    {
        Ok(res) => res,
        Err(e) => {
            let state = query_autostart_state(&fallback_app);
            Err(AutostartError {
                code: "task_failed".to_string(),
                message: format!("切换开机自启动任务异常：{e}"),
                message_en: format!("Launch at Login task failed: {e}"),
                state,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn autostart_ipc_restricts_caller_window() {
        assert!(is_allowed_autostart_caller("main"));
        assert!(is_allowed_autostart_caller("pet-menu"));
        for bad in [
            "workshop",
            "daily-report",
            "quota-widget",
            "vibe-widget",
            "cursor-studio",
            "updater",
            "perm-guide",
            "",
        ] {
            assert!(
                !is_allowed_autostart_caller(bad),
                "expected autostart caller {bad:?} to be rejected"
            );
        }
    }

    #[test]
    fn blocks_macos_dmg_volumes_paths() {
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/Volumes/VibePaw/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Err(AutostartBlockReason::DmgVolume)
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/Volumes/VibePaw 1.6.7/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Err(AutostartBlockReason::DmgVolume)
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/private/Volumes/VibePaw/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Err(AutostartBlockReason::DmgVolume)
        );
    }

    #[test]
    fn blocks_macos_app_translocation_paths() {
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/private/var/folders/12/abcdef/T/AppTranslocation/9F8E7D6C-1234/d/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Err(AutostartBlockReason::AppTranslocation)
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/var/folders/xx/yy/T/apptranslocation/UUID/d/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Err(AutostartBlockReason::AppTranslocation)
        );
    }

    #[test]
    fn allows_standard_macos_application_paths() {
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/Applications/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Ok(())
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/Users/alice/Applications/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Ok(())
        );
        // APFS 数据卷真实挂载路径不应被误判为外置 DMG 卷
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                "/System/Volumes/Data/Applications/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            Ok(())
        );
    }

    #[test]
    fn validates_windows_regular_and_temp_paths() {
        assert_eq!(
            validate_autostart_exe_path(Path::new(r"C:\Program Files\VibePaw\VibePaw.exe")),
            Ok(())
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                r"C:\Users\Alice\AppData\Local\Programs\VibePaw\VibePaw.exe"
            )),
            Ok(())
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(r"D:\Apps\TempApps\VibePaw\VibePaw.exe")),
            Ok(())
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(
                r"C:\Users\Alice\AppData\Local\Temp\VibePaw\VibePaw.exe"
            )),
            Err(AutostartBlockReason::TempDirectory)
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new(r"C:\Windows\Temp\VibePaw.exe")),
            Err(AutostartBlockReason::TempDirectory)
        );
        assert_eq!(
            validate_autostart_exe_path(Path::new("C:/Users/Alice/AppData/Local/Temp/VibePaw.exe")),
            Err(AutostartBlockReason::TempDirectory)
        );
    }

    #[test]
    fn rejects_empty_exe_path() {
        assert_eq!(
            validate_autostart_exe_path(Path::new("")),
            Err(AutostartBlockReason::InvalidPath)
        );
    }

    #[test]
    fn detects_autostart_launch_flag() {
        assert!(is_autostart_launch(&[
            "/Applications/VibePaw.app/Contents/MacOS/VibePaw".into(),
            "--autostart".into()
        ]));
        assert!(!is_autostart_launch(&[
            "/Applications/VibePaw.app/Contents/MacOS/VibePaw".into()
        ]));
        assert!(!is_autostart_launch(&[
            "VibePaw.exe".into(),
            "--mcp".into(),
            "--autostart=false".into()
        ]));
    }

    #[test]
    fn serializes_autostart_state_in_expected_camel_case_shape() {
        let blocked =
            build_autostart_state(true, false, false, Err(AutostartBlockReason::DmgVolume));
        let json = serde_json::to_value(&blocked).unwrap();
        assert_eq!(json["supported"], serde_json::json!(true));
        assert_eq!(json["enabled"], serde_json::json!(false));
        assert_eq!(json["launchedByAutostart"], serde_json::json!(false));
        assert_eq!(json["canEnable"], serde_json::json!(false));
        assert_eq!(json["blockReason"], serde_json::json!("dmg_volume"));
        assert!(json["blockMessage"].as_str().unwrap().contains("应用程序"));
        assert!(json["blockMessageEn"]
            .as_str()
            .unwrap()
            .contains("Applications"));

        let ok = build_autostart_state(true, true, true, Ok(()));
        let ok_json = serde_json::to_value(&ok).unwrap();
        assert_eq!(ok_json["supported"], serde_json::json!(true));
        assert_eq!(ok_json["enabled"], serde_json::json!(true));
        assert_eq!(ok_json["launchedByAutostart"], serde_json::json!(true));
        assert_eq!(ok_json["canEnable"], serde_json::json!(true));
        assert!(ok_json["blockReason"].is_null());
    }

    #[test]
    fn parses_launchctl_disabled_output_across_macos_formats() {
        let sample = r#"
disabled services = {
	"VibePaw" => disabled
	"com.apple.Siri.agent" => enabled
	"LegacyApp" => true
	"ActiveLegacy" => false
}
"#;
        assert!(parse_launchctl_disabled(sample, "VibePaw"));
        assert!(parse_launchctl_disabled(sample, "LegacyApp"));
        assert!(!parse_launchctl_disabled(sample, "com.apple.Siri.agent"));
        assert!(!parse_launchctl_disabled(sample, "ActiveLegacy"));
        assert!(!parse_launchctl_disabled(sample, "OtherApp"));
    }

    #[test]
    fn resolves_tray_locale_labels() {
        assert!(is_english_locale_str("en_US.UTF-8"));
        assert!(is_english_locale_str("en-GB"));
        assert!(!is_english_locale_str("zh_CN.UTF-8"));
        assert!(!is_english_locale_str("C"));
        assert_eq!(tray_menu_label(false), "开机自启动");
        assert_eq!(tray_menu_label(true), "Launch at Login");
    }

    fn read_nsis_source(path: &Path) -> String {
        std::fs::read_to_string(path)
            .unwrap_or_else(|e| panic!("cannot read NSIS source {}: {e}", path.display()))
            .replace("\r\n", "\n")
    }

    #[test]
    fn nsis_source_normalizes_only_crlf() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.nsh");
        let raw = "; SPDX-License-Identifier: MIT\r\n  !macro fixture\n  \r\u{e9}";
        assert!(!raw.starts_with("; SPDX-License-Identifier: MIT\n"));
        std::fs::write(&path, raw).unwrap();
        let normalized = read_nsis_source(&path);
        assert_eq!(
            normalized,
            "; SPDX-License-Identifier: MIT\n  !macro fixture\n  \r\u{e9}"
        );
        assert!(!normalized.is_ascii());
    }

    #[test]
    fn nsis_pins_the_full_template_for_the_bundler_used_in_ci() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let config: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("tauri.conf.json")).unwrap())
                .unwrap();
        let nsis = &config["bundle"]["windows"]["nsis"];
        assert_eq!(nsis["installMode"], "perMachine");
        assert_eq!(nsis["template"], "windows/installer.nsi");
        assert_eq!(config["productName"], AUTOSTART_ENTRY_NAME);
        let lock: serde_json::Value =
            serde_json::from_str(include_str!("../../package-lock.json")).unwrap();
        assert_eq!(
            lock["packages"]["node_modules/@tauri-apps/cli"]["version"],
            "2.13.0"
        );

        let template = read_nsis_source(&dir.join(nsis["template"].as_str().unwrap()));
        assert!(template.starts_with("; SPDX-License-Identifier: MIT\n"));
        let expressions: Vec<_> = template
            .split("{{")
            .skip(1)
            .map(|tail| format!("{{{{{}}}}}", tail.split_once("}}").unwrap().0))
            .collect();
        // Fingerprint the exact upstream 2.11.0 Handlebars sequence, including block nesting.
        assert_eq!(expressions.len(), 96);
        assert_eq!(
            crc32fast::hash(expressions.join("\n").as_bytes()),
            0xe9229145
        );
        for hook in [
            "NSIS_HOOK_PREINSTALL",
            "NSIS_HOOK_POSTINSTALL",
            "NSIS_HOOK_PREUNINSTALL",
            "NSIS_HOOK_POSTUNINSTALL",
            "NSIS_HOOK_PREFINISHPAGE",
        ] {
            assert!(template.contains(&format!("!insertmacro {hook}")), "{hook}");
        }
    }

    #[test]
    fn nsis_uninstall_preserves_updates_and_never_writes_unverified_hkcu_or_profile() {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let conf_text = std::fs::read_to_string(manifest_dir.join("tauri.conf.json")).unwrap();
        let conf: serde_json::Value = serde_json::from_str(&conf_text).unwrap();
        let nsis = &conf["bundle"]["windows"]["nsis"];
        let hooks_rel = nsis["installerHooks"]
            .as_str()
            .expect("bundle.windows.nsis.installerHooks must be configured");
        let hooks = read_nsis_source(&manifest_dir.join(hooks_rel));
        assert!(
            hooks.is_ascii(),
            "nsis-hooks.nsh should stay pure ASCII for Windows NSIS"
        );
        assert!(hooks.contains("!macro NSIS_HOOK_POSTUNINSTALL"));
        assert!(hooks.contains("!macroend"));
        assert!(hooks.contains("${If} $UpdateMode <> 1"));
        assert!(hooks.contains(
            r#"DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}""#
        ));
        let (_, pre) = hooks.split_once("!macro NSIS_HOOK_PREUNINSTALL").unwrap();
        let (pre, _) = pre.split_once("!macroend").unwrap();
        let (unconditional, guarded_pre) = pre.split_once("${If} $UpdateMode <> 1").unwrap();
        assert!(!unconditional.contains("ExecWait"));
        assert!(guarded_pre.contains("--restore-cursors-for-uninstall"));
        assert!(
            guarded_pre.contains("!insertmacro VibePawCheckMediumInstallerToken\n    ${If} $0 = 0")
        );
        let (_, failed) = guarded_pre
            .rsplit_once("${If} $0 = 0")
            .unwrap()
            .1
            .split_once("${Else}")
            .unwrap();
        let (cancel, _) = failed.split_once("${If} $0 = 2").unwrap();
        assert!(cancel.contains("StrCpy $DeleteAppDataCheckboxState 0"));
        assert!(!cancel.contains("StrCpy $InteractiveProfileVerified 1"));
        assert!(failed.contains(
            "${IfNot} ${Silent}\n        ${AndIf} $PassiveMode <> 1\n          MessageBox"
        ));

        let template = read_nsis_source(&manifest_dir.join(nsis["template"].as_str().unwrap()));
        let uninstall_init = template
            .split_once("Function un.onInit")
            .unwrap()
            .1
            .split_once("FunctionEnd")
            .unwrap()
            .0;
        let uninstall = template
            .split_once("Section Uninstall\n")
            .unwrap()
            .1
            .split_once("SectionEnd")
            .unwrap()
            .0;
        assert!(uninstall_init.contains("!insertmacro SetContext"));
        assert!(
            uninstall
                .find("!insertmacro NSIS_HOOK_PREUNINSTALL")
                .unwrap()
                < uninstall.find("Delete \"$INSTDIR").unwrap()
        );
        for line in uninstall_init
            .lines()
            .chain(uninstall.lines())
            .chain(hooks.lines())
        {
            let line = line.trim();
            if !line.starts_with(';') {
                assert!(!line.contains("HKCU"), "{line}");
                assert!(!line.contains("SetShellVarContext current"), "{line}");
                assert!(
                    !line.contains("$APPDATA") && !line.contains("$LOCALAPPDATA"),
                    "{line}"
                );
            }
        }
    }
}

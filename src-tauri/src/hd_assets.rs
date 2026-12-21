// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 2D 小黑 100% 原始无损 PNG 高清扩展动作包按需后台同步与本机安全缓存管理：
//! - 主安装包内置核心坐姿、眨眼追视、65% 机械键盘敲击、拎绳拖拽与收成球，离线 100% 可用；
//! - 35 张 4K~7K 高阶动作原图（55.9 MB，零重编码/零有损压缩）由本模块在后台静默拉取并持久化至 `~/.vibepaw/assets/xiaohei/`；
//! - 5 层安全锁：
//!   1. 编译期硬编码整包 SHA-256 + 逐文件 SHA-256 与精确字节数校验；
//!   2. 严格白名单相对路径，拒绝任何 `..`、绝对路径、符号链接或非普通文件条目；
//!   3. 流式下载硬上限截断（防超大响应内存耗尽）与解压单文件定长 `take(expected + 1)`；
//!   4. `safe_fs` 句柄锚定 `O_NOFOLLOW` + `0600` 原子落盘，跨版本升级直接秒级复用；
//!   5. 严格窗口调用方鉴权（读取像素仅限 `main`，状态与清理仅限受信任设置窗口）。

use flate2::read::GzDecoder;
use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tar::{Archive, EntryType};
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::safe_fs;

pub const PACK_ID: &str = "xiaohei-hd-v1";
pub const PACK_ARCHIVE_SHA256: &str =
    "e07a090f6252ca5d5451ddf6223ab72dd9bd35ef6539376f578c622927c07216";
pub const PACK_ARCHIVE_BYTES: u64 = 57_878_091;
pub const PACK_UNPACKED_BYTES: u64 = 58_596_992;
const MARKER_FILE: &str = ".pack-v1.ok";

/// 编译期硬编码的 35 张原始 PNG 白名单：`(相对路径, SHA-256, 精确字节数)`
pub const ALLOWED_HD_FILES: &[(&str, &str, u64)] = &[
    ("anim/body_back.png", "fe14f6185cf1482f8ff67637b56d2b803accf844d0a9f0059a9c7454480d64e7", 380_084),
    ("anim/body_earflick.png", "47afe78787275307efe2bbcb959e3307b9290dd8efcd8390f5b3c6171abde10a", 907_791),
    ("anim/body_earflickL.png", "6018cdbf34ecf9529627ab60fedd63df41f44861ca85918559e7e6af09a7343b", 1_257_399),
    ("anim/body_hum.png", "ecab0ea53c93f4a5a56c13757416d9cc2dc72895fa83534295c2b833236004af", 599_669),
    ("anim/body_hxin.png", "726303316905012f3fa8656c33e815424caa7a14027b3b980b8fc3f375d19204", 914_880),
    ("anim/body_hxout.png", "623c5d2bfb9d6515083246d635ea2bca5ea5846b9b0c623bd43ef7d381544608", 1_821_504),
    ("anim/body_lookback.png", "dfdeb4f58cb5debd4fb122713e016396c18966b477c3f8a661860658e99f452e", 2_403_116),
    ("anim/body_meowc.png", "06dd021251f0834f96232033dd91cd138d5302157fc861a8be1f7c5aa1c50772", 379_147),
    ("anim/body_peek.png", "7c4051cecd265296465df533f1f27275bcc80deafecdd6bd710c2b54bb125787", 561_294),
    ("anim/body_smile.png", "638094e904516f842321081ccf629e646f4de22cbc2b5e1d8ad5e19aa69a8a5e", 626_514),
    ("anim/body_tea.png", "8bffdfab509514ebe838b83f0e3b1d463ecf7d612bae356771760d8df14c4ebb", 66_322),
    ("anim/body_tea_a.png", "a4e0dab2c6411bddca135a6193070edbcef468d61a1908eef021866bad6e4f9e", 1_278_838),
    ("anim/body_tea_b.png", "8426c986f6354c62150e898e2675eaa7626b6aa9cedb71a5cf05ae54bc2eb6d0", 2_486_344),
    ("anim/body_tea_c.png", "fe25300e2f695e5193aa59555c0d60fb30788a79fab50b04fed1aff470d5e56c", 4_527_036),
    ("anim/body_tilt.png", "778273e7258cd8a68050479e215c1fcdcc928be99d9dc9cae15002175fd65643", 6_038_220),
    ("anim/body_wind.png", "21bb92320280e4d0f57ba19c7975005138c06c77ddfd69c979db8a07d805e187", 213_095),
    ("anim/body_yawn.png", "914a5004e6d9add1ef8964a1d20f86decdd977a9de1cbb05bf76e34d47bda568", 3_465_989),
    ("anim/boot_swim.png", "841eabbba3a64989e874979f1692be5e8ffa8bae412a7deabd56a2fe8be79c37", 2_624_448),
    ("anim/bored.png", "320a4c3a71a39e51db33429495b60c56475a383f819d750686d24ab57d27cb95", 1_133_743),
    ("anim/bored2_close.png", "15c5910b126b8f9e6adc4ea393cdbb75e23a8dfd2537eea7b1b1f2889e377bdb", 3_834_219),
    ("anim/bored2_lie.png", "d1340d6e41608fe39bb16617cfdcfe3d348723de029364e94bbea9194a5a35ea", 813_978),
    ("anim/bored2_listen.png", "08a92471889bda73ac8d7db59e3cfef08f3e5e3952e11f603e66242c8de8faae", 2_503_049),
    ("anim/bored2_loop.png", "aa68e0399c84afde3f6f53bb278ad2e37aaedd1de5d2a7bbc69bd518ae99faab", 2_938_786),
    ("anim/bored2_stretch.png", "13df3ed69a0566822e45128c5f8a6173e1beb6c21bee5d7084b7700c8d6ae1a2", 2_218_519),
    ("anim/cat_bonk.png", "6c20fd3a81b88457c3d7bd32b6f6218cb06e2f5b3daaf462dab598f5c85c56a8", 673_269),
    ("anim/cat_tailpoke.png", "b8e0df5f41619d7aa76078dc343e1dde735e717313b5e14667aaf9cf4c183943", 1_044_681),
    ("anim/eat_end.png", "85c93010f04cbd608867ef5af53e74f5c52472fe430334a51d437ca9919db9b4", 1_099_693),
    ("anim/lift_S2.png", "6c409c2478a1d5b348e8432ab038dea217e2273723b1f2d534a955b9a5313df3", 1_429_147),
    ("anim/pethand.png", "58a4ff7bdc9f1490274226118665da7a9a171c161c572c19671b751266028978", 554_325),
    ("anim/pethand_squish.png", "5425d10267ce1e60745a172b3801ae037ce7e9cf9e58ebb5cdebf0c37d0ab779", 408_235),
    ("anim/run.png", "7dd37c645de0fb00541e972cea9a964177a9c3380bbcec8fd87fc5e8d5ed6120", 1_435_955),
    ("anim/s20.png", "a76b0dc9e93b5fd10538eb1bb3fd61dcea2523ced51cb534e4a48b2ecf601842", 663_583),
    ("anim/sleepchain.png", "3536cdea7cc7d5978b63dd7d623badaeb4129cf8b25a80a1c4af222297d54655", 5_479_499),
    ("anim/surprise_body.png", "ea3a58765c0f9a630189886a2e6cfbdc2aaa9608da9f5187e164b70473539625", 1_171_111),
    ("anim/walk.png", "7790013b4f9c91d0329ba4218df45c4ca8ec8f221b2eb900b0ca74abd3391dff", 643_510),
];

/// 官方 HTTPS 下载多线路（首选 Cloudflare 边缘缓存专线，自动回退镜像与 GitHub 官方源站）
const DOWNLOAD_ROUTES: &[(&str, &str)] = &[
    (
        "官方专线",
        "https://dl.vibepaw.app/releases/v2.0.0/VibePaw_xiaohei_hd_v1.tar.gz",
    ),
    (
        "镜像加速",
        "https://gh-proxy.com/https://github.com/Arongjun/VibePaw/releases/download/v2.0.0/VibePaw_xiaohei_hd_v1.tar.gz",
    ),
    (
        "镜像加速",
        "https://ghfast.top/https://github.com/Arongjun/VibePaw/releases/download/v2.0.0/VibePaw_xiaohei_hd_v1.tar.gz",
    ),
    (
        "GitHub 直连",
        "https://github.com/Arongjun/VibePaw/releases/download/v2.0.0/VibePaw_xiaohei_hd_v1.tar.gz",
    ),
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HdAssetsStatus {
    pub pack_id: String,
    /// `"idle"` | `"downloading"` | `"verifying"` | `"ready"` | `"error"`
    pub state: String,
    pub percent: u8,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub unpacked_bytes: u64,
    pub cached_bytes: u64,
    pub file_count: usize,
    pub route_label: Option<String>,
    pub error: Option<String>,
}

pub struct HdAssetsState {
    inner: Mutex<HdAssetsStatus>,
    downloading: AtomicBool,
}

impl HdAssetsState {
    pub fn new() -> Self {
        let (ready, cached_bytes) = default_cache_dir()
            .map(|dir| verify_cached_pack_fast(&dir, PACK_ARCHIVE_SHA256, ALLOWED_HD_FILES))
            .unwrap_or((false, 0));
        let status = HdAssetsStatus {
            pack_id: PACK_ID.to_string(),
            state: if ready { "ready" } else { "idle" }.to_string(),
            percent: if ready { 100 } else { 0 },
            downloaded_bytes: if ready { PACK_ARCHIVE_BYTES } else { 0 },
            total_bytes: PACK_ARCHIVE_BYTES,
            unpacked_bytes: PACK_UNPACKED_BYTES,
            cached_bytes,
            file_count: ALLOWED_HD_FILES.len(),
            route_label: None,
            error: None,
        };
        Self {
            inner: Mutex::new(status),
            downloading: AtomicBool::new(false),
        }
    }

    pub fn snapshot(&self) -> HdAssetsStatus {
        self.inner
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|e| e.into_inner().clone())
    }

    fn update_and_emit(&self, app: &AppHandle, f: impl FnOnce(&mut HdAssetsStatus)) -> HdAssetsStatus {
        let snap = {
            let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            f(&mut g);
            g.clone()
        };
        for target in ["main", "settings-center", "pet-menu"] {
            let _ = app.emit_to(target, "hd-assets-status", &snap);
        }
        snap
    }
}

fn default_cache_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)?;
    Some(home.join(".vibepaw").join("assets").join("xiaohei"))
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn authorize_status_caller(label: &str, cmd: &str) -> Result<(), String> {
    if matches!(label, "main" | "settings-center" | "pet-menu") {
        Ok(())
    } else {
        Err(format!("unauthorized {cmd} caller: {label}"))
    }
}

pub fn authorize_clear_caller(label: &str, cmd: &str) -> Result<(), String> {
    if matches!(label, "main" | "settings-center") {
        Ok(())
    } else {
        Err(format!("unauthorized {cmd} caller: {label}"))
    }
}

pub fn authorize_read_caller(label: &str, cmd: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err(format!("unauthorized {cmd} caller: {label}"))
    }
}

pub fn lookup_allowed_file(
    rel_path: &str,
    allowlist: &[(&'static str, &'static str, u64)],
) -> Option<(&'static str, &'static str, u64)> {
    allowlist
        .iter()
        .copied()
        .find(|(allowed_rel, _, _)| *allowed_rel == rel_path)
}

/// 快速启动核验：检查 `.pack-v1.ok` 指纹标记，并确认全部 35 张图片均为非符号链接普通文件且字节长度精确吻合。
pub fn verify_cached_pack_fast(
    root: &Path,
    expected_archive_sha: &str,
    allowlist: &[(&str, &str, u64)],
) -> (bool, u64) {
    let marker_ok = safe_fs::read_to_string_no_symlink(&root.join(MARKER_FILE), 256)
        .ok()
        .flatten()
        .is_some_and(|s| s.trim() == expected_archive_sha);

    let mut all_present = marker_ok;
    let mut cached_bytes = 0u64;
    for (rel, _sha, expected_size) in allowlist {
        let p = root.join(rel);
        match fs::symlink_metadata(&p) {
            Ok(meta) if meta.file_type().is_file() && !meta.file_type().is_symlink() => {
                let len = meta.len();
                cached_bytes = cached_bytes.saturating_add(len);
                if len != *expected_size {
                    all_present = false;
                }
            }
            _ => {
                all_present = false;
            }
        }
    }
    (all_present, cached_bytes)
}

/// 密码学验签 + 白名单防穿越原子解包：
/// 1. 先验整包 `.tar.gz` 的 SHA-256 指纹；
/// 2. 拒绝任何非普通文件条目（符号链接 / 硬链接 / 目录 / 设备节点）；
/// 3. 仅接受 `allowlist` 内的精确相对路径，拒绝重复或未知条目；
/// 4. 单文件读取严格限制 `expected_size + 1` 上限并校验单文件 SHA-256；
/// 5. 全部通过后以 `safe_fs::write_atomic_0600` 原子写入 `.pack-v1.ok` 标记。
pub fn unpack_verified_tar_gz_with_allowlist(
    archive_bytes: &[u8],
    expected_archive_sha: &str,
    allowlist: &[(&'static str, &'static str, u64)],
    dest_root: &Path,
) -> Result<u64, String> {
    let actual_archive_sha = hex_sha256(archive_bytes);
    if !actual_archive_sha.eq_ignore_ascii_case(expected_archive_sha) {
        return Err("高清原画扩展包 SHA-256 完整性校验失败，已拒绝写入".to_string());
    }

    safe_fs::ensure_secure_dir(dest_root)
        .map_err(|e| format!("无法准备高清原画缓存目录: {e}"))?;
    safe_fs::ensure_secure_dir(&dest_root.join("anim"))
        .map_err(|e| format!("无法准备高清原画子目录: {e}"))?;

    // 先移除旧完成标记，保证中途异常退出不会留下伪造就绪态
    let marker_path = dest_root.join(MARKER_FILE);
    let _ = safe_fs::remove_file_no_symlink(&marker_path);

    let decoder = GzDecoder::new(archive_bytes);
    let mut archive = Archive::new(decoder);
    let entries = archive
        .entries()
        .map_err(|e| format!("解析高清原画压缩包失败: {e}"))?;

    let mut seen: HashSet<&'static str> = HashSet::with_capacity(allowlist.len());
    let mut unpacked_total = 0u64;

    for item in entries {
        let entry = item.map_err(|e| format!("读取原画条目失败: {e}"))?;
        if entry.header().entry_type() != EntryType::Regular {
            return Err("安全拦截：资源包中含非普通文件条目".to_string());
        }
        let raw_path = entry
            .path()
            .map_err(|e| format!("无效的资源条目路径: {e}"))?;
        let rel_str = raw_path
            .to_str()
            .ok_or_else(|| "资源条目路径包含非 UTF-8 字符".to_string())?;
        if rel_str.starts_with('/')
            || rel_str.contains('\\')
            || rel_str.contains("..")
            || rel_str.contains('\0')
        {
            return Err(format!("安全拦截：非法资源路径 {rel_str}"));
        }

        let Some((canonical_rel, expected_file_sha, expected_size)) =
            lookup_allowed_file(rel_str, allowlist)
        else {
            return Err(format!("安全拦截：拒绝非白名单资源文件 {rel_str}"));
        };
        if !seen.insert(canonical_rel) {
            return Err(format!("安全拦截：重复的资源条目 {canonical_rel}"));
        }

        let cap = expected_size.saturating_add(1);
        let mut buf = Vec::with_capacity(expected_size as usize);
        entry
            .take(cap)
            .read_to_end(&mut buf)
            .map_err(|e| format!("解压资源 {canonical_rel} 失败: {e}"))?;
        if buf.len() as u64 != expected_size {
            return Err(format!(
                "资源 {canonical_rel} 字节长度不匹配（预期 {expected_size}，实际 {}）",
                buf.len()
            ));
        }
        let file_sha = hex_sha256(&buf);
        if !file_sha.eq_ignore_ascii_case(expected_file_sha) {
            return Err(format!("资源 {canonical_rel} SHA-256 指纹不匹配"));
        }

        let target_path = dest_root.join(canonical_rel);
        safe_fs::write_atomic_0600(&target_path, &buf)
            .map_err(|e| format!("写入缓存文件 {canonical_rel} 失败: {e}"))?;
        unpacked_total = unpacked_total.saturating_add(expected_size);
    }

    if seen.len() != allowlist.len() {
        return Err(format!(
            "资源包条目不完整（预期 {} 个文件，实际 {} 个）",
            allowlist.len(),
            seen.len()
        ));
    }

    safe_fs::write_atomic_0600(&marker_path, format!("{expected_archive_sha}\n").as_bytes())
        .map_err(|e| format!("写入校验完成标记失败: {e}"))?;

    Ok(unpacked_total)
}

pub fn clear_cached_pack_in_dir(
    root: &Path,
    allowlist: &[(&str, &str, u64)],
) -> Result<(), String> {
    let _ = safe_fs::remove_file_no_symlink(&root.join(MARKER_FILE));
    for (rel, _, _) in allowlist {
        let p = root.join(rel);
        safe_fs::remove_file_no_symlink(&p)
            .map_err(|e| format!("清理缓存文件 {rel} 失败: {e}"))?;
    }
    Ok(())
}

async fn download_from_route(
    client: &reqwest::Client,
    app: &AppHandle,
    state: &Arc<HdAssetsState>,
    route_label: &str,
    url: &str,
) -> Result<Vec<u8>, String> {
    let resp = client
        .get(url)
        .header("User-Agent", concat!("VibePaw/", env!("CARGO_PKG_VERSION")))
        .send()
        .await
        .map_err(|e| format!("{route_label} 连接失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("{route_label} 返回 HTTP {}", resp.status()));
    }
    if let Some(cl) = resp.content_length() {
        if cl != PACK_ARCHIVE_BYTES {
            return Err(format!(
                "{route_label} 文件大小异常（预期 {PACK_ARCHIVE_BYTES}，返回 {cl}）"
            ));
        }
    }

    let mut buf = Vec::with_capacity(PACK_ARCHIVE_BYTES as usize);
    let mut stream = resp.bytes_stream();
    let mut last_emit = Instant::now()
        .checked_sub(Duration::from_millis(200))
        .unwrap_or_else(Instant::now);

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("{route_label} 传输中断: {e}"))?;
        if (buf.len() + chunk.len()) as u64 > PACK_ARCHIVE_BYTES + 1024 {
            return Err(format!("{route_label} 响应体积超出安全上限"));
        }
        buf.extend_from_slice(&chunk);
        let downloaded = buf.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) || downloaded == PACK_ARCHIVE_BYTES {
            last_emit = Instant::now();
            let pct = ((downloaded.saturating_mul(96)) / PACK_ARCHIVE_BYTES).min(96) as u8;
            state.update_and_emit(app, |st| {
                st.state = "downloading".to_string();
                st.downloaded_bytes = downloaded;
                st.percent = pct;
                st.route_label = Some(route_label.to_string());
                st.error = None;
            });
        }
    }

    if buf.len() as u64 != PACK_ARCHIVE_BYTES {
        return Err(format!(
            "{route_label} 下载未完整（已收 {} / {PACK_ARCHIVE_BYTES} 字节）",
            buf.len()
        ));
    }
    Ok(buf)
}

async fn run_background_download(app: AppHandle, state: Arc<HdAssetsState>) {
    let Some(cache_dir) = default_cache_dir() else {
        state.downloading.store(false, Ordering::Release);
        state.update_and_emit(&app, |st| {
            st.state = "error".to_string();
            st.error = Some("无法定位用户缓存目录".to_string());
        });
        return;
    };

    // 下载前再次快速核验磁盘，若已完整直接标记就绪
    let (already_ready, cached_bytes) =
        verify_cached_pack_fast(&cache_dir, PACK_ARCHIVE_SHA256, ALLOWED_HD_FILES);
    if already_ready {
        state.downloading.store(false, Ordering::Release);
        state.update_and_emit(&app, |st| {
            st.state = "ready".to_string();
            st.percent = 100;
            st.downloaded_bytes = PACK_ARCHIVE_BYTES;
            st.cached_bytes = cached_bytes;
            st.error = None;
        });
        return;
    }

    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .read_timeout(Duration::from_secs(25))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            state.downloading.store(false, Ordering::Release);
            state.update_and_emit(&app, |st| {
                st.state = "error".to_string();
                st.error = Some(format!("初始化网络客户端失败: {e}"));
            });
            return;
        }
    };

    let mut archive_bytes: Option<(String, Vec<u8>)> = None;
    let mut last_err = String::new();
    for (route_label, url) in DOWNLOAD_ROUTES {
        match download_from_route(&client, &app, &state, route_label, url).await {
            Ok(bytes) => {
                archive_bytes = Some(((*route_label).to_string(), bytes));
                break;
            }
            Err(err) => {
                eprintln!("[hd-assets] {err}");
                last_err = err;
            }
        }
    }

    let Some((used_route, bytes)) = archive_bytes else {
        state.downloading.store(false, Ordering::Release);
        state.update_and_emit(&app, |st| {
            st.state = "error".to_string();
            st.percent = 0;
            st.downloaded_bytes = 0;
            st.error = Some(if last_err.is_empty() {
                "高清原画包下载未完成，请检查网络后重试".to_string()
            } else {
                last_err
            });
        });
        return;
    };

    state.update_and_emit(&app, |st| {
        st.state = "verifying".to_string();
        st.percent = 98;
        st.route_label = Some(used_route.clone());
        st.error = None;
    });

    let unpack_dir = cache_dir.clone();
    let unpack_res = tauri::async_runtime::spawn_blocking(move || {
        unpack_verified_tar_gz_with_allowlist(
            &bytes,
            PACK_ARCHIVE_SHA256,
            ALLOWED_HD_FILES,
            &unpack_dir,
        )
    })
    .await;

    state.downloading.store(false, Ordering::Release);
    match unpack_res {
        Ok(Ok(unpacked)) => {
            state.update_and_emit(&app, |st| {
                st.state = "ready".to_string();
                st.percent = 100;
                st.downloaded_bytes = PACK_ARCHIVE_BYTES;
                st.cached_bytes = unpacked;
                st.route_label = Some(used_route);
                st.error = None;
            });
        }
        Ok(Err(err)) => {
            eprintln!("[hd-assets] unpack failed: {err}");
            state.update_and_emit(&app, |st| {
                st.state = "error".to_string();
                st.percent = 0;
                st.error = Some(err);
            });
        }
        Err(join_err) => {
            state.update_and_emit(&app, |st| {
                st.state = "error".to_string();
                st.percent = 0;
                st.error = Some(format!("解压任务异常终止: {join_err}"));
            });
        }
    }
}

#[tauri::command]
pub fn get_hd_assets_status(
    window: WebviewWindow,
    state: State<'_, Arc<HdAssetsState>>,
) -> Result<HdAssetsStatus, String> {
    authorize_status_caller(window.label(), "get_hd_assets_status")?;
    if !state.downloading.load(Ordering::Acquire) {
        if let Some(dir) = default_cache_dir() {
            let (ready, cached_bytes) =
                verify_cached_pack_fast(&dir, PACK_ARCHIVE_SHA256, ALLOWED_HD_FILES);
            let mut g = state.inner.lock().unwrap_or_else(|e| e.into_inner());
            g.cached_bytes = cached_bytes;
            if ready && g.state != "ready" {
                g.state = "ready".to_string();
                g.percent = 100;
                g.downloaded_bytes = PACK_ARCHIVE_BYTES;
                g.error = None;
            } else if !ready && g.state == "ready" {
                g.state = "idle".to_string();
                g.percent = 0;
                g.downloaded_bytes = 0;
            }
            return Ok(g.clone());
        }
    }
    Ok(state.snapshot())
}

#[tauri::command]
pub fn ensure_hd_assets(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<HdAssetsState>>,
) -> Result<HdAssetsStatus, String> {
    authorize_status_caller(window.label(), "ensure_hd_assets")?;
    if !state.downloading.load(Ordering::Acquire) {
        if let Some(dir) = default_cache_dir() {
            let (ready, cached_bytes) =
                verify_cached_pack_fast(&dir, PACK_ARCHIVE_SHA256, ALLOWED_HD_FILES);
            if ready {
                return Ok(state.update_and_emit(&app, |st| {
                    st.state = "ready".to_string();
                    st.percent = 100;
                    st.downloaded_bytes = PACK_ARCHIVE_BYTES;
                    st.cached_bytes = cached_bytes;
                    st.error = None;
                }));
            }
        }
    }

    if state
        .downloading
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(state.snapshot());
    }

    let snap = state.update_and_emit(&app, |st| {
        st.state = "downloading".to_string();
        st.percent = 1;
        st.downloaded_bytes = 0;
        st.route_label = Some("官方专线".to_string());
        st.error = None;
    });

    let arc_state = Arc::clone(state.inner());
    tauri::async_runtime::spawn(async move {
        run_background_download(app, arc_state).await;
    });
    Ok(snap)
}

#[tauri::command]
pub fn clear_hd_assets_cache(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<HdAssetsState>>,
) -> Result<HdAssetsStatus, String> {
    authorize_clear_caller(window.label(), "clear_hd_assets_cache")?;
    if state.downloading.load(Ordering::Acquire) {
        return Err("高清原画扩展包正在同步中，请稍候再清理".to_string());
    }
    if let Some(dir) = default_cache_dir() {
        clear_cached_pack_in_dir(&dir, ALLOWED_HD_FILES)?;
    }
    Ok(state.update_and_emit(&app, |st| {
        st.state = "idle".to_string();
        st.percent = 0;
        st.downloaded_bytes = 0;
        st.cached_bytes = 0;
        st.route_label = None;
        st.error = None;
    }))
}

#[tauri::command]
pub async fn read_hd_pet_asset(
    window: WebviewWindow,
    rel_path: String,
) -> Result<tauri::ipc::Response, String> {
    authorize_read_caller(window.label(), "read_hd_pet_asset")?;
    let Some((canonical_rel, _sha, expected_size)) =
        lookup_allowed_file(rel_path.trim(), ALLOWED_HD_FILES)
    else {
        return Err(format!("disallowed hd pet asset: {rel_path}"));
    };
    let dir = default_cache_dir().ok_or_else(|| "无法定位高清原画缓存目录".to_string())?;
    let target = dir.join(canonical_rel);
    let max_bytes = (expected_size as usize).saturating_add(64);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        safe_fs::read_file_no_symlink(&target, max_bytes)
    })
    .await
    .map_err(|e| format!("读取原画任务异常: {e}"))?
    .map_err(|e| format!("读取原画缓存失败: {e}"))?
    .ok_or_else(|| "原画尚未缓存到本地".to_string())?;

    if bytes.len() as u64 != expected_size {
        return Err("本地原画缓存字节长度不一致".to_string());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use tar::{Builder, Header};

    fn build_test_tgz(items: &[(&str, &[u8], EntryType)]) -> Vec<u8> {
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        {
            let mut tar = Builder::new(&mut gz);
            for (path, data, entry_type) in items {
                let mut header = Header::new_gnu();
                header.set_entry_type(*entry_type);
                header.set_size(if *entry_type == EntryType::Regular {
                    data.len() as u64
                } else {
                    0
                });
                header.set_mode(0o644);
                header.set_mtime(0);
                header.set_cksum();
                tar.append_data(&mut header, *path, if *entry_type == EntryType::Regular { *data } else { &[][..] })
                    .unwrap();
            }
            tar.finish().unwrap();
        }
        gz.finish().unwrap()
    }

    #[test]
    fn caller_authorization_restricts_hd_asset_commands_by_window() {
        assert!(authorize_status_caller("main", "get_hd_assets_status").is_ok());
        assert!(authorize_status_caller("settings-center", "ensure_hd_assets").is_ok());
        assert!(authorize_status_caller("pet-menu", "get_hd_assets_status").is_ok());
        for denied in ["companion-overlay", "snow-overlay", "vibe-widget", "updater", ""] {
            assert!(authorize_status_caller(denied, "ensure_hd_assets").is_err());
            assert!(authorize_clear_caller(denied, "clear_hd_assets_cache").is_err());
            assert!(authorize_read_caller(denied, "read_hd_pet_asset").is_err());
        }
        assert!(authorize_clear_caller("pet-menu", "clear_hd_assets_cache").is_err());
        assert!(authorize_read_caller("settings-center", "read_hd_pet_asset").is_err());
        assert!(authorize_read_caller("main", "read_hd_pet_asset").is_ok());
    }

    #[test]
    fn verified_unpack_checks_archive_and_file_sha256_and_supports_clean_cache_lifecycle() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join(".vibepaw").join("assets").join("xiaohei");

        const SAMPLE_A: &[u8] = b"\x89PNG\r\n\x1a\nfake_tilt_sprite";
        const SAMPLE_B: &[u8] = b"\x89PNG\r\n\x1a\nfake_swim_sprite_2";
        let sha_a: &'static str = Box::leak(hex_sha256(SAMPLE_A).into_boxed_str());
        let sha_b: &'static str = Box::leak(hex_sha256(SAMPLE_B).into_boxed_str());
        let allowlist: &[(&'static str, &'static str, u64)] = &[
            ("anim/body_tilt.png", sha_a, SAMPLE_A.len() as u64),
            ("anim/boot_swim.png", sha_b, SAMPLE_B.len() as u64),
        ];

        let tgz = build_test_tgz(&[
            ("anim/body_tilt.png", SAMPLE_A, EntryType::Regular),
            ("anim/boot_swim.png", SAMPLE_B, EntryType::Regular),
        ]);
        let archive_sha = hex_sha256(&tgz);

        // 1. Tampered archive SHA-256 must fail closed before writing
        assert!(unpack_verified_tar_gz_with_allowlist(
            &tgz,
            "0000000000000000000000000000000000000000000000000000000000000000",
            allowlist,
            &root,
        )
        .is_err());
        assert!(!root.join("anim/body_tilt.png").exists());

        // 2. Valid archive unpacks atomically and passes fast verification
        let unpacked =
            unpack_verified_tar_gz_with_allowlist(&tgz, &archive_sha, allowlist, &root).unwrap();
        assert_eq!(unpacked, (SAMPLE_A.len() + SAMPLE_B.len()) as u64);
        let (ready, cached) = verify_cached_pack_fast(&root, &archive_sha, allowlist);
        assert!(ready);
        assert_eq!(cached, unpacked);

        // 3. Clearing cache removes files & marker cleanly
        clear_cached_pack_in_dir(&root, allowlist).unwrap();
        let (ready_after_clear, cached_after_clear) =
            verify_cached_pack_fast(&root, &archive_sha, allowlist);
        assert!(!ready_after_clear);
        assert_eq!(cached_after_clear, 0);
    }

    #[test]
    fn verified_unpack_rejects_unallowlisted_files_symlinks_and_incomplete_archives() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join(".vibepaw").join("assets").join("xiaohei");
        const DATA: &[u8] = b"\x89PNG\r\n\x1a\nok";
        let sha: &'static str = Box::leak(hex_sha256(DATA).into_boxed_str());
        let allowlist: &[(&'static str, &'static str, u64)] = &[
            ("anim/body_tilt.png", sha, DATA.len() as u64),
            ("anim/boot_swim.png", sha, DATA.len() as u64),
        ];

        // Non-allowlisted file
        let bad_file_tgz = build_test_tgz(&[
            ("anim/evil.js", DATA, EntryType::Regular),
        ]);
        let bad_sha = hex_sha256(&bad_file_tgz);
        assert!(
            unpack_verified_tar_gz_with_allowlist(&bad_file_tgz, &bad_sha, allowlist, &root)
                .is_err()
        );

        // Non-regular entry (symlink)
        let sym_tgz = build_test_tgz(&[
            ("anim/body_tilt.png", b"", EntryType::Symlink),
        ]);
        let sym_sha = hex_sha256(&sym_tgz);
        assert!(
            unpack_verified_tar_gz_with_allowlist(&sym_tgz, &sym_sha, allowlist, &root).is_err()
        );

        // Incomplete archive (only 1 of 2 required files)
        let partial_tgz = build_test_tgz(&[
            ("anim/body_tilt.png", DATA, EntryType::Regular),
        ]);
        let partial_sha = hex_sha256(&partial_tgz);
        assert!(
            unpack_verified_tar_gz_with_allowlist(&partial_tgz, &partial_sha, allowlist, &root)
                .is_err()
        );
    }
}

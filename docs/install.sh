#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
#
# VibePaw macOS 零依赖一键直装脚本 / Zero-dependency macOS installer
# - 自动识别 Apple Silicon (含 Rosetta 终端识别) 与 Intel Mac
# - 优先拉取 dl.vibepaw.app 最新清单，严格白名单校验，失败平滑回退内置直链
# - 自动挂载 DMG、覆盖安装到 /Applications、执行 xattr -cr 彻底清除隔离属性并启动
#
# Usage:
#   curl -fsSL https://vibepaw.app/install.sh | sh
#   curl -fsSL https://vibepaw.app/install.sh | sh -s -- --dry-run

set -eu

FALLBACK_VERSION="1.6.14"
MANIFEST_URL="https://dl.vibepaw.app/latest/downloads.json"
APP_NAME="VibePaw.app"
INSTALL_DIR="/Applications"
TARGET_APP="${INSTALL_DIR}/${APP_NAME}"
DRY_RUN=0

usage() {
  cat <<'EOF'
VibePaw macOS Installer

Usage:
  curl -fsSL https://vibepaw.app/install.sh | sh
  sh install.sh [--dry-run] [-h|--help]

Options:
  --dry-run   Detect architecture, resolve download URL, and print planned steps without downloading or modifying /Applications.
  -h, --help  Show this help message.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Error: Unknown option: %s\n' "$1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

# 1. Verify macOS
OS_NAME="$(uname -s 2>/dev/null || printf 'unknown')"
if [ "$OS_NAME" != "Darwin" ]; then
  printf 'Error: VibePaw install.sh is for macOS only (detected: %s).\n' "$OS_NAME" >&2
  printf 'Windows users please visit: https://vibepaw.app/#downloads\n' >&2
  exit 1
fi

# 2. Detect CPU architecture (including Rosetta 2 terminals on Apple Silicon)
RAW_ARCH="$(uname -m 2>/dev/null || printf 'unknown')"
ROSETTA="0"
if [ "$RAW_ARCH" = "x86_64" ]; then
  if command -v sysctl >/dev/null 2>&1; then
    ROSETTA="$(sysctl -n sysctl.proc_translated 2>/dev/null || printf '0')"
  elif [ -x /usr/sbin/sysctl ]; then
    ROSETTA="$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null || printf '0')"
  fi
fi

case "$RAW_ARCH" in
  arm64|aarch64)
    ARCH="arm64"
    PLATFORM_KEY="mac_arm64"
    FALLBACK_SUFFIX="aarch64"
    ARCH_LABEL="Apple Silicon (arm64)"
    ;;
  x86_64)
    if [ "$ROSETTA" = "1" ]; then
      ARCH="arm64"
      PLATFORM_KEY="mac_arm64"
      FALLBACK_SUFFIX="aarch64"
      ARCH_LABEL="Apple Silicon (arm64 via Rosetta)"
    else
      ARCH="x86_64"
      PLATFORM_KEY="mac_intel"
      FALLBACK_SUFFIX="x64"
      ARCH_LABEL="Intel (x86_64)"
    fi
    ;;
  *)
    printf 'Error: Unsupported macOS architecture: %s\n' "$RAW_ARCH" >&2
    exit 1
    ;;
esac

FALLBACK_URL="https://dl.vibepaw.app/releases/v${FALLBACK_VERSION}/VibePaw_${FALLBACK_VERSION}_${FALLBACK_SUFFIX}.dmg"

# 3. Strict HTTPS allowlist: only dl.vibepaw.app or github.com/Arongjun/VibePaw
is_allowed_url() {
  _url="$1"
  [ -n "$_url" ] || return 1
  case "$_url" in
    *[[:space:]]*|*'\'*|*'..'*|*'%2e'*|*'%2E'*|*'%2f'*|*'%2F'*|*'@'*|*'"'*|*"'"*|*'`'*|*'$'*|*';'*|*'|'*|*'&'*)
      return 1
      ;;
  esac
  case "$_url" in
    https://dl.vibepaw.app/?*)
      _rest="${_url#https://dl.vibepaw.app/}"
      [ -n "$_rest" ] || return 1
      return 0
      ;;
    https://github.com/Arongjun/VibePaw/?*)
      _rest="${_url#https://github.com/Arongjun/VibePaw/}"
      [ -n "$_rest" ] || return 1
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_valid_version() {
  _ver="$1"
  [ -n "$_ver" ] || return 1
  printf '%s\n' "$_ver" | awk '/^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/ { ok=1 } END { exit(ok ? 0 : 1) }'
}

extract_json_string() {
  _json="$1"
  _sec="$2"
  _key="$3"
  printf '%s\n' "$_json" | awk -v sec="$_sec" -v key="$_key" '
    {
      s = $0
      if (sec != "") {
        pat_sec = "\"" sec "\"[ \t]*:[ \t]*\\{[^}]*\\}"
        if (match(s, pat_sec)) {
          s = substr(s, RSTART, RLENGTH)
        } else {
          exit 0
        }
      }
      pat = "\"" key "\"[ \t]*:[ \t]*\"[^\"]*\""
      if (match(s, pat)) {
        m = substr(s, RSTART, RLENGTH)
        sub("^[^\"]*\"[^\"]*\"[ \t]*:[ \t]*\"", "", m)
        sub("\"$", "", m)
        print m
      }
    }
  '
}

# 4. Resolve latest manifest with smooth fallback to built-in version
RESOLVED_VERSION="$FALLBACK_VERSION"
DOWNLOAD_URL="$FALLBACK_URL"
URL_SOURCE="builtin-fallback"

if command -v curl >/dev/null 2>&1; then
  MANIFEST_RAW="$(curl -fsSL --connect-timeout 6 --max-time 10 "$MANIFEST_URL" 2>/dev/null || true)"
else
  MANIFEST_RAW=""
fi

if [ -n "$MANIFEST_RAW" ]; then
  MANIFEST_FLAT="$(printf '%s' "$MANIFEST_RAW" | tr '\r\n' '  ')"
  CANDIDATE_PRIMARY="$(extract_json_string "$MANIFEST_FLAT" "downloads" "$PLATFORM_KEY")"
  CANDIDATE_ALIAS="$(extract_json_string "$MANIFEST_FLAT" "aliases" "$PLATFORM_KEY")"
  CANDIDATE_VER="$(extract_json_string "$MANIFEST_FLAT" "" "version")"

  if is_allowed_url "$CANDIDATE_PRIMARY"; then
    DOWNLOAD_URL="$CANDIDATE_PRIMARY"
    URL_SOURCE="manifest-downloads"
    if is_valid_version "$CANDIDATE_VER"; then
      RESOLVED_VERSION="$CANDIDATE_VER"
    fi
  elif is_allowed_url "$CANDIDATE_ALIAS"; then
    DOWNLOAD_URL="$CANDIDATE_ALIAS"
    URL_SOURCE="manifest-aliases"
    if is_valid_version "$CANDIDATE_VER"; then
      RESOLVED_VERSION="$CANDIDATE_VER"
    fi
  fi
fi

if ! is_allowed_url "$DOWNLOAD_URL"; then
  printf 'Error: Resolved download URL failed allowlist check.\n' >&2
  exit 1
fi

printf 'VibePaw macOS Installer\n'
printf '  Architecture : %s\n' "$ARCH_LABEL"
printf '  Version      : v%s (%s)\n' "$RESOLVED_VERSION" "$URL_SOURCE"
printf '  Download URL : %s\n' "$DOWNLOAD_URL"
printf '  Target App   : %s\n' "$TARGET_APP"

if [ "$DRY_RUN" -eq 1 ]; then
  printf '\n[dry-run] Planned steps (no changes made):\n'
  printf '  1. Download %s to a temporary directory\n' "$DOWNLOAD_URL"
  printf '  2. Mount DMG read-only via hdiutil attach -nobrowse -readonly\n'
  printf '  3. Quit any running VibePaw process\n'
  printf '  4. Copy %s to %s via ditto (using sudo if %s is not writable)\n' "$APP_NAME" "$TARGET_APP" "$INSTALL_DIR"
  printf '  5. Clear quarantine attributes via /usr/bin/xattr -cr %s\n' "$TARGET_APP"
  printf '  6. Launch %s via open\n' "$TARGET_APP"
  exit 0
fi

# 5. Prepare temporary directory and cleanup trap
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/vibepaw-install.XXXXXX")"
MOUNT_DIR="${TMP_DIR}/mnt"
DMG_PATH="${TMP_DIR}/VibePaw.dmg"
MOUNTED=0

cleanup() {
  if [ "$MOUNTED" -eq 1 ] && [ -d "$MOUNT_DIR" ]; then
    hdiutil detach "$MOUNT_DIR" -force >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

# 6. Download DMG with progress bar
printf '\n==> Downloading VibePaw v%s ...\n' "$RESOLVED_VERSION"
curl -fL --progress-bar --connect-timeout 15 --retry 2 -o "$DMG_PATH" "$DOWNLOAD_URL"

# 7. Mount DMG read-only without Finder window
printf '==> Mounting disk image ...\n'
mkdir -p "$MOUNT_DIR"
hdiutil attach "$DMG_PATH" -nobrowse -readonly -mountpoint "$MOUNT_DIR" >/dev/null
MOUNTED=1

SRC_APP="${MOUNT_DIR}/${APP_NAME}"
if [ ! -d "$SRC_APP" ]; then
  printf 'Error: %s not found inside mounted disk image.\n' "$APP_NAME" >&2
  exit 1
fi

# 8. Safely quit running VibePaw before replacing /Applications/VibePaw.app
if pgrep -x vibepaw >/dev/null 2>&1; then
  printf '==> Closing running VibePaw ...\n'
  osascript -e 'tell application "VibePaw" to quit' >/dev/null 2>&1 || true
  sleep 1
  pkill -x vibepaw >/dev/null 2>&1 || true
  sleep 1
fi

# 9. Install to /Applications (fallback to sudo ditto when /Applications is not writable)
USE_SUDO=0
if [ ! -w "$INSTALL_DIR" ]; then
  USE_SUDO=1
elif [ -e "$TARGET_APP" ] && [ ! -w "$TARGET_APP" ]; then
  USE_SUDO=1
fi

printf '==> Installing to %s ...\n' "$TARGET_APP"
if [ "$USE_SUDO" -eq 1 ]; then
  printf '    (Administrator permission required to write %s)\n' "$INSTALL_DIR"
  sudo rm -rf "$TARGET_APP"
  sudo ditto "$SRC_APP" "$TARGET_APP"
  printf '==> Clearing macOS quarantine attributes ...\n'
  sudo /usr/bin/xattr -cr "$TARGET_APP"
else
  rm -rf "$TARGET_APP"
  ditto "$SRC_APP" "$TARGET_APP"
  printf '==> Clearing macOS quarantine attributes ...\n'
  /usr/bin/xattr -cr "$TARGET_APP"
fi

# 10. Unmount DMG early and launch VibePaw
hdiutil detach "$MOUNT_DIR" -force >/dev/null 2>&1 || true
MOUNTED=0

printf '==> Launching VibePaw ...\n'
open "$TARGET_APP"

cat <<'EOF'

✅ VibePaw 安装完成并已启动！(VibePaw installed and launched!)
   • 首次启动请在「系统设置 → 隐私与安全性 → 输入监控」中开启 VibePaw。
   • 覆盖升级后如打字无反应，请优先点击引导卡「一键清理并去授权」自动修复（失败再手动点「−」移除旧项重加）。
   • First launch: enable VibePaw in System Settings → Privacy & Security → Input Monitoring (after upgrades, click "Clean & Authorize" on the guide card first).
EOF

#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
#
# VibePaw macOS 零依赖一键直装脚本 / Zero-dependency macOS installer
# - 自动识别 Apple Silicon (含 Rosetta 终端识别) 与 Intel Mac
# - 优先拉取 dl.vibepaw.app 最新清单，严格白名单校验，清单与摘要校验失败则中止
# - 自动挂载 DMG、在 /Applications 暂存校验后交换安装、执行 xattr -cr 彻底清除隔离属性并启动
#
# Usage:
#   curl -fsSL https://vibepaw.app/install.sh | sh
#   curl -fsSL https://vibepaw.app/install.sh | sh -s -- --dry-run

set -eu

FALLBACK_VERSION="1.9.11"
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

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

# Only stable x.y.z releases are promoted to Latest.
valid_version() {
  printf '%s\n' "$1" | awk 'NR == 1 && /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/ { ok=1 }
    END { exit !(NR == 1 && ok) }'
}

at_least() {
  awk -v candidate="$1" -v installed="$2" 'BEGIN {
    split(candidate, a, "[.]"); split(installed, b, "[.]")
    for (i=1; i<=3; i++) {
      if (length(a[i]) != length(b[i])) exit (length(a[i]) < length(b[i]))
      if ("v" a[i] != "v" b[i]) exit ("v" a[i] < "v" b[i])
    }
    exit 0
  }'
}

# The mirror supplies a version and download URL, never the trusted digest.
# Parse all responses as data, not as shell or JavaScript source.
MANIFEST="$(curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 6 --max-time 15 "$MANIFEST_URL")" ||
  fail "Cannot fetch downloads manifest. Existing installation left intact."
RESOLVED="$(osascript -l JavaScript -e '
  function run(args) {
    const m = JSON.parse(args[0]), key = args[1];
    const url = m.downloads[key], hash = m.sha256 === undefined ? "-" : m.sha256[key];
    if (typeof m.version !== "string" || typeof url !== "string" ||
        (m.tag !== undefined && m.tag !== "v" + m.version) ||
        /\s/.test(m.version + url) ||
        (m.sha256 !== undefined && (typeof hash !== "string" || hash.length !== 64 || !/^[a-fA-F0-9]{64}$/.test(hash))))
      throw Error("Invalid download manifest");
    return [m.version, url, hash.toLowerCase()].join(" ");
  }' "$MANIFEST" "$PLATFORM_KEY")" || fail "Invalid downloads manifest."
RESOLVED_VERSION="${RESOLVED%% *}"
REST="${RESOLVED#* }"
DOWNLOAD_URL="${REST%% *}"
MIRROR_SHA="${REST#* }"
valid_version "$RESOLVED_VERSION" || fail "Invalid release version."
is_allowed_url "$DOWNLOAD_URL" || fail "Untrusted download URL."
ASSET="VibePaw_${RESOLVED_VERSION}_${FALLBACK_SUFFIX}.dmg"
case "$DOWNLOAD_URL" in
  "https://dl.vibepaw.app/releases/v$RESOLVED_VERSION/$ASSET"|"https://github.com/Arongjun/VibePaw/releases/download/v$RESOLVED_VERSION/$ASSET") ;;
  *) fail "Download does not match version and architecture." ;;
esac
at_least "$RESOLVED_VERSION" "$FALLBACK_VERSION" || fail "Release predates this installer."

printf 'VibePaw macOS Installer\n  Architecture : %s\n  Version      : v%s\n  Download URL : %s\n  Target App   : %s\n' \
  "$ARCH_LABEL" "$RESOLVED_VERSION" "$DOWNLOAD_URL" "$TARGET_APP"
if [ "$DRY_RUN" -eq 1 ]; then
  printf '[dry-run] Verify SHA-256 against tagged GitHub release, stage and verify signed app, quit target instance, swap and launch.\n'
  exit 0
fi

verify_fail() {
  fail "$* No changes were made to the installed app. Download and verify manually at https://github.com/Arongjun/VibePaw/releases/tag/v$RESOLVED_VERSION"
}

# Always fetch publisher metadata from the fixed API host, without redirects
# or user curl configuration. A mirror digest can only corroborate it.
RELEASE="$(curl -q -fsS --proto '=https' --connect-timeout 6 --max-time 15 \
  "https://api.github.com/repos/Arongjun/VibePaw/releases/tags/v$RESOLVED_VERSION")" ||
  verify_fail "Cannot fetch tagged GitHub release SHA-256."
EXPECTED_SHA="$(osascript -l JavaScript -e '
  function run(args) {
    const release = JSON.parse(args[0]);
    const files = release.assets.filter(a => a.name === args[1]);
    const digest = files.length === 1 ? files[0].digest : null;
    if (release.draft || release.tag_name !== args[2] ||
        typeof digest !== "string" || digest.length !== 71 || !/^sha256:[a-fA-F0-9]{64}$/.test(digest))
      throw Error("Missing or invalid SHA-256 for the exact tagged asset");
    return digest.slice(7).toLowerCase();
  }' "$RELEASE" "$ASSET" "v$RESOLVED_VERSION")" ||
  verify_fail "Cannot verify tagged GitHub installer digest."
[ "$MIRROR_SHA" = "-" ] || [ "$MIRROR_SHA" = "$EXPECTED_SHA" ] ||
  verify_fail "Mirror SHA-256 does not match the tagged GitHub release."

USE_SUDO=0
if [ ! -w "$INSTALL_DIR" ] || { [ -e "$TARGET_APP" ] && [ ! -w "$TARGET_APP" ]; }; then
  USE_SUDO=1
fi
install_cmd() {
  if [ "$USE_SUDO" -eq 1 ]; then sudo "$@"; else "$@"; fi
}

plist() {
  install_cmd /usr/libexec/PlistBuddy -c "Print :$2" "$1/Contents/Info.plist"
}

bundle_inode() {
  install_cmd /usr/bin/stat -f '%d:%i' "$1"
}

# RENAME_SWAP exchanges two bundles in one operation; RENAME_EXCL never
# overwrites an unexpected destination or treats it as a parent directory.
install_fs() {
  install_cmd /usr/bin/osascript -l JavaScript -e '
    ObjC.bindFunction("renamex_np", ["int", ["char *", "char *", "unsigned int"]]);
    ObjC.bindFunction("symlink", ["int", ["char *", "char *"]]);
    function run(args) {
      const [from, to, op] = args;
      const rc = op === "lock" ? $.symlink(from, to)
        : $.renamex_np(from, to, op === "swap" ? 0x2 : 0x4);
      if (rc !== 0) throw Error("Install operation failed: " + op);
    }' "$1" "$2" "$3"
}

# Only terminate the exact installed bundle, never previews or other copies.
instance() {
  osascript -l JavaScript -e '
    ObjC.import("AppKit");
    function run(args) {
      const matches = $.NSWorkspace.sharedWorkspace.runningApplications.js.filter(a =>
        a.bundleURL && ObjC.unwrap(a.bundleURL.path) === args[0]);
      if (args[1] === "quit") matches.forEach(a => { a.terminate; });
      return matches.length ? "running" : "stopped";
    }' "$TARGET_APP" "$1"
}

wait_for_instance() {
  attempts=0
  while [ "$attempts" -lt 20 ]; do
    observed="$(instance status)" || return 1
    [ "$observed" != "$1" ] || return 0
    sleep 0.5
    attempts=$((attempts + 1))
  done
  return 1
}

TMP_DIR=""
STAGE=""
LOCK="$INSTALL_DIR/.vibepaw-install.lock"
OLD_INODE=""
SWAPPING=0
LAUNCH_ATTEMPTED=0
COMMITTED=0

cleanup() {
  rc=$?
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  if [ -n "$STAGE" ]; then
    keep=0
    if [ "$SWAPPING" -eq 1 ] && [ "$COMMITTED" -eq 0 ]; then
      # A signal can arrive after renamex_np succeeds but before it returns.
      # Never discard staging unless we can tell which bundle is there.
      at_target="$(bundle_inode "$TARGET_APP" 2>/dev/null)"
      in_stage="$(bundle_inode "$STAGED_APP" 2>/dev/null)"
      if [ "$at_target" = "$NEW_INODE" ]; then
        if [ -n "$OLD_INODE" ] && [ "$in_stage" != "$OLD_INODE" ]; then
          keep=1
        elif [ "$LAUNCH_ATTEMPTED" -eq 1 ] &&
          { ! instance quit >/dev/null || ! wait_for_instance stopped; }; then
          keep=1
        elif [ -n "$OLD_INODE" ]; then
          install_fs "$STAGED_APP" "$TARGET_APP" swap || keep=1
        else
          install_fs "$TARGET_APP" "$STAGED_APP" move || keep=1
        fi
        if [ "$keep" -eq 0 ]; then printf 'Rolled back application swap.\n' >&2; fi
      elif [ "$in_stage" != "$NEW_INODE" ]; then
        keep=1
      fi
    fi
    if [ "$keep" -eq 1 ]; then
      printf 'Recovery needed. Staging retained at %s\n' "$STAGE" >&2
      if [ -n "$OLD_INODE" ] && [ "$(bundle_inode "$STAGED_APP" 2>/dev/null)" = "$OLD_INODE" ]; then
        printf 'Backup retained at %s\n' "$STAGED_APP" >&2
      fi
      rc=1
    else
      install_cmd rm -rf "$STAGE" || rc=1
    fi
    # The lock records the owner even if interrupted during its creation.
    if [ "$(readlink "$LOCK" 2>/dev/null)" = "$STAGE" ]; then
      install_cmd rm -f "$LOCK" || rc=1
    fi
  fi
  if [ -n "$TMP_DIR" ]; then
    # An empty mount point can be removed; a live mount must be detached.
    # This also handles interruption before attach returns to the shell.
    if [ -d "$TMP_DIR/mnt" ] && ! rmdir "$TMP_DIR/mnt" 2>/dev/null; then
      if ! hdiutil detach "$TMP_DIR/mnt" -force >/dev/null || ! rmdir "$TMP_DIR/mnt"; then
        printf 'Cannot remove the mount at %s; temporary DMG retained.\n' "$TMP_DIR/mnt" >&2
        exit 1
      fi
    fi
    if ! rm -f "$TMP_DIR/VibePaw.dmg" || ! rmdir "$TMP_DIR"; then
      rc=1
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/vibepaw-install.XXXXXX")"
MOUNT_DIR="$TMP_DIR/mnt"
DMG_PATH="$TMP_DIR/VibePaw.dmg"

printf '==> Downloading and verifying %s ...\n' "$ASSET"
curl -fL --proto '=https' --proto-redir '=https' --progress-bar --connect-timeout 15 --max-time 600 \
  --speed-limit 1024 --speed-time 30 --retry 2 -o "$DMG_PATH" "$DOWNLOAD_URL"
actual="$(shasum -a 256 < "$DMG_PATH")" || verify_fail "Cannot compute DMG SHA-256."
[ "${actual%% *}" = "$EXPECTED_SHA" ] || verify_fail "DMG SHA-256 does not match the tagged GitHub release."

mkdir "$MOUNT_DIR"
hdiutil attach "$DMG_PATH" -nobrowse -readonly -mountpoint "$MOUNT_DIR" >/dev/null
SRC_APP="$MOUNT_DIR/$APP_NAME"
[ -d "$SRC_APP" ] && [ ! -L "$SRC_APP" ] || fail "Invalid app in DMG."

# After an exchange, the staged path holds the old bundle until launch succeeds.
STAGE="$(install_cmd mktemp -d "$INSTALL_DIR/.vibepaw.XXXXXXXX")"
STAGED_APP="$STAGE/previous.app"
install_cmd ditto "$SRC_APP" "$STAGED_APP"
install_cmd /usr/bin/xattr -cr "$STAGED_APP"
install_cmd codesign --verify --deep --strict -R '=identifier "com.arong.vibepaw"' "$STAGED_APP"
[ "$(plist "$STAGED_APP" CFBundleIdentifier)" = com.arong.vibepaw ] || fail "Bundle ID mismatch."
[ "$(plist "$STAGED_APP" CFBundleShortVersionString)" = "$RESOLVED_VERSION" ] || fail "Bundle version mismatch."
EXECUTABLE="$(plist "$STAGED_APP" CFBundleExecutable)"
case "$EXECUTABLE" in vibepaw|VibePaw) ;; *) fail "Unexpected executable name." ;; esac
# /usr/bin/lipo needs Apple's developer tools; file is on every macOS install.
binary_type="$(install_cmd /usr/bin/file -b "$STAGED_APP/Contents/MacOS/$EXECUTABLE")"
printf '%s\n' "$binary_type" | awk -v arch="$ARCH" '
  /^Mach-O 64-bit executable / && $4 == arch { ok=1 }
  /^Mach-O universal binary / && index($0, "[" arch ":") { ok=1 }
  END { exit !ok }' || fail "CPU architecture mismatch."
NEW_INODE="$(bundle_inode "$STAGED_APP")"
hdiutil detach "$MOUNT_DIR" >/dev/null

install_fs "$STAGE" "$LOCK" lock || fail "Cannot lock install directory; another installation may be in progress."
[ ! -L "$TARGET_APP" ] || fail "Refusing to replace a symlink."
if [ -e "$TARGET_APP" ]; then
  [ "$(plist "$TARGET_APP" CFBundleIdentifier)" = com.arong.vibepaw ] || fail "Unexpected installed bundle."
  installed="$(plist "$TARGET_APP" CFBundleShortVersionString)"
  valid_version "$installed" || fail "Cannot verify installed version."
  at_least "$RESOLVED_VERSION" "$installed" || fail "Refusing downgrade from $installed to $RESOLVED_VERSION."
  OLD_INODE="$(bundle_inode "$TARGET_APP")"
fi
instance quit >/dev/null
wait_for_instance stopped || fail "VibePaw did not exit. Quit it and retry."
SWAPPING=1
if [ -n "$OLD_INODE" ]; then
  [ "$(bundle_inode "$TARGET_APP")" = "$OLD_INODE" ] || fail "Installed application changed during update."
  install_fs "$STAGED_APP" "$TARGET_APP" swap
else
  install_fs "$STAGED_APP" "$TARGET_APP" move
fi
LAUNCH_ATTEMPTED=1
open -n "$TARGET_APP"
wait_for_instance running || fail "New application failed to launch."
COMMITTED=1

cat <<'EOF'

✅ VibePaw 安装完成并已启动！(VibePaw installed and launched!)
   • 首次启动请在「系统设置 → 隐私与安全性 → 输入监控」中开启 VibePaw。
   • 覆盖升级后如打字无反应，请优先点击引导卡「一键清理并去授权」自动修复（失败再手动点「−」移除旧项重加）。
   • First launch: enable VibePaw in System Settings → Privacy & Security → Input Monitoring (after upgrades, click "Clean & Authorize" on the guide card first).
EOF

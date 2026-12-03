// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * package.mjs — 在 macOS 上产出 dmg + zip
 * 新版 macOS 弃用了 hdiutil 的旧参数，tauri 自带的 bundle_dmg.sh 会失败，
 * 这里改用 diskutil image create。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, cpSync, symlinkSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const APP = path.join(ROOT, "src-tauri/target/release/bundle/macos/VibePaw.app");
const DIST = path.join(ROOT, "dist");
const pkg = JSON.parse(
  execFileSync("node", ["-p", "JSON.stringify(require('./package.json'))"], { cwd: ROOT }).toString()
);
const version = pkg.version;
const arch = process.arch === "arm64" ? "aarch64" : "x64";

if (!existsSync(APP)) {
  console.error("未找到 VibePaw.app，请先运行 npm run build");
  process.exit(1);
}
// 绑定 Info.plist（Bundle ID = com.arong.vibepaw）到临时签名，提升 macOS 输入监控识别稳定性
try {
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", APP], { stdio: "pipe" });
} catch {}
mkdirSync(DIST, { recursive: true });

// zip
const zip = path.join(DIST, `VibePaw_${version}_macOS_${process.arch}.zip`);
rmSync(zip, { force: true });
execFileSync("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", APP, zip]);
console.log("zip  →", path.relative(ROOT, zip));

// dmg
const stage = "/tmp/vibepaw-dmg-stage";
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(APP, path.join(stage, "VibePaw.app"), { recursive: true });
symlinkSync("/Applications", path.join(stage, "Applications"));

const dmg = path.join(DIST, `VibePaw_${version}_${arch}.dmg`);
rmSync(dmg, { force: true });
execFileSync(
  "diskutil",
  ["image", "create", "from", "--format", "UDZO", "--volumeName", "VibePaw", stage, dmg],
  { stdio: "inherit" }
);
rmSync(stage, { recursive: true, force: true });
console.log("dmg  →", path.relative(ROOT, dmg));

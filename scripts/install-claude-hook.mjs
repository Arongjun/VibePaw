#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw Claude Code Hook 安装脚本（零外部依赖）：
 * 将 Claude Code 的 Stop / Notification / PostToolUseFailure 事件联动到 VibePaw 本地 HTTP Bridge，
 * 让桌宠在任务完成时撒花跳跃、报错时气鼓鼓冒泡、等待输入时挥爪提醒。
 *
 * 用法：
 *   node scripts/install-claude-hook.mjs            # 安装到 ~/.claude/settings.json
 *   node scripts/install-claude-hook.mjs --dry-run  # 仅预览变更，不写入文件
 *   node scripts/install-claude-hook.mjs --uninstall # 移除 VibePaw Hook（保留其他配置）
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARKER = "# vibepaw-claude-hook";

function parseArgs(argv) {
  const opts = {
    port: Number(process.env.VIBEPAW_PORT || 0),
    settingsPath: path.join(os.homedir(), ".claude", "settings.json"),
    dryRun: false,
    uninstall: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--uninstall") opts.uninstall = true;
    else if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]) || 27520;
    else if (a === "--settings" && argv[i + 1]) opts.settingsPath = path.resolve(argv[++i]);
  }
  return opts;
}

function makeCurlHook(port, bodyObj) {
  const payload = JSON.stringify(bodyObj).replace(/'/g, "'\\''");
  const config = port ? `mcp-${port}.curl` : "mcp.curl";
  const command = `curl -fsS --max-time 2 -K "$HOME/.config/vibepaw/bridge/${config}" -X POST -H 'Content-Type: application/json' -d '${payload}' >/dev/null 2>&1 || true ${MARKER}`;
  return {
    hooks: [{ type: "command", command, timeout: 3 }],
  };
}

function isVibePawEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  const list = Array.isArray(entry.hooks) ? entry.hooks : [];
  return list.some((h) => typeof h?.command === "string" && h.command.includes(MARKER));
}

function main() {
  const opts = parseArgs(process.argv);
  let settings = {};
  if (fs.existsSync(opts.settingsPath)) {
    const raw = fs.readFileSync(opts.settingsPath, "utf8").trim();
    if (raw) {
      try {
        settings = JSON.parse(raw);
      } catch (err) {
        console.error(`[vibepaw] 解析 ${opts.settingsPath} 失败，已中止以免破坏现有配置：${err.message}`);
        process.exit(1);
      }
    }
  }

  if (!settings.hooks || typeof settings.hooks !== "object") settings.hooks = {};

  const desired = {
    Stop: makeCurlHook(opts.port, {
      tool: "pet_react",
      args: { action: "celebrate", message: "本轮编码完成，来看看结果吧 🎉", sender: "Claude Code" },
    }),
    Notification: makeCurlHook(opts.port, {
      tool: "set_ai_progress",
      args: { id: "claude-hook", name: "Claude Code", state: "waiting", detail: "待确认 · 等待交互", say: "等你确认一下这一步~" },
    }),
    PostToolUseFailure: makeCurlHook(opts.port, {
      tool: "pet_react",
      args: { action: "grumpy", message: "刚才有工具执行出错了，一起排查一下", sender: "Claude Code" },
    }),
  };

  for (const eventName of Object.keys(desired)) {
    const prev = Array.isArray(settings.hooks[eventName]) ? settings.hooks[eventName] : [];
    const cleaned = prev.filter((entry) => !isVibePawEntry(entry));
    if (opts.uninstall) {
      if (cleaned.length) settings.hooks[eventName] = cleaned;
      else delete settings.hooks[eventName];
    } else {
      settings.hooks[eventName] = [...cleaned, desired[eventName]];
    }
  }

  if (opts.uninstall && Object.keys(settings.hooks).length === 0) {
    delete settings.hooks;
  }

  const output = JSON.stringify(settings, null, 2) + "\n";
  if (opts.dryRun) {
    console.log(`[vibepaw] --dry-run (${opts.uninstall ? "uninstall" : "install"}) -> ${opts.settingsPath}`);
    console.log(output);
    return;
  }

  fs.mkdirSync(path.dirname(opts.settingsPath), { recursive: true });
  fs.writeFileSync(opts.settingsPath, output, "utf8");
  console.log(
    opts.uninstall
      ? `[vibepaw] 已从 ${opts.settingsPath} 清理 VibePaw Claude Code Hook`
      : `[vibepaw] 已安装 Claude Code Hook 到 ${opts.settingsPath}（使用本机桥接凭据）`,
  );
}

main();

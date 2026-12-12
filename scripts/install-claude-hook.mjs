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
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

const MARKER = "# vibepaw-claude-hook";
const COMMAND_PREFIX = 'curl -fsS --max-time 2 -K "$HOME/.config/vibepaw/bridge/';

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
  const command = `${COMMAND_PREFIX}${config}" -X POST -H 'Content-Type: application/json' -d '${payload}' >/dev/null 2>&1 || true ${MARKER}`;
  return {
    hooks: [{ type: "command", command, timeout: 3 }],
  };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanGroups(groups, event) {
  if (!Array.isArray(groups)) throw new Error(`Invalid hooks.${event}, expected an array`);
  return groups.flatMap((group) => {
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.every(isObject)) {
      throw new Error(`Invalid hooks.${event} group, settings left unchanged`);
    }
    const hooks = group.hooks.filter((hook) => !(
      hook.type === "command" && typeof hook.command === "string" &&
      hook.command.trimStart().startsWith(COMMAND_PREFIX) && hook.command.trimEnd().endsWith(MARKER)
    ));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length ? [{ ...group, hooks }] : [];
  });
}

function replaceSettings(file, output) {
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
  const temp = path.join(path.dirname(file), `.settings-${randomUUID()}.tmp`);
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, output, "utf8");
      fs.fchmodSync(fd, mode);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function main() {
  const opts = parseArgs(process.argv);
  let settings = {};
  if (fs.existsSync(opts.settingsPath)) {
    opts.settingsPath = fs.realpathSync(opts.settingsPath);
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

  if (!isObject(settings) || ("hooks" in settings && !isObject(settings.hooks))) {
    throw new Error("Invalid settings or hooks object, settings left unchanged");
  }
  const hooks = settings.hooks ?? {};
  let changed = !opts.uninstall;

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
    const prev = eventName in hooks ? hooks[eventName] : [];
    const cleaned = cleanGroups(prev, eventName);
    if (opts.uninstall) {
      if (cleaned.length === prev.length && cleaned.every((group, i) => group === prev[i])) continue;
      if (cleaned.length) hooks[eventName] = cleaned;
      else delete hooks[eventName];
      changed = true;
    } else {
      hooks[eventName] = [...cleaned, desired[eventName]];
    }
  }

  if (changed) {
    if (Object.keys(hooks).length) settings.hooks = hooks;
    else delete settings.hooks;
  }

  const output = JSON.stringify(settings, null, 2) + "\n";
  if (opts.dryRun) {
    console.log(`[vibepaw] --dry-run (${opts.uninstall ? "uninstall" : "install"}) -> ${opts.settingsPath}`);
    console.log(output);
    return;
  }

  if (changed) {
    fs.mkdirSync(path.dirname(opts.settingsPath), { recursive: true });
    replaceSettings(opts.settingsPath, output);
  }
  console.log(
    opts.uninstall
      ? `[vibepaw] 已从 ${opts.settingsPath} 清理 VibePaw Claude Code Hook`
      : `[vibepaw] 已安装 Claude Code Hook 到 ${opts.settingsPath}（使用本机桥接凭据）`,
  );
}

main();

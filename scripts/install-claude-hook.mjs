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
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

const LEGACY_MARKER = "# vibepaw-claude-hook";
const COMMAND_PREFIX = 'curl -fsS --max-time 2 -K "$HOME/.config/vibepaw/bridge/';

// Keep these payloads byte-stable for exact matching of historical commands.
const LEGACY_PAYLOADS = {
  Stop: {
    tool: "pet_react",
    args: { action: "celebrate", message: "本轮编码完成，来看看结果吧 🎉", sender: "Claude Code" },
  },
  Notification: {
    tool: "set_ai_progress",
    args: { id: "claude-hook", name: "Claude Code", state: "waiting", detail: "待确认 · 等待交互", say: "等你确认一下这一步~" },
  },
  PostToolUseFailure: {
    tool: "pet_react",
    args: { action: "grumpy", message: "刚才有工具执行出错了，一起排查一下", sender: "Claude Code" },
  },
};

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

function curlArguments(bodyObj) {
  const payload = JSON.stringify(bodyObj).replace(/'/g, "'\\''");
  return `-H 'Content-Type: application/json' -d '${payload}' >/dev/null 2>&1 || true`;
}

function curlBody(port, bodyObj) {
  const config = port ? `mcp-${port}.curl` : "mcp.curl";
  return `${COMMAND_PREFIX}${config}" -X POST ${curlArguments(bodyObj)}`;
}

function sha256(body) {
  return createHash("sha256").update(body).digest("hex");
}

function makeCurlHook(port, bodyObj) {
  const body = curlBody(port, bodyObj);
  const command = `${body} # vibepaw:sha256=${sha256(body)}`;
  return {
    hooks: [{ type: "command", command, timeout: 3 }],
  };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isManagedCommand(command, event) {
  const marker = command.match(/ # vibepaw:sha256=([a-f0-9]{64})$/);
  if (marker && command.endsWith(marker[0])) {
    return sha256(command.slice(0, marker.index)) === marker[1];
  }
  if (!command.endsWith(` ${LEGACY_MARKER}`)) return false;
  const payload = LEGACY_PAYLOADS[event];
  // Infer the old port, independently of today's --port, then compare every byte.
  const configPort = command.match(/mcp-([^"/]+)\.curl" -X POST /)?.[1];
  const directPort = command.match(/http:\/\/127\.0\.0\.1:([^/]+)\/api\/mcp /)?.[1];
  return command === `${curlBody(Number(configPort ?? 0), payload)} ${LEGACY_MARKER}` ||
    (directPort !== undefined &&
      command === `curl -sS --max-time 1 -X POST http://127.0.0.1:${Number(directPort)}/api/mcp ${curlArguments(payload)} ${LEGACY_MARKER}`);
}

function cleanGroups(groups, event) {
  if (!Array.isArray(groups)) throw new Error(`Invalid hooks.${event}, expected an array`);
  let removed = 0;
  let kept = 0;
  let custom = 0;
  const cleaned = groups.flatMap((group) => {
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.every(isObject)) {
      throw new Error(`Invalid hooks.${event} group, settings left unchanged`);
    }
    const hooks = group.hooks.filter((hook) => {
      if (hook.type === "command" && typeof hook.command === "string") {
        if (isManagedCommand(hook.command, event)) {
          removed++;
          return false;
        }
        if (hook.command.includes("# vibepaw")) custom++;
      }
      kept++;
      return true;
    });
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length ? [{ ...group, hooks }] : [];
  });
  return { cleaned, removed, kept, custom };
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
      } catch {
        console.error(`[vibepaw] Cannot parse ${opts.settingsPath}; settings left unchanged.`);
        process.exit(1);
      }
    }
  }

  if (!isObject(settings) || ("hooks" in settings && !isObject(settings.hooks))) {
    throw new Error("Invalid settings or hooks object, settings left unchanged");
  }
  const hooks = settings.hooks ?? {};
  let changed = !opts.uninstall;

  if (opts.dryRun) {
    console.log(`[vibepaw] --dry-run (${opts.uninstall ? "uninstall" : "install"}) -> ${opts.settingsPath}`);
  }
  for (const [eventName, payload] of Object.entries(LEGACY_PAYLOADS)) {
    const prev = eventName in hooks ? hooks[eventName] : [];
    const { cleaned, removed, kept, custom } = cleanGroups(prev, eventName);
    if (custom) {
      console.log(`[vibepaw] ${eventName}: keeping ${custom} customized or unrecognized VibePaw-marked hook(s).`);
    }
    if (opts.dryRun) {
      const added = Number(!opts.uninstall);
      console.log(`[vibepaw] ${eventName}: remove ${removed} hook(s) / ${prev.length - cleaned.length} group(s), keep ${kept} / ${cleaned.length}, add ${added} / ${added}.`);
      continue;
    }
    if (opts.uninstall) {
      if (!removed) continue;
      if (cleaned.length) hooks[eventName] = cleaned;
      else delete hooks[eventName];
      changed = true;
    } else {
      hooks[eventName] = [...cleaned, makeCurlHook(opts.port, payload)];
    }
  }
  if (opts.dryRun) return;

  if (changed) {
    if (Object.keys(hooks).length) settings.hooks = hooks;
    else delete settings.hooks;
    fs.mkdirSync(path.dirname(opts.settingsPath), { recursive: true });
    replaceSettings(opts.settingsPath, JSON.stringify(settings, null, 2) + "\n");
  }
  console.log(
    opts.uninstall
      ? `[vibepaw] 已从 ${opts.settingsPath} 清理 VibePaw Claude Code Hook`
      : `[vibepaw] 已安装 Claude Code Hook 到 ${opts.settingsPath}（使用本机桥接凭据）`,
  );
}

main();

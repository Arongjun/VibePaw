[← 安装与排障](usage.md#本机接入) · [English](integrations.en.md)

# 本机工具接入参考

这里是已安装桌面版的进阶参考。不装开发环境也能使用桌宠和网页工坊。对比两种本机通道与权限，再为受信任的客户端配置。

## 哪种接法适合我

- **第三方工具捏宠**：「偏好与工具 → 本机 Agent 捏宠接口」默认关闭。按需开启，只提供 7 个捏宠工具。预览不落盘，新建可以直接保存，修改和覆盖需桌面确认。详见 [SKILL.md](../SKILL.md)。
- **本机开发者**：仅对受信任的客户端使用 `vibepaw --mcp`。标准输入输出通道比捏宠接口多 7 个桌宠工具，共 14 个，可读额度、切换角色和更改隐私状态。Mac 配置示例如下；Windows 把 `command` 换成已安装可执行文件的完整路径，JSON 中反斜杠需写两次。

```json
{
  "mcpServers": {
    "vibepaw": {
      "command": "/Applications/VibePaw.app/Contents/MacOS/vibepaw",
      "args": ["--mcp"]
    }
  }
}
```

### 工具清单与兼容接入

- **桌宠工具（仅本机 Stdio）**：`get_pet_state`、`pet_say`、`pet_react`、`set_ai_progress`、`switch_skin`、`set_privacy_shield`、`get_ai_quotas`。
- **捏宠工具（同时用于 Stdio 与已启用的 HTTP API）**：`get_pet_schema`、`validate_blueprint`、`preview_or_apply_pet`、`patch_custom_pet`、`list_pets`、`switch_pet`、`export_pet`。
- **Windows 路径示例**：`C:\Program Files\VibePaw\VibePaw.exe`。与实际安装位置不同时，替换为本机完整路径。给 MCP 客户端写 JSON 时每个反斜杠写两次。
- **本地兼容桥**：旧的 `/api/state`、`/api/quotas`、`/api/mcp` 是受信本机接口，和第三方捏宠 `/mcp` 不是一回事。内置 Stdio 读取本机的 `mcp.json`；不需要手动传出其中的密钥。让桥只绑定本机，不要转发端口。见[安全边界](../SECURITY.md)。
- **Claude Code 可选 Hook**：仅开发者需要时，从可信项目源码执行 `npm run hook:claude`。这会修改本机 Claude Code 的配置，让任务事件传给已运行的桌宠。安装前先读[脚本](../scripts/install-claude-hook.mjs)并备份配置；已有旧版 Hook 可用该命令更新。不想改配置就跳过。

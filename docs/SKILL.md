---
name: vibepaw-pet-creator
description: Design, validate, preview, hot-apply, patch, switch, and export custom 3D desktop pets for VibePaw via local opt-in REST v1 / Streamable HTTP MCP or chat-only JSON blueprints. Works with Doubao Desktop, WorkBuddy, Claude Code, Codex, Cursor, and OpenClaw.
homepage: https://vibepaw.app/workshop
---

# VibePaw 3D Pet Creator Skill

Use this skill whenever the user asks you to design, sculpt, tweak, switch, or export a custom 3D desktop pet for **VibePaw** (v2 parametric blueprint).

## Prerequisite & Security Rules (Read First)

1. **Opt-in Local API (Default OFF)**: Before calling the local HTTP API, confirm the user has enabled **「本机 Agent 捏宠接口」** in VibePaw right-click menu → **「偏好与工具」** (Preferences & Tools). If it is off, all `/mcp` and `/api/v1/*` requests return `403 agent_api_disabled` — politely guide the user to enable it, or fall back to **Path B (Chat-Only JSON)**.
2. **Never Leak Credentials**:
   - **NEVER** read, print, echo, log, or paste the Bearer token inside `api.curl` or `mcp.json` into chat messages, tool outputs, URLs, or shell logs.
   - Always pass `-K ~/.config/vibepaw/bridge/api.curl` directly to `curl` so the secret stays in the `0600` local file.
   - Only `127.0.0.1:<port>` or `localhost:<port>` is accepted. Never send `Origin` or proxy headers.
3. **Scope Boundary**: The HTTP Agent API exposes **only 7 pet-creator & read-only query tools**. It cannot change privacy shields, read AI quotas, modify autostart, or access arbitrary disk paths.

---

## Path A: Local Hot-Load (`curl` REST v1 or Streamable HTTP MCP)

### 1. Discover the Local Port

Read **only the `port` field** from the bridge config (default `27520`, range `27520..=27525`):

- macOS: `~/.config/vibepaw/bridge/mcp.json` and `~/.config/vibepaw/bridge/api.curl`
- Windows: `%USERPROFILE%\.config\vibepaw\bridge\mcp.json` and `%USERPROFILE%\.config\vibepaw\bridge\api.curl`

```bash
# macOS / zsh — read only the numeric port (never print tokens)
VP_PORT=$(python3 -c 'import json,os; print(json.load(open(os.path.expanduser("~/.config/vibepaw/bridge/mcp.json")))["port"])')
VP_CURL="$HOME/.config/vibepaw/bridge/api.curl"
```

### 2. Recommended Workflow (`schema -> validate -> preview/apply -> patch`)

#### Step 1: Fetch the Authoritative v2 Schema (`get_pet_schema`)
```bash
curl -sS -K "$VP_CURL" "http://127.0.0.1:${VP_PORT}/api/v1/schema"
```

#### Step 2: Validate Before Applying (`validate_blueprint`)
```bash
curl -sS -K "$VP_CURL" -X POST -H "Content-Type: application/json" \
  "http://127.0.0.1:${VP_PORT}/api/v1/pets/validate" \
  -d '{"blueprint": { ... }}'
```

#### Step 3: Preview or Hot-Apply onto Desktop (`preview_or_apply_pet`)
- Use `"mode": "preview"` (`"preview_seconds": 15`, range `5..60`) for non-destructive live preview that auto-reverts without writing to disk.
- Use `"mode": "apply"` to save into `~/.config/vibepaw/custom-pets.json` (max 48 pets) and hot-swap onto the desktop immediately. Overwriting an existing pet automatically records an undo snapshot and shows a lightweight Undo toast on desktop.

```bash
curl -sS -K "$VP_CURL" -X POST -H "Content-Type: application/json" \
  "http://127.0.0.1:${VP_PORT}/api/v1/pets/apply" \
  -d '{"mode":"apply","blueprint":{ ... }}'
```

#### Step 4: Incrementally Tweak an Existing Custom Pet (`patch_custom_pet`)
Only whitelisted fields (`name`, `author`, `basePreset`, `palettePreset`, `stamps`, `body`, `colors`, `parts`, `blocks`, `keyboard`) may be patched; omit `id` to patch the currently active custom pet:
```bash
curl -sS -K "$VP_CURL" -X POST -H "Content-Type: application/json" \
  "http://127.0.0.1:${VP_PORT}/api/v1/pets/patch" \
  -d '{"id":"matcha-latte-cat","patch":{"parts":{"accessory":"crown","outfit":"scarf"}}}'
```

#### Other Safe Endpoints
| Tool Name | REST v1 Endpoint | Purpose |
| :--- | :--- | :--- |
| `get_pet_schema` | `GET /api/v1/schema` | Full v2 enums, ranges, 16 presets, 10 palettes, 6 stamps |
| `validate_blueprint` | `POST /api/v1/pets/validate` | Strict validator + normalized blueprint |
| `preview_or_apply_pet` | `POST /api/v1/pets/apply` | Temporary preview or persistent hot-apply |
| `patch_custom_pet` | `POST /api/v1/pets/patch` | Partial incremental tweak with undo snapshot |
| `list_pets` | `GET /api/v1/pets` | List 7 built-in skins + saved custom pets |
| `switch_pet` | `POST /api/v1/pets/switch` | Hot-switch built-in (`capybara`) or `custom:<id>` |
| `export_pet` | `GET /api/v1/pets/{id}/export` | Read-only v2 JSON + `vibepaw.app/workshop#pet=...` URL |

### 3. Streamable HTTP MCP (`POST /mcp` + `DELETE /mcp`)

MCP clients (Claude Code / Cursor / Codex / OpenClaw) can also talk JSON-RPC 2.0 to `http://127.0.0.1:<port>/mcp` (compatible with protocol `2025-03-26` and `2024-11-05`) or launch Stdio mode via `VibePaw --mcp`:

```bash
curl -sS -K "$VP_CURL" -X POST -H "Content-Type: application/json" \
  "http://127.0.0.1:${VP_PORT}/mcp" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## Path B: Chat-Only Mode (No Local Execution)

If you do not have local terminal/network access (or the user has not enabled the local Agent API), output a clean **VibePaw v2 `.vibepaw-pet.json`** code block and instruct the user:

> 复制下方 JSON → 右键 VibePaw 桌宠 → 展开「偏好与工具」→ 点「📥 导入自创宠」→ 点「📋 读剪贴板」即可 1 秒变身（也可在 `https://vibepaw.app/workshop` 导入微调）。

### Compact v2 Blueprint Contract

- **Limits**: JSON <= 16 KiB, `blocks` <= 24, `stamps` <= 8, colors strictly `#RRGGBB` (`^#[0-9a-fA-F]{6}$`), plain text only for `id` / `name` / `author` (no HTML `< >`, no URLs).
- **Declarative shortcuts (recommended)**:
  - `basePreset`: `shiba | panda-bao | yuzu-capy | sakura-bunny | ragdoll-cat | matcha-bear | strawberry-bear | corgi-pup | fox-spirit | angel-cloud | witch-kitty | dragon-baby | devil-imp | cyber-bot | office-cat | ducky`
  - `palettePreset`: `caramel-honey | sakura-peach | matcha-latte | capy-yuzu | blueberry-milk | cyber-aurora | panda-ink | midnight-violet | mint-glacier | vanilla-cream`
  - `stamps` (optional, up to 8): each entry is `chest-heart | cheek-stars | forehead-gem | floating-orbs | eyebrow-dots | mini-ribbon` or `{ "id": <stampId>, "color": "#RRGGBB" }`
  - `blocks[].anchor`: `top | forehead | cheekL | cheekR | chest | back` — semantic attachment anchor; combine with `dx` / `dy` / `dz` micro-offsets (each `-0.8..0.8`) instead of raw `x` / `y` / `z`
- **body.archetype**: `chubby | cat | tall | cube | pear | plush`
  - `headScale`: `0.72..1.32`, `bodyScale`: `0.72..1.32`, `chubbiness`: `0.78..1.35`
- **parts**:
  - `ears`: `cat | bunny | lop | bear | fox | puppy | panda | mouse | capy | horns | dragon | antenna | sprout | none` (`earSize`: `0.55..1.55`, `earSpread`: `0.65..1.45`)
  - `eyes`: `round | sparkle | star | heart | happy | wink | cat | dot | angry | visor | sleepy`
  - `mouth`: `cat | smile | open | fang | tongue | beak | mustache | kiss | wavy | flat`
  - `tail`: `cat | fox | shiba | bunny | devil | dragon | mermaid | wings | bat-wings | backpack | ribbon-back | none`
  - `accessory`: `none | headphones | visor | halo | crown | bow | ribbon-side | beret | orange | sprout-leaf | flower | cap | witch-hat | tophat | chef-hat | santa-hat | cat-phones`
  - `facewear`: `none | round-glasses | square-glasses | sunglasses | star-glasses | monocle | bandaid | mask`
  - `outfit`: `none | scarf | bowtie | bell-collar | tie | bib | cape | overalls | hoodie`
  - `pattern`: `none | panda | calico | tabby | tuxedo | spots | heart-belly | star-belly`
  - `finish`: `vinyl | matte | glossy | flat`
- **blocks[]** (optional, up to 24): `{ id, attach: "head"|"body", shape: "sphere"|"box"|"capsule"|"cone"|"torus"|"star"|"heart"|"cylinder", anchor, dx, dy, dz, x, y, z, sx, sy, sz, rx, ry, rz, color }`
- **keyboard** (optional or `null`): `{ board, deck, key, mod, accent, hit }` (each `#RRGGBB`)

### Minimal Valid Example

```json
{
  "name": "抹茶奶泡柴",
  "author": "AI Designer",
  "basePreset": "shiba",
  "palettePreset": "matcha-latte",
  "parts": {
    "accessory": "beret",
    "facewear": "round-glasses",
    "outfit": "scarf",
    "finish": "vinyl"
  },
  "stamps": ["chest-heart", { "id": "cheek-stars", "color": "#fde047" }],
  "blocks": [
    { "anchor": "forehead", "shape": "star", "dy": 0.02, "sx": 0.11, "sy": 0.11, "sz": 0.07, "color": "#fbbf24" }
  ]
}
```

## Summary / 改动说明

- Describe what changed and why.

## Type of Change / 改动类型

- [ ] Bug fix
- [ ] New feature (pet / UI / local adapter / MCP tool)
- [ ] Documentation / CI / Refactor

## Verification Checklist / 验证清单

- [ ] `npm run demo:sync` (if shared `src/pet/*, src/cursor/*, src/vibe-card.js, src/sfx.js`, `src/logo.png`, `src/vendor/three.module.js`, or `llms.txt` changed)
- [ ] `npm test` (`node scripts/check.mjs` + Node unit tests + `cargo test`) passed locally
- [ ] Pure-local guarantee preserved (no network probes / no reverse-proxy quota polling)
- [ ] Any screenshots or fixtures use synthetic dummy data only (zero real emails/tokens)

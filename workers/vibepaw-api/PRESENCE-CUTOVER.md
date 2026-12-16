# 在线陪伴计数 / Online presence

**变更仅针对在线陪伴路由。** 官网所示为最近 65 分钟估算活跃陪伴会话，每 10 分钟更新，不是精确实时人数。继续展示宠物分类。应用 POST 仅包含 `sid` 和 `petKind`；Worker 不读取来源 IP，不生成来源指纹，也不写来源字段。HTTP 连接和 Cloudflare 网络基础设施仍可接触来源元数据，无法承诺平台无日志。广场的滥用限制不在本次变更范围内。

The presence route receives a per-launch random session code and a whitelist-validated pet type. D1 keeps a daily-salted hash of that code, pet kind, and last-seen time. No application field is derived from an IP on this route. The 256-new-session per five-minute global gate stores a window start and total count only. Old admission buckets become eligible for cleanup after two hours, session rows after 90 minutes; the cron and D1 budget make these cleanup thresholds, not guaranteed deletion deadlines. The public KV aggregate expires after 20 minutes if it cannot be refreshed. Other Cloudflare infrastructure or backups may have separate lifecycles.

## Review-only cutover checkpoints

1. Verify local SQLite regression and explicitly approve production deployment separately. Snapshot only aggregate, non-sensitive baseline totals as needed. Do not export the historical source fingerprints.
2. Migrate **0002** first: it creates new tables and copies only recent session hashes, pet types and timestamps. Do not drop the old table while the previous Worker version might still read or write it. In-flight old records around this stage may turn up in the next regular heartbeat.
3. Switch Worker and scheduled handler together to the new tables. Verify health and public aggregate cadence plus a clearly scoped test heartbeat. Preexisting clients retain the same wire contract. Current user opt-outs are client-side and are not migrated into consent; this Worker does not change client defaults.
4. After exact production-version verification and separate owner approval, run the manual maintenance file `ops/retire-legacy-presence.sql`. It removes the obsolete logical table; it does not promise destruction from vendor backups, database time travel or infrastructure logs. Do not roll back to a Worker that starts writing source fingerprints again. If needed, pause presence writes rather than reintroducing IP processing.

## Tradeoff

Without per-source identification a public client can create multiple distinct random codes; only repeated use of the same code, global admission and the existing overall write circuit breaker are enforced. Global capacity can be exhausted by an abusive sender or surge; regular renewals still bypass the *new-session* cap. Do not market the number as unique people or the global limit as identity-based fraud prevention.

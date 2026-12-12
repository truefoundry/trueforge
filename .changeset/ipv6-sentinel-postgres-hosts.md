---
'@truefoundry/trueforge': patch
---

Support IPv6 Redis Sentinel and Postgres hosts. `REDIS_SENTINEL_NODES` accepts bracketed IPv6 entries (`[fd00::10]:26379` or `[fd00::10]`). Unbracketed entries keep the existing `host:port` split, but an entry that can only be an unbracketed IPv6 address now fails at startup with a clear error instead of connecting to the wrong host. An IPv6 `POSTGRES_HOST`, or an IPv6 host in `DATABASE_URL`, now reaches node-postgres without brackets, so it connects instead of failing with `Invalid URL` or `ENOTFOUND`.

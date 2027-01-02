# frontend

Private agent chat UI for the harness server (registry + inline sessions). **Not published to npm** (`"private": true`).

Built on:

```
@truefoundry/trueforge-sdk  (HTTP client; cookie/OIDC via host fetch)
  → @truefoundry/trueforge-ui
       server={{ type: 'trueforge', baseUrl, fetch }}
         → plugins/trueforge-agent-server-adapter
              (chat + builder + settings catalogs)
           → TrueForgeUI (layout="sidebar")
```

[`App.tsx`](src/App.tsx) owns product chrome only:

- auth gate / welcome / logout (`authFetch`, `authSession`)
- boot: first model → `defaultAgentSpec`; with no models, `TrueForgeUI` shows its first-run onboarding (connect a model, then optional MCPs)
- `<TrueForgeUI server={{ type: 'trueforge', baseUrl: '/', fetch: authAwareFetch }} />`

Chat, agent library, and settings catalogs are composed inside the UI SDK plugin —
the host does **not** call `createTrueForgeServer` or maintain harness adapters.

## Local development

Run the commands below from the **repository root**. Follow the [workspace setup](../../CONTRIBUTING.md#setup)
first. The API and controller both load `packages/trueforge/.env`, even in standalone mode. On a new checkout,
copy [the example](../trueforge/.env.example) there if the file is missing.

**Standalone** uses SQLite and runs migrations on startup. No Postgres or Redis is needed.

```bash
pnpm standalone:dev
```

**Distributed** mode requires a service key. Follow the [multi-replica setup](../../CONTRIBUTING.md#multi-replica-postgres--redis)
and start Postgres and Redis in one terminal.

```bash
pnpm dev:infra
```

In another terminal, confirm that `DATABASE_URL` or the `POSTGRES_*` settings point at your local development
database. `DATABASE_URL` takes precedence. Once Postgres is ready, apply any [pending migrations](../../CONTRIBUTING.md#migrations)
before starting the app. In development the server reports pending Postgres migrations without applying them.

```bash
pnpm migrate
pnpm dev
```

Open `http://localhost:3000` in your browser. Vite serves the UI from source (edits hot-reload) and
proxies `/api/*` to `VITE_SERVER_URL` (default `http://localhost:8790`).
Set `FRONTEND_PORT` in the shell to move Vite off `:3000`.
For OAuth callbacks, set `PUBLIC_BASE_URL` in `packages/trueforge/.env` to the browser origin
(e.g. `http://localhost:3000`). Vite uses `strictPort` — if that port is
already bound, dev exits instead of picking another. Proxy wiring lives in
[`vite.config.ts`](vite.config.ts). The Artifacts page shows when the server
reports `artifacts.status=enabled` (from the `ARTIFACTS` env feature flag).

`predev` / `prebuild` / `pretypecheck` build `@truefoundry/trueforge-sdk` and
`@truefoundry/trueforge-ui` first so clean checkouts do not rely on stale `dist/`.

### Auth

[`authFetch.ts`](src/authFetch.ts) wraps `fetch`: on HTTP 401 it holds other requests, calls
`POST /api/v1/auth/refresh` once ([`authRefresh.ts`](src/authRefresh.ts), shared across tabs), retries the
failed request, and redirects to login only when refresh fails.
[`authSession.ts`](src/authSession.ts) probes `/me` with a client that refreshes but never redirects, so the
welcome screen can show before login. Logout chrome appears when `me().data.type` is
`oidc-connected`. Pass the auth-aware `fetch` into
`server={{ type: 'trueforge', fetch }}` so the built-in Harness adapter shares the same
session cookies.

### Server adapter (in the UI package)

Harness ↔ `AgentUIServer` mapping lives in
[`@truefoundry/trueforge-ui/plugins/trueforge-agent-server-adapter`](../trueforge-ui/src/plugins/trueforge-agent-server-adapter/).
Hosts that need the factory outside `<TrueForgeUI />` can import
`createTrueForgeAgentUIServer` from that subpath.

## Production

There is no frontend image. `pnpm build` writes `dist/` plus `.br`/`.gz` siblings
(`vite-plugin-compression2`) that the server serves from `FRONTEND_DIR`, sharing one origin with the API.
The Monaco workers land outside Vite's asset pipeline and cannot be precompressed, so the server gzips
those on the fly.

```bash
docker compose up --build   # UI + API on http://localhost:8791
```

## Gaps

| Item                                  | Status                                   |
| ------------------------------------- | ---------------------------------------- |
| Subscribe turn SSE                    | Deferred (route defined, not registered) |
| Attachments / sandbox download        | Off                                      |
| Session `type` / `created_by_subject` | Soft — not required for this FE          |
| `turn.created.created_by`             | Soft — stream adopt tolerates missing    |

## Scripts

| Script           | Action                        |
| ---------------- | ----------------------------- |
| `pnpm dev`       | Vite dev server               |
| `pnpm build`     | Typecheck + production bundle |
| `pnpm typecheck` | `tsc --noEmit`                |
| `pnpm test`      | Auth unit tests               |

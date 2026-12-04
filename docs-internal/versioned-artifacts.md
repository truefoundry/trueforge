# Versioned artifacts

Status: proposed design. For quick review.

## 1. Problem

Agents regularly produce HTML pages (reports, dashboards, one-pagers) and Markdown documents. Today those files live only in the session sandbox: they can be previewed in the chat file-preview panel, but they cannot be shared and they disappear when the sandbox is torn down.

Users need a way to turn a file from a session into a stable, shareable page that outlives the sandbox and can be updated over time.

## 2. Solution overview

Introduce **artifacts**: tenant-scoped, versioned, named collections of files that live outside any sandbox.

- An **artifact** is a stable logical entity (stable id + slug) with metadata and an append-only list of versions.
- An **artifact version** is an immutable snapshot of one or more files, written in a single push.
- Multiple sessions can read an artifact and push new versions on top of it.
- File bytes live in an object store (S3 or local FS); metadata lives in the TrueForge DB.
- Pushing and pulling are optional — not every sandbox file becomes an artifact.

```text
sandbox file ──push_artifact──▶ artifact v3 (immutable)  ──serve──▶ stable shareable page
                                   ▲                                  (outlives sandbox)
other session ──pull_artifact──────┘ clone v2 into sandbox
```

## 3. Data model

```ts
Artifact {
  id: string;            // stable, tenant-unique
  tenant_id: string;
  slug: string;          // human/url-friendly, unique per tenant
  title: string;
  created_by_subject_id: string;   // user/principal who first created the artifact
  created_by_session_id: string;
  latest_version: number;
  created_at, updated_at;
}

ArtifactVersion {
  artifact_id: string;
  version: number;             // 1-based, monotonic
  created_by_session_id: string;
  created_by_turn_id?: string;
  entrypoint: string;          // e.g. "index.html" — the page to render
  file_count: number;
  total_bytes: number;
  created_at;
}

// Not in DB: derived on read by listing the version's prefix in the object store (§5.1)
ArtifactFile {
  path: string;                // relative path within the version (the key suffix)
  size_bytes: number;          // from the object listing
  content_type: string;        // derived from the extension (same allowlist as §7)
}
```

There is no per-file table. A version's files are exactly the objects under its prefix, and the object key is derived from `(tenant_id, artifact_id, version, path)`, so nothing needs to be looked up to serve a file. `sha256` is not kept; nothing reads it (see the dedup open question in §12).

Versions are immutable. "Updating" an artifact means pushing a new version; the previous ones remain addressable. Stored via a new `IArtifactStore` with Postgres + SQLite implementations, following the existing store pattern.

Uniqueness is scoped to the tenant, not global — enforced by a composite constraint `UNIQUE (tenant_id, slug)`. Two tenants may each have a `q3-revenue-dashboard`; they are distinct rows. The opaque `id` remains globally unique. The slug is derived from `title` on first push (lowercased, hyphenated); on collision within the tenant the push either targets the existing artifact (new version) or is suffixed (`-2`) — resolved in §8 by whether the caller passed an existing slug.

## 4. DB schema

Postgres below. SQLite uses the same tables; `jsonb` is a JSON blob and `timestamptz` is an ISO timestamp, matching `agent` and `session`. No foreign key to `session` — an artifact outlives the session that created it.

```text
artifact
  id                      text PK            -- ULID
  tenant_id               text NOT NULL
  slug                    text NOT NULL
  title                   text NOT NULL
  created_by_subject      jsonb NOT NULL     -- same Subject doc as agent/session (subject_id, subject_type, subject_display_name)
  created_by_session_id   text NOT NULL
  latest_version          integer NOT NULL   -- latest committed version; 0 until the first commit
  created_at              timestamptz NOT NULL
  updated_at              timestamptz NOT NULL
  UNIQUE (tenant_id, slug)

artifact_version
  artifact_id             text NOT NULL  REFERENCES artifact(id) ON DELETE CASCADE
  version                 integer NOT NULL   -- 1-based, monotonic
  status                  text NOT NULL      -- pending | committed | failed
  created_by_session_id   text NOT NULL
  entrypoint              text NOT NULL
  file_count              integer NOT NULL
  total_bytes             bigint NOT NULL
  created_at              timestamptz NOT NULL
  PRIMARY KEY (artifact_id, version)
```

Indexes: `(tenant_id, updated_at DESC)` for the UI list, `(tenant_id, created_by_session_id)` for the this-session filter, `(artifact_id, status)` to find the latest committed version.

Files are not in the DB (§3, §5.1). A push allocates the next version as `max(version) + 1` and inserts it as `pending`; a primary-key conflict from a concurrent push retries with the next number. After the files are written, one transaction sets `committed`, fills `file_count` / `total_bytes`, and sets `artifact.latest_version = GREATEST(latest_version, version)`, so a late commit of an older version cannot move latest backwards. `failed` rows are left for cleanup, their numbers are never reused, and they never become `latest_version`.

## 5. Storage backends

One `IArtifactObjectStore` interface, two implementations. The backend is chosen by `ARTIFACTS_STORAGE=s3|local`, independent of `STANDALONE` and of the sandbox type (§6 covers which combinations work).

The store interface is storage, not a transfer protocol. Direct-to-sandbox URLs exist only where the sandbox cannot see the files (remote sandbox + S3). Local mode does not presign.

```ts
interface ArtifactUploadTarget {
  url: string; // remote sandbox uploads bytes here
  method: 'PUT' | 'POST';
  headers: Record<string, string>; // sandbox must send these exactly (content-type, content-length)
  expiresAt: string;
}

interface ArtifactDownloadSource {
  url: string;
  headers?: Record<string, string>;
  expiresAt: string;
}

interface IArtifactObjectStore {
  // Files of one version, from the object store (this replaces a per-file DB table).
  listObjects(prefix): Promise<{ key: string; size: number }[]>;
  statObject(key): Promise<{ size: number; contentType?: string } | undefined>;
  deletePrefix(prefix): Promise<void>; // cleanup of failed versions

  // Same host as the sandbox. The controller moves the bytes; no URL is issued.
  importFromHostPath(key, hostPath, opts: { contentType: string; maxBytes: number }): Promise<void>;
  exportToHostPath(key, hostPath): Promise<void>;

  // Remote sandbox. S3 only; local FS does not implement these.
  createUploadTarget?(key, opts: { contentType: string; sizeBytes: number }): Promise<ArtifactUploadTarget>;
  createDownloadSource?(key): Promise<ArtifactDownloadSource>;
}
```

- **Local FS** — `importFromHostPath` / `exportToHostPath` are a `copyFile` between the sandbox directory (already on the host under `LOCAL_SANDBOX_ROOT_PARENT`) and `ARTIFACTS_ROOT/{key}`. The controller does the copy after checking the source stays inside that sandbox root and the destination is the exact key. The sandbox is not given the artifacts directory and is not asked to HTTP-upload to the controller.
- **S3** — `importFromHostPath` / `exportToHostPath` read or write the host path and talk to S3 from the controller (used with a local sandbox). `createUploadTarget` / `createDownloadSource` return a presigned PUT/GET the sandbox calls directly (used with a remote sandbox). A presigned PUT cannot enforce a maximum size, so the upload target signs the exact `content-length` (known from the sandbox before upload) and the `content-type`; S3 rejects any other body.

### 5.1 Key layout

```text
{prefix}/{tenant_id}/{artifact_id}/v{version}/{path}

artifacts/
  acme/
    01JC8Z…/                  # artifact id of slug q3-revenue-dashboard
      v1/
        index.html
        assets/styles.css
      v2/
        index.html
        assets/styles.css
        assets/chart.js
```

- The key uses `artifact_id`, not the slug, so a slug change never moves objects. Local FS uses the same tree under `ARTIFACTS_ROOT`.
- `path` is validated before any key is built: no `..`, no leading `/`, no empty segments, no backslashes, length cap.
- A version's files are everything under `v{n}/`. A failed push leaves objects only under its own prefix; version numbers are never reused, so they cannot appear in a committed version. A cleanup job calls `deletePrefix` for `failed` versions.

### 5.2 S3 setup

One bucket per deployment (for example `trueforge-artifacts-<env>`). Tenants are separated by key prefix and server-side authorization, not by bucket or per-tenant IAM.

1. **Create the bucket** in the deployment's region. Block Public Access on, ACLs disabled (bucket owner enforced), default encryption SSE-S3 (or SSE-KMS if required). Leave bucket versioning off; versions are in the key. No CORS rule: browsers never call S3, because the controller serves pages (§9).
2. **Grant the controller identity** on `arn:aws:s3:::<bucket>/artifacts/`*: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`; and `s3:ListBucket` on the bucket with a condition limiting `s3:prefix` to `artifacts/*`. Use the SDK default credential chain (for example an IAM role for the service account). Presigned URLs are signed with this identity and stop working when its credentials expire, so the TTL stays short (5–10 minutes).
3. **Configure the controller:**

```text
ARTIFACTS_STORAGE=s3
ARTIFACTS_S3_BUCKET=trueforge-artifacts-prod
ARTIFACTS_S3_REGION=us-east-1
ARTIFACTS_S3_ENDPOINT=            # optional, S3-compatible stores such as MinIO
ARTIFACTS_S3_PREFIX=artifacts/
ARTIFACTS_TRANSFER_URL_TTL_SECONDS=600
```

1. **Check sandbox reach.** A remote sandbox must be able to reach `<bucket>.s3.<region>.amazonaws.com` (or the custom endpoint) and have `curl` (or the existing Python path). If sandbox egress is restricted, allow that host.

Local mode only needs `ARTIFACTS_STORAGE=local` and `ARTIFACTS_ROOT`.

## 6. Transfer & security

Who moves the bytes depends on whether the sandbox shares a filesystem with the controller. The storage backend (`ARTIFACTS_STORAGE`) and the sandbox type vary independently:

| Sandbox | Storage  | Who moves bytes                                                          |
| ------- | -------- | ------------------------------------------------------------------------ |
| local   | local FS | Controller `copyFile` (`importFromHostPath` / `exportToHostPath`)        |
| local   | S3       | Controller reads or writes the sandbox host path and talks to S3         |
| remote  | S3       | Sandbox, using a presigned URL; bytes do not pass through the controller |
| remote  | local FS | Not supported in v1; the tool returns an error                           |

Push (`push_artifact`):

```text
agent calls push_artifact(paths, entrypoint)         [server-side tool handler]
  -> stat each path in the sandbox (exists, size); map to version-relative paths
  -> validate limits & file types (§7)
  -> DB tx: create artifact if the slug is new; version = max+1; insert artifact_version (pending)
  -> local sandbox:  importFromHostPath(key, hostPath) per file
  -> remote sandbox: createUploadTarget(key, {contentType, sizeBytes}) per file;
                     controller execs curl in the sandbox (URL passed via env);
                     sandbox PUTs directly to S3
  -> listObjects(v{n}/) must equal the expected paths and sizes
  -> DB tx: committed, file_count, total_bytes, latest_version = GREATEST(latest_version, n)
  -> return { slug, version, url }
  on any failure: mark the version failed; best-effort deletePrefix
```

Pull (`pull_artifact`):

```text
agent calls pull_artifact(slug, version?, dest)
  -> resolve artifact by (tenant, slug); version defaults to latest_version; must be committed
  -> listObjects(v{n}/)
  -> local sandbox:  exportToHostPath(key, destHostPath/path) per file
  -> remote sandbox: createDownloadSource(key) per file; controller execs curl -o into dest/path
  -> return the file list
```

Security properties:

- Local copy source must resolve inside the current sandbox root; destination must be the allocated artifact key. The sandbox never receives `ARTIFACTS_ROOT`.
- Remote transfer URLs are per-object, single-method, short TTL, and bound to the exact content type and length, scoped to that key.
- A transfer URL is minted and used inside the tool handler. It is never returned to the model, passed to the sandbox through the model, or logged; `X-Amz-Signature` and similar query parameters are redacted in logs and traces.
- Tenant/session authorization happens before any copy or URL is issued.
- Version commit only happens after the listing matches the expected paths and sizes.

## 7. Restrictions

Enforced server-side at push time (configurable, with sane defaults):

- max files per version (e.g. 25);
- max bytes per file and per version (e.g. 5 MB / 25 MB);
- allowed content types / extensions (html, md, css, js, json, images, svg — deny executables/archives by default);
- max versions per artifact (prune or reject beyond a cap);
- entrypoint must be one of the pushed files.

## 8. Agent tools

Implemented as a built-in `AgentCapability` (a `LocalToolMCP` tool set), like `WebSearch`. Tool handlers run server-side with sandbox + store access. Exposed only when the capability is enabled for the agent.

- `list_artifacts` — list artifacts visible to the tenant. Supports a `this_session_only` filter (artifacts created in the current session) plus a slug filter. Returns metadata + shareable URL, not bytes.
- `push_artifact` — push one or more sandbox files as a new version of a new or existing artifact (by slug). Args: `slug?`, `title?`, `paths`, `entrypoint`. Returns the new version number and shareable URL.
- `pull_artifact` — clone an artifact version's files into the sandbox at a target dir. Args: `slug`, `version?` (defaults to latest), `dest`.

## 9. Serving / UI

- Each artifact version is served at a stable URL (e.g. `/artifacts/{slug}` for latest, `/artifacts/{slug}/v{n}` for a pinned version) that renders the `entrypoint`. Who may open that URL is §10.
- The controller serves the bytes: it resolves tenant → artifact → committed version, derives the key, and streams `GetObject`. It sets `Content-Type` from the extension, `X-Content-Type-Options: nosniff`, and a restrictive CSP. Presigned URLs are only for sandbox transfers and never reach the browser, so S3 needs no CORS rule. Markdown is rendered.
- Cache headers: `/artifacts/{slug}` (latest) is revalidated; `/artifacts/{slug}/v{n}` is immutable and cacheable.
- A list endpoint (backing `list_artifacts`) lets the UI show artifacts generated by a session/agent and link to their pages and version history.

## 10. Sharing

v1 sharing is a link inside the tenant. There is no public link and no per-user grant (session `access_control` grants are not reused).

- **Who can open it.** Any authenticated user in the artifact's tenant. The tenant comes from the request, so the URL stays `/artifacts/{slug}` with no tenant segment (`WHERE tenant_id = ctx.tenant AND slug = :slug`). Another tenant gets 404. `list_artifacts` and `pull_artifact` use the same rule.
- **Who can publish.** Any session in that tenant that knows the slug can `push_artifact` a new version. v1 does not limit updates to the creator.
- **Two links.** `/artifacts/{slug}` follows `latest_version` — this is the link the UI copies, so recipients see updates. `/artifacts/{slug}/v{n}` is pinned and stays on that version.
- **What the link gives.** The rendered page (entrypoint and its relative assets). It does not expose the sandbox, the session transcript, or object-storage credentials. Editing means pull into a session, then push a new version.

Not in v1: unauthenticated or expiring links, sharing with specific users, and revoking a link without deleting the artifact. A later public link would use the opaque `id` (`/a/{id}`), not the tenant-scoped slug.

## 11. Non-goals (v1)

- Public/unauthenticated links and per-user grants (§10).
- Rich diffing or merge across versions (versions are independent immutable snapshots).
- Editing artifacts outside a session (no standalone editor).
- Deleting individual files within a version (only whole-version pushes).
- Arbitrary static-site hosting / server-side execution of artifact code.

## 12. Open questions

- Storage granularity: one object key per file (enables direct per-asset serving + dedup, but N uploads per push) vs. a single bundled archive per version (one upload, but the controller must unpack/serve it)? A staging-archive hybrid (upload one archive, controller unpacks into per-file keys on commit) is a possible middle ground.
- Dedup: content-addressed storage keys to share identical files across versions?
- Retention: hard cap on versions vs. TTL-based pruning?
- Should an artifact be single-entrypoint only, or support multi-page sites in v1?
- Browser auth for `/artifacts/...`: API clients use Bearer tokens, which a plain browser navigation and its asset requests cannot send. How does the page and each relative asset authenticate?
- Same-origin risk: agent-written JS on the app's origin can call the API as the viewer. CSP `sandbox` contains it but interacts with the auth question above; a separate origin is the alternative.
- Remote sandbox with local FS storage is unsupported in v1. Relay through the existing `SandboxProvider.downloadFile` / `uploadFile` if that combination is needed.
- Object storage other than S3 (GCS, Azure Blob) is out of scope for v1; the interface does not preclude it.

## 13. Work breakdown (1 issue = 1 PR)

Each PR includes its own tests and a `.changeset` entry where it changes a published package. Order follows dependencies; items at the same depth can run in parallel.

```text
A1 ──┬─▶ A3 ──▶ A4 ──▶ A5 ──┬─▶ A8 (UI)
A2 ──┘                      ├─▶ A7 (serve)
                            └─▶ A9 (S3) ──▶ A10 (remote transfer)
A6 (limits) feeds A4;  A7 needs A1+A2;  A11 (docs) last
```

| #   | Issue                                                                | Scope                                                                                                                                                                                                                                                                                                         | Depends on                  | Done when                                                                                          |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------- |
| A1  | DB schema + `IArtifactStore`                                         | Postgres + SQLite migrations for `artifact`, `artifact_version` (§4); Zod schemas; store with create-pending-version (`max+1`, retry on conflict), commit-version (`GREATEST` on `latest_version`), mark-failed, get by slug/id, list (tenant, session filter, paging). Store contract tests run on both DBs. | —                           | Both DBs pass the same contract suite                                                              |
| A2  | `IArtifactObjectStore` + local FS backend                            | Interface (§5); local impl with `listObjects` / `statObject` / `deletePrefix` / `importFromHostPath` / `exportToHostPath`; `ARTIFACTS_STORAGE` and `ARTIFACTS_ROOT` config; key layout (§5.1); traversal-safe key and path handling.                                                                          | —                           | Round-trip a file; traversal attempts rejected                                                     |
| A3  | Local sandbox host-path access                                       | Way for the controller to resolve a sandbox path to a host path for the local provider only (reuse `resolveInSandboxRoot`); remote providers report unsupported.                                                                                                                                              | —                           | A path outside the sandbox root is rejected                                                        |
| A4  | `ArtifactService` (push/pull core, local)                            | Orchestrates A1+A2+A3: slug derive/collision (§3), pending → copy → `listObjects` check → commit, pull into sandbox dir, failed-version cleanup (`deletePrefix`). No tools or HTTP yet.                                                                                                                       | A1, A2, A3, A6              | Service-level tests: new artifact, new version, pull, mid-push failure leaves no committed version |
| A5  | Agent capability: `list_artifacts`, `push_artifact`, `pull_artifact` | `AgentCapability` + `LocalToolMCP` tool set, instructions block, wiring in session resources; `this_session_only` filter; capability on/off flag.                                                                                                                                                             | A4                          | An agent in standalone pushes then pulls a file in an e2e test                                     |
| A6  | Restrictions module                                                  | Pure validation for §7: file count, per-file / per-version bytes, allowed types, entrypoint in file set, version cap; config defaults and typed errors surfaced as tool errors.                                                                                                                               | —                           | Table-driven unit tests                                                                            |
| A7  | Serving endpoint                                                     | Authenticated route for `/artifacts/{slug}` and `/artifacts/{slug}/v{n}` (§9); serves entrypoint and relative assets by `path`; content-type, `nosniff`, restrictive CSP; Markdown rendered.                                                                                                                  | A1, A2                      | HTML page with CSS/JS asset loads in a browser; cross-tenant slug returns 404                      |
| A8  | List/get REST API + UI                                               | OpenAPI routes for list/get artifact and versions; session UI shows artifacts from the session, copies the latest link, and links to pinned versions (§10). Split into API PR and UI PR if large.                                                                                                             | A5 (or A1 for API only), A7 | UI lists session artifacts, copies the latest link, and opens the page                             |
| A9  | S3 object store                                                      | S3 impl of `IArtifactObjectStore` including `importFromHostPath` / `exportToHostPath` and `createUploadTarget` / `createDownloadSource` (presigned, per-key, TTL, signed content-type and content-length); S3 config (§5.2); store contract suite reused from A2. Includes a short bucket/IAM setup note.     | A2                          | Contract suite passes against S3 (MinIO in CI)                                                     |
| A10 | Remote-sandbox transfer                                              | Service path for non-local sandboxes: mint targets, sandbox uploads/downloads by exec (URL passed via env), controller verifies with `listObjects` before commit; URL redaction in logs and traces; error for remote sandbox + local FS (§6).                                                                 | A4, A9                      | Daytona-style sandbox push/pull works end to end                                                   |
| A11 | Docs                                                                 | Mintlify page for agent artifacts (tools, limits, URLs).                                                                                                                                                                                                                                                      | A5, A7                      | Page published                                                                                     |

Suggested first picks: **A1, A2, A6** start immediately and do not touch each other. A3 is a small independent change that unblocks A4.

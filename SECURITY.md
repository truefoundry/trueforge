# Security Policy

## Deployment modes and trust boundaries

TrueForge runs in two topologies, and what counts as a vulnerability differs between them.

**Standalone (`STANDALONE=true`, the default).** A single process backed by SQLite, with no identity
provider. Every request is authenticated as the same built-in admin, so there is no second principal to
isolate. Sessions in one standalone process are mutually trusted: they share the host account, and the
local sandbox exists to protect the host from agent-run code, not to isolate sessions from one another.
Reaching another local session's data, sandbox paths, or Code Mode sockets is therefore expected and out
of scope. Escaping the sandbox policy to reach the host account stays in scope.

**Distributed (`STANDALONE=false`).** Postgres and Redis with OIDC or TrueFoundry authentication. Tenants,
users, and sessions are separate principals, so cross-tenant, cross-user, and cross-session access is in
scope.

## Reporting a vulnerability

Please do **not** report security vulnerabilities through public GitHub issues, discussions, or pull requests.

Instead, report them privately through one of these channels:

- **Vulnerability Disclosure Program (preferred): [vdp.truefoundry.com](https://vdp.truefoundry.com)** — this repository is in scope. The VDP page covers program scope, safe harbor, and disclosure expectations.

Please include as much of the following as you can:

- A description of the vulnerability and its impact.
- Steps to reproduce, or a proof of concept.
- Affected versions or deployment modes (standalone / multi-replica / Helm).
- Any suggested mitigations.

## What to expect

- We will acknowledge your report within **3 business days**.
- We will keep you informed as we investigate and work on a fix.
- We will credit you in the release notes when the fix ships, unless you prefer to remain anonymous.

## Supported versions

Security fixes are applied to the latest release. We recommend always running the most recent version.

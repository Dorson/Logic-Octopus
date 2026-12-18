# Local Development API Security

The `/api/patch_code` and `/api/rollback_code` routes exist only for local development. They are disabled when `NODE_ENV=production`.

## Default boundary

- Development binds to `127.0.0.1` unless `HOST` is explicitly configured.
- Production retains the `0.0.0.0` default so hosted deployments can receive traffic.
- The edit API requires the TCP client address to be loopback and an exact same-origin HTTP request using a loopback host and the configured application port. Spoofed `Origin`/`Host` headers from LAN or public clients are rejected even when `HOST=0.0.0.0` is explicitly configured.
- The development index response issues a host-only `HttpOnly; SameSite=Strict` session cookie. The secret is not injected into browser JavaScript.
- The session value is generated randomly per server process unless a `DEV_SECRET` of at least 32 base64url characters is supplied (`A-Z`, `a-z`, `0-9`, underscore, or hyphen).
- JSON request bodies are limited to 1 MB, request/header timeouts are bounded, and the API remains rate-limited.

## File mutation boundary

The edit API accepts only normalized `.js` and `.ts` paths under `src/`. It rejects absolute paths, traversal segments, hidden/configuration paths outside the source tree, canonical paths outside the project root, and hard-linked targets.

Patch validation happens before the source is replaced. Backups and updates use temporary files plus atomic rename. Rollback validates the backup as a regular file inside the project directory before reading it.

The browser client sends same-origin requests; the browser automatically attaches the HttpOnly session cookie. No API key or development secret is included in the static production bundle.

For remote development, prefer a trusted SSH tunnel to a loopback-bound server rather than exposing the source-editing API on a LAN interface.

# Security

## Model

whetstone runs a local HTTP daemon and spawns `claude -p`. Its defenses:

- Binds to `127.0.0.1` only. Port 47821, falling back to a free port.
- A per-install random token (`~/.claude/whetstone/token`, mode 0600) is required on every request: header for fetches, `?t=` once for the page, then a `SameSite=Strict; HttpOnly` cookie.
- The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding). Any `Origin` header must be the daemon's own. No CORS headers are sent.
- Strict Content Security Policy (`script-src 'self'`, no inline script or style), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- Config writes are validated against an allowlist of keys and types.
- Model output is rendered as text, never as HTML.
- Learner answers go to the grader as quoted JSON data, and the grader is told to ignore instructions inside them.
- Paths matching `exclude` (default `.env*`, `*.pem`, `*.key`, `secrets/`, …) are stripped from repo maps and diffs before any model call. Evidence citations to excluded or out-of-repo paths are rejected.
- Headless calls run with `--tools ""`, `--strict-mcp-config`, no session persistence and `WHETSTONE_INTERNAL=1`, so hooks cannot recurse.

## Reporting

Please report vulnerabilities privately through GitHub Security Advisories on this repository rather than a public issue. Include steps to reproduce. We aim to respond within 7 days.

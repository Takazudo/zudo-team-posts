# Unreleased

Optional site password gate (`SITE_GATE=password` with the `SITE_PASSWORD` secret, `SITE_ASSETS` and `SITE_GATE_LIMIT`). The gate runs before every route and static file, grants entry only, fails closed when misconfigured and stays off when `SITE_GATE` is unset. A catch-all route lets the runtime serve unclaimed static files behind the gate; with the gate off it answers a bare 404 as before.

# 0.1.0 (unreleased)

First candidate with team SSR, identity, writing, REST/MCP and notifications. Migration 0006 adds opt-in guest access to individually approved revisions.

License original package code under MIT and include third-party notices.

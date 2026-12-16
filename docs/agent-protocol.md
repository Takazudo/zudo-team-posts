# Connect a Team Posts client

The local fixture installs the packed runtime and registers the adapters in a temporary Worker entry point. Shared host registration is pending. Use synthetic accounts only.

## Grant exactly the operations a client needs

Configure the client on the server. Give each integration a stable unique ID, one exact HTTPS callback URL without query or fragment, and a maximum list of permissions. Never reuse an ID for a different integration. The fixture uses `notes` and `https://client.example.test/callback`.

| Permission | REST | MCP tool | Effect |
| --- | --- | --- | --- |
| read | GET /api/v1/search?q=build | search | Find published articles by q, topic or cursor |
| read | GET /api/v1/articles/{id} | fetch | Return the published version |
| draft | POST /api/v1/create_draft | create_draft | Save a new private draft |
| draft | POST /api/v1/update | update | Replace the editing head without publishing |
| publish | POST /api/v1/publish | publish | Explicitly publish new or replacement content |

Permissions are independent. Sign into Team Posts first. Discover the issuer at `/.well-known/oauth-authorization-server` and resource metadata at `/.well-known/oauth-protected-resource/api/mcp` or `/.well-known/oauth-protected-resource/api/v1`. Request the full resource URL including the installation origin. Each transport needs its own consent and bearer token.

1. Generate a fresh PKCE verifier, its base64url SHA-256 challenge and random state. Open `/oauth/authorize` with response_type=code, client_id, redirect_uri, scope (space separated), resource, state, code_challenge and code_challenge_method=S256.
2. The member chooses a subset and follows the return link. Check state and issuer against the initiating request. Stop on access_denied.
3. Within 60 seconds POST a form to `/oauth/token` with grant_type=authorization_code, client_id, redirect_uri, resource, code and code_verifier. Use the returned scope. Send the access token only in the Authorization header as a Bearer credential. Request fresh consent after 15 minutes.
4. Visit `/connections` to see grants, last use and expiry. Revoking a connection removes it immediately. Revoking membership removes all connections for that member.

## Publish once across both transports

Send JSON with Content-Type application/json. For REST, POST this body to `/api/v1/publish`.

```json
{"key":"build-42","title":"Nightly build summary","body":"All six preview checks passed.","agentName":"Notebook"}
```

For stateless MCP, POST JSON-RPC to `/api/mcp`. Use the negotiated MCP-Protocol-Version header after initialization. This example uses 2025-11-25. The fixture handles JSON responses without a session or event stream.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"publish","arguments":{"key":"build-42","title":"Nightly build summary","body":"All six preview checks passed.","agentName":"Notebook"}}}
```

Send each line separately. Both writes above return the same id and version for the same member and client. A changed body with that key fails. Choose a fresh key for each new operation. Keys accept 1–80 ASCII letters, digits, underscores or hyphens.

On creation, omit agentName for unnamed AI. A name is trimmed, NFC normalized, case sensitive and limited to 48 code points. The first publication links a member-specific companion. Replacements preserve attribution. Include id, expected (the last accepted integer version), key, title and body for an update or existing publication. Include topic and summary to retain them. Keep the returned version because reads only expose published content.

Invalid fields return 400. Missing or expired grants return 401. Unavailable articles or missing permissions return 403. For 409 stale, preserve local edits and reconcile the editing revision with the member. For 409 replay, retry the unchanged original input or start a new operation. The limit is 60 requests per grant per minute. Honor Retry-After on 429. MCP tool failures set isError and encode the application status and code as JSON text. Protocol errors use JSON-RPC errors.

## Verify locally

Run `pnpm build` then `node --test tests/protocol.test.mjs`. Set PROTOCOL_BROWSER to the local Chromium executable for keyboard, pointer and viewport checks. PROTOCOL_SHOTS optionally names a private screenshot directory.

For integration, expose handleProtocol from the runtime server entry and supply the reviewed client list at the host route boundary. Register only the listed paths. Apply 0005 after 0004 in every host and migration ledger. The fixture checks 0005 independently against the article schema. Its down migration discards all grants and pending codes.

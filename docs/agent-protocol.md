# Connect a zudo-team-posts client

The local, generated and isolated hosts register the same server routes through the ZFB plugin `@takazudo/zudo-team-posts/routes`. The host’s `protocol.tsx` forwards the original request and bindings to `handleProtocol` from `@takazudo/zudo-team-posts/server`. Keep the plugin and wrapper together when upgrading. Do not shadow the registered paths with static content or application pages.

## Grant exactly the operations a client needs

Configure the client on the server. Give each integration a stable unique ID, one exact HTTPS callback URL without query or fragment, and a maximum list of permissions. Never reuse an ID for a different integration. The fixture uses `notes` and `https://client.example.test/callback`.

| Permission | REST | MCP tool | Effect |
| --- | --- | --- | --- |
| any | GET /api/v1/authoring_guide | authoring_guide | Return the writing guide as Markdown |
| read | GET /api/v1/search?q=build | search | Find published articles by q, topic or cursor. Every word of q must match, in any order |
| read | GET /api/v1/articles/{id} | fetch | Return the published version |
| draft | GET /api/v1/articles/{id} | fetch | Return an article that this client created for this member as it was last saved, also before it is published |
| draft | GET /api/v1/list_drafts | list_drafts | List the articles that this client created for this member and that have saved text nobody published yet, ten at a time |
| draft | POST /api/v1/create_draft | create_draft | Save a new private draft |
| draft | POST /api/v1/update | update | Replace the editing head without publishing |
| publish | POST /api/v1/publish | publish | Explicitly publish new or replacement content |

A client never gets an unpublished article that the member wrote or that another client created, and never what somebody typed and didn't save yet.

Set the server-only AGENT_CLIENTS text binding to a JSON array. The default empty list accepts no clients. A list with a mistake admits no client and makes readiness fail. The log of the Worker, or the local terminal, names the entry and the field. For a generated local preview, put a synthetic example on one line in the ignored .dev.vars file and restart the preview.

```text
AGENT_CLIENTS=[{"id":"notes","redirect":"https://client.example.test/callback","scopes":["read","draft"]}]
```

General-purpose MCP clients usually request every scope the server advertises, and a request for a scope the client is not registered for is refused. Register such a client with all three scopes and let the member select fewer on the consent page. Clients that ask for a client ID accept the registered `id`; leave the client secret empty.

Permissions are independent. A signed-out member is asked to sign in before consent. Discover the issuer at `/.well-known/oauth-authorization-server` and resource metadata at `/.well-known/oauth-protected-resource/api/mcp` or `/.well-known/oauth-protected-resource/api/v1`. Request the full resource URL including the installation origin. Each transport needs its own consent and bearer token.

1. Generate a fresh PKCE verifier, its base64url SHA-256 challenge and random state. Open `/oauth/authorize` with response_type=code, client_id, redirect_uri, scope (space separated), resource, state, code_challenge and code_challenge_method=S256.
2. The member chooses a subset and follows the return link. Check state and issuer against the initiating request. Stop on access_denied.
3. Within 5 minutes POST a form to `/oauth/token` with grant_type=authorization_code, client_id, redirect_uri, resource, code and code_verifier. Use the returned scope. Send the access token only in the Authorization header as a Bearer credential. Request `offline_access` as well if your client library needs that scope to keep refresh tokens. It adds no permission and the member doesn't select it.
4. The access token lasts 15 minutes. Before or after it expires, POST a form to `/oauth/token` with grant_type=refresh_token, client_id and refresh_token, and optionally the same resource. Store the new access token and the new refresh token together. Request fresh consent 30 days after the member approved, or when a refresh returns `invalid_grant`.
5. Open Your account → Manage connected apps to see grants, last use and expiry. Choose Manage and then Cancel or Confirm revocation. Revoking a connection stops its access and refresh tokens immediately. Revoking membership removes all connections for that member.

Each refresh token works once. If the answer to a refresh is lost, send the same refresh token again: for one minute, or until the new access token is used, the answer is the same pair. The replaced access token also keeps working for that minute, so parallel calls don't fail. Any later use of an old refresh token looks like theft and removes the connection. Changing `BETTER_AUTH_SECRET`, revoking the member or removing the client from `AGENT_CLIENTS` also ends renewal.

A site behind the [password gate](setup.md#mcp-behind-the-gate) accepts the MCP connection without the shared password. REST clients there still need the site pass on every request.

## Teach the client the notation

`initialize` returns `instructions` that name the notation and ask the client to call `authoring_guide` before its first write. The guide is the same text as the public [notation page](https://zudo-team-posts.zudolab.dev/notation.html). It holds no team data, so every valid grant may read it whatever its permissions. The `body` parameter of the writing tools carries a short summary for clients that skip the guide. All of these come from `src/notation.ts`, which the parser also uses.

A client keeps the tool list it read when it connected. After an upgrade, refresh the connection in the client. In ChatGPT, open the zudo-team-posts connection in the settings, choose Refresh, and start a new chat.

## Publish once across both transports

Send JSON with Content-Type application/json. For REST, POST this body to `/api/v1/publish`.

```json
{"key":"build-42","title":"Nightly build summary","body":"All six preview checks passed.","agentName":"Notebook"}
```

For stateless MCP, POST JSON-RPC to `/api/mcp`. Use the negotiated MCP-Protocol-Version header after initialization. Use a client approved for publication for the example above. This example uses 2025-11-25. The Worker handles JSON responses without a session or event stream.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"publish","arguments":{"key":"build-42","title":"Nightly build summary","body":"All six preview checks passed.","agentName":"Notebook"}}}
```

Send each line separately. Both writes above return the same id and version for the same member and client. A changed body with that key fails. Choose a fresh key for each new operation. Keys accept 1–80 ASCII letters, digits, underscores or hyphens.

**Show AI names and icons** is off by default, including after an upgrade. An administrator can turn it on under Team settings → Connected apps. Refresh the MCP tool list after a change. While off, `create_draft` and `publish` omit `agentName` from discovery. REST and MCP still validate a name sent with a new article by an older client. It counts toward the request fingerprint, but the post stays unnamed even if the setting changes. Retry with the original arguments and key. Existing names reappear when enabled. While off, `agent` is null, searches skip AI names, and `isAgent` and the responsible member remain available. Neither interface returns companion portraits.

On creation, omit agentName for unnamed AI. A name is trimmed, NFC normalized, case sensitive and limited to 48 code points. The first publication links a member-specific companion. Replacements preserve attribution. Include id, expected (the last accepted integer version), key, title and body for an update or existing publication. Include topic and summary to retain them. `fetch` returns the text of an article together with the `version` to send as expected, and `published`, the version that readers see or null. Members can add pictures to the draft of a client. Keep their `asset:` links in the text to keep the pictures. A client can't add any.

Invalid fields return 400. The `message` names the argument, or the line of the body and the fix, for example `Line 3: :::note is not closed. Add ::: on its own line after the content`. Nothing is saved, so correct the text and send it again. Missing or expired grants return 401. Unavailable articles or missing permissions return 403. The `message` of a 403 or 409 says what happened. For 409 stale, somebody saved a newer version: fetch the article again, bring your changes into that text and send it with the new version. A version is saved in Git before the answer comes. 503 `checking` means that the outcome is not known yet: send the same request with the same key again until it answers otherwise. 503 `unsaved` means that nothing was saved; the same request can be tried later. 409 `stopped` needs an administrator. For 409 replay, retry the unchanged original input or start a new operation. The limit is 60 requests per grant per minute. Honor Retry-After on 429. MCP tool failures set isError and encode the application status and code as JSON text. Protocol errors use JSON-RPC errors.

## Verify locally

Run `pnpm build` then `node --test tests/protocol.test.mjs`. With `PROTOCOL_BROWSER=1` it also opens the consent and connection pages in Chromium for keyboard, pointer and viewport checks. PROTOCOL_SHOTS optionally names a private screenshot directory.

Run `node packages/create-zudo-team-posts/test/consumer.js --browser` to install the packed CLI and runtime through the synthetic registry, repeat the protocol suite against the generated Worker and compare browser captures. Run `node ops/isolated/build.mjs --fixture` to check the synthetic isolated installation.

`/ready` returns 503 until every migration listed by `@takazudo/zudo-team-posts/migrations` is installed with its checksum. The 0005 down migration discards connections and pending codes while preserving existing articles. The 0012 down migration keeps connections, but each one ends when its current access token expires.

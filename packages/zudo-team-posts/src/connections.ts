import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { StudioMark } from "./studio.js";
import {
	type Bindings,
	hasSecret,
	type Identity,
	identity,
	issueCode,
	redeem,
	sameOrigin,
} from "./auth.js";
import { brandHead, connectionCodeError, connectionSignIn } from "./account.js";
import { gateMessages, mcpSignInAllowed, type SiteAccess } from "./gate.js";
import type { Grant } from "./domain.js";

import { type Client, clientFor, permissions } from "./registry.js";
const resources = ["/api/mcp", "/api/v1"];
const offlineAccess = "offline_access";
const tokenLife = 900000;
const connectionLife = 30 * 86400000;
const retryWindow = 60000;
const metadata = "/.well-known/oauth-protected-resource";
export const headers = {
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "same-origin",
	"X-Content-Type-Options": "nosniff",
	Vary: "Authorization, Cookie, Origin",
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
export function error(
	status: number,
	code: string,
	extra: Record<string, string> = {},
) {
	return Response.json(
		{ error: code },
		{ status, headers: { ...headers, ...extra } },
	);
}
const invalid = () => error(400, "invalid_request");
const opaque = () => crypto.randomUUID() + crypto.randomUUID();
const base64url = (bytes: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
async function digest(value: string) {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return base64url(hash);
}
// Renewed tokens are derived, not stored, so that a client repeating a renewal
// whose answer it lost receives the same pair instead of a second one.
async function derive(env: Bindings, kind: string, id: string, turn: number) {
	const bytes = (value: string) => new TextEncoder().encode(value);
	const secret = await crypto.subtle.importKey(
		"raw",
		bytes(env.BETTER_AUTH_SECRET),
		"HKDF",
		false,
		["deriveKey"],
	);
	const key = await crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: new Uint8Array(),
			info: bytes("team-posts connection tokens"),
		},
		secret,
		{ name: "HMAC", hash: "SHA-512" },
		false,
		["sign"],
	);
	return base64url(
		await crypto.subtle.sign("HMAC", key, bytes([kind, id, turn].join(":"))),
	);
}
const accessToken = async (env: Bindings, id: string, turn: number) =>
	(await derive(env, "access", id, turn)).slice(0, 72);
const refreshToken = async (env: Bindings, id: string, turn: number) =>
	[id, turn, await derive(env, "refresh", id, turn)].join(".");
const escapeHtml = (value: string) =>
	value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
function page(title: string, body: string, status = 200) {
	return new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${brandHead}<link rel="stylesheet" href="/team.css"><body><div class="tp account"><header><span class="line">${renderToString(StudioMark())} Team Posts</span></header><main class="flex"><h1>${title}</h1>${body}</main></div></body></html>`,
		{
			status,
			headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
		},
	);
}
function unique(p: URLSearchParams) {
	return new Set(p.keys()).size === p.size;
}
export async function payload(request: Request, limit: number) {
	const reader = request.body?.getReader();
	if (!reader) return "";
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let text = "";
	while (true) {
		const { value, done } = await reader.read();
		if (done) return text + decoder.decode();
		limit -= value.length;
		if (limit < 0) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(value, { stream: true });
	}
}
async function form(request: Request) {
	if (
		!request.headers
			.get("Content-Type")
			?.startsWith("application/x-www-form-urlencoded")
	)
		return;
	const content = await payload(request, 16384);
	if (content === null) return;
	const values = new URLSearchParams(content);
	if (unique(values)) return values;
}
interface Connection {
	id: string;
	member: string;
	client: string;
	redirect: string;
	resource: string;
	scopes: string;
	expires: number;
	ends: number | null;
	offline: number;
	last_used: number | null;
	requests: number;
}
const descriptions = {
	read: "Read published team articles",
	draft: "Create and edit drafts for this app",
	publish:
		"Publish articles to the team, including first-publication notifications",
};
function when(time: number) {
	return new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}
function details(c: Connection) {
	const scopes = permissions.filter((p) => c.scopes.split(" ").includes(p));
	return `<p>${escapeHtml(c.resource)}</p>
 <ul>${scopes.map((p) => `<li>${descriptions[p]}</li>`).join("")}</ul>
 <p>Last used: ${c.last_used ? when(c.last_used) : "never"}<br>Expires: ${when(c.expires)}</p>`;
}
async function connections(request: Request, env: Bindings, member: Identity) {
	const params = new URL(request.url).searchParams;
	const manage = params.get("manage");
	const db = env.DB;
	const post = request.method === "POST";
	const choice = post ? await form(request) : null;
	if (
		post &&
		(!manage || choice?.get("confirm") !== manage || choice.size !== 1)
	)
		return invalid();
	const rows = (
		await db
			.prepare(
				"SELECT id,client,scopes,resource,coalesce(ends,expires) AS expires,last_used FROM tp_connections WHERE member=? AND coalesce(ends,expires)>? ORDER BY 5 DESC",
			)
			.bind(member.id, Date.now())
			.all<Connection>()
	).results;
	const current = rows.find((c) => c.id === manage);
	if (manage && !current)
		return page(
			"Connection unavailable",
			'<p role="alert" tabindex="-1" autofocus>This connection has expired or is no longer available.</p><a href="/connections">Back to connections</a>',
			404,
		);
	if (current && !post) {
		const id = escapeHtml(current.id);
		return page(
			"Manage connection",
			`<section class="box"><h2 tabindex="-1" autofocus>${escapeHtml(current.client)}</h2>
 ${details(current)}
 <p id="consequence">Revoking access stops this connection immediately. Existing articles stay in the team. To reconnect, you’ll need to approve access again.</p>
 <form method="post" class="line"><a href="/connections?focus=${id}">Cancel</a>
 <button class="primary" name="confirm" value="${id}" aria-describedby="consequence">Confirm revocation</button></form></section>`,
		);
	}
	let status = "";
	if (current && post) {
		const result = await db
			.prepare("DELETE FROM tp_connections WHERE id=? AND member=?")
			.bind(current.id, member.id)
			.run();
		if (result.meta.changes !== 1) return error(404, "unavailable");
		status = `<p id="feedback" role="status" tabindex="-1" autofocus>Access revoked for ${escapeHtml(current.client)}.</p>`;
	}
	const cards = rows
		.filter((c) => c !== current)
		.map((c) => {
			const id = escapeHtml(c.id);
			const channel = c.resource.endsWith("/api/mcp") ? "MCP" : "REST";
			const access = escapeHtml(c.scopes.split(" ").join(", "));
			return `<div class="line"><div class="identity"><strong>${escapeHtml(c.client)} · ${channel}</strong>
 <p>${access} · via ${escapeHtml(member.name)}<br>Last used: ${c.last_used ? when(c.last_used) : "never"}<br>Expires: ${when(c.expires)}</p></div>
 <a class="push" href="/connections?manage=${id}" aria-label="Manage ${escapeHtml(c.client)} ${channel} · ${access}"${params.get("focus") === c.id && !post ? " autofocus" : ""}>Manage</a></div>`;
		});
	return page(
		"Connections",
		`${status}<p>Signed in as ${escapeHtml(member.name)}</p>
 <p>Each connection gives one app access on your behalf. Manage a connection to review or revoke its permissions.</p>
 <a href="/account">Personal settings</a><section class="box" aria-label="Connected agents">${cards.join("") || "<p>No active connections.</p>"}</section>`,
	);
}

function redirect(location: string, source?: Response) {
	const response = new Response(null, {
		status: 303,
		headers: { ...headers, Location: location },
	});
	for (const cookie of source?.headers.getSetCookie() ?? [])
		response.headers.append("Set-Cookie", cookie);
	return response;
}
const codeRequestFloor = 2000;
// Your account is behind the site password, so a member who arrives through the
// MCP flow signs in on the authorization page itself. Existing members only.
async function signIn(request: Request, env: Bindings, client: Client) {
	const url = new URL(request.url);
	const sent = url.searchParams.has("sent");
	url.searchParams.delete("sent");
	const back = url.pathname + url.search;
	const view = (status = 200, message?: string) =>
		new Response(
			connectionSignIn({
				client: client.id,
				action: back,
				sent: sent && !message,
				message,
			}),
			{
				status,
				headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
			},
		);
	if (request.method === "GET") return view();
	if (!(await mcpSignInAllowed(request, env))) {
		const limited = view(429, gateMessages.limited);
		limited.headers.set("Retry-After", "60");
		return limited;
	}
	const fields = await form(request);
	const action = fields?.get("action");
	if (action === "request") {
		// Only an eligible address reaches the mail service. Anyone can post here,
		// so hold every answer long enough that its timing does not name members.
		await Promise.all([
			issueCode(env, fields?.get("email")?.trim().toLowerCase() ?? ""),
			new Promise((done) => setTimeout(done, codeRequestFloor)),
		]);
		return redirect(back + "&sent=1");
	}
	if (action !== "verify") return error(401, "unauthorized");
	const session = await redeem(env, fields?.get("code")?.trim() ?? "", true);
	return session?.ok ? redirect(back, session) : view(400, connectionCodeError);
}
const activeMember =
	"EXISTS(SELECT 1 FROM tp_members WHERE id=tp_connections.member AND role!='revoked')";
async function issued(
	env: Bindings,
	connection: Pick<Connection, "id" | "scopes" | "offline">,
	turn: number,
	token: string,
	life: number,
) {
	return Response.json(
		{
			access_token: token,
			token_type: "Bearer",
			expires_in: Math.floor(life / 1000),
			refresh_token: await refreshToken(env, connection.id, turn),
			scope:
				connection.scopes + (connection.offline ? " " + offlineAccess : ""),
		},
		{ headers },
	);
}
async function renew(
	params: URLSearchParams,
	env: Bindings,
	clients: readonly Client[],
	access: SiteAccess,
) {
	const db = env.DB,
		now = Date.now(),
		sent = params.get("refresh_token"),
		audience = params.get("resource");
	if (!sent || !params.get("client_id")) return invalid();
	const refused = () => error(400, "invalid_grant");
	const [, id, count] =
		/^([\da-f-]{36})\.(0|[1-9]\d{0,8})\.[\w-]{86}$/.exec(sent) ?? [];
	if (!id) return refused();
	const turn = Number(count);
	// Comparing digests keeps the timing independent of the expected value.
	if (
		(await digest(sent)) !== (await digest(await refreshToken(env, id, turn)))
	)
		return refused();
	const row = await db
		.prepare(
			`SELECT id,client,redirect,resource,scopes,offline,ends FROM tp_connections WHERE id=? AND ends>? AND ${activeMember}`,
		)
		.bind(id, now)
		.first<Connection & { ends: number }>();
	const client =
		row && clientFor(clients, params.get("client_id"), row.redirect);
	if (!client || client.id !== row.client || !allowed(client, row.scopes))
		return refused();
	if (audience !== null && audience !== row.resource)
		return error(400, "invalid_target");
	if (access === "mcp" && row.resource !== env.BETTER_AUTH_URL + "/api/mcp")
		return error(401, "site_password_required");
	const next = turn + 1,
		token = await accessToken(env, id, next),
		life = Math.min(tokenLife, row.ends - now);
	const renewed = await db
		.prepare(`UPDATE tp_connections SET renewals=?,renewed=?,expires=?,
 previous_digest=CASE WHEN expires>? THEN token_digest END,token_digest=?
 WHERE id=? AND renewals=? AND ${activeMember}`)
		.bind(next, now, now + life, now, await digest(token), id, turn)
		.run();
	if (renewed.meta.changes === 1) return issued(env, row, next, token, life);
	// The last refresh token may be repeated briefly, or until its answer is used.
	const repeated = await db
		.prepare(`UPDATE tp_connections SET expires=max(expires,?)
 WHERE id=? AND renewals=? AND (renewed>? OR used<renewals) AND ${activeMember}`)
		.bind(now + life, id, next, now - retryWindow)
		.run();
	if (repeated.meta.changes === 1) return issued(env, row, next, token, life);
	// Any other genuine but spent refresh token means that two parties hold it.
	await db
		.prepare("DELETE FROM tp_connections WHERE id=? AND renewals>?")
		.bind(id, turn)
		.run();
	return refused();
}
function allowed(client: Client, scope: string) {
	const values = scope.split(" ");
	return (
		values.every((s) =>
			permissions.some((p) => p === s && client.scopes.includes(p)),
		) && values.length === new Set(values).size
	);
}
export async function authorization(
	request: Request,
	env: Bindings,
	clients: readonly Client[],
	access: SiteAccess = "site",
) {
	const url = new URL(request.url),
		path = url.pathname,
		issuer = env.BETTER_AUTH_URL;
	const get = request.method === "GET";
	if (path === "/.well-known/oauth-authorization-server" && get)
		return Response.json(
			{
				issuer,
				authorization_endpoint: issuer + "/oauth/authorize",
				token_endpoint: issuer + "/oauth/token",
				scopes_supported: [...permissions, offlineAccess],
				response_types_supported: ["code"],
				grant_types_supported: ["authorization_code", "refresh_token"],
				code_challenge_methods_supported: ["S256"],
				token_endpoint_auth_methods_supported: ["none"],
			},
			{ headers },
		);
	const resource = resources.find((r) => path === metadata + r);
	if (resource && get)
		return Response.json(
			{
				resource: issuer + resource,
				authorization_servers: [issuer],
				scopes_supported: permissions,
				bearer_methods_supported: ["header"],
			},
			{ headers },
		);
	const db = env.DB;
	if (path === "/oauth/token" && request.method === "POST") {
		const params = await form(request);
		// A scope sent here is ignored: the member chose it, and the answer names it.
		if (!params || request.headers.has("Authorization")) return invalid();
		if (!hasSecret(env)) return error(503, "unavailable");
		if (params.get("grant_type") === "refresh_token")
			return renew(params, env, clients, access);
		if (params.get("grant_type") !== "authorization_code") return invalid();
		const client = clientFor(
			clients,
			params.get("client_id"),
			params.get("redirect_uri"),
		);
		const verifier = params.get("code_verifier") ?? "",
			code = params.get("code"),
			audience = params.get("resource");
		if (access === "mcp" && audience === issuer + "/api/v1")
			return error(401, "site_password_required");
		if (
			!client ||
			!code ||
			!resources.some((r) => issuer + r === audience) ||
			!/^[\w.~_-]{43,128}$/.test(verifier)
		)
			return invalid();
		const token = opaque(),
			now = Date.now();
		const result = await db
			.prepare(`UPDATE tp_connections SET code_digest=NULL,token_digest=?,expires=?,ends=?
 WHERE code_digest=? AND challenge=? AND client=? AND redirect=? AND resource=? AND expires>?
 AND ${activeMember} RETURNING id,scopes,offline`)
			.bind(
				await digest(token),
				now + tokenLife,
				now + connectionLife,
				await digest(code),
				await digest(verifier),
				client.id,
				client.redirect,
				audience,
				now,
			)
			.first<Pick<Connection, "id" | "scopes" | "offline">>();
		if (!result || !allowed(client, result.scopes))
			return error(400, "invalid_grant");
		return issued(env, result, 0, token, tokenLife);
	}
	if (path === "/oauth/token")
		return error(405, "method_not_allowed", { Allow: "POST" });
	if (!["/oauth/authorize", "/connections"].includes(path))
		return error(404, "not_found");
	if (!sameOrigin(request, env) || (!get && request.method !== "POST"))
		return error(403, "forbidden");
	const member = await identity(request, env);
	if (path === "/connections")
		return member
			? connections(request, env, member)
			: error(401, "unauthorized");
	const now = Date.now();
	const p = url.searchParams,
		client = clientFor(clients, p.get("client_id"), p.get("redirect_uri"));
	const challenge = p.get("code_challenge") ?? "",
		asked = (p.get("scope") ?? "").split(" "),
		scope = asked.filter((s) => s !== offlineAccess).join(" "),
		audience = p.get("resource"),
		state = p.get("state");
	if (
		!unique(p) ||
		!client ||
		!state ||
		state.length > 512 ||
		p.get("response_type") !== "code" ||
		p.get("code_challenge_method") !== "S256" ||
		!/^[-\w]{43}$/.test(challenge) ||
		!resources.some((r) => issuer + r === audience) ||
		new Set(asked).size !== asked.length ||
		!allowed(client, scope)
	)
		return invalid();
	if (!member) {
		if (access === "mcp") return signIn(request, env, client);
		return get && request.headers.get("Accept")?.includes("text/html")
			? redirect("/account?back=" + encodeURIComponent(path + url.search))
			: error(401, "unauthorized");
	}
	const requested = permissions.filter((s) => scope.split(" ").includes(s));
	const consent = (message = "") => {
		return page(
			"Connect an app",
			`<p>Grant ${escapeHtml(client.id)} access as ${escapeHtml(member.name)} for up to 30 days? The app renews its access on its own during that time. You can revoke it at any time under Connections${access === "mcp" ? ", behind the site password" : ""}.</p><p>${escapeHtml(audience ?? "")}</p><form method="post">${message ? `<p role="alert" id="feedback" tabindex="-1" autofocus>${message}</p>` : ""}<fieldset${message ? ' aria-describedby="feedback"' : ""}><legend>Select permissions</legend>${requested.map((s) => `<p><label><input type="checkbox" name="${s}" value="yes"> ${descriptions[s]}</label></p>`).join("")}</fieldset><div class="line"><button class="primary" name="decision" value="allow">Allow selected</button> <button name="decision" value="deny">Deny</button></div></form>`,
			message ? 400 : 200,
		);
	};
	if (get) return consent();
	const choice = await form(request),
		target = new URL(client.redirect);
	target.searchParams.set("state", state);
	target.searchParams.set("iss", issuer);
	if (choice?.get("decision") === "deny")
		target.searchParams.set("error", "access_denied");
	else {
		const selected = requested.filter((s) => choice?.get(s) === "yes");
		if (
			choice?.get("decision") !== "allow" ||
			!selected.length ||
			Array.from(choice.keys()).some(
				(k) => k !== "decision" && !requested.some((s) => s === k),
			)
		)
			return consent(
				"Select at least one listed permission to continue, or choose Deny.",
			);
		const code = opaque();
		await db.batch([
			db
				.prepare(
					"DELETE FROM tp_connections WHERE member=? AND coalesce(ends,expires)<=?",
				)
				.bind(member.id, now),
			db
				.prepare(`INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,code_digest,expires,offline)
 VALUES(?,?,?,?,?,?,?,?,?,?)`)
				.bind(
					crypto.randomUUID(),
					member.id,
					client.id,
					client.redirect,
					audience,
					selected.join(" "),
					challenge,
					await digest(code),
					now + 60000,
					Number(asked.includes(offlineAccess)),
				),
		]);
		target.searchParams.set("code", code);
	}
	return page(
		"Return to app",
		`<p><a rel="noreferrer" href="${escapeHtml(target.href)}">Continue to ${escapeHtml(client.id)}</a></p>`,
	);
}
export async function resolveConnection(
	request: Request,
	env: Bindings,
	clients: readonly Client[],
	resource: string,
): Promise<Grant | Response> {
	const token = /^Bearer ([\w-]{72})$/i.exec(
		request.headers.get("authorization") ?? "",
	)?.[1];
	const denied = () =>
		error(401, "unauthorized", {
			"WWW-Authenticate": `Bearer resource_metadata="${env.BETTER_AUTH_URL + metadata + resource}"${request.headers.has("authorization") ? ', error="invalid_token"' : ""}`,
		});
	if (!token) return denied();
	const now = Date.now(),
		minute = Math.floor(now / 60000),
		hash = await digest(token);
	const row =
		await env.DB.prepare(`UPDATE tp_connections SET requests=CASE WHEN window=? THEN min(requests+1,61) ELSE 1 END,window=?,last_used=?,used=CASE WHEN token_digest=? THEN renewals ELSE used END
 WHERE (token_digest=? OR (previous_digest=? AND renewed>?)) AND resource=? AND expires>? AND ${activeMember}
 RETURNING member,client,redirect,scopes,expires,requests`)
			.bind(
				minute,
				minute,
				now,
				hash,
				hash,
				hash,
				now - retryWindow,
				env.BETTER_AUTH_URL + resource,
				now,
			)
			.first<Connection>();
	if (!row) return denied();
	const client = clientFor(clients, row.client, row.redirect);
	if (!client || !allowed(client, row.scopes)) return denied();
	if (row.requests > 60)
		return error(429, "rate_limited", {
			"Retry-After": String(60 - (Math.floor(now / 1000) % 60)),
		});
	return {
		member: row.member,
		client: row.client,
		scopes: row.scopes.split(" ") as Grant["scopes"],
		expiresAt: row.expires,
	};
}

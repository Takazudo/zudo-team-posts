import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { StudioMark } from "./studio.js";
import { identity, sameOrigin, type Bindings } from "./auth.js";
import type { Grant } from "./domain.js";

export type Client = { id: string; redirect: string; scopes: Grant["scopes"] };
const permissions = ["read", "draft", "publish"] as const;
const resources = ["/api/mcp", "/api/v1"];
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
async function digest(value: string) {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return btoa(String.fromCharCode(...new Uint8Array(hash)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}
function clientFor(
	clients: readonly Client[],
	id: string | null,
	redirect: string | null,
) {
	const matches = clients.filter((c) => c.id === id);
	if (
		matches.length !== 1 ||
		!id ||
		!/^[\w.-]{1,100}$/.test(id) ||
		!redirect ||
		redirect !== matches[0].redirect
	)
		return;
	const url = new URL(redirect);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.hash ||
		url.search ||
		url.href !== redirect
	)
		return;
	return matches[0];
}
const escapeHtml = (value: string) =>
	value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
function page(title: string, body: string) {
	return new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/team.css"><body><div class="tp account"><header><span class="line">${renderToString(StudioMark())} Team Posts</span></header><main class="flex"><h1>${title}</h1>${body}</main></div></body></html>`,
		{ headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } },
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
	last_used: number | null;
	requests: number;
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
				scopes_supported: permissions,
				response_types_supported: ["code"],
				grant_types_supported: ["authorization_code"],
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
		if (
			!params ||
			params.get("grant_type") !== "authorization_code" ||
			params.has("scope") ||
			request.headers.has("Authorization")
		)
			return invalid();
		const client = clientFor(
			clients,
			params.get("client_id"),
			params.get("redirect_uri"),
		);
		const verifier = params.get("code_verifier") ?? "",
			code = params.get("code"),
			audience = params.get("resource");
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
			.prepare(`UPDATE tp_connections SET code_digest=NULL,token_digest=?,expires=?
 WHERE code_digest=? AND challenge=? AND client=? AND redirect=? AND resource=? AND expires>?
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=tp_connections.member AND role!='revoked') RETURNING scopes`)
			.bind(
				await digest(token),
				now + 900000,
				await digest(code),
				await digest(verifier),
				client.id,
				client.redirect,
				audience,
				now,
			)
			.first<{ scopes: string }>();
		if (!result || !allowed(client, result.scopes))
			return error(400, "invalid_grant");
		return Response.json(
			{
				access_token: token,
				token_type: "Bearer",
				expires_in: 900,
				scope: result.scopes,
			},
			{ headers },
		);
	}
	if (!["/oauth/authorize", "/connections"].includes(path))
		return error(404, "not_found");
	if (!sameOrigin(request, env) || (!get && request.method !== "POST"))
		return error(403, "forbidden");
	const member = await identity(request, env);
	if (!member) return error(401, "unauthorized");
	const now = Date.now();
	if (path === "/connections") {
		if (!get) {
			const id = (await form(request))?.get("revoke");
			if (!id) return invalid();
			await db
				.prepare("DELETE FROM tp_connections WHERE id=? AND member=?")
				.bind(id, member.id)
				.run();
			return new Response(null, {
				status: 303,
				headers: { ...headers, Location: "/connections" },
			});
		}
		const rows = await db
			.prepare(
				"SELECT id,client,scopes,resource,expires,last_used FROM tp_connections WHERE member=? AND expires>? ORDER BY expires DESC",
			)
			.bind(member.id, now)
			.all<Connection>();
		return page(
			"Connections",
			`<p>Signed in as ${escapeHtml(member.name)}</p>` +
				(rows.results
					.map(
						(c) =>
							`<section><h2>${escapeHtml(c.client)}</h2><p>${escapeHtml(c.resource)} · ${escapeHtml(c.scopes)}</p><p>Last used ${c.last_used ? new Date(c.last_used).toISOString() : "never"} · Expires ${new Date(c.expires).toISOString()}</p><form method="post"><button name="revoke" value="${escapeHtml(c.id)}">Revoke access</button></form></section>`,
					)
					.join("") || "<p>No active connections.</p>"),
		);
	}
	const p = url.searchParams,
		client = clientFor(clients, p.get("client_id"), p.get("redirect_uri"));
	const challenge = p.get("code_challenge") ?? "",
		scope = p.get("scope") ?? "",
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
		!allowed(client, scope)
	)
		return invalid();
	const descriptions = {
		read: "Read published team articles",
		draft: "Create and edit this client’s drafts",
		publish:
			"Publish articles to the team, including first-publication notifications",
	};
	const requested = permissions.filter((s) => scope.split(" ").includes(s));
	if (get)
		return page(
			"Connect an app",
			`<p>Grant ${escapeHtml(client.id)} access as ${escapeHtml(member.name)} for 15 minutes?</p><p>${escapeHtml(audience ?? "")}</p><form method="post"><fieldset><legend>Select permissions</legend>${requested.map((s) => `<p><label><input type="checkbox" name="${s}" value="yes"> ${descriptions[s]}</label></p>`).join("")}</fieldset><button class="primary" name="decision" value="allow">Allow selected</button> <button name="decision" value="deny">Deny</button></form>`,
		);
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
			return invalid();
		const code = opaque();
		await db.batch([
			db
				.prepare("DELETE FROM tp_connections WHERE member=? AND expires<=?")
				.bind(member.id, now),
			db
				.prepare(`INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,code_digest,expires)
 VALUES(?,?,?,?,?,?,?,?,?)`)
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
			"WWW-Authenticate": `Bearer resource_metadata="${env.BETTER_AUTH_URL + metadata + resource}"`,
		});
	if (!token) return denied();
	const now = Date.now(),
		minute = Math.floor(now / 60000);
	const row =
		await env.DB.prepare(`UPDATE tp_connections SET requests=CASE WHEN window=? THEN min(requests+1,61) ELSE 1 END,window=?,last_used=?
 WHERE token_digest=? AND resource=? AND expires>? AND EXISTS(SELECT 1 FROM tp_members WHERE id=tp_connections.member AND role!='revoked')
 RETURNING member,client,redirect,scopes,expires,requests`)
			.bind(
				minute,
				minute,
				now,
				await digest(token),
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

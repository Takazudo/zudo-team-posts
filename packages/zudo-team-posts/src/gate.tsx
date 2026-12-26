import { isKept } from "./assets.js";
import { formFields } from "./body.js";
import { page } from "./account.js";
import { clientNetwork } from "./signin.js";
import { StudioMark } from "./studio.js";

export type SiteGateType = "off" | "password";
interface Fetcher {
	fetch(request: Request): Promise<Response>;
}
export interface SiteGateBindings {
	BETTER_AUTH_URL: string;
	SITE_GATE?: string;
	SITE_PASSWORD?: string;
	SITE_ASSETS?: Fetcher;
	SITE_GATE_LIMIT?: {
		limit(options: { key: string }): Promise<{ success: boolean }>;
	};
	ASSETS?: unknown;
}
/** How a request entered: with a site pass (or no gate), or through the MCP flow. */
export type SiteAccess = "site" | "mcp";
export const gatePath = "/__site-gate";
export const gateLogoutPath = "/__site-gate/logout";
// Login UI resources served without the gate cookie. Keep this list minimal.
const gateResources = new Set(["/team.css", "/favicon.svg"]);
const ttl = 43200;
const minimumPassword = 12;
const label = "team-posts-site-gate/v1";
const headers = {
	"Cache-Control": "private, no-store",
	Vary: "Cookie, Origin",
	"Referrer-Policy": "same-origin",
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
export const gateMessages = {
	rejected: "That password did not match. Check it and try again.",
	expired:
		"The site password is needed again. What you sent was not saved. Enter the password, then send it again.",
	limited:
		"Too many attempts from this connection. Wait one minute before trying again.",
	unavailable:
		"Site access is not configured. Ask the site operator to check the site password setting.",
};
type GateMessage = keyof typeof gateMessages;

export function siteGateType(env: SiteGateBindings): SiteGateType | null {
	const value = env.SITE_GATE;
	if (value === undefined || value === "" || value === "off") return "off";
	return value === "password" ? "password" : null;
}
// Names a missing or unsafe setting without revealing secret values.
export function siteGateProblem(env: SiteGateBindings): string | null {
	const type = siteGateType(env);
	if (type === "off") return null;
	if (type === null) return "SITE_GATE must be off or password";
	if (
		typeof env.SITE_PASSWORD !== "string" ||
		env.SITE_PASSWORD.trim().length < minimumPassword
	)
		return `SITE_PASSWORD must be set to at least ${minimumPassword} characters`;
	// The ZFB Worker wrapper serves an ASSETS binding before any route runs.
	if (env.ASSETS !== undefined)
		return "bind static assets as SITE_ASSETS, not ASSETS";
	if (typeof env.SITE_ASSETS?.fetch !== "function")
		return "SITE_ASSETS binding is missing";
	if (typeof env.SITE_GATE_LIMIT?.limit !== "function")
		return "SITE_GATE_LIMIT rate limit binding is missing";
	return null;
}
export function siteGateEnabled(env: SiteGateBindings) {
	return siteGateType(env) !== "off";
}
function secureOrigin(url: URL) {
	return url.protocol === "https:";
}
function cookieName(url: URL) {
	// __Host- requires Secure, which local plain-HTTP previews cannot set.
	return secureOrigin(url) ? "__Host-tp-site-gate" : "tp-site-gate";
}
function cookie(url: URL, value: string, maxAge: number) {
	return `${cookieName(url)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secureOrigin(url) ? "; Secure" : ""}`;
}
function presented(request: Request, url: URL) {
	const name = cookieName(url);
	for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
		const index = part.indexOf("=");
		if (index > 0 && part.slice(0, index).trim() === name)
			return part.slice(index + 1).trim();
	}
	return null;
}
const encoder = new TextEncoder();
async function mac(password: string, message: string) {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(password),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signature = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, encoder.encode(message)),
	);
	return btoa(String.fromCharCode(...signature))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}
async function equal(left: string, right: string) {
	const [a, b] = await Promise.all(
		[left, right].map(
			async (value) =>
				new Uint8Array(
					await crypto.subtle.digest("SHA-256", encoder.encode(value)),
				),
		),
	);
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}
// The pass is bound to the password, the canonical origin and its expiry, so
// rotating SITE_PASSWORD or moving to another environment invalidates it.
async function pass(env: SiteGateBindings, url: URL, expires: number) {
	return `v1.${expires}.${await mac(env.SITE_PASSWORD ?? "", `${label}\n${url.origin}\n${expires}`)}`;
}
async function admitted(request: Request, env: SiteGateBindings, url: URL) {
	const value = presented(request, url);
	const match = value && /^v1\.(\d{10})\.([\w-]{43})$/.exec(value);
	if (!match) return false;
	const expires = Number(match[1]);
	const now = Math.floor(Date.now() / 1000);
	if (expires <= now || expires > now + ttl + 60) return false;
	return equal(value, await pass(env, url, expires));
}
function safeReturn(value: string) {
	if (
		!/^\/(?!\/)/.test(value) ||
		value.includes("\\") ||
		Array.from(value).some((ch) => ch.charCodeAt(0) <= 32)
	)
		return "/";
	const path = new URL(value, "https://return.invalid");
	if (path.pathname.startsWith("//") || path.pathname.startsWith(gatePath))
		return "/";
	return path.pathname + path.search;
}
function bare(status: number, extra: Record<string, string> = {}) {
	return new Response(null, { status, headers: { ...headers, ...extra } });
}
function machine(status: number, error: string, head: boolean) {
	return head
		? bare(status, { "Content-Type": "application/json" })
		: Response.json({ error }, { status, headers });
}
export function gateView(props: { back: string; message?: GateMessage }) {
	return (
		<div class="tp account" data-screen="signin">
			<header>
				<span class="line">
					<StudioMark />
					zudo-team-posts
				</span>
			</header>
			<main>
				{props.message && (
					<p id="feedback" role="alert" tabindex={-1} autofocus>
						{gateMessages[props.message]}
					</p>
				)}
				<h1>Site password</h1>
				<p>
					Enter the shared password to open this site. Member features still
					need your own sign-in.
				</p>
				<form class="fields sign-in" method="post" action={gatePath}>
					<input type="hidden" name="back" value={props.back} />
					<label>
						Password
						<input
							id="site-password"
							type="password"
							name="password"
							required
							maxlength={256}
							autocomplete="current-password"
							autofocus={!props.message}
						/>
					</label>
					<button type="submit" class="primary">
						Enter site
					</button>
				</form>
			</main>
		</div>
	);
}
function form(
	request: Request,
	back: string,
	status: number,
	message?: GateMessage,
	extra: Record<string, string> = {},
) {
	return new Response(
		request.method === "HEAD"
			? null
			: page(gateView({ back, message }), { title: "Site password" }),
		{
			status,
			headers: {
				...headers,
				...extra,
				"Content-Type": "text/html; charset=utf-8",
			},
		},
	);
}
/** Whether a person sees the answer. A form of an open page counts, the page's own requests ask for JSON. */
function browser(request: Request, path: string) {
	return (
		["GET", "HEAD", "POST"].includes(request.method) &&
		// Google sends people back to an address of the API.
		(!path.startsWith("/api/") || path === "/api/auth/callback/google") &&
		!path.startsWith("/oauth/") &&
		!path.startsWith("/.well-known/") &&
		(request.headers.get("Accept") ?? "").includes("text/html")
	);
}
function sameOriginPost(request: Request, url: URL) {
	return request.headers.get("Origin") === url.origin;
}
/**
 * One person can have all addresses of an IPv6 network, and so can an office
 * that arrives at nine o'clock. Each sixteenth of it has tries of its own.
 */
async function mayTry(kind: string, request: Request, env: SiteGateBindings) {
	const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
	const key = `${kind}:${clientNetwork(address)}:${address.at(-1)}`;
	return (await env.SITE_GATE_LIMIT?.limit({ key }))?.success === true;
}

async function login(request: Request, env: SiteGateBindings, url: URL) {
	if (!sameOriginPost(request, url)) return bare(403);
	if (
		request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
		"application/x-www-form-urlencoded"
	)
		return bare(415);
	const fields = await formFields(request, 16384);
	if (!fields) return bare(413);
	const back = safeReturn(fields.get("back") ?? "/");
	const problem = siteGateProblem(env);
	if (problem) {
		console.error("Site gate closed: " + problem);
		return form(request, back, 503, "unavailable");
	}
	if (!(await mayTry("site-gate", request, env)))
		return form(request, back, 429, "limited", { "Retry-After": "60" });
	const password = fields.get("password") ?? "";
	if (!(await equal(password, env.SITE_PASSWORD ?? "")))
		return form(request, back, 401, "rejected");
	const expires = Math.floor(Date.now() / 1000) + ttl;
	return bare(303, {
		Location: back,
		"Set-Cookie": cookie(url, await pass(env, url, expires), ttl),
	});
}
function privatize(response: Response) {
	if (isKept(response)) return response;
	const result = new Response(response.body, response);
	result.headers.set("Cache-Control", "private, no-store");
	const vary = (result.headers.get("Vary") ?? "")
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	if (!vary.some((part) => part.toLowerCase() === "cookie"))
		vary.push("Cookie");
	result.headers.set("Vary", vary.join(", "));
	return result;
}
const mcpPath = "/api/mcp";
// The exact requests an MCP client and its member need to connect with OAuth.
// REST, its metadata and every page stay behind the site password.
function mcpFlow(request: Request, url: URL) {
	const read = request.method === "GET" || request.method === "HEAD";
	switch (url.pathname) {
		case mcpPath:
			return true;
		case "/.well-known/oauth-authorization-server":
		case "/.well-known/oauth-protected-resource" + mcpPath:
			return read;
		case "/oauth/authorize": {
			const resources = url.searchParams.getAll("resource");
			return (
				(read || request.method === "POST") &&
				resources.length === 1 &&
				resources[0] === url.origin + mcpPath
			);
		}
		// The resource is in the body, so the token handler refuses REST grants.
		case "/oauth/token":
			return request.method === "POST";
	}
	return false;
}
/** Bounds unauthenticated MCP sign-in posts, apart from site password attempts. */
export const mcpSignInAllowed = (request: Request, env: SiteGateBindings) =>
	mayTry("mcp-sign-in", request, env);
/**
 * Runs `next` only for requests that may enter the site. An http address leads
 * to https first. With `SITE_GATE` unset or `off` everything else is passed on.
 * With `password`, every request needs a valid site pass except the gate's own
 * form, its stylesheet and `/ready`.
 * The pass only opens the site; member identity and permissions are unchanged.
 *
 * `mcp`, when given, answers the MCP OAuth requests in `mcpFlow` that carry no
 * pass. It must enforce OAuth itself and serve nothing beyond that flow.
 */
export async function siteGate(
	request: Request,
	env: SiteGateBindings,
	next: () => Promise<Response>,
	mcp?: () => Promise<Response>,
): Promise<Response> {
	const url = new URL(request.url);
	const head = request.method === "HEAD";
	const read = head || request.method === "GET";
	// Chat apps make an http link of a bare address, and Cloudflare only leads it
	// to https when the zone is set to. To the app it would be another site.
	if (
		read &&
		url.protocol === "http:" &&
		env.BETTER_AUTH_URL === "https://" + url.host
	)
		return bare(301, {
			Location: env.BETTER_AUTH_URL + url.pathname + url.search,
		});
	const type = siteGateType(env);
	if (type === "off") return next();
	if (url.origin !== env.BETTER_AUTH_URL) return bare(403);
	const path = url.pathname;
	// Readiness reports the gate configuration itself and never returns content.
	if (path === "/ready") return next();
	if (path === gatePath) {
		if (request.method === "POST") return login(request, env, url);
		if (!read) return bare(405, { Allow: "GET, HEAD, POST" });
		return form(
			request,
			safeReturn(url.searchParams.get("back") ?? "/"),
			siteGateProblem(env) ? 503 : 200,
			siteGateProblem(env) ? "unavailable" : undefined,
		);
	}
	if (path === gateLogoutPath) {
		if (request.method !== "POST") return bare(405, { Allow: "POST" });
		if (!sameOriginPost(request, url)) return bare(403);
		return bare(303, {
			Location: gatePath,
			"Set-Cookie": cookie(url, "", 0),
		});
	}
	const problem = siteGateProblem(env);
	if (problem) {
		console.error("Site gate closed: " + problem);
		return browser(request, path)
			? form(request, "/", 503, "unavailable")
			: machine(503, "site_unavailable", head);
	}
	if (read && gateResources.has(path))
		return privatize(
			await (env.SITE_ASSETS as Fetcher).fetch(new Request(url, request)),
		);
	if (await admitted(request, env, url)) return privatize(await next());
	if (mcp && mcpFlow(request, url)) return privatize(await mcp());
	if (browser(request, path))
		return form(
			request,
			safeReturn(path + url.search),
			401,
			read ? undefined : "expired",
		);
	return head ? bare(401) : machine(401, "site_password_required", head);
}
/** Serves a static file that no zudo-team-posts route claims, behind the gate. */
export function staticAsset(request: Request, env: SiteGateBindings) {
	if (siteGateType(env) === "off" || !env.SITE_ASSETS)
		return new Response(null, { status: 404 });
	return env.SITE_ASSETS.fetch(request);
}

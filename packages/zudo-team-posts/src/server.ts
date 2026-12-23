import { googleEnabled, googleStart, googleStatus } from "./google.js";
import { invitationPath, invitations } from "./invitations.js";
import {
	commentHash,
	inboxHash,
	navigationCode,
	navigationHash,
	preferenceHash,
	writerHash,
} from "./writerbundle.js";

export {
	FakeNotifications,
	reconcileSimulation,
	simulateNext,
} from "./notifications.js";

import { articlePage, typeAsset } from "./reader.js";
import { siteGate, siteGateEnabled } from "./gate.js";
import { guest } from "./publicview.js";
export {
	gateView,
	siteGate,
	siteGateEnabled,
	siteGateProblem,
	siteGateType,
	type SiteGateBindings,
	type SiteGateType,
} from "./gate.js";
import { integrity } from "./resources.js";

export * from "./domain.js";
export type { ImageDecoder } from "./images.js";
export type {
	Comment,
	DraftState,
	Fields,
	Notice,
	PostFilter,
	PostRow,
	GitStatus,
	TimelineEntry,
} from "./lifecycle.js";
export { fieldsOf, memberLifecycle, sameFields } from "./lifecycle.js";
export { memberMedia } from "./media.js";

import {
	type AccountError,
	colors,
	errors,
	home,
	type MemberRow,
	page,
	type TeamViews,
	teamViews,
} from "./account.js";
import {
	auth,
	type Bindings,
	type Identity,
	identity,
	issueCode,
	ready,
	redeem,
	sameOrigin,
	validEmail,
} from "./auth.js";
import { accountTheme, browserTheme, themeValue } from "./theme.js";
export type { Bindings, Identity };
export type {
	AccountError,
	AccountProps,
	AccountSubmission,
	MemberRow,
	TeamViews,
} from "./account.js";
export interface Delivery {
	mail(text: string): Promise<void>;
	slack(text: string): Promise<void>;
}
const headers = {
	"Cache-Control": "private, no-store",
	Vary: "Cookie, Origin",
	"Referrer-Policy": "same-origin",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy":
		"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const reply = (status: number) => new Response(null, { status, headers });
// Account and home pages load the bundled Inter face like the reader shell does.
const html = (body: string, status = 200) =>
	new Response(
		body.replace(
			"</head>",
			'<link rel="stylesheet" href="/?view=typography"></head>',
		),
		{
			status,
			headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
		},
	);
function redirect(location: string, source?: Response) {
	const response = new Response(null, {
		status: 303,
		headers: { ...headers, Location: location },
	});
	for (const cookie of source?.headers.getSetCookie() ?? [])
		response.headers.append("Set-Cookie", cookie);
	return response;
}
function safeReturn(value: string) {
	if (
		!/^\/(?!\/)/.test(value) ||
		value.includes("\\") ||
		Array.from(value).some((ch) => ch.charCodeAt(0) <= 32)
	)
		return "/";
	const path = new URL(value, "https://return.invalid");
	return path.pathname.startsWith("//") ? "/" : path.pathname + path.search;
}
export async function withMember(
	request: Request,
	env: Bindings,
	required: "member" | "admin",
	load: (member: Identity) => Promise<Response>,
) {
	try {
		if (!sameOrigin(request, env)) return reply(403);
		const me = await identity(request, env);
		if (!me) {
			if (
				request.method === "GET" &&
				request.headers.get("accept")?.includes("text/html")
			) {
				const url = new URL(request.url);
				return redirect(
					"/account?back=" +
						encodeURIComponent(safeReturn(url.pathname + url.search)),
				);
			}
			return Response.json({ error: "unauthorized" }, { status: 401, headers });
		}
		if (required !== "member" && !(required === "admin" && me.role === "admin"))
			return Response.json({ error: "forbidden" }, { status: 403, headers });
		const response = await accountTheme(await load(me), me.theme);
		const result = new Response(response.body, response);
		for (const [name, value] of Object.entries(headers))
			result.headers.set(name, value);
		return result;
	} catch {
		return reply(503);
	}
}
export function withoutBody(response: Response) {
	return new Response(null, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers,
	});
}
export function documentHtml(name: string) {
	return page(home(name));
}
function invitationNotice(url: URL, maxAge: number, state = "accepted") {
	const secure = url.protocol === "https:" ? "; Secure" : "";
	return `tp-invitation=${state}; Path=/account; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}
async function renderAccount(
	views: Partial<TeamViews>,
	request: Request,
	env: Bindings,
	error?: AccountError,
	status = 200,
	returnPath?: string,
) {
	const url = new URL(request.url);
	const me = error === "code" ? null : await identity(request, env);
	const list =
		me?.role === "admin" &&
		request.method === "GET" &&
		url.searchParams.get("section") === "invitations"
			? await invitations(env.DB, url, me.id)
			: undefined;
	const members =
		me?.role === "admin" && !list && status < 409
			? (
					await env.DB.prepare(
						"SELECT id,role,name,email FROM tp_members JOIN user USING(id) WHERE role!='revoked' ORDER BY name,id",
					).all<MemberRow>()
				).results
			: [];

	const render = views.account ?? teamViews.account;
	const notice =
		request.method === "GET" &&
		/(?:^|;\s*)tp-invitation=(accepted|cancelled)(?:;|$)/.exec(
			request.headers.get("Cookie") ?? "",
		)?.[1];
	let response = html(
		page(
			render({
				viewer: me,
				...(googleEnabled(env)
					? {
							google: await googleStatus(env, me),
							googleError: url.searchParams.get("google") === "failed",
						}
					: {}),
				members,
				back: returnPath ?? safeReturn(url.searchParams.get("back") ?? "/"),
				siteGate: siteGateEnabled(env),
				sent: !me && !error && url.searchParams.has("sent"),
				invitations: list,
				invitationCancelled: me?.role === "admin" && notice === "cancelled",
				invitationAccepted: me?.role === "admin" && notice === "accepted",
				feedback: error
					? {
							code: error,
							message: errors[error],
							target:
								error === "code"
									? "#code"
									: error === "profile"
										? "#profile"
										: "#members",
						}
					: null,
			}),
		),
		status,
	);
	response = await accountTheme(response, me?.theme ?? null);
	if (me && render === teamViews.account)
		response.headers.set(
			"Content-Security-Policy",
			headers["Content-Security-Policy"] +
				"; script-src '" +
				preferenceHash +
				"'",
		);
	// Chromium applies form-action to the external redirect after the POST.
	if (googleEnabled(env))
		response.headers.set(
			"Content-Security-Policy",
			(
				response.headers.get("Content-Security-Policy") ??
				headers["Content-Security-Policy"]
			).replace(
				"form-action 'self'",
				"form-action 'self' https://accounts.google.com",
			),
		);
	if (notice) response.headers.append("Set-Cookie", invitationNotice(url, 0));
	return response;
}
async function settings(
	request: Request,
	env: Bindings,
	views: Partial<TeamViews>,
) {
	const url = new URL(request.url);
	if (url.searchParams.has("image")) {
		if (request.method !== "GET") return reply(405);
		return withMember(request, env, "member", async () => {
			const row = await env.DB.prepare(
				"SELECT avatar FROM tp_members WHERE id=? AND role!='revoked'",
			)
				.bind(url.searchParams.get("image"))
				.first<{ avatar: keyof typeof colors }>();
			if (!row || !Object.hasOwn(colors, row.avatar)) return reply(404);
			return new Response(
				`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="24" fill="${colors[row.avatar]}"/><path fill="white" d="M10 36a14 14 0 0128 0Z"/><circle cx="24" cy="15" r="6" fill="white"/></svg>`,
				{ headers: { "Content-Type": "image/svg+xml" } },
			);
		});
	}
	if (request.method === "GET") {
		return renderAccount(views, request, env);
	}
	if (request.method !== "POST") return reply(405);
	if (
		request.headers.get("content-type")?.split(";")[0] !==
		"application/x-www-form-urlencoded"
	)
		return reply(415);
	if (Number(request.headers.get("content-length")) > 16384) return reply(413);
	const form = new URLSearchParams(await request.text());
	const get = (key: string) => form.get(key)?.trim() ?? "";
	const action = get("action"),
		back = safeReturn(get("back"));
	if (action === "google" || action === "connect-google")
		return googleStart(request, env, action === "connect-google", back);
	if (action === "request") {
		// Public responses must be identical for every issuance outcome.
		await issueCode(env, get("email").toLowerCase());
		return redirect("/account?sent=1&back=" + encodeURIComponent(back));
	}
	if (action === "verify") {
		const session = await redeem(env, get("code"));
		return session?.ok
			? redirect(back, session)
			: renderAccount(views, request, env, "code", 400, back);
	}
	if (action === "logout")
		return redirect(
			"/account",
			await auth(env).api.signOut({
				headers: request.headers,
				asResponse: true,
			}),
		);
	return withMember(
		request,
		env,
		action === "profile" || action === "theme" ? "member" : "admin",
		async (me) => {
			const db = env.DB;
			if (action === "profile") {
				const name = get("name"),
					intro = get("intro"),
					avatar = get("avatar");
				if (
					!name ||
					name.length > 80 ||
					intro.length > 400 ||
					(avatar && !Object.hasOwn(colors, avatar))
				)
					return renderAccount(views, request, env, "profile", 400);
				await db.batch([
					db
						.prepare(
							"UPDATE user SET name=?,updatedAt=datetime('now') WHERE id=? AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role!='revoked')",
						)
						.bind(name, me.id, me.id),
					db
						.prepare(
							"UPDATE tp_members SET introduction=?,avatar=? WHERE id=? AND role!='revoked'",
						)
						.bind(intro, avatar || null, me.id),
				]);
			} else if (action === "theme") {
				const theme = themeValue(get("theme"), get("mode"));
				if (!theme) return reply(400);
				await db
					.prepare("UPDATE tp_members SET theme=? WHERE id=?")
					.bind(theme, me.id)
					.run();
			} else if (
				action === "cancel" ||
				action === "resend" ||
				action === "invite"
			) {
				const id = get("id"),
					expected = get("expected") || "pending";
				const stale = () => renderAccount(views, request, env, "stale", 409);
				if (action !== "invite" && !/^[a-f0-9]{32}$/.test(id)) return stale();
				if (action === "cancel") {
					const result = await db
						.prepare(`UPDATE tp_invitations SET cancelled=unixepoch()
 WHERE id=? AND cancelled IS NULL AND accepted IS NULL AND expires>unixepoch()
 AND NOT EXISTS(SELECT 1 FROM user WHERE email=tp_invitations.email)
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role='admin')`)
						.bind(id, me.id)
						.run();
					if (!result.meta.changes) return stale();
					const response = redirect(invitationPath + "#members");
					response.headers.append(
						"Set-Cookie",
						invitationNotice(url, 30, "cancelled"),
					);
					return response;
				}
				const email =
					action === "invite"
						? get("email").toLowerCase()
						: (
								await db
									.prepare("SELECT email FROM tp_invitations WHERE id=?")
									.bind(id)
									.first<{ email: string }>()
							)?.email;
				if (!email && action === "resend") return stale();
				if (!email || !validEmail(email))
					return renderAccount(views, request, env, "invite", 400);
				const outcome = await issueCode(
					env,
					email,
					me.id,
					action === "resend" ? id : undefined,
					expected,
				);
				if (outcome === "failed")
					return renderAccount(views, request, env, "rejected", 503);
				if (outcome === "unknown")
					return renderAccount(views, request, env, "delivery", 503);
				if (outcome === "suppressed" && action === "resend") return stale();
				if (outcome === "suppressed")
					return renderAccount(views, request, env, "suppressed", 409);
				const accepted = redirect(invitationPath + "#members");
				accepted.headers.append("Set-Cookie", invitationNotice(url, 30));
				return accepted;
			} else if (["member", "admin", "revoked"].includes(action)) {
				try {
					const change = await db
						.prepare(`UPDATE tp_members SET role=?,changed_by=? WHERE id=? AND role!='revoked'
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=? AND role='admin')`)
						.bind(action, me.id, get("id"), me.id)
						.run();
					if (!change.meta.changes)
						return renderAccount(views, request, env, "changed", 409);
				} catch (error) {
					if (String(error).includes("last admin"))
						return renderAccount(views, request, env, "lastAdmin", 409);
					throw error;
				}
			} else return reply(400);
			return redirect("/account");
		},
	);
}
export async function handle(
	request: Request,
	env: Bindings,
	route: "home" | "ready" | "account",
	views: Partial<TeamViews> = teamViews,
): Promise<Response> {
	return siteGate(request, env, async () =>
		browserTheme(await route_(request, env, route, views)),
	);
}
async function route_(
	request: Request,
	env: Bindings,
	route: "home" | "ready" | "account",
	views: Partial<TeamViews>,
): Promise<Response> {
	// HEAD answers exactly like GET, without a body. The gate already ran.
	if (request.method === "HEAD")
		return withoutBody(
			await route_(new Request(request, { method: "GET" }), env, route, views),
		);
	try {
		if (route === "ready") {
			if (request.method !== "GET") return reply(405);
			return reply((await ready(request, env)) ? 204 : 503);
		}
		if (!sameOrigin(request, env)) return reply(403);
		if (route === "account") return await settings(request, env, views);
		if (route !== "home") return reply(404);
		const url = new URL(request.url);
		let view = url.searchParams.get("view");
		const feedHome = !views.home || views.home === teamViews.home;
		if (view === null && request.method === "GET" && feedHome) {
			if (await identity(request, env)) {
				view = "feed";
				url.searchParams.set("view", view);
				request = new Request(url, request);
			} else {
				// Visitors get the public feed here once an admin turns it on.
				const open = await guest(
					new Request(new URL("/public" + url.search, url)),
					env,
				);
				if (open.status !== 404) {
					open.headers.set("Vary", headers.Vary);
					return open;
				}
			}
		}
		if ((view === "typography" || view === "font") && request.method === "GET")
			return typeAsset(view);
		// The same fixed bundle for members and guests; it holds no team data.
		if (view === "navigation" && request.method === "GET")
			return new Response(navigationCode, {
				headers: {
					...headers,
					"Content-Type": "text/javascript; charset=utf-8",
				},
			});
		if (view !== null) {
			if (!["GET", "POST"].includes(request.method)) return reply(405);
			const required =
				view === "public" || view === "team" || view === "slack"
					? "admin"
					: "member";
			const result = await withMember(request, env, required, (me) =>
				articlePage(request, env, me),
			);
			if (
				// The not-found page reuses the scripted reader shell.
				(result.status === 200 || result.status === 404) &&
				result.headers.get("Content-Type")?.startsWith("text/html")
			) {
				const writing = view === "write" || view === "settings";
				result.headers.set(
					"Content-Security-Policy",
					headers["Content-Security-Policy"] +
						"; script-src '" +
						(await integrity()) +
						"' '" +
						inboxHash +
						"'" +
						(writing
							? " '" + writerHash
							: // The first page's policy governs every page swapped in after it,
								// so all of them allow the article's comment composer.
								" '" + navigationHash + "' '" + commentHash) +
						"'; style-src-elem 'self' 'unsafe-inline'; connect-src 'self'",
				);
			}
			return result;
		}
		if (request.method !== "GET") return reply(405);
		return withMember(request, env, "member", async (me) =>
			html(
				views.home
					? page(views.home({ viewer: me, accountHref: "/account" }))
					: documentHtml(me.name),
			),
		);
	} catch {
		return reply(503);
	}
}

export { handleProtocol } from "./protocol.js";
export type { Client as ProtocolClient } from "./registry.js";

import { ConfirmGoogle, ConnectionEnded } from "./signinview.js";
import { formFields } from "./body.js";
import { readable } from "./failure.js";
import { failed, report } from "./report.js";
import {
	cancelConnection,
	cancelReview,
	reviewPath,
	settingsReview,
	verifyReview,
	confirmConnection,
	connectionCookie,
	connectionPath,
	googleStart,
	googleStatus,
	pendingConnection,
} from "./google.js";
import {
	canReturn,
	othersReturn,
	ownSignIn,
	passwordSignIn,
	resetPassword,
	signInMethods,
	validPassword,
} from "./signin.js";
import { invitationPath, invitations } from "./invitations.js";
import { administrators, roleNotice, roster } from "./administration.js";
import {
	AccountDeleted,
	justLeft,
	leave,
	leaving,
	type PostsChoice,
	postsChoice,
} from "./leaving.js";
import { publicReading } from "./publication.js";
import { readableName, reservedName } from "./studio.js";
import { type RevokedRow, revokedPath } from "./members.js";
import { memberFrame, pagePolicy, settingsViews } from "./shell.js";
import { readerTimes } from "./time.js";
import { isKept, script, styleAsset, typographyLink } from "./assets.js";
import { navigationCode, paths, preferenceHash, searchCode } from "./writerbundle.js";

export {
	FakeNotifications,
	reconcileSimulation,
	simulateNext,
} from "./notifications.js";

import { articlePage, typeAsset } from "./reader.js";
// Hosts wrap their own pages in this, so those close with the team too.
export { enterHosted as siteGate } from "./closing.js";
import { closeTeam, enter, siteName } from "./closing.js";
import { siteGateEnabled } from "./gate.js";
import { guest, guestPage } from "./publicview.js";
export {
	gateView,
	siteGateEnabled,
	siteGateProblem,
	siteGateType,
	type SiteGateBindings,
	type SiteGateType,
} from "./gate.js";

export * from "./domain.js";
export type { ImageDecoder } from "./images.js";
export type {
	Comment,
	DraftState,
	Fields,
	Notice,
	PostFilter,
	PostRow,
	TimelineEntry,
} from "./lifecycle.js";
export { fieldsOf, memberLifecycle, sameFields } from "./lifecycle.js";
export { memberMedia } from "./media.js";

import {
	type AccountError,
	type AccountProps,
	type OwnAccountProps,
	accountSettings,
	accountTitle,
	codeScript,
	colors,
	errors,
	home,
	invitationCodeError,
	type MemberRow,
	page,
	passwordCodeError,
	type TeamViews,
	teamViews,
} from "./account.js";
import {
	auth,
	type Bindings,
	codeMail,
	guestCode,
	type Identity,
	identity,
	issueCode,
	readinessProblem,
	redeem,
	revokedWriter,
	sameOrigin,
	signOutElsewhere,
	validEmail,
	viewer,
} from "./auth.js";
import {
	invitationLanguage,
	maskedCode,
	requestLanguage,
	resetQuery,
} from "./mail.js";
import { invitationMails, mailDocument } from "./mailview.js";
import {
	accountTheme,
	allowScript,
	browserTheme,
	scriptSource,
	themeValue,
} from "./theme.js";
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
	"Content-Security-Policy": pagePolicy(),
};
const reply = (status: number) => new Response(null, { status, headers });
// Account and home pages load the bundled Inter face like the reader shell does.
const html = (body: string, status = 200) =>
	new Response(
		body.replace(
			"</head>",
			typographyLink + "</head>",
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
	return path.pathname.startsWith("//")
		? "/"
		: path.pathname + path.search + path.hash;
}
export async function withMember(
	request: Request,
	env: Bindings,
	required: "member" | "admin",
	load: (member: Identity) => Promise<Response>,
) {
	return asMember(request, env, required, load);
}
async function asMember(
	request: Request,
	env: Bindings,
	required: "member" | "admin",
	load: (member: Identity) => Promise<Response>,
	known?: Identity,
) {
	try {
		if (!sameOrigin(request, env)) return reply(403);
		const me = await viewer(request, env, known);
		if (!me) {
			if (request.method === "GET") {
				const url = new URL(request.url);
				const open = await guestPage(env, url);
				if (open) return redirect(open);
				if (request.headers.get("accept")?.includes("text/html"))
					return redirect(
						"/account?back=" +
							encodeURIComponent(safeReturn(url.pathname + url.search)),
					);
			}
			return (await revokedWriter(request, env))
				? Response.json({ error: "forbidden" }, { status: 403, headers })
				: Response.json({ error: "unauthorized" }, { status: 401, headers });
		}
		if (required !== "member" && !(required === "admin" && me.role === "admin"))
			return Response.json({ error: "forbidden" }, { status: 403, headers });
		const response = await accountTheme(await load(me), me.theme);
		const result = new Response(response.body, response);
		const policy = response.headers.get("Content-Security-Policy");
		for (const [name, value] of Object.entries(headers))
			if (!isKept(response) || !["Cache-Control", "Vary"].includes(name))
				result.headers.set(name, value);
		// A page in the member frame brings the policy for its own scripts.
		if (policy) result.headers.set("Content-Security-Policy", policy);
		return result;
	} catch (error) {
		return failed(request, error, reply(503));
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
const leftCookie = (url: URL, posts: string, maxAge: number) =>
	`tp-left=${posts}; Path=/account; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}`;
/** Signs the browser out and leads to the page about the deleted account. */
async function farewell(
	request: Request,
	env: Bindings,
	posts: PostsChoice | "none",
) {
	const response = redirect(
		"/account",
		await auth(env).api.signOut({
			headers: request.headers,
			asResponse: true,
		}),
	);
	response.headers.append(
		"Set-Cookie",
		leftCookie(new URL(request.url), posts, 60),
	);
	return response;
}
const customAccount = ({ account }: Partial<TeamViews>) =>
	account === teamViews.account ? undefined : account;
async function renderAccount(
	views: Partial<TeamViews>,
	request: Request,
	env: Bindings,
	error?: AccountError,
	status = 200,
	returnPath?: string,
	step?: AccountProps["step"],
	/** What was typed into a refused form, to keep it there. */
	typed: Pick<OwnAccountProps, "email" | "profile"> = {},
) {
	const url = new URL(request.url);
	const [methods, me] = await Promise.all([
		signInMethods(env),
		// Somebody else may have typed the code. Only a new password is for the member who is signed in.
		error === "code" && step !== "reset" ? null : identity(request, env),
	]);
	const asked = step ?? url.searchParams.get("step");
	step =
		asked === "reset" && methods.password
			? asked
			: asked === "code" && methods.code
				? asked
				: undefined;
	const custom = customAccount(views);
	const wanted = url.searchParams.get("back");
	// Another tab has signed in since this page was opened, so the wanted page can
	// be read. Who tried to sign in here may be somebody else, and has to know.
	const late =
		!!me && !custom && wanted !== null && step !== "reset" && request.method === "GET";
	const already =
		late && ["already", "google"].some((key) => url.searchParams.has(key));
	if (late && !already) return redirect(safeReturn(wanted));
	const notice =
		request.method === "GET" &&
		/(?:^|;\s*)tp-invitation=(accepted|cancelled)(?:;|$)/.exec(
			request.headers.get("Cookie") ?? "",
		)?.[1];
	const admin = me?.role === "admin" ? me : undefined;
	const listing =
		request.method === "GET" &&
		url.searchParams.get("section") === "invitations";
	const former =
		request.method === "GET" && url.searchParams.get("section") === "revoked";
	const changed =
		request.method === "GET" ? url.searchParams.get("changed") : null;
	const [list, people, admins, revoked, mails, google, own, facts, frame] = await Promise.all([
		admin && listing ? invitations(env.DB, url, admin.id) : undefined,
		// A refused invitation does not show whose address it was.
		admin && (status < 409 || error === "leaveTexts") ? roster(env) : [],
		me && !admin && changed === me.id ? administrators(env) : [],
		admin && former
			? env.DB.prepare(
					`SELECT id,name,email,(SELECT max(recorded) FROM tp_audit WHERE subject=tp_members.id AND event='revoked') AS revoked
 FROM tp_members JOIN user USING(id) WHERE role='revoked' AND deleted IS NULL ORDER BY revoked DESC,name,id`,
				)
					.all<RevokedRow>()
					.then(({ results }) => results)
			: undefined,
		admin ? invitationMails(request, env, admin) : undefined,
		methods.google ? googleStatus(env, me) : undefined,
		me ? ownSignIn(env, me.id) : undefined,
		me && (status < 409 || error === "leaveTexts") ? leaving(env, me.id) : undefined,
		me && !custom && step !== "reset"
			? memberFrame(request, env, me, "account").catch((error) => {
					report(request, error);
					return undefined;
				})
			: undefined,
	]);
	const props: OwnAccountProps = {
		viewer: me,
		already,
		methods,
		step,
		hasPassword: methods.password ? own?.hasPassword : undefined,
		sessions: own?.sessions,
		setup: !!me && url.searchParams.has("setup"),
		...(google
			? {
					google,
					googleError:
						!already && url.searchParams.get("google") === "failed",
				}
			: {}),
		members:
			listing
				? []
				: people.map(({ id, role, name, email }): MemberRow => ({
						id,
						role,
						name,
						email,
					})),
		people,
		roleChanged: me ? roleNotice(me, changed, people, admins) : undefined,
		reopened: me?.role === "admin" && url.searchParams.has("reopened"),
		leaving: facts,
		revoked,
		back:
			returnPath ??
			safeReturn(
				wanted ??
					(listing
						? invitationPath + "#members"
						: former
							? revokedPath + "#members"
							: "/"),
			),
		siteGate: siteGateEnabled(env),
		...typed,
		sent:
			(step === "reset" || (!me && methods.code)) &&
			!error &&
			url.searchParams.has("sent"),
		invitations: list,
		mails,
		times: readerTimes(request),
		invitationCancelled: me?.role === "admin" && notice === "cancelled",
		invitationAccepted: me?.role === "admin" && notice === "accepted",
		feedback: error
			? {
					code: error,
					message:
						error !== "code"
							? errors[error]
							: step === "reset"
								? passwordCodeError
								: methods.code
									? errors.code
									: invitationCodeError,
					target:
						error === "code" || error === "passwordMail"
							? "#code"
							: error === "newPassword"
								? "#new-password"
								: error === "password" || error === "limited"
									? "#email"
							: error.startsWith("leave")
								? "#delete-account"
							: error === "close"
								? "/?view=team#delete-team"
							: error === "profile" || error === "name"
								? "#profile"
								: "#members",
				}
			: null,
	};
	const title = accountTitle(props);
	let response =
		me && frame
			? frame.render(accountSettings(props, me), { title, status })
			: html(
					page((custom ?? teamViews.account)(props), {
						title,
						origin: env.BETTER_AUTH_URL,
					}),
					status,
				);
	response = new Response(
		(await response.text()).replace(
			"</body>",
			() => `<script>${codeScript}</script></body>`,
		),
		response,
	);
	for (const [name, value] of Object.entries(headers))
		if (!response.headers.has(name)) response.headers.set(name, value);
	response = await accountTheme(response, me?.theme ?? null);
	if (me && !custom && !frame)
		response.headers.set("Content-Security-Policy", pagePolicy(preferenceHash));
	response = allowScript(response, await scriptSource(codeScript));
	// Only administrators have mails to look at.
	if (me?.role === "admin")
		response.headers.set(
			"Content-Security-Policy",
			response.headers.get("Content-Security-Policy") + "; frame-src 'self'",
		);
	// Chromium applies form-action to the external redirect after the POST.
	if (methods.google)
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
async function connectionPage(request: Request, env: Bindings, form?: URLSearchParams) {
	const candidate = await pendingConnection(request, env);
	const methods = await signInMethods(env);
	const url = new URL(request.url);
	const sameForm = !form || form.get("connection") === candidate?.id;
	if (!candidate || !methods.google || !sameForm || await identity(request, env)) {
		const back = candidate && sameForm ? candidate.back :
			safeReturn(form?.get("back") ?? url.searchParams.get("back") ?? "/");
		return html(page(ConnectionEnded({ back }), {
			title: "Start sign-in again", origin: env.BETTER_AUTH_URL,
		}), 400);
	}
	const action = form?.get("action");
	const finish = (target: string, source?: Response) => {
		const result = redirect(target, source);
		result.headers.append("Set-Cookie", connectionCookie(env));
		return result;
	};
	if (action === "confirm-cancel") {
		await cancelConnection(env, candidate.id);
		return finish("/account?back=" + encodeURIComponent(candidate.back));
	}
	let message: string | undefined;
	let status = 200;
	let sent = url.searchParams.has("sent");
	let invalid: "code" | "password" | undefined;
	const method = action === "confirm-password" ? "password" : "code";
	if ((form || sent) && !methods[method]) {
		status = 400;
		message = "That method is no longer available. Choose another option or return to sign-in.";
	} else if (action === "confirm-send") {
		await guestCode(env, candidate.member ? candidate.email : "", requestLanguage(request), {
			waiting: true, connection: candidate.id,
		});
		return redirect(connectionPath(candidate.back) + "&sent=1");
	} else if (form) {
		if (action !== "confirm-" + method) return reply(400);
		const result = await confirmConnection(request, env, candidate, method, form.get(method) ?? "");
		if (result instanceof Response && result.ok) return finish(candidate.back, result);
		sent = method === "code";
		status = result === "limited" ? 429 : 400;
		if (status === 400) invalid = method;
		message = status === 429 ? "Too many attempts. Try again later." :
			"Could not connect Google. Check your details or return to sign-in and try again.";
	}
	return html(page(ConfirmGoogle({ id: candidate.id, email: candidate.email, methods, sent, message, invalid, back: candidate.back }),
		{ title: "Connect Google", origin: env.BETTER_AUTH_URL }), status);
}

/** A signed-in review has a fixed destination and never opens a new session. */
async function reviewGoogle(request: Request, env: Bindings, form?: URLSearchParams) {
	const me = await identity(request, env);
	if (!me) return redirect("/account?back=%2Faccount");
	const methods = await signInMethods(env);
	if (!methods.google) return reply(404);
	const action = form?.get("action");
	// Older account forms post connect-google without a review identifier.
	const begin = action === "review-begin" ||
		(action === "connect-google" && !form?.has("connection"));
	if (begin && await googleStatus(env, me) === "connected") return redirect("/account");
	const review = await settingsReview(request, env, begin);
	const settings = requestLanguage(request);
	const ja = settings === "ja";
	const render = async (body: Parameters<typeof page>[0], status: number) => {
		const result = html(page(body, {
			title: ja ? "Google の接続" : "Connect Google", origin: env.BETTER_AUTH_URL,
		}, settings), status);
		result.headers.set("Content-Security-Policy", headers["Content-Security-Policy"]
			.replace("form-action 'self'", "form-action 'self' https://accounts.google.com"));
		return accountTheme(result, me.theme);
	};
	if (!review || review.member !== me.id || (form && !begin && form.get("connection") !== review.id))
		return render(ConnectionEnded({ back: "/account", settings }), 400);
	if (begin) return redirect(reviewPath);
	if (action === "review-cancel") {
		await cancelReview(env, review);
		return redirect("/account#sign-in");
	}
	if (action === "connect-google" && review.ready)
		return googleStart(request, env, { connect: true, review: review.id });
	if (methods.password) methods.password = (await ownSignIn(env, me.id)).hasPassword;
	let message: string | undefined;
	let status = 200;
	let invalid: "code" | "password" | undefined;
	let sent = new URL(request.url).searchParams.has("sent");
	if (form) {
		const method = action === "review-password" ? "password" : "code";
		if (review.ready || !["review-send", "review-" + method].includes(action ?? "")) return reply(400);
		if (!methods[method]) {
			status = 400;
			message = ja ? "この方法は現在利用できません。" : "That method is no longer available.";
		} else if (action === "review-send") {
			await guestCode(env, review.email, settings, { waiting: true, connection: review.id });
			return redirect(reviewPath + "&sent=1");
		} else {
			const result = await verifyReview(request, env, review, method, form.get(method) ?? "");
			if (result === true) return redirect(reviewPath);
			sent = method === "code";
			status = result === "limited" ? 429 : 400;
			if (status === 400) invalid = method;
			message = status === 429 ? (ja ? "時間をおいてお試しください。" : "Too many attempts. Try again later.") :
				(ja ? "本人確認ができませんでした。入力内容を確認してください。" : "Could not verify your account. Check your details and try again.");
		}
	}
	return render(ConfirmGoogle({ id: review.id, email: review.email, methods, sent, message,
		invalid, back: "/account", settings, ready: !!review.ready }), status);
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
	const mail = url.searchParams.get("mail");
	if (request.method === "GET" && mail !== null)
		return withMember(request, env, "admin", async (me) => {
			if (/^[a-f0-9]{32}$/.test(mail)) {
				const sent = await env.DB.prepare(
					"SELECT mail_html FROM tp_invitations WHERE id=? AND issued>unixepoch()-2592000",
				)
					.bind(mail)
					.first<{ mail_html: string | null }>();
				return sent?.mail_html ? mailDocument(sent.mail_html) : reply(404);
			}
			const language = invitationLanguage(mail);
			return language
				? mailDocument(
						codeMail(env, "invite", language, maskedCode, me.name).html,
					)
				: reply(400);
		});
	if (request.method === "GET") {
		if (url.searchParams.get("step") === "google") return reviewGoogle(request, env);
		if (url.searchParams.get("step") === "connect") return connectionPage(request, env);
		const left = /(?:^|;\s*)tp-left=(keep|delete|none)(?:;|$)/.exec(
			request.headers.get("Cookie") ?? "",
		)?.[1] as PostsChoice | "none" | undefined;
		if (!left || url.search || (await identity(request, env)))
			return renderAccount(views, request, env);
		const open = await publicReading(env);
		return html(
			page(AccountDeleted({ posts: left, open: !!open }), {
				title: "Your account is deleted",
			}),
		);
	}
	if (request.method !== "POST") return reply(405);
	if (
		request.headers.get("content-type")?.split(";")[0] !==
		"application/x-www-form-urlencoded"
	)
		return reply(415);
	const form = await formFields(request, 16384);
	if (!form) return reply(413);
	const get = (key: string) => form.get(key)?.trim() ?? "";
	const action = get("action"),
		back = safeReturn(get("back"));
	if (action.startsWith("review-") || action === "connect-google")
		return reviewGoogle(request, env, form);
	if (action.startsWith("confirm-")) return connectionPage(request, env, form);
	// The sign-in page can stay open in one tab while another one signs in.
	const already = async () =>
		!customAccount(views) &&
		(await identity(request, env)) &&
		redirect("/account?already=1&back=" + encodeURIComponent(back));
	if (["google", "request"].includes(action)) {
		const answer = await already();
		if (answer) return answer;
	}
	// Buttons of "Your account", which can stay open longer than its session.
	if (
		action === "reset-request" && !form.has("email") &&
		!(await identity(request, env))
	)
		return redirect("/account?back=" + encodeURIComponent("/account"));
	if (action === "google")
		return googleStart(request, env, { connect: false, back });
	const methods = await signInMethods(env);
	if (action === "request") {
		if (methods.code)
			await guestCode(
				env,
				get("email").toLowerCase(),
				requestLanguage(request),
			);
		return redirect(
			`/account?${methods.code ? "sent=1&" : ""}back=${encodeURIComponent(back)}`,
		);
	}
	if (action === "verify") {
		// Invitations always work, whatever members sign in with afterwards.
		const session = await redeem(
			request,
			env,
			get("code"),
			methods.code ? "any" : "enroll",
		);
		if (!session?.response.ok)
			return (
				(await already()) ||
				renderAccount(views, request, env, "code", 400, back)
			);
		return redirect(
			session.enrolled && !methods.code ? "/account?setup=1#sign-in" : back,
			session.response,
		);
	}
	if (["password", "reset-request", "reset"].includes(action)) {
		if (!methods.password) return reply(404);
		const password = form.get("password") ?? "";
		if (action === "password") {
			const result = await passwordSignIn(
				request,
				env,
				get("email"),
				password,
			);
			if (typeof result !== "string") return redirect(back, result);
			return (
				(await already()) ||
				renderAccount(
					views,
					request,
					env,
					result,
					result === "limited" ? 429 : 401,
					back,
					undefined,
					{ email: get("email") },
				)
			);
		}
		if (action === "reset-request") {
			const me = await identity(request, env);
			const language = requestLanguage(request);
			if (!me)
				await guestCode(env, get("email").toLowerCase(), language, {
					reset: true,
				});
			else {
				// Signed in, the code only ever goes to the member's own address,
				// and the member may know what happened.
				const own = await env.DB.prepare("SELECT email FROM user WHERE id=?")
					.bind(me.id)
					.first<{ email: string }>();
				const outcome = await issueCode(env, own?.email ?? "", language, {
					reset: true,
				});
				if (outcome !== "accepted")
					return renderAccount(
						views,
						request,
						env,
						"passwordMail",
						outcome === "suppressed" ? 409 : 503,
						back,
						"reset",
					);
			}
			return redirect(
				"/account" + resetQuery + "&back=" + encodeURIComponent(back),
			);
		}
		const refuse = (error: AccountError) =>
			renderAccount(views, request, env, error, 400, back, "reset");
		// Checked first, so that a short password does not use the code up.
		if (!validPassword(password)) return refuse("newPassword");
		const session = await resetPassword(request, env, get("code"), password);
		return session?.ok ? redirect(back, session) : refuse("code");
	}
	if (action === "logout")
		return redirect(
			"/account",
			await auth(env).api.signOut({
				headers: request.headers,
				asResponse: true,
			}),
		);
	if (["transfer", "member"].includes(action) && sameOrigin(request, env)) {
		// A second click arrives after the first one took the role away.
		const me = await identity(request, env);
		const done =
			me?.role === "member" &&
			(await env.DB.prepare(
				"SELECT 1 FROM tp_audit WHERE actor=? AND subject=? AND event=? AND recorded>unixepoch()-60",
			)
				.bind(me.id, get("id"), action === "transfer" ? "admin" : "member")
				.first());
		if (done) return redirect("/account?changed=" + me.id);
	}
	if (action === "leave" && sameOrigin(request, env)) {
		// A second click arrives after the first one ended the session.
		const posts = postsChoice(get("posts"));
		const left =
			posts &&
			!(await identity(request, env)) &&
			(await justLeft(env, get("id")));
		if (left)
			return farewell(
				request,
				env,
				posts === "keep" && !left.posts ? "none" : posts,
			);
	}
	return withMember(
		request,
		env,
		["profile", "theme", "leave", "logout-elsewhere"].includes(action)
			? "member"
			: "admin",
		async (me) => {
			const db = env.DB;
			if (action === "profile") {
				const name = get("name"),
					// A form sends a line break as two characters, the field counts one.
					intro = get("intro").replace(/\r\n?/g, "\n"),
					avatar = get("avatar");
				const refuse = (error: AccountError) =>
					renderAccount(views, request, env, error, 400, undefined, undefined, {
						profile: { name, introduction: intro, avatar },
					});
				if (
					!name ||
					name.length > 80 ||
					intro.length > 400 ||
					(avatar && !Object.hasOwn(colors, avatar))
				)
					return refuse("profile");
				// A name from before this rule stays until its owner changes it.
				if (name !== me.name && (!readableName(name) || reservedName(name)))
					return refuse("name");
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
			} else if (action === "leave") {
				const posts = postsChoice(get("posts"));
				// The dialog names one person; another tab may have signed in someone else.
				if (!posts || get("id") !== me.id)
					return renderAccount(views, request, env, "leave", 400);
				if (!(await othersReturn(env, me.id)))
					return renderAccount(views, request, env, "leaveHeirs", 403);
				const facts = await leaving(env, me.id);
				const problem = await leave(
					env,
					me.id,
					get("email").toLowerCase(),
					posts,
				);
				if (problem === "lastAdmin")
					return renderAccount(views, request, env, "leaveAdmin", 403);
				if (problem === "unread")
					return renderAccount(views, request, env, "leaveTexts", 503);
				if (problem) return renderAccount(views, request, env, "leave", 400);
				return farewell(
					request,
					env,
					facts?.published || facts?.sharedDrafts ? posts : "none",
				);
			} else if (action === "logout-elsewhere") {
				await signOutElsewhere(request, env);
				return redirect("/account#sign-in");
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
				const language = invitationLanguage(get("language"));
				if (!language)
					return renderAccount(views, request, env, "language", 400);
				const outcome = await issueCode(env, email, language, {
					issuer: me,
					generation: action === "resend" ? id : undefined,
					expected,
				});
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
			} else if (action === "close") {
				if (get("site").toLowerCase() !== siteName(env))
					return renderAccount(views, request, env, "close", 400);
				if (!(await closeTeam(env, me)))
					return renderAccount(views, request, env, "changed", 409);
			} else if (action === "reopen") {
				// A second click, or another administrator was faster.
				return redirect("/account?reopened=1");
			} else if (action === "transfer") {
				const heir = get("id");
				if (!(await canReturn(env, heir)))
					return renderAccount(views, request, env, "heir", 409);
				// The new administrator comes first, so there is one at every moment.
				const [, given] = await db.batch([
					db
						.prepare(`UPDATE tp_members SET role='admin',changed_by=?1 WHERE id=?2 AND role='member'
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin')`)
						.bind(me.id, heir),
					db
						.prepare(`UPDATE tp_members SET role='member',changed_by=?1 WHERE id=?1 AND role='admin' AND ?1!=?2
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?2 AND role='admin')`)
						.bind(me.id, heir),
				]);
				if (!given?.meta.changes)
					return renderAccount(views, request, env, "changed", 409);
				return redirect("/account?changed=" + me.id);
			} else if (["member", "admin", "revoked", "restore"].includes(action)) {
				const subject = get("id");
				if (
					["member", "revoked"].includes(action) &&
					(subject === me.id || (await canReturn(env, subject))) &&
					!(await othersReturn(env, subject))
				)
					return renderAccount(views, request, env, "heirs", 409);
				try {
					const change = await db
						.prepare(`UPDATE tp_members SET role=?1,changed_by=?2 WHERE id=?3 AND deleted IS NULL AND (role='revoked')=?4
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?2 AND role='admin')`)
						.bind(
							action === "restore" ? "member" : action,
							me.id,
							get("id"),
							action === "restore" ? 1 : 0,
						)
						.run();
					if (!change.meta.changes)
						return renderAccount(views, request, env, "changed", 409);
				} catch (error) {
					if (String(error).includes("last admin"))
						return renderAccount(views, request, env, "lastAdmin", 409);
					throw error;
				}
				if (action === "revoked") return redirect(revokedPath + "#members");
				return redirect(
					"/account?changed=" +
						encodeURIComponent(get("id")) +
						(get("id") === me.id ? "" : "#members"),
				);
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
	return enter(request, env, async () =>
		browserTheme(await route_(request, env, route, views), env),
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
	return readable(request, await answer(request, env, route, views));
}
async function answer(
	request: Request,
	env: Bindings,
	route: "home" | "ready" | "account",
	views: Partial<TeamViews>,
): Promise<Response> {
	try {
		if (route === "ready") {
			if (request.method !== "GET") return reply(405);
			const problem = await readinessProblem(request, env);
			if (problem) console.error("Not ready: " + problem);
			return reply(problem ? 503 : 204);
		}
		if (!sameOrigin(request, env)) return reply(403);
		if (route === "account") return await settings(request, env, views);
		if (route !== "home") return reply(404);
		const url = new URL(request.url);
		let view = url.searchParams.get("view");
		let known: Identity | undefined;
		const feedHome = !views.home || views.home === teamViews.home;
		const form = request.method === "POST";
		if (view === null && (form || request.method === "GET") && feedHome) {
			known = (await identity(request, env)) ?? undefined;
			// The feed's own forms, such as Star, come to this address too.
			if (known || form) {
				view = "feed";
				url.searchParams.set("view", view);
				request = new Request(url, request);
			} else {
				// Visitors get the public feed here once an admin turns it on.
				const open = await guest(
					new Request(new URL("/public" + url.search, url), request),
					env,
				);
				if (open.status !== 404) {
					open.headers.set("Vary", headers.Vary);
					return open;
				}
			}
		}
		if ((view === "typography" || view === "font") && request.method === "GET")
			return typeAsset(request, view);
		if (view === "stylesheet" && request.method === "GET")
			return await styleAsset(request, env);
		// The same fixed bundle for members and guests; it holds no team data.
		if (view === "navigation" && request.method === "GET")
			return url.searchParams.get("asset") === "search"
				? script(request, paths.search, searchCode)
				: script(request, paths.navigation, navigationCode);
		if (view !== null) {
			if (!["GET", "POST"].includes(request.method)) return reply(405);
			const required =
				settingsViews.has(view) ? "admin" : "member";
			return await asMember(
				request,
				env,
				required,
				(me) => articlePage(request, env, me),
				known,
			);
		}
		if (request.method !== "GET") return reply(405);
		return withMember(request, env, "member", async (me) =>
			html(
				views.home
					? page(views.home({ viewer: me, accountHref: "/account" }))
					: documentHtml(me.name),
			),
		);
	} catch (error) {
		return failed(request, error, reply(503));
	}
}

export { handleProtocol } from "./protocol.js";
export type { Client as ProtocolClient } from "./registry.js";

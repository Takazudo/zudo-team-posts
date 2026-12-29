import { betterAuth, getAuthStateVerificationIdentifier } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	getSessionFromCtx,
} from "better-auth/api";
import { codeLife } from "./mail.js";
import { report } from "./report.js";
import { setSessionCookie } from "better-auth/cookies";
import { generateState, parseState } from "better-auth/oauth2";
import { google, verifyGoogleIdToken } from "better-auth/social-providers";
import {
	auth,
	authOptions,
	hash,
	identity,
	sameOrigin,
	validEmail,
	type Bindings,
	type Identity,
} from "./auth.js";
import {
	checkPassword,
	googleEnabled,
	type GoogleBindings,
	signInMethods,
} from "./signin.js";


export async function googleStatus(env: Bindings, me: Identity | null) {
	if (
		me &&
		(await env.DB.prepare(
			"SELECT 1 FROM account WHERE providerId='google' AND userId=?",
		)
			.bind(me.id)
			.first())
	)
		return "connected" as const;
	return "available" as const;
}
const callback = "/api/auth/callback/google";
/** A sign-in that failed keeps the page that the person wanted. Connecting an account has none. */
const failure = (back?: string) =>
	"/account?google=failed" +
	(back === undefined ? "" : "&back=" + encodeURIComponent(back));
const headers = {
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
};
function redirect(location: string, source?: Response) {
	const response = new Response(null, {
		status: 303,
		headers: { ...headers, Location: location },
	});
	for (const value of source?.headers.getSetCookie() ?? [])
		response.headers.append("Set-Cookie", value);
	return response;
}
/** An answer the flow expects, unlike a failing database or provider. */
class Refused extends Error {}
function refused(request: Request, error: unknown, back?: string) {
	const expected =
		error instanceof Refused ||
		(error instanceof APIError && error.statusCode < 500);
	if (!expected) report(request, error);
	return redirect(failure(back));
}
type Start = { connect: boolean; back: string };
/** The page to return to, as soon as it is known. */
type Wanted = { back?: string; cookie?: string };
// Keep the generic social sign-in and sign-up endpoints unmounted. The existing
// code redemption flow alone owns invitations, bootstrap and account creation.
async function flow(
	request: Request,
	env: GoogleBindings,
	wanted: Wanted,
	start?: Start,
) {
	const redirectURI = env.BETTER_AUTH_URL + callback;
	const provider = google({
		clientId: env.GOOGLE_CLIENT_ID,
		clientSecret: env.GOOGLE_CLIENT_SECRET,
		disableDefaultScope: true,
		scope: ["openid", "email"],
		includeGrantedScopes: false,
		prompt: "select_account",
		disableSignUp: true,
	});
	const member = await identity(request, env);
	// Another tab was faster.
	if (start?.connect && (await googleStatus(env, member)) === "connected")
		return redirect("/account");
	const endpoint = createAuthEndpoint(
		"/team-google",
		{ method: "POST" },
		async (ctx) => {
			const session = await getSessionFromCtx(ctx);
			if (start) {
				if (start.connect ? !member || !session : !!session)
					throw new Refused("Invalid action");
				const nonce = crypto.randomUUID();
				const { state, codeVerifier } = await generateState(ctx, {
					idTokenNonce: nonce,
					additionalData: {
						teamGoogle: start.connect ? session?.session.id : null,
						teamBack: start.connect ? "/account" : start.back,
					},
				});
				const target = await provider.createAuthorizationURL({
					state,
					codeVerifier,
					redirectURI,
				});
				// The pinned Google provider filters nonce out of additionalParams.
				target.searchParams.set("nonce", nonce);
				return ctx.json({ location: String(target) });
			}
			const params = new URL(request.url).searchParams;
			const state = params.get("state");
			if (!state || params.getAll("state").length !== 1)
				throw new Refused("Missing state");
			// Better Auth checks the embedded state expiry; honor the database
			// deadline independently, including an operator-shortened lifetime.
			const record = await ctx.context.internalAdapter.findVerificationValue(
				getAuthStateVerificationIdentifier(state),
			);
			// Also for an answer that is refused below, because it comes too late or
			// because a sign-in in another tab has replaced the state of this browser.
			const asked = record && JSON.parse(record.value);
			if (asked?.teamGoogle === null) wanted.back = asked.teamBack;
			if (!record || !(new Date(record.expiresAt).getTime() > Date.now()))
				throw new Refused("Expired authorization");
			const data = await parseState({ ...ctx, query: { state } });
			const code = params.get("code");
			if (
				!code ||
				params.has("error") ||
				params.getAll("code").length !== 1 ||
				!data.idTokenNonce ||
				typeof data.teamBack !== "string" ||
				data.teamGoogle !== (session?.session.id ?? null)
			)
				throw new Refused("Invalid callback");
			const tokens = await provider.validateAuthorizationCode({
				code,
				codeVerifier: data.codeVerifier,
				redirectURI,
			});
			const claims =
				tokens.idToken &&
				(await verifyGoogleIdToken({
					token: tokens.idToken,
					audience: env.GOOGLE_CLIENT_ID,
					nonce: data.idTokenNonce,
				}));
			// It comes straight from Google, so this is no mistake of the member.
			if (!claims) throw Error("The identity token of Google could not be verified");
			if (
				claims.email_verified !== true ||
				typeof claims.email !== "string" ||
				!validEmail(claims.email) ||
				typeof claims.sub !== "string" ||
				!claims.sub ||
				claims.sub.length > 255 ||
				(claims.azp !== undefined && claims.azp !== env.GOOGLE_CLIENT_ID)
			)
				throw new Refused("Identity rejected");
			const email = claims.email.toLowerCase();
			if (session) {
				// A single conditional D1 write prevents competing links in either direction.
				if (!member || session.user.id !== member.id) throw new Refused("No member");
				const result =
					await env.DB.prepare(`INSERT INTO account(id,userId,providerId,accountId,createdAt,updatedAt)
    SELECT ?1,u.id,'google',?2,datetime('now'),datetime('now')
    FROM user u JOIN tp_members m USING(id) JOIN session s ON s.userId=u.id
    WHERE u.id=?3 AND u.email=?4 AND u.emailVerified=1 AND m.role IN ('admin','member') AND s.id=?5 AND julianday(s.expiresAt)>julianday('now')
    AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=?2 OR userId=?3))`)
						.bind(
							crypto.randomUUID(),
							claims.sub,
							member.id,
							email,
							session.session.id,
						)
						.run();
				if (result.meta.changes !== 1) throw new Refused("Cannot connect");
			} else {
				const link =
					await env.DB.prepare(`SELECT u.id FROM user u JOIN tp_members m USING(id) JOIN account a ON a.userId=u.id
    WHERE a.providerId='google' AND a.accountId=? AND u.email=? AND u.emailVerified=1 AND m.role IN ('admin','member')`)
						.bind(claims.sub, email)
						.first<{ id: string }>();
				if (!link) {
					wanted.cookie = await beginConnection(env, email, claims.sub, data.teamBack);
					return ctx.json({ location: connectionPath(data.teamBack) });
				}
				const adapter = ctx.context.internalAdapter;
				const user = (await adapter.findUserByEmail(email))?.user;
				if (!user?.emailVerified || user.id !== link.id)
					throw new Refused("No identity");
				await setSessionCookie(ctx, {
					session: await adapter.createSession(user.id),
					user,
				});
			}
			return ctx.json({ location: data.teamBack });
		},
	);
	const instance = betterAuth({
		...authOptions(env),
		plugins: [{ id: "team-google", endpoints: { endpoint } }],
	});
	const response = await instance.api.endpoint({
		headers: request.headers,
		asResponse: true,
	});
	if (!response.ok) return redirect(failure(wanted.back));
	const { location } = (await response.json()) as { location: string };
	const target = new URL(location, env.BETTER_AUTH_URL);
	if (
		start
			? target.origin !== "https://accounts.google.com"
			: target.origin !== env.BETTER_AUTH_URL || !/^\/(?!\/)/.test(location)
	)
		return redirect(failure(wanted.back));
	const result = redirect(location, response);
	if (wanted.cookie) result.headers.append("Set-Cookie", wanted.cookie);
	return result;
}
export async function googleStart(
	request: Request,
	env: Bindings,
	connect: boolean,
	back: string,
) {
	if (!googleEnabled(env) || !(await signInMethods(env)).google)
		return new Response(null, { status: 404, headers });
	const wanted: Wanted = connect ? {} : { back };
	try {
		return await flow(request, env, wanted, { connect, back });
	} catch (error) {
		return refused(request, error, wanted.back);
	}
}
export async function googleCallback(request: Request, env: Bindings) {
	if (!googleEnabled(env) || !(await signInMethods(env)).google)
		return new Response(null, { status: 404, headers });
	if (request.method !== "GET" || !sameOrigin(request, env))
		return new Response(null, { status: 403, headers });
	const wanted: Wanted = {};
	try {
		return await flow(request, env, wanted);
	} catch (error) {
		return refused(request, error, wanted.back);
	}
}

export function connectionPath(back: string) {
	return "/account?step=connect" + (back === "/" ? "" : "&back=" + encodeURIComponent(back));
}

interface Candidate {
	id: string;
	email: string;
	subject: string;
	member: string | null;
	back: string;
}

const name = (env: Bindings) =>
	env.BETTER_AUTH_URL.startsWith("https:") ? "__Host-tp-confirm" : "tp-confirm";

export function connectionCookie(env: Bindings, key = "") {
	return `${name(env)}=${key}; Path=/; Max-Age=${key ? codeLife : 0}; HttpOnly; SameSite=Lax${name(env).startsWith("__Host-") ? "; Secure" : ""}`;
}

// The browser holds a random key. A separate form ID keeps an old tab from
// confirming a newer request. Never put either Google claims or codes in a URL.
async function beginConnection(
	env: Bindings,
	email: string,
	subject: string,
	back: string,
) {
	const key = crypto.randomUUID();
	const row =
		await env.DB.prepare(`SELECT id FROM user JOIN tp_members USING(id)
 WHERE email=? AND emailVerified=1 AND role IN ('admin','member')
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=? OR userId=user.id))`)
			.bind(email, subject)
			.first<{ id: string }>();
	const member = row?.id ?? null;
	// Identical continuation for an unknown address or an unavailable connection.
	await env.DB.prepare(`INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt)
 VALUES(?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now',?),datetime('now'),datetime('now'))`)
		.bind(
			crypto.randomUUID(),
			"tp-connect:" + (await hash(key)),
			JSON.stringify({ email, subject, member, back }),
			"+" + codeLife + " seconds",
		)
		.run();
	return connectionCookie(env, key);
}

export async function pendingConnection(
	request: Request,
	env: Bindings,
): Promise<Candidate | null> {
	const key = request.headers
		.get("cookie")
		?.split(";")
		.map((x) => x.trim())
		.find((x) => x.startsWith(name(env) + "="))
		?.split("=")[1];
	if (!key) return null;
	const row = await env.DB.prepare(`SELECT id,value FROM verification
 WHERE identifier=? AND julianday(expiresAt)>julianday('now')`)
		.bind("tp-connect:" + (await hash(key)))
		.first<{ id: string; value: string }>();
	return row && { ...JSON.parse(row.value), id: row.id };
}

export async function cancelConnection(env: Bindings, id: string) {
	await env.DB.prepare("DELETE FROM verification WHERE id=?").bind(id).run();
}

export async function confirmConnection(
	request: Request,
	env: Bindings,
	candidate: Candidate,
	method: "code" | "password",
	input: string,
) {
	const { id, email, member, subject } = candidate;
	let proof: string;
	if (method === "password") {
		const result = await checkPassword(request, env, email, input);
		if (typeof result === "string") return result;
		proof = result.passwordHash;
	} else {
		const code = input.normalize("NFKC").replace(/\s/g, "").toLowerCase();
		if (!/^[a-f0-9]{32}$/.test(code)) return null;
		proof = await hash(id + ":" + code);
	}
	if (!member) return null;
	// Recheck the proof, original member, method and pending request in the
	// same write. Only the winner consumes the request and gets a session.
	const account = crypto.randomUUID();
	const [linked] = await env.DB.batch([
		env.DB.prepare(`INSERT INTO account(id,userId,providerId,accountId,createdAt,updatedAt)
 SELECT ?1,u.id,'google',?2,datetime('now'),datetime('now')
 FROM user u JOIN tp_members m USING(id) JOIN tp_sign_in s ON s.singleton=1
 WHERE u.id=?3 AND u.email=?4 AND u.emailVerified=1 AND m.role IN ('admin','member') AND s.google=1
 AND EXISTS(SELECT 1 FROM verification WHERE id=?5 AND julianday(expiresAt)>julianday('now'))
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=?2 OR userId=u.id))
 AND ((?6='password' AND s.password=1 AND EXISTS(SELECT 1 FROM account
 WHERE userId=u.id AND providerId='credential' AND password=?7))
 OR (?6='code' AND s.code=1 AND EXISTS(SELECT 1 FROM tp_codes
 WHERE digest=?7 AND email=u.email AND kind='login' AND consumed IS NULL AND expires>unixepoch())))`).bind(
			account,
			subject,
			member,
			email,
			id,
			method,
			proof,
		),
		env.DB.prepare(
			"DELETE FROM verification WHERE id=? AND EXISTS(SELECT 1 FROM account WHERE id=?)",
		).bind(id, account),
		...(method === "code"
			? [
					env.DB.prepare(`UPDATE tp_codes SET consumed=unixepoch()
 WHERE digest=? AND EXISTS(SELECT 1 FROM account WHERE id=?)`).bind(
						proof,
						account,
					),
				]
			: []),
	]);
	if (!linked?.meta.changes) return null;
	return auth(env, email, member).api.redeem({ asResponse: true });
}

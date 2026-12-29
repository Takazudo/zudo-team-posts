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
	proofLife,
	settingsKey,
	sameOrigin,
	validEmail,
	type Bindings,
	type Identity,
} from "./auth.js";
import {
	admitGoogleCode,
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
type Start = { connect: boolean; back: string; review?: string };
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
				if (start.connect && session) {
					// A direct Connect submission can use an unclaimed login receipt.
					// Once the review page opens, only its exact form may proceed.
					const claimed = await env.DB.prepare(`UPDATE verification SET identifier=?4
 WHERE id IN (SELECT g.id ${eligible} AND ${currentProof}
 AND ((?5 IS NULL AND g.identifier LIKE 'login:%') OR (g.identifier LIKE 'review:%' AND g.identifier=?5)))`)
						.bind(settingsKey(session.session.id), session.session.id, env.BETTER_AUTH_URL,
							"oauth:" + nonce, start.review ?? null).run();
					if (!claimed.meta.changes) {
						if (!start.review && await settingsReview(request, env, true))
							return ctx.json({ location: reviewPath });
						throw new Refused("Confirmation required");
					}
				}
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
			// The proof can expire before the return or during the exchange.
			if (session && (!member || !await env.DB.prepare(
				`SELECT 1 ${eligible} AND ${currentProof} AND g.identifier=?4 AND u.id=?5`,
			).bind(settingsKey(session.session.id), session.session.id, env.BETTER_AUTH_URL,
				"oauth:" + data.idTokenNonce, member.id).first()))
				throw new Refused("Confirmation expired");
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
				const key = settingsKey(session.session.id);
				const grant = "oauth:" + data.idTokenNonce;
				const [result] = await env.DB.batch([
					env.DB.prepare(`INSERT INTO account(id,userId,providerId,accountId,createdAt,updatedAt)
 SELECT ?5,u.id,'google',?6,datetime('now'),datetime('now') ${eligible}
 AND ${currentProof} AND g.identifier=?4 AND u.id=?7 AND u.email=?8
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND accountId=?6)`)
						.bind(key, session.session.id, env.BETTER_AUTH_URL, grant,
							crypto.randomUUID(), claims.sub, member.id, email),
					env.DB.prepare("DELETE FROM verification WHERE id=? AND identifier=?").bind(key, grant),
				]);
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
			? location !== reviewPath && target.origin !== "https://accounts.google.com"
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
	review?: string,
) {
	if (!googleEnabled(env) || !(await signInMethods(env)).google)
		return new Response(null, { status: 404, headers });
	const wanted: Wanted = connect ? {} : { back };
	try {
		return await flow(request, env, wanted, { connect, back, review });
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

async function connectionProof(
	request: Request, env: Bindings, { id, email }: Pick<Candidate, "id" | "email">,
	method: "code" | "password", input: string,
) {
	if (method === "password") {
		const result = await checkPassword(request, env, email, input);
		if (typeof result === "string") return result;
		return { digest: result.passwordHash, credential: result.credential };
	}
	const code = input.normalize("NFKC").replace(/\s/g, "").toLowerCase();
	if (!/^[a-f0-9]{32}$/.test(code)) return null;
	return { digest: await hash(id + ":" + code), credential: null };
}

export async function confirmConnection(
	request: Request,
	env: Bindings,
	candidate: Candidate,
	method: "code" | "password",
	input: string,
) {
	const { id, email, member, subject } = candidate;
	const checked = await connectionProof(request, env, candidate, method, input);
	if (!checked || typeof checked === "string") return checked;
	const proof = checked.digest;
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

// One settings request per verified session. The identifier changes at each
// transition, so a form from another tab cannot approve a later request.
export const reviewPath = "/account?step=google";
type Review = {
	key: string;
	id: string;
	member: string;
	email: string;
	session: string;
	ready: number;
};
const eligible = `FROM verification g JOIN session s ON s.id=?2
 JOIN user u ON u.id=s.userId JOIN tp_members m ON m.id=u.id JOIN tp_sign_in t ON t.singleton=1
 WHERE g.id=?1 AND julianday(g.expiresAt)>julianday('now')
 AND julianday(s.expiresAt)>julianday('now') AND t.google=1
 AND m.role IN ('admin','member') AND u.emailVerified=1
 AND u.id=json_extract(g.value,'$.member') AND u.email=json_extract(g.value,'$.email')
 AND json_extract(g.value,'$.origin')=?3
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND userId=u.id)`;
const currentProof = `julianday(g.createdAt) BETWEEN julianday('now','-${proofLife} seconds') AND julianday('now')
 AND ((json_extract(g.value,'$.method')='code' AND t.code=1)
 OR (json_extract(g.value,'$.method')='password' AND t.password=1 AND EXISTS(
 SELECT 1 FROM account WHERE userId=u.id AND providerId='credential' AND password IS NOT NULL
 AND id=json_extract(g.value,'$.credential'))))`;

export async function settingsReview(request: Request, env: Bindings, begin: boolean) {
	const active = await auth(env).api.getSession({ headers: request.headers, query: { disableRefresh: true } });
	if (!active?.user.emailVerified) return null;
	const session = active.session.id;
	const key = settingsKey(session);
	const args = [key, session, env.BETTER_AUTH_URL];
	if (begin) {
		const id = "review:" + crypto.randomUUID();
		// Carry over a recent sign-in without extending its deadline.
		const fresh = await env.DB.prepare(`UPDATE verification SET identifier=?4 WHERE id IN
 (SELECT g.id ${eligible} AND g.identifier LIKE 'login:%' AND ${currentProof})`)
			.bind(...args, id).run();
		if (!fresh.meta.changes) {
			await env.DB.prepare(`INSERT OR REPLACE INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 VALUES(?,?,?,datetime('now'),datetime('now'),strftime('%Y-%m-%dT%H:%M:%fZ','now',?))`)
				.bind(key, id, JSON.stringify({ member: active.user.id, email: active.user.email,
					origin: env.BETTER_AUTH_URL }), "+" + codeLife + " seconds").run();
		}
	}
	return env.DB.prepare(`SELECT g.id AS key,g.identifier AS id,u.id AS member,u.email,s.id AS session,
 json_extract(g.value,'$.method') IS NOT NULL AS ready ${eligible}
 AND g.identifier LIKE 'review:%' AND (json_extract(g.value,'$.method') IS NULL OR (${currentProof}))`)
		.bind(...args).first<Review>();
}

export async function cancelReview(env: Bindings, review: Review) {
	await env.DB.prepare("DELETE FROM verification WHERE id=? AND identifier=?")
		.bind(review.key, review.id).run();
}

export async function verifyReview(
	request: Request, env: Bindings, review: Review, method: "password" | "code", input: string,
) {
	const forget = method === "code" ? await admitGoogleCode(request, env, review.email) : null;
	if (method === "code" && !forget) return "limited";
	const proof = await connectionProof(request, env, review, method, input);
	if (!proof || typeof proof === "string") return proof;
	const next = "review:" + crypto.randomUUID();
	const [changed] = await env.DB.batch([
		env.DB.prepare(`UPDATE verification SET identifier=?5,
 value=json_set(value,'$.method',?6,'$.credential',?7),
 createdAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'),expiresAt=strftime('%Y-%m-%dT%H:%M:%fZ','now',?9)
 WHERE id IN (SELECT g.id ${eligible} AND g.identifier=?4 AND json_extract(g.value,'$.method') IS NULL
 AND ((?6='password' AND t.password=1 AND EXISTS(SELECT 1 FROM account
 WHERE id=?7 AND userId=u.id AND providerId='credential' AND password=?8))
 OR (?6='code' AND t.code=1 AND EXISTS(SELECT 1 FROM tp_codes
 WHERE digest=?8 AND email=u.email AND kind='login' AND consumed IS NULL AND expires>unixepoch()))))`)
			.bind(review.key, review.session, env.BETTER_AUTH_URL, review.id, next, method,
				proof.credential, proof.digest, "+" + proofLife + " seconds"),
		...(method === "code" ? [env.DB.prepare(`UPDATE tp_codes SET consumed=unixepoch()
 WHERE digest=? AND EXISTS(SELECT 1 FROM verification WHERE id=? AND identifier=?)`)
			.bind(proof.digest, review.key, next)] : []),
	]);
	if (!changed?.meta.changes) return null;
	await forget?.();
	return true;
}

import { betterAuth, getAuthStateVerificationIdentifier } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	getSessionFromCtx,
} from "better-auth/api";
import { report } from "./report.js";
import { setSessionCookie } from "better-auth/cookies";
import { generateState, parseState } from "better-auth/oauth2";
import { google, verifyGoogleIdToken } from "better-auth/social-providers";
import {
	authOptions,
	identity,
	sameOrigin,
	validEmail,
	type Bindings,
	type Identity,
} from "./auth.js";
import {
	googleEnabled,
	googleOwns,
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
type Wanted = { back?: string };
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
				// A member with this address needs no earlier connection when Google
				// vouches for it. Any other address has to be connected first.
				if (googleOwns(email, claims.hd))
					await env.DB.prepare(`INSERT INTO account(id,userId,providerId,accountId,createdAt,updatedAt)
    SELECT ?1,u.id,'google',?2,datetime('now'),datetime('now')
    FROM user u JOIN tp_members m USING(id)
    WHERE u.email=?3 AND u.emailVerified=1 AND m.role IN ('admin','member')
    AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=?2 OR userId=u.id))`)
						.bind(crypto.randomUUID(), claims.sub, email)
						.run();
				const link =
					await env.DB.prepare(`SELECT u.id FROM user u JOIN tp_members m USING(id) JOIN account a ON a.userId=u.id
    WHERE a.providerId='google' AND a.accountId=? AND u.email=? AND u.emailVerified=1 AND m.role IN ('admin','member')`)
						.bind(claims.sub, email)
						.first<{ id: string }>();
				if (!link) throw new Refused("No connection");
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
	return redirect(location, response);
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

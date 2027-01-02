import { registryProblem } from "./registry.js";
import {
	type SiteGateBindings,
	siteGateEnabled,
	siteGateProblem,
} from "./gate.js";
import {
	codeLife,
	invitationLife,
	type MailInput,
	type MailLanguage,
	maskedCode,
	renderMail,
} from "./mail.js";
import { migrations } from "./migrations.js";
import { report } from "./report.js";
import { sessionDays } from "./signinview.js";
import { betterAuth, BetterAuthError } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

export interface Statement {
	bind(...args: unknown[]): Statement;
	first<T>(): Promise<T | null>;
	all<T>(): Promise<{
		results: T[];
		meta: { changes: number; last_row_id: number };
	}>;
	run(): Promise<{ meta: { changes: number } }>;
}
export interface Bindings extends SiteGateBindings {
	DB: {
		prepare(sql: string): Statement;
		batch<T>(
			statements: Statement[],
		): Promise<
			{ results: T[]; meta: { changes: number; last_row_id: number } }[]
		>;
		exec(query: string): Promise<unknown>;
	};
	MEDIA: { head(key: string): Promise<unknown> };
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
	BOOTSTRAP_EMAIL?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	AGENT_CLIENTS?: string;
	MAIL: { fetch(request: Request): Promise<Response> };
	/** Artifacts holds the Git repository of every post. */
	ARTIFACTS?: unknown;
	ARTIFACTS_NAMESPACE?: string;
}
export interface Identity {
	id: string;
	name: string;
	role: "admin" | "member";
	introduction: string;
	avatar: string | null;
	/** The theme saved on the account, see theme.tsx. */
	theme: string | null;
}
export function sameOrigin(request: Request, env: Bindings) {
	const url = new URL(request.url);
	return (
		url.origin === env.BETTER_AUTH_URL &&
		(url.protocol === "https:" ||
			(url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
		(request.method === "GET" || request.headers.get("Origin") === url.origin)
	);
}
export function validEmail(value: string) {
	return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
export function hasSecret(env: Bindings) {
	return (
		typeof env.BETTER_AUTH_SECRET === "string" &&
		env.BETTER_AUTH_SECRET.trim().length >= 32
	);
}
// Every listed migration is in the ledger with its checksum. Additional rows are fine.
const ledgerCurrent = `(SELECT count(*) FROM tp_migrations WHERE (id,checksum) IN (VALUES ${migrations
	.map(({ id, checksum }) => `('${id}','${checksum}')`)
	.join(",")}))=${migrations.length}`;
/** What is missing in the setup, for the log. Visitors of /ready only see that something is. */
export async function readinessProblem(request: Request, env: Bindings) {
	if (!sameOrigin(request, env))
		return "BETTER_AUTH_URL must be the exact https address of this site";
	if (!hasSecret(env))
		return "BETTER_AUTH_SECRET must be set to at least 32 characters";
	const mistake = siteGateProblem(env) ?? registryProblem(env.AGENT_CLIENTS);
	if (mistake) return mistake;
	for (const name of [
		"DB",
		"MEDIA",
		"MAIL",
		"ARTIFACTS",
		"ARTIFACTS_NAMESPACE",
	] as const)
		if (!env[name]) return name + " binding is missing";
	if (typeof env.MAIL.fetch !== "function")
		return "MAIL must be bound to the mail Worker";
	const row =
		await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM tp_installation WHERE singleton=1) enrolled,
 EXISTS(SELECT 1 FROM tp_members WHERE role='admin') hasAdmin
 WHERE ${ledgerCurrent} AND
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_posts') AND
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_ai_identity') AND
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_invitations') AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_invite_issue','tp_invite_join','tp_invite_cancel'))=3 AND
 EXISTS(SELECT 1 FROM tp_public_site WHERE singleton=1) AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_publish','tp_draft_open','tp_draft_edit','tp_checkpoint_notice','tp_publication_notice','tp_comment_post'))=6 AND
 EXISTS(SELECT 1 FROM tp_git_settings WHERE singleton=1) AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_version_fixed','tp_version_kept','tp_asset_hash_fixed','tp_asset_hash_drop','tp_editor_change'))=5 AND
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_connections')`).first<{
			enrolled: number;
			hasAdmin: number;
		}>();
	if (!row) return "the database lacks a migration of this version";
	if (row.enrolled && !row.hasAdmin) return "no administrator has access";
	if (!row.enrolled && !validEmail(env.BOOTSTRAP_EMAIL?.trim() ?? ""))
		return "BOOTSTRAP_EMAIL must be the address of the first administrator";
	await env.MEDIA.head("readiness");
	return null;
}
export function authOptions(env: Bindings) {
	if (!hasSecret(env)) throw Error("Missing configuration");
	return {
		database: env.DB,
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,
		telemetry: { enabled: false },
		// Better Auth answers some failures of the database as if nothing had happened.
		// A `BetterAuthError` is a mistake of the visitor, such as a used link.
		logger: {
			level: "error" as const,
			log: (_level: string, message: string, error?: unknown) => {
				if (!(error instanceof BetterAuthError))
					report("sign-in", error instanceof Error ? error : Error(message));
			},
		},
		session: {
			expiresIn: sessionDays * 86400,
			// At most once a day, a visit starts the 30 days anew.
			updateAge: 86400,
			cookieCache: { enabled: false },
		},
		databaseHooks: {
			session: { create: { after: () => forgetExpired(env) } },
		},
		// Every request builds this anew, and the check reads the whole database
		// schema. /ready already verifies it by the migration checksums.
		advanced: {
			database: { validateSchema: false },
			// A sign-in with Google may take ten minutes. Its cookie would end after five.
			cookies: { state: { attributes: { maxAge: 600 } } },
		},
	};
}
/** Each sign-in deletes the codes and sessions that ended over a day ago. */
async function forgetExpired(env: Bindings) {
	try {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM tp_codes WHERE expires<unixepoch()-86400"),
			...["session", "verification"].map((table) =>
				env.DB.prepare(
					`DELETE FROM ${table} WHERE julianday(expiresAt)<julianday('now')-1`,
				),
			),
		]);
	} catch (error) {
		report("expired codes and sessions", error);
	}
}
type LoginProof = { method: "code"; digest: string } | { method: "password"; credential: string };
export const settingsKey = (session: string) => "tp-settings-google:" + session;
export const proofLife = 300;

// Only a new member sign-in can supply this receipt. Neither session renewal
// nor enrollment, password recovery or a legacy session establishes a method.
async function rememberLogin(
	env: Bindings, user: { id: string; email: string }, session: string, proof: LoginProof,
) {
	const credential = proof.method === "password" ? proof.credential : null;
	const code = proof.method === "code" ? "tp-login:" + proof.digest : null;
	await env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT ?1,?2,?3,strftime('%Y-%m-%dT%H:%M:%fZ','now'),datetime('now'),strftime('%Y-%m-%dT%H:%M:%fZ','now',?4)
 FROM tp_sign_in WHERE singleton=1 AND google=1 AND (
 (code=1 AND EXISTS(SELECT 1 FROM verification WHERE id=?5 AND value=?6 AND julianday(expiresAt)>julianday('now')))
 OR (password=1 AND EXISTS(SELECT 1 FROM account WHERE id=?7 AND userId=?6 AND providerId='credential')))`)
		.bind(
			settingsKey(session), "login:" + crypto.randomUUID(),
			JSON.stringify({ member: user.id, email: user.email, method: proof.method,
				credential, origin: env.BETTER_AUTH_URL }),
			"+" + proofLife + " seconds", code, user.id, credential,
		)
		.run();
}

export function auth(env: Bindings, verifiedEmail?: string, expectedId?: string, proof?: LoginProof) {
	return betterAuth({
		...authOptions(env),
		plugins: [
			{
				id: "team",
				endpoints: {
					redeem: createAuthEndpoint(
						"/redeem",
						{ method: "POST" },
						async (ctx) => {
							if (!verifiedEmail) throw Error("No verification");
							const adapter = ctx.context.internalAdapter;
							const user = (await adapter.findUserByEmail(verifiedEmail))?.user;
							if (!user?.emailVerified || (expectedId && user.id !== expectedId)) throw Error("No identity");
							const session = await adapter.createSession(user.id);
							if (proof && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
								await rememberLogin(env, user, session.id, proof);
							await setSessionCookie(ctx, { session, user });
							return ctx.json({ ok: true });
						},
					),
				},
			},
		],
	});
}
/** The cookies for the answers that `renewing` makes. */
const renewals = new WeakMap<Request, string[]>();
export async function identity(request: Request, env: Bindings) {
	if (!request.headers.has("cookie")) return null;
	// Without an answer to put the new cookie in, the session stays as it is.
	const cookies = renewals.get(request);
	const read = (disableRefresh: boolean) =>
		auth(env).api.getSession({
			headers: request.headers,
			query: { disableRefresh },
			returnHeaders: true,
		});
	const found = await read(!cookies).catch(async (error) => {
		// Somebody signed out elsewhere while the session was being renewed.
		if (error instanceof APIError && error.statusCode === 401) return null;
		if (!cookies) throw error;
		// A database that refuses to write can often still be read.
		const same = await read(true);
		report("a longer session", error);
		return same;
	});
	if (!found?.response?.user.emailVerified) return null;
	cookies?.push(...found.headers.getSetCookie());
	return env.DB.prepare(`SELECT m.id,m.role,u.name,m.introduction,m.avatar,m.theme
 FROM tp_members m JOIN user u ON u.id=m.id
 WHERE m.id=? AND m.role IN ('admin','member')`)
		.bind(found.response.user.id)
		.first<Identity>();
}
/** Lets `identity` renew the session for this request, and tells the browser. */
export async function renewing(
	request: Request,
	answer: () => Promise<Response>,
) {
	const cookies: string[] = [];
	renewals.set(request, cookies);
	const response = await answer();
	const name = (cookie: string) => cookie.split("=")[0];
	// Signing in or out sets the same cookie, and that one counts.
	const set = response.headers.getSetCookie().map(name);
	const fresh = cookies.filter((cookie) => !set.includes(name(cookie)));
	if (!fresh.length) return response;
	const result = new Response(response.body, response);
	for (const cookie of fresh) result.headers.append("Set-Cookie", cookie);
	return result;
}
/** Ends all sessions of the signed-in person except the one of this request. */
export async function signOutElsewhere(request: Request, env: Bindings) {
	const found = await auth(env).api.getSession({ headers: request.headers });
	if (found)
		await env.DB.prepare("DELETE FROM session WHERE userId=? AND id!=?")
			.bind(found.user.id, found.session.id)
			.run();
}
/**
 * The member behind a page that already asked who is signed in. Only a GET may
 * reuse `known`, which must come from the same request; a write asks again.
 */
export async function viewer(
	request: Request,
	env: Bindings,
	known?: Identity,
) {
	return known && request.method === "GET" ? known : identity(request, env);
}
const bytes = (value: string) => new TextEncoder().encode(value);
const hex = (buffer: ArrayBuffer) =>
	Array.from(new Uint8Array(buffer), (n) =>
		n.toString(16).padStart(2, "0"),
	).join("");
export const hash = async (value: string) =>
	hex(await crypto.subtle.digest("SHA-256", bytes(value)));
/** The header with which an open editor names its member, see `writerMark`. */
export const writerHeader = "X-Team-Posts-Writer";
/**
 * Names the member an editor was opened for. Its session can end and somebody
 * else can sign in while it stays open. The signature gives no access.
 */
export async function writerMark(env: Bindings, member: string) {
	const key = await crypto.subtle.importKey(
		"raw",
		bytes("team-posts editor\n" + env.BETTER_AUTH_SECRET),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return (
		member + "." + hex(await crypto.subtle.sign("HMAC", key, bytes(member)))
	);
}
export const writerOf = (request: Request) =>
	request.headers.get(writerHeader)?.split(".")[0];
/**
 * Whether the editor that sent this belongs to somebody whose access was
 * revoked. Only that editor learns it: the signature has to be right.
 */
export async function revokedWriter(request: Request, env: Bindings) {
	const mark = request.headers.get(writerHeader);
	const member = writerOf(request);
	return (
		!!mark &&
		!!member &&
		(await hash(mark)) === (await hash(await writerMark(env, member))) &&
		!!(await env.DB.prepare(
			"SELECT 1 FROM tp_members WHERE id=? AND role='revoked'",
		)
			.bind(member)
			.first())
	);
}
/** Previews and sent mails both come from here, so they cannot differ. */
export function codeMail(
	env: Bindings,
	kind: MailInput["kind"],
	language: MailLanguage,
	code: string,
	inviter?: string,
	waiting?: boolean,
) {
	return renderMail({
		kind,
		language,
		origin: env.BETTER_AUTH_URL,
		code,
		inviter,
		siteGate: siteGateEnabled(env),
		waiting,
	});
}
export type IssuanceOutcome = "accepted" | "suppressed" | "failed" | "unknown";
export interface CodeOptions {
	/** Who invites. Without it the code signs an existing member in. */
	issuer?: Pick<Identity, "id" | "name">;
	/** The invitation that this one replaces, and the status it must have. */
	generation?: string;
	expected?: string;
	/** The page that asked is waiting for the code, see `MailInput`. */
	waiting?: boolean;
	/** The code is for a new password, and the mail says so. */
	reset?: boolean;
	/** Scope a confirmation code to one pending connection. */
	connection?: string;
}
export async function issueCode(
	env: Bindings,
	email: string,
	language: MailLanguage,
	{
		issuer,
		generation,
		expected = "pending",
		waiting,
		reset,
		connection,
	}: CodeOptions = {},
): Promise<IssuanceOutcome> {
	if (!validEmail(email)) return "suppressed";
	try {
		const code = crypto.randomUUID().replaceAll("-", "");
		const digest = await hash(connection ? connection + ":" + code : code);
		const kind = issuer
			? "invite"
			: env.BOOTSTRAP_EMAIL?.trim().toLowerCase() === email
				? "bootstrap"
				: "login";
		// Anyone can ask for a code to any address. After three unused ones within
		// an hour the next waits until the last has expired: that ends a flood, and
		// a member always has a code that works or can get one.
		// A connection code cannot sign in after cancellation. Keep a slot for
		// ordinary sign-in without erasing sends or bypassing the shared cooldown.
		const issue = env.DB.prepare(`
 INSERT INTO tp_codes(digest,email,kind,issuer,expires)
 SELECT ?1,?2,
 CASE WHEN ?3='bootstrap' AND NOT EXISTS(SELECT 1 FROM tp_installation) THEN 'bootstrap'
      WHEN ?4 IS NULL THEN 'login' ELSE 'invite' END,?4,unixepoch()+?7
 WHERE (?4 IS NOT NULL OR (
   SELECT coalesce(max(expires),0)<=unixepoch()+?7-60 AND (count(*)<?8 OR (?8=3 AND max(expires)<=unixepoch()))
   FROM tp_codes WHERE email=?2 AND kind!='invite' AND consumed IS NULL AND expires>unixepoch()+?7-3600
 ))
 AND (
   (?4 IS NULL AND (
     (?3='bootstrap' AND NOT EXISTS(SELECT 1 FROM tp_installation))
     OR EXISTS(SELECT 1 FROM user JOIN tp_members USING(id) WHERE email=?2 AND role!='revoked')
   ))
   OR (EXISTS(SELECT 1 FROM tp_members WHERE id=?4 AND role='admin')
       AND NOT EXISTS(SELECT 1 FROM user WHERE email=?2)
       AND NOT EXISTS(SELECT 1 FROM tp_invitations WHERE email=?2 AND issued>unixepoch()-60)
       AND ((?5 IS NULL AND NOT EXISTS(SELECT 1 FROM tp_invitations WHERE email=?2
               AND cancelled IS NULL AND accepted IS NULL AND expires>unixepoch()))
         OR EXISTS(SELECT 1 FROM tp_invitations WHERE email=?2 AND id=?5 AND accepted IS NULL
               AND CASE WHEN cancelled IS NOT NULL THEN 'cancelled' WHEN expires<=unixepoch() THEN 'expired' ELSE 'pending' END=?6)))
 ) RETURNING kind`).bind(
			digest,
			email,
			kind,
			issuer?.id ?? null,
			generation ?? null,
			expected,
			issuer ? invitationLife : codeLife,
			connection ? 2 : 3,
		);
		// The record of an invitation holds the mail with dots, never the code.
		const record = (inviter: string) => {
			const mail = codeMail(env, "invite", language, maskedCode, inviter);
			return env.DB.prepare(`UPDATE tp_invitations
 SET language=?,mail_subject=?,mail_text=?,mail_html=? WHERE email=?
 AND EXISTS(SELECT 1 FROM tp_codes WHERE digest=? AND kind='invite')`).bind(
				language,
				mail.subject,
				mail.text,
				mail.html,
				email,
				digest,
			);
		};
		const statements = [issue];
		if (issuer) statements.push(record(issuer.name));
		// The legacy login and reset mail share a code format. Positively mark
		// ordinary member sign-in mail without changing existing redemption.
		else if (!reset && !connection && !waiting && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
			statements.push(env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT 'tp-login:'||c.digest,'tp-login',u.id,datetime('now'),datetime('now'),datetime(c.expires,'unixepoch')
 FROM tp_codes c JOIN user u ON u.email=c.email JOIN tp_sign_in s ON s.singleton=1
 WHERE c.digest=? AND c.kind='login' AND s.google=1 AND s.code=1`).bind(digest));
		// One transaction, so no invitation is mailed without its record.
		const [issued] = await env.DB.batch<{
			kind: "invite" | "login" | "bootstrap";
		}>(statements);
		const row = issued?.results[0];
		if (!row) return "suppressed";
		const response = await env.MAIL.fetch(
			new Request("https://mail.internal/code", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					email,
					code,
					origin: env.BETTER_AUTH_URL,
					...codeMail(
						env,
						connection ? "connect" : reset && row.kind === "login" ? "reset" : row.kind,
						language,
						code,
						issuer?.name,
						// The page of an app takes no code of the first administrator.
						waiting && row.kind === "login",
					),
				}),
			}),
		);
		// An unmarked transport error is not proof that the provider rejected the send.
		const handoff = response.headers.get("X-Team-Posts-Handoff");
		const outcome =
			response.ok && (handoff === null || handoff === "accepted")
				? "accepted"
				: !response.ok && handoff === "rejected"
					? "failed"
					: "unknown";
		if (outcome !== "accepted" && !issuer) {
			// The page never tells a guest, so the log has to.
			report(
				"a sign-in email",
				Error("The mail service answered " + response.status),
			);
			// Nobody has this code, so it must not hold the next one back for long.
			if (outcome === "failed")
				await env.DB.prepare(
					"UPDATE tp_codes SET expires=unixepoch()+60 WHERE digest=?",
				)
					.bind(digest)
					.run();
		}
		// New generations already start unknown. Never retry an ambiguous send.
		if (outcome === "unknown") return outcome;
		// A late provider reply belongs only to the code we actually sent.
		if (issuer) {
			const receipt =
				await env.DB.prepare(`UPDATE tp_invitations SET handoff=? WHERE email=?
 AND EXISTS(SELECT 1 FROM tp_codes WHERE digest=? AND kind='invite' AND email=tp_invitations.email)
 AND cancelled IS NULL`)
					.bind(outcome, email, digest)
					.run();
			if (!receipt.meta.changes) return "unknown";
		}
		return outcome;
	} catch (error) {
		report("a sign-in or invitation email", error);
		return "unknown";
	}
}
/** Lets `work` go on after the answer, where the runtime can do that. */
function afterAnswer(work: Promise<unknown>) {
	const { waitUntil } = (process.getBuiltinModule("cloudflare:workers") ??
		{}) as { waitUntil?(work: Promise<unknown>): void };
	return waitUntil ? waitUntil(work) : work;
}
/** Milliseconds until a guest who asked for a code gets an answer. */
const guestWait = 2000;
/**
 * Mails a code to the address that a guest typed. The guest learns nothing
 * about the outcome: every address is answered alike and after the same time,
 * even while the mail service is slower than that.
 */
export async function guestCode(
	env: Bindings,
	email: string,
	language: MailLanguage,
	options?: Pick<CodeOptions, "waiting" | "reset" | "connection">,
) {
	const work = issueCode(env, email, language, options);
	// A local installation has no strangers, and its tests ask for many codes.
	if (new URL(env.BETTER_AUTH_URL).hostname === "127.0.0.1") {
		await work;
		return;
	}
	await Promise.all([
		new Promise((done) => setTimeout(done, guestWait)),
		afterAnswer(work),
	]);
}
/**
 * Which emailed codes an action takes: "member" refuses invitation and
 * first-administrator codes, which enroll someone new, and "enroll" takes only
 * those.
 */
export type CodeUse = "any" | "member" | "enroll";
/** Uses a code up. An enrolling code also creates its member. */
export async function consumeCode(
	env: Bindings,
	code: string,
	use: CodeUse = "any",
) {
	// Phones begin a field with a capital letter, and Japanese keyboards can type wide digits.
	const typed = code.normalize("NFKC").replace(/\s/g, "").toLowerCase();
	if (!/^[a-f0-9]{32}$/.test(typed)) return null;
	return env.DB.prepare(`UPDATE tp_codes SET consumed=unixepoch() WHERE digest=? AND consumed IS NULL
 AND expires>unixepoch() AND CASE ? WHEN 'member' THEN kind='login' WHEN 'enroll' THEN kind!='login' ELSE 1 END
 AND (kind='login' OR NOT EXISTS(SELECT 1 FROM tp_closure)) AND (
 (kind='login' AND EXISTS(SELECT 1 FROM user u JOIN tp_members m USING(id) WHERE u.email=tp_codes.email AND m.role!='revoked'))
 OR (kind='bootstrap' AND email=? AND NOT EXISTS(SELECT 1 FROM tp_installation))
 OR (kind='invite' AND EXISTS(SELECT 1 FROM tp_members WHERE id=issuer AND role='admin')
 AND NOT EXISTS(SELECT 1 FROM user u WHERE u.email=tp_codes.email))) RETURNING email,kind,digest`)
		.bind(
			await hash(typed),
			use,
			env.BOOTSTRAP_EMAIL?.trim().toLowerCase() ?? "",
		)
		.first<{ email: string; digest: string; kind: "bootstrap" | "invite" | "login" }>();
}
/** Signs in the member with this address. The caller has verified who asks. */
export async function openSession(
	request: Request,
	env: Bindings,
	email: string,
	proof?: LoginProof,
): Promise<Response> {
	const response = await auth(env, email, undefined, proof).api.redeem({ asResponse: true });
	// The session of the cookie that the new one replaces would count as another browser.
	if (request.headers.has("cookie"))
		await auth(env).api.signOut({ headers: request.headers });
	return response;
}
export async function redeem(
	request: Request,
	env: Bindings,
	code: string,
	use?: CodeUse,
) {
	const used = await consumeCode(env, code, use);
	return (
		used && {
			enrolled: used.kind !== "login",
			response: await openSession(request, env, used.email,
				used.kind === "login" && use === "any" ? { method: "code", digest: used.digest } : undefined),
		}
	);
}

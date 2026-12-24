import { validRegistry } from "./registry.js";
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
import { betterAuth } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

interface Statement {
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
	/** Optional Artifacts binding; Git history is offered only when it and the namespace are set. */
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
export async function ready(request: Request, env: Bindings) {
	if (
		!sameOrigin(request, env) ||
		!hasSecret(env) ||
		siteGateProblem(env) !== null ||
		!validRegistry(JSON.parse(env.AGENT_CLIENTS ?? "[]")) ||
		typeof env.MAIL?.fetch !== "function"
	)
		return false;
	const row =
		await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM tp_installation WHERE singleton=1) enrolled,
 EXISTS(SELECT 1 FROM tp_members WHERE role='admin') hasAdmin
 WHERE EXISTS(SELECT 1 FROM tp_migrations WHERE id='0001' AND checksum='ea7d04fd4e7cf624cb7ac3e059b74834d3e460daccc3c6e0ce8968af52ed516c') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0002' AND checksum='f1b4ebf95c8571c486cb6290262c64b50c11d908c88b631c7fee1fba95b187b7') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0003' AND checksum='0a8483571420656b6cc7cf3f2b13f8f59e831e4a23c66168230bd9aefe16b463') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_posts') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0007' AND checksum='80822ae95406bd41e6c884db49a832b4161f844a18a3921240635ece0f03bf96') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_invitations') AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_invite_issue','tp_invite_join','tp_invite_cancel'))=3 AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0006' AND checksum='6fb1af09fdac80b859c7eba6874bf665504d108b641bfed0609abf868456763a') AND
 EXISTS(SELECT 1 FROM tp_public_site WHERE singleton=1) AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0008' AND checksum='a7850a75f37428372f2d04e8c842eb8e29ba09401f3c5b2f1e28c98426eb3ce3') AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_publish','tp_draft_open','tp_draft_edit','tp_checkpoint_notice','tp_publication_notice','tp_comment_post'))=6 AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0009' AND checksum='2c1c1ddda717221d15505b3d52817daec615cbdeb371f5eeb04727b38d47a9fd') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0010' AND checksum='30a7d0ca1ceb774350ba3236b379969f0289d5f6a9cb0e262f8dee1b9fee5c53') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0011' AND checksum='6b8b0d1215b3cf4e10d7ec1ad0d9181ede7920e1efec8dd0fafc8df2839aaed9') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0012' AND checksum='5f45cf732297525729c150821541849413e2aec4d77c6a4d17ede7be01d63f70') AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0013' AND checksum='987135dda28e2bdd44ed875d4e78f9fe8d7952d75b9aff3001d1740838449353') AND
 EXISTS(SELECT 1 FROM tp_git_settings WHERE singleton=1) AND
 (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('tp_git_capture','tp_version_fixed','tp_version_kept','tp_intent_fixed','tp_intent_kept','tp_asset_hash_fixed','tp_asset_hash_drop'))=7 AND
 EXISTS(SELECT 1 FROM tp_migrations WHERE id='0005' AND checksum='9e511fc8f4a7b3203b7323e29100c727a562813aee73c6652886cc8ffdc25a62') AND
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tp_connections')`).first<{
			enrolled: number;
			hasAdmin: number;
		}>();
	if (
		!row ||
		!(row.enrolled
			? row.hasAdmin
			: validEmail(env.BOOTSTRAP_EMAIL?.trim() ?? ""))
	)
		return false;
	await env.MEDIA.head("readiness");
	return true;
}
export function authOptions(env: Bindings) {
	if (!hasSecret(env)) throw Error("Missing configuration");
	return {
		database: env.DB,
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,
		telemetry: { enabled: false },
		logger: { disabled: true },
		session: {
			expiresIn: 28800,
			disableSessionRefresh: true,
			cookieCache: { enabled: false },
		},
	};
}
export function auth(env: Bindings, verifiedEmail?: string) {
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
							if (!user?.emailVerified) throw Error("No identity");
							const session = await adapter.createSession(user.id);
							await setSessionCookie(ctx, { session, user });
							return ctx.json({ ok: true });
						},
					),
				},
			},
		],
	});
}
export async function identity(request: Request, env: Bindings) {
	if (!request.headers.has("cookie")) return null;
	const result = await auth(env).api.getSession({ headers: request.headers });
	if (!result?.user.emailVerified) return null;
	return env.DB.prepare(`SELECT m.id,m.role,u.name,m.introduction,m.avatar,m.theme
 FROM tp_members m JOIN user u ON u.id=m.id
 WHERE m.id=? AND m.role IN ('admin','member')`)
		.bind(result.user.id)
		.first<Identity>();
}
const hash = async (value: string) =>
	Array.from(
		new Uint8Array(
			await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
		),
		(n) => n.toString(16).padStart(2, "0"),
	).join("");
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
export async function issueCode(
	env: Bindings,
	email: string,
	language: MailLanguage,
	issuer?: Pick<Identity, "id" | "name">,
	generation?: string,
	expected = "pending",
	waiting = false,
): Promise<IssuanceOutcome> {
	if (!validEmail(email)) return "suppressed";
	try {
		const code = crypto.randomUUID().replaceAll("-", "");
		const digest = await hash(code);
		const kind = issuer
			? "invite"
			: env.BOOTSTRAP_EMAIL?.trim().toLowerCase() === email
				? "bootstrap"
				: "login";
		const issue = env.DB.prepare(`
 INSERT INTO tp_codes(digest,email,kind,issuer,expires)
 SELECT ?1,?2,
 CASE WHEN ?3='bootstrap' AND NOT EXISTS(SELECT 1 FROM tp_installation) THEN 'bootstrap'
      WHEN ?4 IS NULL THEN 'login' ELSE 'invite' END,?4,unixepoch()+?7
 WHERE (?4 IS NOT NULL OR NOT EXISTS(SELECT 1 FROM tp_codes WHERE email=?2 AND expires>unixepoch()+?7-60 AND consumed IS NULL))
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
		// One transaction, so no invitation is mailed without its record.
		const [issued] = await env.DB.batch<{
			kind: MailInput["kind"];
		}>(issuer ? [issue, record(issuer.name)] : [issue]);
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
					...codeMail(env, row.kind, language, code, issuer?.name, waiting),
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
	} catch {
		return "unknown";
	}
}
/** `memberOnly` refuses invitation and first-admin codes, which enroll someone new. */
export async function redeem(env: Bindings, code: string, memberOnly = false) {
	if (!/^[a-f0-9]{32}$/.test(code)) return null;
	const row =
		await env.DB.prepare(`UPDATE tp_codes SET consumed=unixepoch() WHERE digest=? AND consumed IS NULL
 AND expires>unixepoch() AND (kind='login' OR ?=0) AND (
 (kind='login' AND EXISTS(SELECT 1 FROM user u JOIN tp_members m USING(id) WHERE u.email=tp_codes.email AND m.role!='revoked'))
 OR (kind='bootstrap' AND email=? AND NOT EXISTS(SELECT 1 FROM tp_installation))
 OR (kind='invite' AND EXISTS(SELECT 1 FROM tp_members WHERE id=issuer AND role='admin')
 AND NOT EXISTS(SELECT 1 FROM user u WHERE u.email=tp_codes.email))) RETURNING email`)
			.bind(
				await hash(code),
				memberOnly ? 1 : 0,
				env.BOOTSTRAP_EMAIL?.trim().toLowerCase() ?? "",
			)
			.first<{ email: string }>();
	if (!row) return null;
	return auth(env, row.email).api.redeem({ asResponse: true });
}

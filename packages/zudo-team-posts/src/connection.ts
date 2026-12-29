import { auth, type Bindings, hash } from "./auth.js";
import { checkPassword } from "./signin.js";
import { codeLife } from "./mail.js";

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
export async function beginConnection(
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

import {
	type Bindings,
	consumeCode,
	type Identity,
	openSession,
	validEmail,
} from "./auth.js";
import { passwordLimits } from "./signinview.js";

/** The ways to sign in that an administrator can turn on for the whole site. */
export interface SignInMethods {
	google: boolean;
	password: boolean;
	code: boolean;
}
export type SignInMethod = keyof SignInMethods;
export type GoogleBindings = Bindings & {
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
};
export function googleEnabled(env: Bindings): env is GoogleBindings {
	return [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET].every(
		(x) => typeof x === "string" && !!x && !/\s/.test(x),
	);
}
export async function chosenMethods(env: Bindings): Promise<SignInMethods> {
	const row = await env.DB.prepare(
		"SELECT google,password,code FROM tp_sign_in WHERE singleton=1",
	).first<Record<SignInMethod, number>>();
	if (!row) throw Error("No sign-in settings");
	return { google: !!row.google, password: !!row.password, code: !!row.code };
}
/** What works now. Email codes step in when nothing else would let anyone in. */
export async function signInMethods(env: Bindings): Promise<SignInMethods> {
	const chosen = await chosenMethods(env);
	const google = chosen.google && googleEnabled(env);
	return {
		google,
		password: chosen.password,
		code: chosen.code || !(google || chosen.password),
	};
}

/** Whether a member could sign in again with the methods that are on. */
export async function canReturn(env: Bindings, member: string) {
	const { password, code } = await signInMethods(env);
	if (password || code) return true;
	const row = await env.DB.prepare(
		"SELECT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND userId=user.id) connected FROM user WHERE id=?",
	)
		.bind(member)
		.first<{ connected: number }>();
	return !row || !!row.connected;
}

/**
 * Whether one of the other administrators could sign in again when `member`
 * stops being one. True when there is no other, which the database refuses itself.
 */
export async function othersReturn(env: Bindings, member: string) {
	const { results } = await env.DB.prepare(
		`SELECT id FROM tp_members WHERE role='admin' AND id!=?1
 AND EXISTS(SELECT 1 FROM tp_members WHERE id=?1 AND role='admin')`,
	)
		.bind(member)
		.all<{ id: string }>();
	if (!results.length) return true;
	for (const { id } of results) if (await canReturn(env, id)) return true;
	return false;
}

export type MethodsProblem = "none" | "locked";
/** Saves the choice, unless it would leave nobody or not this administrator a way in. */
export async function saveMethods(
	env: Bindings,
	me: Identity,
	wanted: SignInMethods,
): Promise<MethodsProblem | null> {
	const ready = googleEnabled(env);
	// Without credentials Google cannot be chosen, so its stored choice stays.
	const google = ready ? wanted.google : (await chosenMethods(env)).google;
	if (!(wanted.password || wanted.code)) {
		if (!ready || !wanted.google) return "none";
		// Only a connection proves that the credentials and the address both work.
		const connected = await env.DB.prepare(
			"SELECT 1 FROM account WHERE providerId='google' AND userId=?",
		)
			.bind(me.id)
			.first();
		if (!connected) return "locked";
	}
	const on = [
		google && "google",
		wanted.password && "password",
		wanted.code && "code",
	].filter(Boolean);
	await env.DB.batch([
		env.DB.prepare(
			`UPDATE tp_sign_in SET google=?1,password=?2,code=?3
 WHERE EXISTS(SELECT 1 FROM tp_members WHERE id=?4 AND role='admin')`,
		).bind(google ? 1 : 0, wanted.password ? 1 : 0, wanted.code ? 1 : 0, me.id),
		env.DB.prepare(
			`INSERT INTO tp_audit(actor,subject,event) SELECT id,'sign-in',?2 FROM tp_members WHERE id=?1 AND role='admin'`,
		).bind(me.id, on.join(",")),
	]);
	return null;
}

export function validPassword(value: string) {
	const length = Array.from(value).length;
	return length >= passwordLimits.min && length <= passwordLimits.max;
}
// The format and cost of Better Auth's own hashes. Its package would bring a
// JavaScript scrypt into the Worker, which takes several times as long.
const cost = { N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024 };
// ZFB evaluates this module at build time, where no node: import resolves.
const node = () => process.getBuiltinModule("node:crypto");
function derive(password: string, salt: string) {
	return new Promise<Buffer>((resolve, reject) =>
		node().scrypt(password.normalize("NFKC"), salt, 64, cost, (error, key) =>
			error ? reject(error) : resolve(key),
		),
	);
}
async function hashPassword(password: string) {
	const salt = node().randomBytes(16).toString("hex");
	return salt + ":" + (await derive(password, salt)).toString("hex");
}
async function verifyPassword(stored: string, password: string) {
	const [salt = "", key = ""] = stored.split(":");
	const expected = Buffer.from(key, "hex");
	const actual = await derive(password, salt);
	return (
		expected.length === actual.length &&
		node().timingSafeEqual(actual, expected)
	);
}
/** Whether a member has a password, and in how many browsers they are signed in. */
export async function ownSignIn(env: Bindings, member: string) {
	const row = await env.DB.prepare(
		`SELECT EXISTS(SELECT 1 FROM account WHERE providerId='credential' AND userId=?1 AND password IS NOT NULL) password,
 (SELECT count(*) FROM session WHERE userId=?1 AND julianday(expiresAt)>julianday('now')) sessions`,
	)
		.bind(member)
		.first<{ password: number; sessions: number }>();
	return { hasPassword: !!row?.password, sessions: row?.sessions ?? 1 };
}

const attemptWindow = 900;
async function attemptKey(env: Bindings, value: string) {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(env.BETTER_AUTH_SECRET),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode("team-posts-password/v1\n" + value),
	);
	return Array.from(new Uint8Array(mac), (n) =>
		n.toString(16).padStart(2, "0"),
	).join("");
}
/** One client may own a whole IPv6 /64, so its addresses count as one. */
export function clientNetwork(address: string) {
	if (!address.includes(":")) return address;
	const [head = "", tail] = address.toLowerCase().split("::");
	const start = head ? head.split(":") : [];
	const end = tail ? tail.split(":") : [];
	const groups =
		tail === undefined
			? start
			: [
					...start,
					...Array(Math.max(0, 8 - start.length - end.length)).fill("0"),
					...end,
				];
	return groups
		.slice(0, 4)
		.map((group) => group.replace(/^0+(?=.)/, ""))
		.join(":");
}
const clientOf = (request: Request) =>
	clientNetwork(request.headers.get("CF-Connecting-IP") ?? "unknown");
/** What an attempt counts for: this account from here, everybody from here, and this account from everywhere. */
const attemptKeys = (env: Bindings, client: string, email: string, purpose = "") =>
	Promise.all(
		[`pair\n${client}\n${email}`, "client\n" + client, "email\n" + email].map(
			(value) => attemptKey(env, purpose + value),
		),
	);
/**
 * Counts an attempt before the password is checked. The limit for one account
 * from everywhere is high, so that a stranger cannot easily lock a member out.
 */
async function admitAttempt(env: Bindings, client: string, email: string, purpose = "") {
	const [pair, place, account] = await attemptKeys(env, client, email, purpose);
	const limits = JSON.stringify([
		[pair, 10],
		[place, 50],
		[account, 100],
	]);
	const [, added] = await env.DB.batch([
		env.DB.prepare(
			"DELETE FROM tp_sign_in_attempts WHERE tried<=unixepoch()-?",
		).bind(attemptWindow),
		env.DB.prepare(
			`INSERT INTO tp_sign_in_attempts(key,tried)
 SELECT json_extract(value,'$[0]'),unixepoch() FROM json_each(?1)
 WHERE NOT EXISTS(SELECT 1 FROM json_each(?1) l WHERE json_extract(l.value,'$[1]')<=
  (SELECT count(*) FROM tp_sign_in_attempts a WHERE a.key=json_extract(l.value,'$[0]')))`,
		).bind(limits),
	]);
	// A right password counts for nobody. A whole office can have one address.
	return added?.meta.changes
		? () =>
				env.DB.prepare(
					`DELETE FROM tp_sign_in_attempts WHERE key=?1
 OR rowid IN (SELECT max(rowid) FROM tp_sign_in_attempts WHERE key IN (?2,?3) GROUP BY key)`,
				)
					.bind(pair, place, account)
					.run()
		: null;
}
// Keep a connection's code attempts independent of ordinary sign-in.
export function admitGoogleCode(request: Request, env: Bindings, email: string) {
	return admitAttempt(env, clientOf(request), email, "google-code\n");
}
// Checked when there is no password, so the answer takes as long either way.
const decoy = "0".repeat(32) + ":" + "0".repeat(128);

/** A new session, or why there is none. Every wrong input gets the same answer. */
export async function passwordSignIn(
	request: Request,
	env: Bindings,
	address: string,
	password: string,
): Promise<Response | "password" | "limited"> {
	const proof = await checkPassword(request, env, address, password);
	return typeof proof === "string" ? proof : openSession(request, env, proof.email, { method: "password", credential: proof.credential });
}

export async function checkPassword(
	request: Request,
	env: Bindings,
	address: string,
	password: string,
) {
	const email = address.toLowerCase();
	if (!validEmail(email) || !password || password.length > 1024)
		return "password";
	const forget = await admitAttempt(env, clientOf(request), email);
	if (!forget) return "limited";
	const row = await env.DB.prepare(
		`SELECT a.id, a.password FROM account a JOIN user u ON u.id=a.userId JOIN tp_members m ON m.id=u.id
 WHERE a.providerId='credential' AND u.email=? AND u.emailVerified=1 AND m.role IN ('admin','member')`,
	)
		.bind(email)
		.first<{ id: string; password: string | null }>();
	const matches = await verifyPassword(row?.password ?? decoy, password);
	if (!matches || !row?.password) return "password";
	await forget();
	return { email, credential: row.id, passwordHash: row.password };
}

/** Sets the password of whoever holds an emailed code, and signs out everywhere else. */
export async function resetPassword(
	request: Request,
	env: Bindings,
	code: string,
	password: string,
): Promise<Response | null> {
	const used = await consumeCode(env, code, "member");
	if (!used) return null;
	const hash = await hashPassword(password);
	const member = "(SELECT id FROM user WHERE email=?1)";
	// Whoever tried the old password too often can use the new one on other devices.
	const [pair, , account] = await attemptKeys(env, clientOf(request), used.email);
	await env.DB.batch([
		env.DB.prepare(
			"DELETE FROM tp_sign_in_attempts WHERE key IN (?,?)",
		).bind(pair, account),
		env.DB.prepare(
			`DELETE FROM account WHERE providerId='credential' AND userId=${member}`,
		).bind(used.email),
		env.DB.prepare(
			`INSERT INTO account(id,userId,providerId,accountId,password,createdAt,updatedAt)
 SELECT ?2,id,'credential',id,?3,datetime('now'),datetime('now') FROM user WHERE email=?1`,
		).bind(used.email, crypto.randomUUID(), hash),
		env.DB.prepare(`DELETE FROM session WHERE userId=${member}`).bind(
			used.email,
		),
	]);
	return openSession(request, env, used.email);
}

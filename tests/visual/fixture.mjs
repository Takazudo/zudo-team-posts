import { readFileSync } from "node:fs";
import {
	agentClients,
	people,
	studioPals,
} from "../../scripts/fixtures/studio-pals.mjs";
import { googleSimulation } from "../../scripts/fixtures/google.mjs";
import { migrate, post, worker } from "../../scripts/local.mjs";
import {
	memberLifecycle,
	memberMedia,
} from "../../packages/zudo-team-posts/dist/server.js";

const portrait = new URL(
	"../../scripts/studio/zudo-team-posts-slack.png",
	import.meta.url,
);

// Every visible timestamp is moved onto this fixed hour, keeping the
// fixture's relative spacing, so screenshots never depend on the wall clock.
export const frozen = Date.UTC(2025, 2, 14, 12) / 1000;
/** Site password of the gated worker; synthetic, like tests/site-gate-browser.mjs. */
export const gatePassword = "synthetic gate passphrase";
// Credentials and expiry clocks stay real so sessions keep working.
const live = new Set([
	"session",
	"verification",
	"account",
	"tp_codes",
	"preview_sessions",
	"tp_connections",
	"tp_invitations",
	"tp_migrations",
	"_cf_KV",
	"_cf_METADATA",
	"d1_migrations",
	"sqlite_sequence",
]);
const hour = 3600;

/**
 * The shared Studio pals fixture (scripts/fixtures/studio-pals.mjs) plus a
 * second, password-gated worker for the site gate screens. Roles are the
 * fixture's people keys (admin, member, editor) or guest. Keep the shape
 * data-driven: screens.mjs only reads `fixture.paths`.
 */
export async function visualFixture(start = worker) {
	// The caller can only dispose Workers it received. Own them during setup.
	await using pending = new AsyncDisposableStack();
	const google = googleSimulation();
	const mf = await start(
		false,
		undefined,
		agentClients,
		google,
	);
	pending.defer(() => mf.dispose());
	// Post and media ids are minted in this process and show up as text (the
	// editor's asset reference, the assets page), so make them sequential.
	const randomUUID = crypto.randomUUID;
	let next = 0;
	crypto.randomUUID = () =>
		`00000000-0000-4000-8000-${(++next).toString(16).padStart(12, "0")}`;
	let pals;
	try {
		pals = await studioPals(mf);
		await reviseSamples(mf, pals);
		await connectApps(mf, pals);
	} finally {
		crypto.randomUUID = randomUUID;
	}
	const { ids, posts, collection, cookies } = pals;
	const db = await mf.getD1Database("DB");
	const url = new URL(await mf.ready);
	await normalizeClock(db);
	await db.prepare("UPDATE tp_sign_in SET google=1,password=1,code=1").run();
	// Only the admin is also signed in elsewhere, so both texts of that row appear.
	await db
		.prepare(
			`INSERT INTO session(id,token,userId,expiresAt,createdAt,updatedAt)
 SELECT 'elsewhere','elsewhere',userId,expiresAt,createdAt,updatedAt FROM session WHERE userId=? LIMIT 1`,
		)
		.bind(ids.admin)
		.run();
	// Invitations keep real times, so fix their order and let all be resent.
	await db
		.prepare(
			"UPDATE tp_invitations SET issued=unixepoch()-120*(SELECT count(*) FROM tp_invitations o WHERE o.email<=tp_invitations.email)",
		)
		.run();
	// The gate screens submit the form many times a minute; the rate limit
	// itself is covered by tests/site-gate.test.mjs.
	const gate = await start(false, undefined, [], undefined, {
		password: gatePassword,
		limit: 1000,
	});
	pending.defer(() => gate.dispose());
	await migrate(await gate.getD1Database("DB"));
	const fixture = {
		mf,
		gate,
		url,
		gateUrl: new URL(await gate.ready),
		ids,
		posts,
		cookies: {
			admin: cookies.admin,
			member: cookies.member,
			editor: cookies.editor,
		},
		async confirmationCookie() {
			const consent = await google.consent(mf, "member");
			const response = await fetch(consent.location, {
				headers: { cookie: consent.cookies.map(c => c.split(";")[0]).join("; ") },
				redirect: "manual",
			});
			const cookie = response.headers.getSetCookie()
				.find(c => c.startsWith("tp-confirm="))?.split(";")[0];
			if (!cookie) throw Error("Expected the Google confirmation screen");
			const form = await fetch(new URL("/account?step=connect", url), { headers: { cookie } });
			const connection = (await form.text()).match(/name="connection" value="([^"]+)"/)?.[1];
			if (!connection) throw Error("Expected the Google confirmation form");
			const sent = await post(mf, { action: "confirm-send", connection }, cookie);
			if (sent.headers.get("location") !== this.paths.confirmGoogle) throw Error("Expected the code entry step");
			return cookie;
		},
		paths: {
			confirmGoogle: "/account?step=connect&sent=1",
			feed: "/?view=feed",
			results: "/?view=feed&q=harbour",
			article: `/?view=post&id=${posts.harbour}`,
			articleJa: `/?view=post&id=${posts.tide}`,
			notation: `/?view=post&id=${posts.notation}`,
			notationEditor: `/?view=write&id=${posts.notation}`,
			notFound: "/?view=post&id=missing",
			editor: `/?view=write&id=${posts.harbour}`,
			editorNew: "/?view=write",
			history: `/?view=history&id=${posts.harbour}`,
			historyChanges: `/?view=history&id=${posts.samples}&mode=changes`,
			drafts: "/?view=drafts",
			notifications: "/?view=notifications",
			account: "/account",
			signInCode: "/account?sent=1",
			signInReset: "/account?step=reset&sent=1",
			signInSettings: "/?view=sign-in",
			team: "/?view=team",
			settings: "/?view=settings",
			slack: "/?view=slack",
			searchForm: "/?view=search",
			search: "/?view=feed&q=fold",
			searchEmpty: "/?view=feed&q=zzzz",
			assets: "/?view=assets",
			connections: "/connections",
			connection: "/connections?manage=fixture-mcp",
			invitations: "/account?section=invitations",
			revoked: "/account?section=revoked",
			profile: `/?view=profile&id=${ids.member}`,
			collection: `/?view=collection&id=${collection}`,
			starred: "/?view=starred",
			publicSettings: "/?view=public",
			guestList: "/",
			guestArticle: `/public/articles/${posts.tide}`,
			guestNotFound: "/public/none",
			gate: "/?view=feed",
		},
	};
	pending.move();
	return fixture;
}

/** An installation whose team was deleted, with an administrator and a member signed in. */
export async function closedFixture(start = worker) {
	await using pending = new AsyncDisposableStack();
	const mf = await start(false, undefined, agentClients);
	pending.defer(() => mf.dispose());
	const { cookies } = await studioPals(mf);
	await post(mf, { action: "close", site: "127.0.0.1" }, cookies.admin);
	const { email } = people.member;
	const db = await mf.getD1Database("DB");
	await db.prepare("DELETE FROM tp_codes WHERE email=?").bind(email).run();
	await post(mf, { action: "request", email });
	const response = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const fixture = {
		mf,
		url: new URL(await mf.ready),
		cookies: {
			admin: cookies.admin,
			member: response.headers.get("set-cookie").split(";")[0],
		},
	};
	pending.move();
	return fixture;
}

/** Gives one post a change with added, removed and rewritten lines. */
async function reviseSamples(mf, { posts, cookies }) {
	const url = await mf.ready;
	const member = memberLifecycle(
		await mf.getBindings(),
		new Request(url, {
			method: "POST",
			headers: { cookie: cookies.member, origin: url.origin },
		}),
	);
	const { revision, fields } = await member.draft(posts.samples);
	await member.sync(posts.samples, {
		revision,
		fields: {
			...fields,
			body: "## Shortlist\n\n- Cream 100 gsm\n- Newsprint 55 gsm\n\nCream wins if the ink dries overnight.",
		},
		key: crypto.randomUUID(),
	});
}

/** Active connections for the admin, and a second companion with an image for the member. */
async function connectApps(mf, { ids, cookies }) {
	const db = await mf.getD1Database("DB");
	const url = await mf.ready;
	for (const [id, resource, scopes, used] of [
		["fixture-mcp", "/api/mcp", "read draft publish", frozen * 1000],
		["fixture-rest", "/api/v1", "read", null],
	])
		await db
			.prepare(
				"INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires,ends,last_used) VALUES(?1,?2,?3,?4,?5,?6,'',?1,?7,?7,?8)",
			)
			.bind(
				id,
				ids.admin,
				agentClients[0].id,
				agentClients[0].redirect,
				// The page shows it, and the fixture's own port changes.
				"https://team.example.test" + resource,
				scopes,
				Date.UTC(2099, 0, 1),
				used,
			)
			.run();
	const env = await mf.getBindings();
	const companion = "fixture-companion";
	await db
		.prepare(
			"INSERT INTO tp_companions(id,owner,name,last_used) VALUES(?,?,'Margin',?)",
		)
		.bind(companion, ids.member, 1)
		.run();
	await memberMedia(
		env,
		new Request(url, {
			method: "POST",
			headers: { cookie: cookies.member, origin: url.origin },
		}),
	).upload(
		new File([readFileSync(portrait)], "margin.png", { type: "image/png" }),
		"Companion",
		"",
		companion,
	);
}

export async function signedIn(browser, url, cookie, options = {}) {
	const context = await browser.newContext(options);
	if (cookie)
		await context.addCookies([
			{
				name: cookie.split("=")[0],
				value: cookie.slice(cookie.indexOf("=") + 1),
				url: url.href,
				httpOnly: true,
			},
		]);
	return context;
}

async function normalizeClock(db) {
	const now = Math.floor(Date.now() / 1000);
	const tables = (
		await db
			.prepare(
				"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
			)
			.all()
	).results
		.map((r) => r.name)
		.filter((name) => !live.has(name));
	for (const table of tables) {
		const columns = (await db.prepare(`PRAGMA table_info("${table}")`).all())
			.results;
		for (const { name } of columns) {
			const q = `"${table}"."${name}"`;
			// Seconds and milliseconds since the epoch within the last 30 days.
			for (const [scale, low] of [
				[1, now - 30 * 86400],
				[1000, (now - 30 * 86400) * 1000],
			]) {
				const high = (now + 86400) * scale;
				await db
					.prepare(
						`UPDATE "${table}" SET "${name}" = (? + CAST(ROUND((${q} - ?) * 1.0 / ?) AS INTEGER) * ?) * ? WHERE typeof(${q})='integer' AND ${q} BETWEEN ? AND ?`,
					)
					.bind(frozen, now * scale, hour * scale, hour, scale, low, high)
					.run()
					.catch((error) => {
						// Triggers or checks may refuse rewriting some audit columns.
						if (!/constraint|trigger|readonly|immutable/i.test(error.message))
							throw error;
					});
			}
		}
	}
}

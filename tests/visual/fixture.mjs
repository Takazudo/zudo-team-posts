import {
	agentClients,
	studioPals,
} from "../../scripts/fixtures/studio-pals.mjs";
import { migrate, worker } from "../../scripts/local.mjs";
import { memberLifecycle } from "../../packages/zudo-team-posts/dist/server.js";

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
export async function visualFixture() {
	const mf = await worker(false, undefined, agentClients);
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
	} finally {
		crypto.randomUUID = randomUUID;
	}
	const { ids, posts, collection, cookies } = pals;
	const db = await mf.getD1Database("DB");
	const url = new URL(await mf.ready);
	await normalizeClock(db);
	// The gate screens submit the form many times a minute; the rate limit
	// itself is covered by tests/site-gate.test.mjs.
	const gate = await worker(false, undefined, [], undefined, {
		password: gatePassword,
		limit: 1000,
	});
	await migrate(await gate.getD1Database("DB"));
	return {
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
		paths: {
			feed: "/?view=feed",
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
			team: "/?view=team",
			settings: "/?view=settings",
			slack: "/?view=slack",
			searchForm: "/?view=search",
			search: "/?view=feed&q=fold",
			searchEmpty: "/?view=feed&q=zzzz",
			assets: "/?view=assets",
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

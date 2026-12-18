import { historyFixture } from "../history-fixture.mjs";
import { memberArticles } from "../../packages/zudo-team-posts/dist/server.js";

// Every visible timestamp is moved onto this fixed hour, keeping the
// fixture's relative spacing, so screenshots never depend on the wall clock.
export const frozen = Date.UTC(2025, 2, 14, 12) / 1000;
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
 * Synthetic Studio pals team for screen-level visual review. It builds on the
 * history fixture (owner, co-editor, reader, one article with checkpoints and
 * a publication) and adds en/ja articles, a draft, comments and an inbox item.
 * Keep the shape data-driven: screens.mjs only reads `fixture.paths`.
 */
export async function visualFixture(browser) {
	const base = await historyFixture();
	const { db, env, url, id, cookies } = base;
	const request = (cookie) =>
		new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
	const articles = (cookie) => memberArticles(env, request(cookie));
	const key = () => crypto.randomUUID();
	const ja = await articles(cookies.coeditor).save(
		{
			title: "春の展示準備 · Spring show",
			summary: "展示の段取りと搬入スケジュールをまとめました。",
			topic: "News",
			body: "## 搬入\n\n金曜日の午前中に搬入します。パネルは六枚です。\n\n## Lighting\n\nWe will borrow two clamp lights from the print room.",
		},
		{ expected: 0, key: key(), publish: true },
	);
	const draft = await articles(cookies.admin).save(
		{
			title: "Notes for the next zine",
			summary: "Unpublished ideas.",
			topic: "Design",
			body: "## Paper\n\nRecycled 90 gsm, cream.",
		},
		{ expected: 0, key: key(), publish: false },
	);
	const reader = base.as(cookies.reader);
	await reader.comment(id, {
		body: "The fold looks much better now. 折り目、良くなりました！",
		key: key(),
	});
	await base.kit.comment(id, {
		body: "Thanks. I will print another proof with `--crease east` on Friday.",
		key: key(),
	});
	await enableGuestReading(browser, url, cookies.admin);
	const listing = await (await fetch(new URL("/public", url))).text();
	const guestArticle = listing.match(/href="(\/public\/articles\/[^"]+)"/)[1];
	await normalizeClock(db);
	return {
		...base,
		posts: { history: id, ja: ja.id, draft: draft.id },
		paths: {
			home: "/",
			feed: "/?view=feed",
			article: `/?view=post&id=${id}`,
			articleJa: `/?view=post&id=${ja.id}`,
			editor: `/?view=write&id=${id}`,
			editorNew: "/?view=write",
			history: `/?view=history&id=${id}`,
			drafts: "/?view=drafts",
			notifications: "/?view=notifications",
			account: "/account",
			team: "/?view=team",
			settings: "/?view=settings",
			slack: "/?view=slack",
			searchForm: "/?view=search",
			search: "/?view=feed&q=fold",
			searchEmpty: "/?view=feed&q=zzzz",
			publicSettings: "/?view=public",
			guestList: "/public",
			guestArticle,
		},
	};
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

/** Turns on guest reading and approves the history article, as an admin would. */
async function enableGuestReading(browser, url, cookie) {
	const context = await signedIn(browser, url, cookie, {
		javaScriptEnabled: false,
	});
	const page = await context.newPage();
	const settings = new URL("/?view=public", url).href;
	await page.goto(settings);
	await page.check('input[name="ack"]');
	await page.click('button[value="enable"]');
	await page.goto(settings);
	await page.click('a[href*="&review="]');
	await page.check('input[name="ack"]');
	await page.click('button[value="approve"]');
	await context.close();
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

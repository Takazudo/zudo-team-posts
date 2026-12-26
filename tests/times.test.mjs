import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { headScript } from "../packages/zudo-team-posts/dist/theme.js";
import { agentArticles } from "../packages/zudo-team-posts/dist/server.js";
import { readerTimes } from "../packages/zudo-team-posts/dist/time.js";
import { historyFixture } from "./history-fixture.mjs";
import { visualFixture } from "./visual/fixture.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const reader = (cookie, timezone) =>
	Object.assign(
		new Request("https://team.example.test/", { headers: { cookie } }),
		{ cf: { timezone } },
	);
/** What a reader in a zone sees at a moment. */
function watch(t, zone, now) {
	t.mock.timers.reset();
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
	return readerTimes(reader("other=1; tp-zone=" + zone));
}

test("days begin at the reader's midnight, also when the clocks change", (t) => {
	// Half past seven in the morning in Tokyo, when it is still the day before in UTC.
	const tokyo = watch(t, "Asia/Tokyo", "2026-12-24T22:30:00Z");
	assert.equal(tokyo.day(at("2026-12-24T21:18:00Z")), "Today");
	assert.equal(tokyo.day(at("2026-12-24T15:00:00Z")), "Today");
	assert.equal(tokyo.day(at("2026-12-24T14:59:59Z")), "Yesterday");
	assert.equal(tokyo.day(at("2026-12-23T15:00:00Z")), "Yesterday");
	assert.equal(tokyo.day(at("2026-12-23T14:59:59Z")), "Dec 23");
	assert.equal(tokyo.stamp(at("2026-12-24T21:18:00Z")), "Dec 25, 2026, 06:18");

	// The night after a day of 23 hours: 24 hours ago is two days back.
	const spring = watch(t, "Europe/Berlin", "2026-03-29T22:30:00Z");
	assert.equal(spring.day(at("2026-03-29T22:00:00Z")), "Today");
	assert.equal(spring.day(at("2026-03-29T21:59:59Z")), "Yesterday");
	assert.equal(spring.day(at("2026-03-28T23:00:00Z")), "Yesterday");
	assert.equal(spring.day(at("2026-03-28T22:59:59Z")), "Mar 28");
	assert.equal(spring.stamp(at("2026-03-29T00:59:00Z")), "Mar 29, 2026, 01:59");
	assert.equal(spring.stamp(at("2026-03-29T01:00:00Z")), "Mar 29, 2026, 03:00");
	// And after one of 25 hours.
	const autumn = watch(t, "Europe/Berlin", "2026-10-25T23:30:00Z");
	assert.equal(autumn.day(at("2026-10-24T22:00:00Z")), "Yesterday");
	assert.equal(autumn.day(at("2026-10-24T21:59:59Z")), "Oct 24");

	// The year changes with the reader's calendar as well.
	const january = watch(t, "Asia/Tokyo", "2026-12-31T15:30:00Z");
	assert.equal(january.day(at("2026-12-31T14:50:00Z")), "Yesterday");
	assert.equal(january.day(at("2026-12-29T15:00:00Z")), "Dec 30, 2026");
	assert.match(
		renderToString(january.ago(at("2026-12-29T15:00:00Z"))),
		/>Dec 30, 2026</,
	);
});

test("a time tells how long ago it was, and on hover when exactly", (t) => {
	const { ago, clock, sent, timestamp } = watch(
		t,
		"Asia/Tokyo",
		"2026-12-24T22:30:00Z",
	);
	const text = (node) => renderToString(node).replace(/<[^>]*>/g, "");
	assert.equal(
		renderToString(ago(at("2026-12-24T21:18:05Z"))),
		'<time datetime="2026-12-24T21:18:05.000Z" title="Fri, Dec 25, 2026, 06:18:05 GMT+9">1h ago</time>',
	);
	for (const [iso, expected] of [
		["2026-12-24T22:29:01Z", "Just now"],
		["2026-12-24T22:30:59Z", "Just now"],
		["2026-12-24T22:29:00Z", "1m ago"],
		["2026-12-24T21:30:00Z", "1h ago"],
		["2026-12-23T22:30:01Z", "23h ago"],
		["2026-12-23T22:30:00Z", "Dec 24"],
		["2025-12-31T14:59:00Z", "Dec 31, 2025"],
		["2025-12-31T15:00:00Z", "Jan 1"],
		["2026-12-24T22:45:00Z", "in 15m"],
	])
		assert.equal(text(ago(at(iso))), expected, iso);
	assert.equal(text(timestamp(at("2026-12-24T22:25:00Z"))), "·\u00a0 5m ago");
	assert.equal(text(clock(at("2026-12-24T15:00:00Z"))), "00:00");
	assert.equal(text(sent(at("2026-12-24T15:05:00Z"))), "00:05");
	assert.equal(text(sent(at("2026-12-24T14:55:00Z"))), "2026-12-24 23:55");
});

test("an unknown zone falls back to the visitor's place and then to UTC", () => {
	const recorded = at("2026-07-01T12:00:00Z");
	const stamp = (...from) => readerTimes(reader(...from)).stamp(recorded);
	assert.equal(stamp("tp-zone=Asia/Tokyo"), "Jul 1, 2026, 21:00");
	assert.equal(
		stamp("tp-zone=Asia/Tokyo", "Europe/Berlin"),
		"Jul 1, 2026, 21:00",
	);
	for (const cookie of [
		"",
		"tp-zone=",
		"tp-zone=undefined",
		"tp-zone=Nowhere/Land",
		"tp-zone=%E0%A4%A",
		"tp-zone=__proto__",
		"tp-zone=" + "A".repeat(4000),
		"not-tp-zone=Asia/Tokyo",
	]) {
		assert.equal(stamp(cookie, "Europe/Berlin"), "Jul 1, 2026, 14:00", cookie);
		assert.equal(stamp(cookie), "Jul 1, 2026, 12:00 UTC", cookie);
		assert.equal(stamp(cookie, "T1"), "Jul 1, 2026, 12:00 UTC", cookie);
	}
	assert.equal(readerTimes(new Request("https://a.test/")).zone, "UTC");
});

test("the browser tells its zone once", () => {
	const written = [];
	const run = (cookie, zone, protocol = "https:") =>
		new Function(
			"document",
			"location",
			"Intl",
			"localStorage",
			"HTMLButtonElement",
			"addEventListener",
			headScript,
		)(
			{
				documentElement: { hasAttribute: () => true },
				get cookie() {
					return cookie;
				},
				set cookie(value) {
					written.push(value);
				},
			},
			{ protocol },
			{
				DateTimeFormat: () => ({
					resolvedOptions: () => ({ timeZone: zone }),
				}),
			},
			{},
			{ prototype: { commandForElement: null } },
			() => {},
		);
	run("a=1; tp-zone=Asia/Tokyo; b=2", "Asia/Tokyo");
	assert.deepEqual(written, []);
	run("tp-zone=Asia/Tokyo", "Europe/Berlin");
	run("", "Asia/Tokyo", "http:");
	assert.deepEqual(written, [
		"tp-zone=Europe/Berlin; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
		"tp-zone=Asia/Tokyo; Path=/; Max-Age=31536000; SameSite=Lax",
	]);
});

test("every page shows its times in the reader's zone", async (t) => {
	const { mf, gate, url, paths, posts, cookies } = await visualFixture();
	t.after(() => Promise.all([mf.dispose(), gate.dispose()]));
	const times = async (path, cookie, timezone) => {
		const response = await mf.dispatchFetch(new URL(path, url), {
			headers: { cookie, accept: "text/html" },
			...(timezone ? { cf: { timezone } } : {}),
		});
		assert.equal(response.status, 200, path);
		const found = [
			...(await response.text()).matchAll(
				/<time datetime="([^"]+)" title="([^"]+)">/g,
			),
		];
		assert.ok(found.length, path);
		return found;
	};
	const tokyo = (iso) => {
		const later = new Date(Date.parse(iso) + 9 * 3600_000).toUTCString();
		const [weekday, day, month, year, clock] = later.split(" ");
		return `${weekday} ${month} ${+day}, ${year}, ${clock} GMT+9`;
	};
	for (const [cookie, ...pages] of [
		[
			cookies.member,
			paths.feed,
			paths.article,
			paths.drafts,
			paths.feed + "&panel=1&q=harbour",
			paths.profile,
			paths.collection,
			paths.starred,
		],
		[
			cookies.admin,
			paths.notifications,
			paths.notifications + "&panel=1",
			paths.history,
			paths.history + "&filter=all",
			paths.invitations,
			paths.revoked,
			paths.connections,
			paths.connection,
		],
		[
			"",
			"/",
			"/public",
			"/public?panel=1&q=harbour",
			"/public/articles/" + posts.harbour,
		],
	])
		for (const path of pages) {
			for (const [, iso, title] of [
				...(await times(path, cookie + "; tp-zone=Asia/Tokyo")),
				// A first visit has no cookie yet.
				...(await times(path, cookie, "Asia/Tokyo")),
			])
				assert.equal(title, tokyo(iso), path);
			const [[, , title]] = await times(path, cookie + "; tp-zone=%E0%A4%A");
			assert.match(title, / UTC$/, path);
		}
});

test("a post has the time at which readers got it, not that of an earlier Save", async (t) => {
	const { mf, db, env, url, id, ids, cookies, mina } = await historyFixture();
	t.after(() => mf.dispose());
	await db.prepare("UPDATE tp_public_site SET enabled=1").run();
	const now = Math.floor(Date.now() / 1000),
		saved = now - 30 * 86400,
		published = now - 3 * 86400;
	await db.prepare("UPDATE tp_versions SET recorded=? WHERE post=?").bind(saved, id).run();
	await db.prepare("UPDATE tp_publications SET recorded=? WHERE post=?").bind(published, id).run();
	const app = agentArticles(env, async () => ({
		member: ids.owner,
		client: "notes",
		scopes: ["read"],
		expiresAt: Date.now() + 60000,
	}));
	const shown = async (path, cookie = "") => {
		const response = await mf.dispatchFetch(new URL(path, url), {
			headers: { cookie, accept: "text/html" },
		});
		const main = (await response.text()).replace(/^[\s\S]*<main/, "");
		return [...main.matchAll(/<time datetime="([^"]+)"/g)].map(([, iso]) => at(iso));
	};
	const everywhere = async (time) => {
		for (const path of [
			"/",
			"/?view=feed&sort=stars",
			"/?view=feed&panel=1&q=harbour",
			"/?view=profile&id=" + ids.owner,
			"/?view=post&id=" + id,
		])
			assert.deepEqual(await shown(path, cookies.reader), [time], path);
		for (const path of ["/", "/public?panel=1&q=harbour", "/public/articles/" + id])
			assert.deepEqual(await shown(path), [time], "guest " + path);
		assert.equal((await app.feed()).items[0].recorded, time);
		assert.equal((await app.read(id)).recorded, time);
	};
	await everywhere(published);
	// Version 2 was saved, but readers never had it.
	const revision = "/?view=post&id=" + id + "&revision=";
	assert.deepEqual(await shown(revision + 2, cookies.admin), [saved]);
	assert.deepEqual(await shown(revision + 3, cookies.admin), [published]);

	// Readers get a newer version, lose it and get it again.
	await mina.publish(id, { head: 5, published: 3, key: crypto.randomUUID() });
	await mina.withdraw(id, { published: 5 });
	await mina.publish(id, { head: 5, key: crypto.randomUUID() });
	const events = await db
		.prepare("SELECT seq FROM tp_publications WHERE post=? AND version=5 ORDER BY seq")
		.bind(id)
		.all();
	assert.equal(events.results.length, 3);
	for (const [index, { seq }] of events.results.entries())
		await db
			.prepare("UPDATE tp_publications SET recorded=? WHERE seq=?")
			.bind(published + (index + 1) * 3600, seq)
			.run();
	await everywhere(published + 3 * 3600);

	// Earlier releases kept no time of their own for what an app published.
	await db.prepare("DELETE FROM tp_publications WHERE post=?").bind(id).run();
	await everywhere(saved);
});

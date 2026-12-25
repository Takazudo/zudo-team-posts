import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { authOptions, viewer } from "../packages/zudo-team-posts/dist/auth.js";
import {
	handle,
	handleProtocol,
} from "../packages/zudo-team-posts/dist/server.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { migrate, worker } from "../scripts/local.mjs";

const { getMigrations } = await import(
	createRequire(
		new URL("../packages/zudo-team-posts/package.json", import.meta.url),
	).resolve("better-auth/db/migration")
);

/**
 * Counts queries and the trips a page waits for one after another. Answers are
 * held until no new query arrives, so queries sent together share one trip.
 */
function counted(real) {
	const count = { queries: 0, trips: 0 };
	let held = [],
		running = 0,
		timer;
	const settle = () => {
		clearTimeout(timer);
		if (running) return;
		timer = setTimeout(() => {
			const answers = held;
			held = [];
			count.trips++;
			for (const answer of answers) answer();
		}, 10);
	};
	const call = async (query) => {
		count.queries++;
		running++;
		clearTimeout(timer);
		try {
			return await query();
		} finally {
			running--;
			const answered = new Promise((resolve) => held.push(resolve));
			settle();
			await answered;
		}
	};
	const statement = (s) => ({
		s,
		bind: (...values) => statement(s.bind(...values)),
		...Object.fromEntries(
			["first", "all", "run", "raw"].map((name) => [
				name,
				(...args) => call(() => s[name](...args)),
			]),
		),
	});
	const db = {
		prepare: (sql) => statement(real.prepare(sql)),
		batch: (list) => call(() => real.batch(list.map(({ s }) => s))),
		exec: (sql) => call(() => real.exec(sql)),
	};
	return { db, count };
}

test("pages stay within their number of queries and consecutive trips", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { posts, cookies } = await studioPals(mf);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const id = posts.harbour;
	for (const [name, path, cookie, queries, trips] of [
		["guest feed", "/", "", 4, 3],
		["guest post", "/public/articles/" + id, "", 2, 1],
		["feed", "/", cookies.admin, 10, 5],
		["starred", "/?view=starred", cookies.member, 10, 5],
		["post", "/?view=post&id=" + id, cookies.admin, 11, 4],
		["edit", "/?view=write&id=" + id, cookies.admin, 9, 4],
		["my posts", "/?view=drafts", cookies.admin, 8, 4],
		["history", "/?view=history&id=" + id, cookies.admin, 12, 6],
		["account", "/account", cookies.admin, 12, 4],
	]) {
		const { db, count } = counted(env.DB);
		const request = new Request(new URL(path, url), {
			headers: { accept: "text/html", ...(cookie ? { cookie } : {}) },
		});
		const page = await (path.startsWith("/public")
			? handleProtocol(request, { ...env, DB: db })
			: handle(
					request,
					{ ...env, DB: db },
					path === "/account" ? "account" : "home",
				));
		assert.equal(page.status, 200, name);
		await page.text();
		const result = `${name}: ${count.queries} queries, ${count.trips} trips`;
		t.diagnostic(result);
		assert.ok(
			count.queries <= queries && count.trips <= trips,
			`${result}; the limit is ${queries} and ${trips}`,
		);
	}
});

test("only a page view reuses the member already identified", async () => {
	const env = {};
	const known = { id: "member", role: "member" };
	const url = "http://127.0.0.1/";
	assert.equal(await viewer(new Request(url), env, known), known);
	assert.equal(
		await viewer(new Request(url, { method: "POST" }), env, known),
		null,
	);
});

// Requests skip this check, see authOptions().
test("the migrated database has the schema better-auth needs", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const env = await mf.getBindings();
	await migrate(env.DB);
	const missing = async () => {
		const { toBeCreated, toBeAdded } = await getMigrations(authOptions(env));
		return [...toBeCreated, ...toBeAdded].map(({ table }) => table);
	};
	assert.deepEqual(await missing(), []);
	await env.DB.exec("ALTER TABLE verification RENAME COLUMN value TO other");
	assert.deepEqual(await missing(), ["verification"]);
});

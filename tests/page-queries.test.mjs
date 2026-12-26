import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { authOptions, viewer } from "../packages/zudo-team-posts/dist/auth.js";
import { afterGitWrites } from "../packages/zudo-team-posts/dist/delivery.js";
import { pictureFiles } from "../packages/zudo-team-posts/dist/media.js";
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
 * Counts queries, the trips a page waits for one after another, and the rows
 * that the database reads. Answers are held until no new query arrives, so
 * queries sent together share one trip.
 */
function counted(real) {
	const count = { queries: 0, trips: 0, rows: 0 };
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
	const read = (result) => {
		count.rows += result.meta.rows_read;
		return result;
	};
	const statement = (s) => ({
		s,
		bind: (...values) => statement(s.bind(...values)),
		first: async (column) => {
			// `first` doesn't tell how many rows it read.
			const [row] = read(await call(() => s.all())).results;
			return (column === undefined ? row : row?.[column]) ?? null;
		},
		all: async () => read(await call(() => s.all())),
		run: async () => read(await call(() => s.run())),
		raw: (...args) => call(() => s.raw(...args)),
	});
	const db = {
		prepare: (sql) => statement(real.prepare(sql)),
		batch: async (list) =>
			(await call(() => real.batch(list.map(({ s }) => s)))).map(read),
		exec: (sql) => call(() => real.exec(sql)),
	};
	return { db, count };
}
/** Makes it a team of twenty more people with 400 posts. The administrator owns 100 of them. */
async function grow(db) {
	const [{ id: admin }] = (
		await db.prepare("SELECT id FROM tp_members WHERE role='admin'").all()
	).results;
	const rows = (n) =>
		`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${n})`;
	await db.batch(
		[
			`INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) ${rows(20)}
 SELECT 'u'||i,'Person '||i,'person'||i||'@example.test',1,datetime('now'),datetime('now') FROM n`,
			`INSERT INTO tp_members(id,role,changed_by) ${rows(20)} SELECT 'u'||i,'member','u'||i FROM n`,
			`INSERT INTO tp_assets(id,owner,folder,label,mime,bytes,purpose) ${rows(400)}
 SELECT 'a'||i,CASE WHEN i%4=0 THEN '${admin}' ELSE 'u'||(1+i%20) END,'','Picture','image/png',1,'article' FROM n`,
			`INSERT INTO tp_posts(id,owner,client,agent) ${rows(400)}
 SELECT 'p'||i,CASE WHEN i%4=0 THEN '${admin}' ELSE 'u'||(1+i%20) END,CASE WHEN i%3=0 THEN 'notes' ELSE '' END,
 CASE WHEN i%3=0 THEN 'Helper' END FROM n`,
			...[1, 2, 3, 4].map(
				(version) => `INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) ${rows(400)}
 SELECT 'p'||i,${version},p.owner,'Post '||i,'',CASE WHEN i%5=0 THEN 'Design' ELSE 'Studio' END,'Words',json_array('a'||i),1
 FROM n JOIN tp_posts p ON p.id='p'||i ORDER BY i`,
			),
			`INSERT INTO tp_repositories(post,repository_key,copied,head,checked,switched)
 SELECT id,'key '||id,4,'commit',4,1 FROM tp_posts WHERE id LIKE 'p%'`,
			`INSERT INTO tp_stars(member,post) SELECT m.id,p.id FROM tp_members m JOIN tp_posts p ON p.id LIKE 'p%'
 WHERE m.id LIKE 'u%' AND (substr(m.id,2)+substr(p.id,2))%5=0`,
			`INSERT INTO tp_collections(id,owner,name) SELECT 'c'||substr(id,2),id,'Mine' FROM tp_members WHERE id LIKE 'u%'`,
			`INSERT INTO tp_bookmarks(collection,post) SELECT 'c'||substr(member,2),post FROM tp_stars WHERE member LIKE 'u%'`,
			`INSERT INTO tp_comments(id,post,author,body,request_key,digest) SELECT 'm'||p.id||m.id,p.id,m.id,'Nice','k'||p.id,'d'
 FROM tp_posts p JOIN tp_members m ON m.id IN ('u1','u2','u3') WHERE p.id LIKE 'p%'`,
			"UPDATE tp_inbox SET seen=unixepoch()",
		].map((sql) => db.prepare(sql)),
	);
	return admin;
}

test("pages stay within their number of queries, consecutive trips and rows", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { posts, cookies } = await studioPals(mf);
	const env = await mf.getBindings(),
		url = await mf.ready;
	await grow(env.DB);
	for (const file of pictureFiles("a1")) await env.MEDIA.put(file, "picture");
	const id = posts.harbour;
	for (const [name, path, cookie, queries, trips, rows] of [
		["guest feed", "/", "", 4, 3, 200],
		["guest post", "/public/articles/" + id, "", 2, 1, 10],
		["feed", "/", cookies.admin, 10, 5, 900],
		["topic", "/?topic=Design", cookies.admin, 9, 5, 800],
		["search panel", "/?view=feed&panel=1&q=post", cookies.admin, 10, 5, 4000],
		["starred", "/?view=starred", cookies.member, 10, 5, 1300],
		["collection", "/?view=collection&id=c1", cookies.member, 10, 5, 600],
		["post", "/?view=post&id=" + id, cookies.admin, 11, 4, 250],
		["picture", "/?view=media&id=a1", cookies.admin, 5, 4, 60],
		["edit", "/?view=write&id=" + id, cookies.admin, 9, 4, 220],
		["my posts", "/?view=drafts", cookies.admin, 8, 4, 1500],
		["history", "/?view=history&id=" + id, cookies.admin, 12, 6, 250],
		["account", "/account", cookies.admin, 12, 4, 1000],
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
		const result = `${name}: ${count.queries} queries, ${count.trips} trips, ${count.rows} rows`;
		t.diagnostic(result);
		assert.ok(
			count.queries <= queries && count.trips <= trips && count.rows <= rows,
			`${result}; the limit is ${queries}, ${trips} and ${rows}`,
		);
	}
});

test("autosaves and Saves wait for few trips and read few rows after a long day of writing", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { posts, cookies } = await studioPals(mf);
	const env = await mf.getBindings();
	const me = await grow(env.DB);
	const { origin } = await mf.ready;
	const { db, count } = counted(env.DB);
	/** Sends a request of the editor, and waits for the work after the response. */
	const send = async (id, trips, rows, data) => {
		const body = JSON.stringify({ ...data, key: crypto.randomUUID() });
		const request = new Request(`${origin}/?view=write&id=${id}`, {
			method: "POST",
			headers: {
				cookie: cookies.admin,
				origin,
				"content-type": "application/json",
				"content-length": String(body.length),
			},
			body,
		});
		const bindings = { ...env, DB: db };
		const later = [];
		count.trips = count.rows = 0;
		const answer = await handle(request, bindings, "home");
		const waited = count.trips;
		const response = afterGitWrites(request, answer, bindings, {
			waitUntil: (work) => later.push(work),
		});
		await Promise.all(later);
		const result = `${data.action}: ${waited} trips, ${count.rows} rows`;
		t.diagnostic(result);
		assert.equal(response.status, 200, result);
		assert.ok(
			waited <= trips && count.rows <= rows,
			`${result}; the limit is ${trips} and ${rows}`,
		);
		return response.json();
	};
	const text = (body) => ({
		fields: { title: "Long day", summary: "", topic: "Other", body },
	});
	const first = await send("", 10, 50, {
		action: "sync",
		revision: 0,
		...text("Morning"),
	});
	const day =
		"WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000)";
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO tp_draft_requests(member,request_key,digest,post,revision) ${day}
 SELECT ?,'k'||i,'d',?,i FROM n`,
		).bind(me, posts.harbour),
		env.DB.prepare(
			`INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded) ${day}
 SELECT ?,?,i,'Harbour','','Other','Words',i,i FROM n`,
		).bind(posts.harbour, me),
	]);
	const last = await send(first.id, 11, 50, {
		action: "sync",
		revision: first.revision,
		...text("Evening"),
	});
	await send(first.id, 20, 150, {
		action: "checkpoint",
		head: 0,
		revision: last.revision,
	});
	await send(first.id, 11, 50, { action: "publish", head: 1, published: null });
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

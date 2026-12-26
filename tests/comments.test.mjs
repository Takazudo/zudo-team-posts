import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { Elements } from "../packages/zudo-team-posts/dist/blocks.js";
import {
	commentProblem,
	commentView,
} from "../packages/zudo-team-posts/dist/commentmarkup.js";
import { commentRequest } from "../packages/zudo-team-posts/dist/inbox.js";
import {
	memberArticles,
	memberLifecycle,
} from "../packages/zudo-team-posts/dist/server.js";
import {
	commentHash,
	inboxHash,
	navigationHash,
} from "../packages/zudo-team-posts/dist/writerbundle.js";

const fixtures = JSON.parse(
	readFileSync(new URL("./fixtures/comment-cases.json", import.meta.url)),
);
const cases = Object.fromEntries(
	fixtures.cases.map((c) => [c.key, c.markdown]),
);
const commentMarkup = (body) =>
	renderToString(Elements({ of: commentView(body) }));
const key = () => crypto.randomUUID();

test("comment fixtures render with the safe article grammar", () => {
	assert.equal(commentProblem(cases.roundtrip), null);
	const roundtrip = commentMarkup(cases.roundtrip);
	assert.match(roundtrip, /<strong>Friday at the pier<\/strong>/);
	assert.match(roundtrip, /<p>桟橋で合流しましょう。<\/p>/);
	assert.match(
		roundtrip,
		/<a href="https:\/\/example.org\/harbour" rel="noreferrer nofollow ugc">Harbour map<\/a>/,
	);
	assert.doesNotMatch(roundtrip, /\sid=/);
	assert.equal(commentProblem(cases.code), null);
	assert.match(
		commentMarkup(cases.code),
		/<span class="syntax-string">'&lt;east&gt;'<\/span>/,
	);
	assert.equal(commentProblem(cases.long), null);
	assert.equal(commentProblem(cases.empty), "Write a comment");
	assert.equal(commentMarkup(cases.empty), "");
	assert.equal(commentProblem(cases.retry), null);
	assert.ok(commentProblem(cases.unsafe));
	const inert = commentMarkup(cases.unsafe);
	assert.doesNotMatch(inert, /<script|href="javascript:/i);
	assert.match(inert, /&lt;script&gt;/);
	assert.match(commentProblem(cases.private), /private images/);
	assert.doesNotMatch(commentMarkup(cases.private), /<img|view=media/);
	assert.match(commentProblem("x".repeat(3001)), /3,000/);
	assert.equal(commentProblem("界".repeat(3000)), null);
});

async function setup(t) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const env = await mf.getBindings(),
		url = await mf.ready;
	const kit = await seed(mf, "Kit Vale");
	const join = async (email, name) => {
		await post(mf, { action: "invite", email }, kit);
		const verified = await post(mf, {
			action: "verify",
			code: mf.messages.at(-1).code,
		});
		const cookie = verified.headers.get("set-cookie").split(";")[0];
		await post(mf, { action: "profile", name }, cookie);
		return cookie;
	};
	const mina = await join("mina@example.test", "Mina Sato"),
		ren = await join("ren@example.test", "Ren Ito");
	const id = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const ids = {
		kit: await id("admin@example.test"),
		mina: await id("mina@example.test"),
		ren: await id("ren@example.test"),
	};
	const request = (cookie) =>
		new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
	const lifecycle = (cookie) => memberLifecycle(env, request(cookie));
	const saved = await memberArticles(env, request(kit)).save(
		{
			title: "A fold through the harbour",
			summary: "Pocket map",
			topic: "Design",
			body: "## The pocket test\nThe first proof folded through the marker.",
		},
		{ expected: 0, key: key(), publish: true },
	);
	const get = (path, cookie, headers = {}) =>
		fetch(new URL(path, url), {
			redirect: "manual",
			headers: { ...(cookie ? { cookie } : {}), ...headers },
		});
	const send = (path, values, cookie, headers = {}) =>
		fetch(new URL(path, url), {
			method: "POST",
			redirect: "manual",
			headers: { origin: url.origin, cookie, ...headers },
			body: new URLSearchParams(values),
		});
	const count = async (query, ...args) =>
		(
			await db
				.prepare(query)
				.bind(...args)
				.first()
		).n;
	return {
		mf,
		db,
		url,
		ids,
		post: saved.id,
		cookies: { kit, mina, ren },
		lifecycle,
		articles: (cookie) => memberArticles(env, request(cookie)),
		get,
		send,
		count,
	};
}

test("comment posting is member-only, idempotent and validated on the server", async (t) => {
	const {
		url,
		ids,
		post: id,
		cookies,
		get,
		send,
		count,
		lifecycle,
	} = await setup(t);
	const postPath = "/?view=post&id=" + id;
	const json = { accept: "application/json" };
	const comment = (body, requestKey, cookie = cookies.ren, headers = json) =>
		send(
			postPath,
			{ action: "comment", id, body, key: requestKey },
			cookie,
			headers,
		);

	const page = await get(postPath, cookies.ren);
	assert.equal(page.status, 200);
	const csp = page.headers.get("content-security-policy");
	assert.ok(csp.includes(commentHash) && csp.includes(inboxHash));
	// Pages that swap in place share one policy; the writer keeps its own.
	for (const view of ["feed", "starred", "drafts", "notifications", "assets"])
		assert.equal(
			(await get("/?view=" + view, cookies.ren)).headers.get(
				"content-security-policy",
			),
			csp,
			view,
		);
	const writer = (await get("/?view=write", cookies.ren)).headers.get(
		"content-security-policy",
	);
	assert.ok(!writer.includes(commentHash) && !writer.includes(navigationHash));
	const html = await page.text();
	assert.match(html, /id="comments"/);
	assert.match(html, /data-comment-count="">0</);
	assert.match(html, /<textarea name="body"/);

	for (const bad of ["unsafe", "private", "empty"]) {
		const res = await comment(cases[bad], key());
		assert.equal(res.status, 400, bad);
		assert.equal((await res.json()).error, "invalid");
	}
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 0);

	// Lost acknowledgement: the retry with the same key returns the first comment.
	const retry = key();
	const first = await (await comment(cases.retry, retry)).json();
	const again = await comment(cases.retry, retry);
	assert.equal(again.status, 200);
	const replayed = await again.json();
	assert.equal(replayed.id, first.id);
	assert.equal(replayed.count, 1);
	assert.match(replayed.html, /船に乗ります。/);
	assert.match(replayed.html, new RegExp('id="comment-' + first.id + '"'));
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 1);
	assert.equal(
		await count("SELECT count(*) n FROM tp_inbox WHERE kind='comment'"),
		1,
	);
	assert.equal(
		await count("SELECT count(*) n FROM tp_inbox WHERE member=?", ids.ren),
		0,
	);
	const changed = await comment("Different text", retry);
	assert.equal(changed.status, 409);
	assert.equal((await changed.json()).error, "replay");

	// The form fallback redirects to the new comment.
	const plain = await comment(cases.roundtrip, key(), cookies.mina, {});
	assert.equal(plain.status, 303);
	assert.match(plain.headers.get("location"), /#comment-[0-9a-f-]+$/);

	// A refused form post re-renders the post with the typed text and the reason.
	const refused = await comment(
		"Keep <this> draft\r\n" + "x".repeat(3000),
		key(),
		cookies.mina,
		{},
	);
	assert.equal(refused.status, 400);
	const refusedPage = await refused.text();
	assert.match(refusedPage, /data-comment-form/);
	assert.match(
		refusedPage,
		/<textarea name="body"[^>]*>\n?Keep &lt;this&gt; draft/,
	);
	assert.match(
		refusedPage,
		/role="alert"[^>]*>Keep comments to 3,000 characters or fewer/,
	);

	// A page that somebody else opened: the comment waits for its author.
	const total = await count("SELECT count(*) n FROM tp_comments");
	assert.match(html, new RegExp(`name="as" value="${ids.ren}"`));
	const swapped = (headers) =>
		send(
			postPath,
			{ action: "comment", id, as: ids.ren, body: "Ren’s own words", key: key() },
			cookies.mina,
			headers,
		);
	const told = await swapped(json);
	assert.equal(told.status, 403);
	assert.equal((await told.json()).error, "other");
	// Without scripts the page keeps the text, and it stays the text of its author.
	const kept = await swapped({});
	assert.equal(kept.status, 403);
	const keptPage = await kept.text();
	assert.match(keptPage, /role="alert"[^>]*>Someone else is signed in now/);
	assert.match(keptPage, />\n?Ren’s own words</);
	assert.match(keptPage, new RegExp(`name="as" value="${ids.ren}"`));
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), total);

	// Plain-textarea CRLF line breaks count once against the limit. The database counts only up to a zero character.
	const crlf = Array.from({ length: 1000 }, () => "ab").join("\r\n");
	assert.equal(crlf.length, 3998);
	const accepted = await comment("\0" + crlf, key());
	assert.equal(accepted.status, 200);
	assert.equal((await accepted.json()).count, 3);

	// CSRF and identity checks.
	const foreign = await fetch(new URL(postPath, url), {
		method: "POST",
		redirect: "manual",
		headers: {
			origin: "https://example.invalid",
			cookie: cookies.ren,
			...json,
		},
		body: new URLSearchParams({ action: "comment", id, body: "x", key: key() }),
	});
	assert.equal(foreign.status, 403);
	const anonymous = await send(
		postPath,
		{ action: "comment", id, body: "x", key: key() },
		"",
		json,
	);
	assert.equal(anonymous.status, 401);
	const bearer = await fetch(new URL("/?view=notifications&count=1", url), {
		headers: { authorization: "Bearer synthetic", ...json },
	});
	assert.equal(bearer.status, 401);
	assert.equal((await get(postPath)).status, 401);

	// Feed counts are visible to members only.
	const feed = await (await get("/?view=feed", cookies.ren)).text();
	assert.match(feed, /Comments · 3 · A fold through the harbour/);

	// Withdrawn posts hide the thread, the counts and the composer.
	const kit = lifecycle(cookies.kit);
	const state = await kit.draft(id);
	await kit.withdraw(id, { published: state.published });
	assert.equal((await get(postPath, cookies.ren)).status, 404);
	const withdrawn = await comment("After withdrawal", key());
	assert.equal(withdrawn.status, 404);
	const editorView = await (await get(postPath, cookies.kit)).text();
	assert.doesNotMatch(editorView, /id="comments"|data-comment-form/);
	assert.doesNotMatch(
		await (await get("/?view=feed", cookies.ren)).text(),
		/Comments ·/,
	);
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 3);
});

test("a comment that is sent again after a failure is posted once", async (t) => {
	const { db, post: id, cookies, send, count } = await setup(t);
	const comment = async (body, requestKey) => {
		const answer = await send(
			"/?view=post&id=" + id,
			{ action: "comment", id, body, key: requestKey },
			cookies.ren,
		);
		return { status: answer.status, form: await answer.text() };
	};
	const sent = key();
	const kept = `name="key" value="${sent}"`;
	assert.ok(!(await comment("x".repeat(3001), sent)).form.includes(kept));
	await db
		.prepare(
			"CREATE TRIGGER refuse BEFORE INSERT ON tp_comments BEGIN SELECT RAISE(ABORT,'synthetic'); END",
		)
		.run();
	const failed = await comment("Once", sent);
	assert.equal(failed.status, 503);
	assert.ok(failed.form.includes(kept));
	await db.prepare("DROP TRIGGER refuse").run();
	for (let i = 0; i < 2; i++)
		assert.equal((await comment("Once", sent)).status, 303);
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 1);
});

test("the log says why a comment could not be stored", async (t) => {
	const { mf, db, url, ids, post: id, cookies } = await setup(t);
	const lines = [];
	t.mock.method(console, "error", (...args) => lines.push(args.join(" ")));
	await db
		.prepare("ALTER TABLE tp_comments RENAME TO tp_comments_away")
		.run();
	const form = new FormData();
	for (const [name, value] of Object.entries({ id, body: "Kept words", key: key() }))
		form.set(name, value);
	const answer = await commentRequest(
		new Request(new URL("/?view=post&id=" + id, url), {
			method: "POST",
			headers: { cookie: cookies.mina, origin: url.origin },
		}),
		await mf.getBindings(),
		{ id: ids.mina, name: "Mina Sato", role: "member" },
		form,
	);
	assert.equal(answer.status, 503);
	assert.equal(answer.draft, "Kept words");
	assert.equal(lines.length, 1);
	assert.match(lines[0], /^Unexpected error \w{8} in POST \/ post: .*no such table/);
	assert.doesNotMatch(lines[0], /Kept words/);
});

test("a long discussion shows its newest comments and leads to the older ones", async (t) => {
	const { db, ids, post: id, cookies, get, send } = await setup(t);
	// Three in every second, so that the order needs more than the time.
	await db
		.prepare(
			`INSERT INTO tp_comments(id,post,author,body,request_key,digest,recorded)
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1100)
 SELECT 'c'||(5000-i),?1,?2,'Comment '||i,'k'||i,'d',1700000000+i/3 FROM n`,
		)
		.bind(id, ids.ren)
		.run();
	const path = "/?view=post&id=" + id;
	const read = async (query = "") => {
		const html = await (await get(path + query, cookies.kit)).text();
		const numbers = [...html.matchAll(/<p>Comment (\d+)<\/p>/g)].map((m) =>
			Number(m[1]),
		);
		return {
			html,
			first: numbers[0],
			last: numbers.at(-1),
			inOrder: numbers.every((n, i) => !i || n === numbers[i - 1] + 1),
			counts: [...html.matchAll(/data-comment-count="">(\d+)</g)].map((m) => m[1]),
			links: [...html.matchAll(/href="([^"]*)#postComments">\s*(Older|Newer) comments/g)].map(
				(m) => m[2] + " " + m[1].replaceAll("&amp;", "&").slice(path.length),
			),
			composer: html.includes("data-comment-form"),
		};
	};
	for (const [query, first, last, links, composer] of [
		["", 601, 1100, ["Older &comments=2"], true],
		["&comments=2", 101, 600, ["Older &comments=3", "Newer "], false],
		["&comments=3", 1, 100, ["Newer &comments=2"], false],
		["&comments=0", 601, 1100, ["Older &comments=2"], true],
		["&comments=x", 601, 1100, ["Older &comments=2"], true],
	]) {
		const page = await read(query);
		assert.deepEqual(
			[page.first, page.last, page.inOrder, page.links, page.composer],
			[first, last, true, links, composer],
			query,
		);
		assert.deepEqual([...new Set(page.counts)], ["1100"], query);
	}
	// A notification leads to the part that holds its comment.
	for (const [n, query] of [
		[1100, ""],
		[601, ""],
		[600, "&comments=2"],
		[100, "&comments=3"],
	]) {
		const notice = await db
			.prepare("SELECT id FROM tp_inbox WHERE member=? AND subject=?")
			.bind(ids.kit, "c" + (5000 - n))
			.first("id");
		const opened = await get("/?view=notifications&open=" + notice, cookies.kit);
		assert.equal(
			opened.headers.get("location"),
			path + query + "#comment-c" + (5000 - n),
		);
	}
	// A new comment belongs to the first page, wherever it was written.
	const posted = await send(
		path + "&comments=3",
		{ action: "comment", id, body: "Comment 1101", key: key() },
		cookies.ren,
	);
	assert.match(posted.headers.get("location"), /^\/\?view=post&id=[^&]+#comment-/);
	const { first, last, inOrder } = await read();
	assert.deepEqual([first, last, inOrder], [602, 1101, true]);
});

test("a comment is deleted by its author or an administrator, and nobody else", async (t) => {
	const { db, url, ids, cookies, get, send, count, lifecycle, articles } =
		await setup(t);
	const { id } = await articles(cookies.mina).save(
		{ title: "Tide table", summary: "", topic: "", body: "Low at six." },
		{ expected: 0, key: key(), publish: true },
	);
	await articles(cookies.mina).share(id, ids.kit, true, 0);
	const path = "/?view=post&id=" + id;
	const json = { accept: "application/json" };
	const write = async (cookie, body) =>
		(await lifecycle(cookie).comment(id, { body, key: key() })).id;
	const remove = (comment, cookie, headers = json, query = "") =>
		send(path + query, { action: "delete-comment", id: comment }, cookie, headers);
	const left = async () =>
		(
			await db.prepare("SELECT id FROM tp_comments ORDER BY rowid").all()
		).results.map((row) => row.id);
	const notices = (comment) =>
		count("SELECT count(*) n FROM tp_inbox WHERE subject=?", comment);
	const offered = async (cookie) =>
		[
			...(await (await get(path, cookie)).text()).matchAll(
				/commandfor="delete-([0-9a-f-]+)" command="show-modal"/g,
			),
		].map((m) => m[1]);

	const rens = await write(cookies.ren, "Ren’s **first** words");
	const second = await write(cookies.ren, "Ren’s second");
	const minas = await write(cookies.mina, "Mina’s own");
	const kits = await write(cookies.kit, "Kit’s own");
	const all = [rens, second, minas, kits];
	assert.deepEqual(await offered(cookies.ren), [rens, second]);
	assert.deepEqual(await offered(cookies.mina), [minas]);
	assert.deepEqual(await offered(cookies.kit), all);
	// The answer to a comment that was just posted brings its button along.
	const posted = await (
		await send(path, { action: "comment", id, body: "Now", key: key() }, cookies.ren, json)
	).json();
	assert.match(
		posted.html,
		new RegExp(`commandfor="delete-${posted.id}" command="show-modal"`),
	);
	assert.equal((await remove(posted.id, cookies.ren)).status, 204);

	// Not the author of the post, another member, a guest or another site.
	assert.equal((await remove(rens, cookies.mina)).status, 404);
	assert.equal((await remove(kits, cookies.mina)).status, 404);
	assert.equal((await remove(minas, cookies.ren)).status, 404);
	assert.equal((await remove(rens, "")).status, 401);
	const foreign = await fetch(new URL(path, url), {
		method: "POST",
		redirect: "manual",
		headers: { origin: "https://example.invalid", cookie: cookies.ren, ...json },
		body: new URLSearchParams({ action: "delete-comment", id: rens }),
	});
	assert.equal(foreign.status, 403);
	assert.deepEqual(await left(), all);
	assert.equal(await notices(rens), 2);

	// The author. A second click finds the comment gone.
	for (const headers of [{}, {}, json]) {
		const answer = await remove(rens, cookies.ren, headers);
		assert.equal(answer.status, headers === json ? 204 : 303);
		if (headers !== json)
			assert.equal(answer.headers.get("location"), path + "#postComments");
	}
	assert.deepEqual(await left(), [second, minas, kits]);
	assert.equal(await notices(rens), 0);
	assert.equal(await notices(second), 2);
	assert.equal(await count("SELECT count(*) n FROM tp_audit WHERE event='comment'"), 0);
	assert.match(await (await get(path, cookies.ren)).text(), /data-comment-count="">3</);
	assert.match(
		await (await get("/?view=feed", cookies.ren)).text(),
		/Comments · 3 · Tide table/,
	);
	assert.equal(await lifecycle(cookies.mina).unread(), 2);

	// An administrator, also after the author lost access.
	await db
		.prepare("UPDATE tp_members SET role='revoked',changed_by=? WHERE id=?")
		.bind(ids.kit, ids.ren)
		.run();
	assert.equal((await remove(second, cookies.ren)).status, 401);
	assert.equal((await remove(second, cookies.kit)).status, 204);
	assert.equal((await remove(kits, cookies.kit)).status, 204);
	assert.deepEqual(await left(), [minas]);
	const audit = await db
		.prepare("SELECT actor,subject FROM tp_audit WHERE event='comment'")
		.all();
	assert.deepEqual(audit.results, [{ actor: ids.kit, subject: ids.ren }]);

	// The only comment of the older part goes: the newer ones are shown.
	await db
		.prepare(
			`INSERT INTO tp_comments(id,post,author,body,request_key,digest,recorded)
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<500)
 SELECT 'later-'||i,?1,?2,'Later '||i,'k'||i,'d',unixepoch()+i FROM n`,
		)
		.bind(id, ids.kit)
		.run();
	const older = "&comments=2";
	assert.match(await (await get(path + older, cookies.mina)).text(), /Mina’s own/);
	const answer = await remove(minas, cookies.mina, {}, older);
	assert.equal(answer.headers.get("location"), path + older + "#postComments");
	const page = await (await get(path + older, cookies.mina)).text();
	assert.match(page, /<p>Later 500<\/p>/);
	assert.match(page, /data-comment-form/);
	assert.doesNotMatch(page, /No comments yet|(Older|Newer) comments/);
});

test("notification history lists, marks and follows only authorized items", async (t) => {
	const {
		db,
		ids,
		post: id,
		cookies,
		get,
		send,
		lifecycle,
		articles,
	} = await setup(t);
	const json = { accept: "application/json" };
	const kit = lifecycle(cookies.kit),
		mina = lifecycle(cookies.mina),
		ren = lifecycle(cookies.ren);
	const { id: commentId } = await ren.comment(id, {
		body: "## Friday\n[Map](https://example.org/harbour)\n\n- **Fold** it\n- 3 * 4 ~~cm~~",
		key: key(),
	});
	await articles(cookies.kit).share(id, ids.mina, true, 0);
	let state = await mina.draft(id);
	await mina.sync(id, {
		revision: state.revision,
		fields: { ...state.fields, body: state.fields.body + "\nMina's edit" },
		key: key(),
	});
	state = await mina.draft(id);
	await mina.checkpoint(id, {
		head: state.head,
		revision: state.revision,
		name: "Move the fold east",
		key: key(),
	});
	const inbox = await kit.notices();
	assert.deepEqual(
		inbox.items.map((n) => n.kind),
		["checkpoint", "comment"],
	);
	const [checkpoint, comment] = inbox.items;

	const page = await (await get("/?view=feed", cookies.kit)).text();
	assert.match(page, /aria-label="Notifications, 2 unread"/);
	assert.match(page, /class="badge">2</);
	const panel = await (
		await get("/?view=notifications&panel=1", cookies.kit)
	).text();
	assert.match(panel, /Ren Ito<\/bdi><\/b> commented/);
	assert.match(panel, />Friday Map Fold it 3 \* 4 cm</);
	assert.match(panel, /Move the fold east/);
	assert.match(panel, /Unread 2/);
	assert.doesNotMatch(panel, /<html/);

	// Following re-checks access and marks the item read.
	const follow = await get(
		"/?view=notifications&open=" + comment.id,
		cookies.kit,
	);
	assert.equal(follow.status, 303);
	assert.equal(
		follow.headers.get("location"),
		"/?view=post&id=" + id + "#comment-" + commentId,
	);
	const history = await get(
		"/?view=notifications&open=" + checkpoint.id,
		cookies.kit,
	);
	const version = await db
		.prepare("SELECT version FROM tp_versions WHERE seq=?")
		.bind(Number(checkpoint.subject))
		.first("version");
	assert.equal(
		history.headers.get("location"),
		"/?view=history&id=" + id + "&at=v" + version,
	);
	const checkpointPage = await get(
		history.headers.get("location"),
		cookies.kit,
	);
	assert.equal(checkpointPage.status, 200);
	assert.match(await checkpointPage.text(), /data-screen="history"/);
	assert.equal(await kit.unread(), 0);
	// Another member cannot follow or mark someone else's notification.
	const stranger = await get(
		"/?view=notifications&open=" + checkpoint.id,
		cookies.ren,
	);
	assert.equal(
		stranger.headers.get("location"),
		"/?view=notifications&missing=1",
	);
	await db.prepare("UPDATE tp_inbox SET seen=NULL").run();
	const markOther = await send(
		"/?view=notifications",
		{ action: "read", id: String(comment.id) },
		cookies.ren,
		json,
	);
	assert.equal(markOther.status, 200);
	assert.equal(await kit.unread(), 2);

	// Per-item and bulk read state.
	const one = await send(
		"/?view=notifications",
		{ action: "read", id: String(comment.id) },
		cookies.kit,
		json,
	);
	assert.deepEqual(await one.json(), { unread: 1 });
	const unreadOnly = await (
		await get("/?view=notifications&filter=unread", cookies.kit)
	).text();
	assert.match(unreadOnly, /Move the fold east/);
	assert.doesNotMatch(unreadOnly, /Friday Map/);
	const all = await send(
		"/?view=notifications",
		{ action: "read-all", filter: "unread" },
		cookies.kit,
	);
	assert.equal(all.status, 303);
	assert.equal(
		all.headers.get("location"),
		"/?view=notifications&filter=unread",
	);
	assert.equal(await kit.unread(), 0);
	assert.match(
		await (await get("/?view=notifications&filter=unread", cookies.kit)).text(),
		/You’re all caught up/,
	);

	// "Moved to draft" leads to the draft, and to the post once it is published again.
	state = await mina.draft(id);
	await mina.withdraw(id, { published: state.published });
	const [withdrawn] = (await kit.notices()).items;
	assert.equal(withdrawn.kind, "withdraw");
	const said = async () =>
		(await (await get("/?view=notifications&panel=1", cookies.kit)).text())
			.match(/moved a post to draft[\s\S]*?<\/a>/)[0]
			.includes("Post is now a draft");
	const leads = async () =>
		(
			await get("/?view=notifications&open=" + withdrawn.id, cookies.kit)
		).headers.get("location");
	assert.equal(await said(), true);
	assert.equal(await leads(), "/?view=write&id=" + id);
	await mina.publish(id, { head: state.head, key: key() });
	assert.equal(await said(), false);
	assert.equal(await leads(), "/?view=post&id=" + id);
	await kit.markRead("all");

	// The badge caps at 99+.
	await db.batch(
		Array.from({ length: 120 }, (_, n) =>
			db
				.prepare(
					"INSERT INTO tp_inbox(member,kind,post,actor,subject) VALUES (?,?,?,?,?)",
				)
				.bind(ids.kit, "comment", id, ids.ren, "bulk-" + n),
		),
	);
	assert.match(
		await (await get("/?view=feed", cookies.kit)).text(),
		/class="badge">99\+</,
	);
	assert.deepEqual(
		await (await get("/?view=notifications&count=1", cookies.kit, json)).json(),
		{ unread: 120 },
	);

	// Removing a co-editor removes their checkpoint notices; revocation removes everything.
	state = await kit.draft(id);
	await kit.sync(id, {
		revision: state.revision,
		fields: { ...state.fields, summary: "Pocket map, second proof" },
		key: key(),
	});
	state = await kit.draft(id);
	await kit.checkpoint(id, {
		head: state.head,
		revision: state.revision,
		name: "Second proof",
		key: key(),
	});
	const kinds = async () => (await mina.notices()).items.map((n) => n.kind);
	assert.deepEqual(await kinds(), ["checkpoint"]);
	await articles(cookies.kit).share(
		id,
		ids.mina,
		false,
		(await articles(cookies.kit).editors(id)).sharing,
	);
	assert.deepEqual(await kinds(), []);
	await db
		.prepare("UPDATE tp_members SET role='revoked',changed_by=? WHERE id=?")
		.bind(ids.kit, ids.ren)
		.run();
	assert.equal(
		(await get("/?view=notifications&count=1", cookies.ren, json)).status,
		401,
	);
	assert.equal((await get("/?view=post&id=" + id, cookies.ren)).status, 401);
});

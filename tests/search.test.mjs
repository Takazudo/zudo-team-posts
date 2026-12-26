import assert from "node:assert/strict";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	agentArticles,
	memberArticles,
} from "../packages/zudo-team-posts/dist/server.js";
import { searchWords } from "../packages/zudo-team-posts/dist/query.js";
import { plainText } from "../packages/zudo-team-posts/dist/excerpt.js";
import { excerpt } from "../packages/zudo-team-posts/dist/search.js";

test("queries split into words on any white space", () => {
	assert.deepEqual(searchWords("  Harbour\u3000fold \n HARBOUR "), [
		["harbour"],
		["fold"],
	]);
	assert.deepEqual(searchWords("ＦＯＬＤ ﾎﾟｽﾄ 印刷 Café"), [
		["ＦＯＬＤ", "fold"],
		// The last ones have the mark as a character of its own.
		["ﾎﾟｽﾄ", "\u30dd\u30b9\u30c8", "\u30db\u309a\u30b9\u30c8"],
		["印刷"],
		["caf\u00e9", "cafe\u0301"],
	]);
	assert.deepEqual(searchWords("cafe\u0301"), [["cafe\u0301", "caf\u00e9"]]);
	assert.deepEqual(searchWords("\u3000 "), []);
	assert.equal(searchWords("a b c d e f g h i j k l").length, 10);
});

test("quotes from long articles stay quick and start at a match in the text", () => {
	const quote = (body, ...words) =>
		excerpt({ title: "", summary: "", body }, words);
	assert.equal(
		quote("[gate](https://example.test/harbour)\n\n" + "word ".repeat(400) + "the harbour", "harbour").slice(-12),
		" the harbour",
	);
	assert.match(quote("word ".repeat(400) + "harbour" + " word".repeat(400), "harbour"), /^….*harbour.*…$/);
	const start = performance.now();
	for (const body of [
		" ".repeat(90000) + "a",
		" ".repeat(20000) + "|".repeat(20000) + "a",
		"\n".repeat(90000) + "a",
		"<A".repeat(40000),
		"[".repeat(40000) + "a",
		"[a\n".repeat(30000),
		"_a ".repeat(30000),
		"~~~a\n".repeat(20000),
		"> ~~~a\n".repeat(14000),
	])
		quote(body, "a");
	assert.ok(performance.now() - start < 500);
});

test("short texts from a post or comment leave out the notation, and nothing else", () => {
	for (const [text, words] of [
		["## Friday\n\n- **one** [two](https://example.test)\n> *three* ~~four~~", "Friday one two three four"],
		["***both*** and **a *nested* word**", "both and a nested word"],
		["_Really_ __good__, __**both**__ and file_name_a", "Really good, both and file_name_a"],
		["- _foo is internal\n- bar_ is reserved", "_foo is internal bar_ is reserved"],
		["2 \\* 3 \\* 4, \\_x\\_ and `a\\*b`\\\nnext", "2 * 3 * 4, _x_ and a\\*b next"],
		["``*a* `b` c``, ```*d*``` and `e``", "*a* `b` c, *d* and e"],
		["`a``*b*` and c", "a``*b* and c"],
		["<https://example.test/_a_/b?_c_=_d_> \\<_e_>", "https://example.test/_a_/b?_c_=_d_ <e>"],
		["**See https://example.test/x**, then https://example.test/aを見て、**重要**です", "See https://example.test/x, then https://example.test/aを見て、重要です"],
		[
			"[The guide][1], [Map][], [shop] and x[0][2]\n\n[1]: https://example.test/1 'One'\n[map]: <https://example.test/2>\n[Shop]: https://example.test/3",
			"The guide, Map, shop and x[0][2] [1]: https://example.test/1 'One' [map]: https://example.test/2 [Shop]: https://example.test/3",
		],
		["[Update]: https://example.test/1 is [down][update]", "[Update]: https://example.test/1 is [down][update]"],
		['<Details title="C:\\logs\\">\nText\n</Details>', "Text"],
		["3 * 4 = 12 and `SELECT * FROM t`", "3 * 4 = 12 and SELECT * FROM t"],
		[":::note[Hint]\nPrint twice\n:::", "Print twice"],
		["| Ink | Price |\n| --- | ---: |\n| Green | 12 |", "Ink Price Green 12"],
		["```js\nconst a = 1;\n```\n<Info title=\"x\">\nText\n</Info>", "const a = 1; Text"],
		["`src/*.ts` and `lib/*.ts`, **not `a || b` here**", "src/*.ts and lib/*.ts, not a || b here"],
		["`<Info>` is wrong, use `Map<String>`", "<Info> is wrong, use Map<String>"],
		["~~~tsx\n# <Tab>**\n- a\n~~~\n# **After**", "# <Tab>** - a After"],
		["1. ```sh\n   npm ci\n   ```\n2. **Done**", "npm ci Done"],
		["- ~~~gone~~~ **bold**\n- **two**", "~gone~ bold two"],
		["From List<String> to Map<A, B>\n<Details title=\"More\">\nText\n</Details>", "From List<String> to Map<A, B> Text"],
		["An open block\n```\n<Tab> *", "An open block <Tab> *"],
		["A line\n~~~\nand **bold**", "A line and bold"],
		['<Details title="Settings > Privacy">\nText\n</Details>', "Text"],
		["[Fold](https://example.test/Fold_(a)_b), [a [b]](https://example.test \"(c)\") x", "Fold, a [b] x"],
		["[![A boat](asset:b1)](https://example.test/(c)) left", "A boat left"],
		['[a](https://example.test "see (b") c (d) e) f', "a c (d) e) f"],
		["[a](<https://example.test/(b>) c (d) e) f", "a c (d) e) f"],
		["**Yes | No** and *a | b*", "Yes | No and a | b"],
		["-_-", "-_-"],
		[":-|", ":-|"],
		["a | b\n:- | -:\n1 | 2\n\n3 | 4\n\n- one\n-\n- - -\n--", "a b 1 2 3 | 4 one --"],
		["> a | b\n> -- | --\n> 1 | `2`\n>\n> 3 | 4", "a b 1 2 3 | 4"],
		["| a | b |\n\nc | d\n---\ne\n\nf | g\n|-|", "| a | b | c | d e f | g |-|"],
		["| a | b |\n|-|\n| 1 | 2 |", "a b 1 2"],
		["a \\| b | c\n-- | --\n1 | 2", "a | b c 1 2"],
		[":::note\n| a | b |\n:::\n\nYes | No\n- | -", "| a | b | Yes | No | -"],
		["| Name | Side |\n|-|-|\n| `align` | `left \\| right` \\| none", "Name Side align left | right | none"],
		["[[Build](https://example.test/a)](https://example.test/b)", "[Build](https://example.test/b)"],
		["| 2**8 | 3**8 |\n| - | - |\n| *a | b* |", "2**8 3**8 *a b*"],
		["# 1. One\n- ## 2) Two", "1. One 2) Two"],
		["2 ** 3 ** 4, **2 * 3** and *2 * 3*", "2 ** 3 ** 4, 2 * 3 and 2 * 3"],
		["2**8 is **big**, 3*4 not\n\n- 2**8\n- 2**8\n- [x] **over\ntwo lines**", "2**8 is big, 3*4 not 2**8 2**8 over two lines"],
		["> ```sh\n> ls *a* _b_\n> ```\n> - one\n>> ## Two\n\n1) three\n- - four", "ls *a* _b_ one Two three four"],
		["> ~~~\n> *a*\n\n> ~~~\n> *b*\n> ~~~", "a *b*"],
		["- > ```\n  > > *a*\n  > ```\n  > *b*\n\n> > ```\n> > *c*\n> - *d*", "> *a* b *c* d"],
		['\\"R&amp;D&#8221; &lt;3&nbsp;&#42;x&#42;, \\&lt; and `&lt;`', '"R&D” <3 *x*, &lt; and &lt;'],
		["One\n***\nTwo\n* * *\nThree\n___", "One Two Three"],
	])
		assert.equal(plainText(text), words);
	const piece = "> ```\n> one *two*\n> three\n> ```\n**four**";
	assert.equal(plainText(piece, piece.indexOf("*two"), piece.indexOf("ee")), "*two* thr");
	const cells = "a | b\n-- | -\n1 | 2 \\| 3\n4 | 5";
	assert.equal(plainText(cells, cells.indexOf("1")), "1 2 | 3 4 5");
	// A long block of code around the match, whose start is far away.
	const body = "```tsx\n" + "<Row>\n".repeat(300) + "<Tab name={needle} />\n```\n## Then **bold**";
	const [, shown] = excerpt({ title: "", summary: "", body }, ["needle"]).split("<Row> <Tab");
	assert.equal(shown, " name={needle} /> Then bold");
	const far = "A needle in [the guide][1]" + "\nWords".repeat(400) + "\n\n[1]: https://example.test/";
	assert.match(excerpt({ title: "", summary: "", body: far }, ["needle"]), /^A needle in the guide Words/);
	const list =
		"- ```sh\n  npm ci\n  ```\n- ```npm test``` too\n" + "\nWords".repeat(200) + "\n\n**A bold needle**";
	assert.match(excerpt({ title: "", summary: "", body: list }, ["needle"]), /Words A bold needle$/);
	// A fence inside other code neither opens nor closes anything.
	const quoted = "````md\n```js\n" + "- row\n".repeat(300) + "- needle\n```\n````";
	assert.match(excerpt({ title: "", summary: "", body: quoted }, ["needle"]), /- row - needle ```$/);
	// A "~~~" in code, or without an end, is no fence. One with an end is.
	const words = "Words\n".repeat(300);
	for (const above of ["```\n~~~\n```\n" + words, "~~~ News ~~~\n\n~~~ More ~~~\n" + words, words + "~~~\n"])
		assert.match(
			excerpt({ title: "", summary: "", body: above + "**A bold needle**" }, ["needle"]),
			/Words A bold needle$/,
		);
	// The piece begins inside the code of a quotation.
	const said = "> ```sh\n" + "> npm ci\n".repeat(200) + "> ```\n> **A bold needle**";
	assert.match(excerpt({ title: "", summary: "", body: said }, ["needle"]), /npm ci A bold needle$/);
	const more = said + " and [x](https://example.test/a)\n> ```\n> ls\n> ```";
	assert.match(excerpt({ title: "", summary: "", body: more }, ["needle"]), /npm ci A bold needle and x ls$/);
	const below = "**A bold needle**\n\n> ```md\n" + "> **x**\n".repeat(300) + "> ```";
	assert.match(excerpt({ title: "", summary: "", body: below }, ["needle"]), /^A bold needle \*\*x\*\* /);
	const rows = "~~~\n" + "- row\n".repeat(300) + "- needle\n" + "- row\n".repeat(300) + "~~~";
	assert.match(excerpt({ title: "", summary: "", body: rows }, ["needle"]), /- row - needle - row/);
});

test("the search panel finds published posts by every word, for members and guests", async (t) => {
	const mf = await worker(false);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { origin } = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "member@example.test" }, admin);
	const joined = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const member = joined.headers.get("set-cookie").split(";")[0];
	await post(mf, { action: "profile", name: "Mina Sato" }, member);
	const ids = (await db.prepare("SELECT id FROM tp_members").all()).results.map(
		(row) => row.id,
	);
	const env = await mf.getBindings();
	const as = (cookie) =>
		memberArticles(
			env,
			new Request(origin, { method: "POST", headers: { origin, cookie } }),
		);
	const api = as(admin);
	const write = (values, publish = true) =>
		api.save(
			{ title: "", summary: "", topic: "Notes", body: "Text", ...values },
			{ expected: 0, key: crypto.randomUUID(), publish },
		);
	const fold = await write({
		title: "A fold through the harbour",
		summary: "One square east",
		topic: "Design",
	});
	const deep = await write({
		title: "Weekly queue",
		summary: "Nothing here",
		topic: "Operations",
		body: "## Plan\n\n:::note\nBring the **folded** map to [the *harbour* gate](https://example.test/zebra) at noon.\n:::\n\n```js\nconst x = 1;\n```",
	});
	await write({
		title: "海と川を刷り分ける",
		summary: "青を二色に分けた記録",
		topic: "印刷",
		body: "カードの裏にＱＲを刷る",
	});
	await write({
		title: `100% "done" <img src=x onerror=alert(1)>`,
		summary: "under_score & <b>bold</b>",
		topic: "Design",
	});
	await write({ title: "Hidden harbour draft", topic: "Secret" }, false);
	await as(member).organize({ action: "star", post: fold.id, add: true });

	const load = async (query, cookie = member, init = {}) => {
		const path = cookie ? "/?view=feed&" : "/public?";
		const response = await mf.dispatchFetch(
			origin + path + new URLSearchParams({ panel: "1", ...query }),
			{ headers: { cookie, accept: "text/html" }, redirect: "manual", ...init },
		);
		const html = await response.text();
		return {
			response,
			html,
			total: Number(html.match(/data-found="(\d+)"/)?.[1]),
			next: html.match(/data-next="([^"]*)"/)?.[1],
			titles: [...html.matchAll(/<h3><a[^>]*>(.*?)<\/a>/gs)].map((m) =>
				m[1].replace(/<[^>]*>/g, ""),
			),
			topics: [
				...html.matchAll(/<button[^>]*value="([^"]+)"[^>]*>.*?<small>(\d+)/gs),
			].map((m) => m[1] + ":" + m[2]),
		};
	};

	// Private team: the guest's answer is the one /public always gives. Only the
	// way back after signing in repeats the search that was asked for.
	const closed = await load({ q: "fold" }, "");
	const plain = await mf.dispatchFetch(origin + "/public", {
		headers: { accept: "text/html" },
	});
	assert.equal(closed.response.status, 404);
	assert.equal(
		closed.html.replace("view=feed&amp;q=fold", "view=feed"),
		await plain.text(),
	);
	assert.deepEqual(
		[...closed.response.headers].filter(([k]) => k !== "date"),
		[...plain.headers].filter(([k]) => k !== "date"),
	);
	const outside = await mf.dispatchFetch(
		origin + "/?view=feed&panel=1&q=fold",
		{ headers: { accept: "text/html" }, redirect: "manual" },
	);
	assert.equal(outside.status, 303);
	assert.match(outside.headers.get("location"), /^\/account\?back=/);
	assert.equal(await outside.text(), "");

	const { generation } = await db
		.prepare("SELECT generation FROM tp_public_site")
		.first();
	const opened = await fetch(origin + "/?view=public", {
		method: "POST",
		headers: { origin, cookie: admin },
		body: new URLSearchParams({
			generation: String(generation),
			ack: "yes",
			action: "enable",
		}),
		redirect: "manual",
	});
	assert.equal(opened.status, 303);

	for (const cookie of [member, ""]) {
		const who = cookie ? "member" : "guest";
		const titles = async (q, more = {}) =>
			(await load({ q, ...more }, cookie)).titles;
		const both = await load({ q: "HARBOUR\u3000fold" }, cookie);
		assert.equal(both.response.status, 200, who);
		assert.match(both.response.headers.get("cache-control"), /no-store/);
		assert.match(both.response.headers.get("content-type"), /^text\/html/);
		assert.deepEqual(both.titles, ["Weekly queue", "A fold through the harbour"]);
		assert.equal(both.total, 2);
		assert.deepEqual(both.topics, ["Design:1", "Operations:1"]);
		assert.match(both.html, /<mark>fold<\/mark> through the <mark>harbour</);
		// Only the body of the other post matches, so it shows where.
		const quote = both.html.match(/<p class="excerpt">(.*?)<\/p>/s)[1];
		assert.equal(
			quote.replace(/<[^>]*>/g, ""),
			"Plan Bring the folded map to the harbour gate at noon. const x = 1;",
		);
		assert.equal(both.html.split('class="excerpt"').length, 2);
		assert.deepEqual(await titles("fold harbour zebra"), ["Weekly queue"]);
		assert.deepEqual(await titles("fold missing"), []);
		assert.deepEqual(await titles("刷り 二色"), ["海と川を刷り分ける"]);
		assert.deepEqual(await titles("川"), ["海と川を刷り分ける"]);
		// As a Japanese keyboard types them, in full or half width.
		const wide = await load({ q: "ＨＡＲＢＯＵＲ\u3000ｆｏｌｄ" }, cookie);
		assert.deepEqual(wide.titles, both.titles);
		assert.match(wide.html, /<mark>fold<\/mark> through the <mark>harbour</);
		assert.deepEqual(await titles("ｶｰﾄﾞ ＱＲ"), ["海と川を刷り分ける"]);
		assert.deepEqual(await titles("%"), [
			`100% "done" &lt;img src=x onerror=alert(1)&gt;`,
		]);
		assert.equal((await titles("_")).length, 1);
		assert.equal((await titles(`"done" 'x' OR 1=1`)).length, 0);
		assert.equal((await titles("draft")).length, 0, "no drafts");
		// Ten words count; a longer query still finds its post.
		assert.equal((await titles("a b c d e f g h i zzzz")).length, 0);
		assert.equal((await titles("a b c d e f g h i j zzzz")).length, 1);
		assert.equal((await titles("kit")).length, 4, "authors match");

		const hostile = await load({ q: `<img "done"` }, cookie);
		assert.equal(hostile.total, 1);
		assert.doesNotMatch(hostile.html, /<img src|<b>|onerror=alert\(1\)>/);
		assert.match(hostile.html, /<mark>&lt;img<\/mark>/);

		// A topic narrows the posts and the total, not the other choices.
		const design = await load({ q: "a", topic: "Design" }, cookie);
		assert.equal(design.total, design.titles.length);
		assert.ok(design.topics.length > 1);
		assert.match(design.html, /value="Design" aria-pressed(="true")?>/);
		const gone = await load({ q: "川", topic: "Design" }, cookie);
		assert.equal(gone.total, 0);
		assert.ok(gone.topics.includes("Design:0"));
		assert.deepEqual(await titles("harbour", { kind: "agent" }), []);
		assert.deepEqual(await titles("harbour", { sort: "oldest" }), [
			"A fold through the harbour",
			"Weekly queue",
		]);

		assert.equal(
			(await load({ q: "x".repeat(201) }, cookie)).response.status,
			400,
		);
		assert.equal(
			(await load({ q: "a", cursor: "../1" }, cookie)).response.status,
			400,
		);
		const head = await load({ q: "harbour" }, cookie, { method: "HEAD" });
		const get = await load({ q: "harbour" }, cookie);
		assert.equal(head.html, "");
		assert.equal(head.response.status, 200);
		for (const name of [
			"content-type",
			"cache-control",
			"content-security-policy",
		])
			assert.equal(
				head.response.headers.get(name),
				get.response.headers.get(name),
			);
		assert.match(
			get.response.headers.get("content-security-policy"),
			/^default-src 'none'/,
		);
		assert.doesNotMatch(get.html, /<form|<script|example\.test/);
		if (!cookie)
			for (const secret of [...ids, "view=", "/account", "stars", "comments"])
				assert.ok(!get.html.includes(secret), secret);
	}
	assert.deepEqual((await load({ q: "harbour", sort: "stars" })).titles, [
		"A fold through the harbour",
		"Weekly queue",
	]);

	// Agents get the same matching, and their page size and fields stay.
	const agent = agentArticles(env, async () => ({
		member: ids[0],
		client: "client-x",
		scopes: ["read"],
		expiresAt: Date.now() + 10000,
	}));
	const found = await agent.feed({ q: "harbour　fold" });
	assert.deepEqual(
		found.items.map((item) => item.id),
		[deep.id, fold.id],
	);
	assert.equal("body" in found.items[0], false);
	assert.deepEqual(Object.keys(found), ["items", "next"]);
	assert.equal(agent.search, undefined);

	// The full page of results names the search and offers to leave it.
	for (const [path, cookie] of [
		["/?view=feed&q=harbour%20fold&kind=human", member],
		["/public?q=harbour%20fold&kind=human", ""],
	]) {
		const page = await (
			await mf.dispatchFetch(origin + path, { headers: { cookie } })
		).text();
		assert.match(page, /<h1>Results for “harbour fold”<\/h1>/);
		assert.doesNotMatch(page, /class="hero"|<h2>Team feed/);
		assert.match(
			page,
			cookie
				? /class="clear-search" href="\/\?view=feed&amp;kind=human"/
				: /class="clear-search" href="\/public\?kind=human"/,
		);
	}

	// A post without a topic counts, but offers no blank filter.
	await write({ title: "Untitled lantern", topic: "" });
	for (const cookie of [member, ""]) {
		const found = await load({ q: "lantern" }, cookie);
		assert.equal(found.total, 1);
		assert.equal(found.html.split('value=""').length, 2);
		assert.doesNotMatch(found.html, /class="topic"/);
	}

	// Pages of 24, with every sort order.
	for (let i = 0; i < 27; i++) await write({ title: "Paging " + i });
	for (const cookie of [member, ""])
		for (const sort of cookie ? ["", "oldest", "stars"] : ["", "oldest"]) {
			const first = await load({ q: "paging", sort }, cookie);
			assert.equal(first.titles.length, 24);
			assert.equal(first.total, 27);
			assert.ok(first.next);
			const rest = await load({ q: "paging", sort, cursor: first.next }, cookie);
			assert.equal(rest.titles.length, 3);
			assert.equal(rest.total, 27, "the total does not depend on the page");
			assert.equal(rest.next, "");
			assert.equal(new Set([...first.titles, ...rest.titles]).size, 27);
		}
});

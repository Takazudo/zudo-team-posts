import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { migrate, worker, post, seed } from "../scripts/local.mjs";

test("one team setting decides whether every published post is public", async (t) => {
	const generated = process.env.PROTOCOL_GENERATED === "1";
	const host = generated
		? await import(resolve("local.mjs"))
		: { worker, migrate };
	const runtime = generated
		? resolve("node_modules/@takazudo/zudo-team-posts")
		: resolve("packages/zudo-team-posts");
	const { memberArticles, memberMedia } = await import(
		runtime + "/dist/server.js"
	);
	const { integrity } = await import(runtime + "/dist/resources.js");
	const { headScript } = await import(runtime + "/dist/theme.js");
	const { navigationCode, navigationHash, paths, searchHash } = await import(
		runtime + "/dist/writerbundle.js"
	);
	const mf = await host.worker(false);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await host.migrate(db);
	const { origin } = await mf.ready;
	const admin = await seed(mf, "Synthetic Admin");
	await post(mf, { action: "invite", email: "member@example.test" }, admin);
	const member = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const request = new Request(origin, {
		method: "POST",
		headers: { origin, cookie: admin },
	});
	const env = await mf.getBindings();
	const api = memberArticles(env, request),
		media = memberMedia(env, request);
	const upload = () =>
		media.upload(
			new File(
				[
					readFileSync(
						new URL(
							"../scripts/studio/zudo-team-posts-slack.png",
							import.meta.url,
						),
					),
				],
				"fixture.png",
				{ type: "image/png" },
			),
			"Private label",
			"Hidden folder",
		);
	const image = await upload(),
		other = await upload();
	const save = (title, publish = true, id, expected = 0) =>
		api.save(
			{
				title,
				topic: "Studio",
				summary: "Updates",
				body: "日本語\n![Studio](asset:" + image + ")",
			},
			{ publish, id, expected, key: crypto.randomUUID() },
		);
	await db.batch([
		...readFileSync(runtime + "/migrations/0013.down.sql", "utf8")
			.split("\n-- next\n")
			.map((sql) => db.prepare(sql)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0013'"),
		...readFileSync(runtime + "/migrations/0010.down.sql", "utf8")
			.split("\n-- next\n")
			.map((sql) => db.prepare(sql)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0010'"),
		...readFileSync(runtime + "/migrations/0007.down.sql", "utf8")
			.split("\n-- next\n")
			.map((sql) => db.prepare(sql)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0007'"),
		...readFileSync(runtime + "/migrations/0006.down.sql", "utf8")
			.split("\n-- next\n")
			.map((sql) => db.prepare(sql)),
		db.prepare("DELETE FROM tp_migrations WHERE id='0006'"),
	]);
	const { id } = await save("Studio journal");
	const { id: draft } = await save("Hidden draft", false);
	const { id: second } = await save("Second article");
	await host.migrate(db);
	await host.migrate(db);
	const get = async (path, status) => {
		for (const method of ["HEAD", "GET"]) {
			const res = await fetch(origin + path, { method, redirect: "manual" });
			assert.equal(res.status, status, method + " " + path);
			assert.equal(res.headers.get("cache-control"), "private, no-store");
			if (method === "HEAD" || status !== 200)
				assert.equal(await res.text(), "");
			else return res;
		}
	};
	const change = async (
		action,
		generation,
		status,
		cookie = admin,
		source = origin,
		ack = "yes",
	) => {
		const body = new URLSearchParams({ action, generation, ack });
		const res = await fetch(origin + "/?view=public", {
			method: "POST",
			redirect: "manual",
			headers: { cookie, origin: source },
			body,
		});
		assert.equal(res.status, status, action + " " + generation);
	};
	// Before sign-in a private team shows nothing, whichever address is asked for.
	const secret =
		/Studio|Hidden|Second|Private label|Synthetic|example\.test|\d+ (?:person|people|member|post)|AI agents|topic=|class="rail"/;
	const browse = (path, cookie = "") =>
		fetch(origin + path, {
			redirect: "manual",
			headers: { accept: "text/html", cookie },
		});
	const visible = (body) => body.replace(/<svg.*?<\/svg>/gs, "");
	const closed = async (paths) => {
		for (const path of ["/", "/?view=feed", "/?view=post&id=" + id]) {
			const res = await browse(path);
			assert.equal(res.status, 303, path);
			assert.equal(
				res.headers.get("location"),
				"/account?back=" + encodeURIComponent(path),
			);
			assert.equal(await res.text(), "");
			const signIn = await (await browse(res.headers.get("location"))).text();
			assert.match(signIn, /<h1>Sign in<\/h1>/);
			assert.doesNotMatch(visible(signIn), secret);
			const api = await fetch(origin + path);
			assert.equal(api.status, 401);
			assert.deepEqual(await api.json(), { error: "unauthorized" });
		}
		// The button to sign in repeats the address, whether it exists or not.
		const refused = async (path) => {
			const res = await browse(path);
			assert.equal(res.status, 404, path);
			const post = path.match(/^\/public\/articles\/(.+)$/)?.[1];
			const back = post ? "/?view=post&amp;id=" + post : "/?view=feed";
			const parts = (await res.text()).split(`name="back" value="${back}"`);
			assert.equal(parts.length, 2, path);
			return parts.join("");
		};
		const missing = await refused("/public/articles/none");
		assert.match(missing, /<h1>Not found<\/h1>.*action="\/account"/s);
		assert.doesNotMatch(visible(missing), secret);
		for (const path of ["/public", ...paths])
			assert.equal(await refused(path), missing, path);
	};
	await closed([]);
	assert.match(await (await browse("/", member)).text(), /Studio journal/);
	await get("/public", 404);
	await change("enable", 0, 401, "");
	await change("enable", 0, 403, member);
	await change("enable", 0, 403, admin, "https://other.example.test");
	await change("enable", 0, 400, admin, origin, "");
	await change("approve", 0, 400);
	await change("disable", 0, 409);
	const settingsPage = async () =>
		(await browse("/?view=public", admin)).text();
	assert.match(await settingsPage(), /Private team/);
	assert.match(await settingsPage(), /every published post \(2 posts now\)/);
	assert.doesNotMatch(await settingsPage(), /An update turned/);
	await change("enable", 0, 303);
	assert.match(await settingsPage(), /Public team/);
	assert.equal(
		await (await browse("/")).text(),
		await (await browse("/public")).text(),
	);
	// A link from a member's address bar opens for guests, also when a chat app
	// asks for its preview. What isn't public leads to signing in, whether it exists or not.
	for (const [from, to] of [
		["/?view=post&id=" + id, "/public/articles/" + id],
		["/?view=feed", "/public"],
		[
			"/?view=feed&topic=Studio&kind=human&sort=oldest&cursor=41",
			"/public?topic=Studio&kind=human&sort=oldest",
		],
		...[
			"/?view=post&id=" + id + "&revision=1",
			"/?view=post&id=" + id + "&comments=2",
			"/?view=post&id=" + id + "&save=1",
			"/?view=post&id=" + draft,
			"/?view=post&id=none",
			"/?view=post",
			"/?view=drafts",
			"/?view=profile&id=none",
		].map((path) => [path, "/account?back=" + encodeURIComponent(path)]),
	]) {
		const answer = await browse(from);
		assert.equal(answer.status, 303, from);
		assert.equal(answer.headers.get("location"), to, from);
		assert.equal(answer.headers.get("cache-control"), "private, no-store");
		const preview = await fetch(origin + from, { redirect: "manual" });
		const open = to.startsWith("/public");
		assert.equal(preview.status, open ? 303 : 401, from);
		if (open) assert.equal((await browse(to)).status, 200, to);
	}
	const guestHome = await (await get("/public", 200)).text();
	assert.ok(
		guestHome.includes(
			`property="og:image" content="${origin}/img/social-card.png"`,
		),
	);
	assert.match(guestHome, /name="twitter:card" content="summary_large_image"/);
	assert.match(guestHome, /rel="icon" href="\/favicon.svg"/);
	const list = await (await get("/public", 200)).text();
	assert.ok(list.indexOf("Second article") < list.indexOf("Studio journal"));
	const path = "/public/articles/" + id;
	assert.ok(list.includes('href="' + path + '"'));
	await get("/public/articles/" + second, 200);
	await get("/public/articles/" + draft, 404);
	const memberPage = async () =>
		(
			await fetch(origin + "/?view=post&id=" + id, {
				headers: { cookie: member },
			})
		).text();
	assert.ok((await memberPage()).includes('href="' + path + '">Public</a>'));
	const html = await (await get(path, 200)).text();
	assert.match(html, /日本語/);
	// Guests get the members' screens with the author's name, and nothing that is
	// internal: no member id, reaction, comment or member-only link.
	const { owner } = await api.read(id);
	for (const shown of [html, list]) {
		assert.match(shown, /data-reader="guest"/);
		assert.match(shown, /class="rail"/);
		assert.match(shown, /action="\/public"/);
		assert.match(shown, /Synthetic Admin/);
		assert.doesNotMatch(
			shown
				.replace(/<link rel="stylesheet"[^>]*>/g, "")
				.replace(/<a class="sign-in" href="\/account\?back=[^"]*">/, "")
				.replace(/<a href="\/account\?back=[^"]*">Sign in<\/a>/, "")
				.replace(/<script src="\/\?view=navigation[^>]*>/g, "")
				.split('<script id="reader:script" data-zfb-rerun>')[0],
			/Hidden draft|example.test|Private label|Hidden folder|view=|\/account|\/connections|method="post"|class="reaction"|comment|collection|New post|Your account|Team settings/i,
		);
		assert.ok(!shown.includes(owner) && !shown.includes(draft));
	}
	assert.match(list, /1 person/);
	assert.doesNotMatch(list, /\d+ AI agents/);
	const themeHash =
		"sha256-" + createHash("sha256").update(headScript).digest("base64");
	const policy = (await get(path, 200)).headers.get("content-security-policy");
	assert.equal(
		policy,
		`default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src '${themeHash}' '${await integrity()}' '${navigationHash}' '${searchHash}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
	);
	// Signed-out visitors get the fixed navigation bundle and no other view.
	const bundle = await get("/?view=navigation", 200);
	assert.equal(await bundle.text(), navigationCode);
	assert.match(bundle.headers.get("content-type"), /^text\/javascript/);
	assert.equal(bundle.headers.get("cache-control"), "private, no-store");
	assert.ok(html.includes(paths.navigation.replace("&", "&amp;")));
	const found = async (query) =>
		(await (await get("/public?" + query, 200)).text()).includes(path);
	assert.ok(await found("q=studio+journal"));
	assert.ok(await found("topic=Studio&kind=human&sort=oldest"));
	// The device keeps the layout, so an old address with one is only a feed.
	const plain = await (await get("/public?layout=cards", 200)).text();
	assert.match(plain, /data-layout="blog"/);
	assert.doesNotMatch(plain, /[?&;]layout=|name="layout"/);
	assert.ok(!(await found("q=Hidden+draft")));
	assert.ok(!(await found("kind=agent")));
	assert.ok(!(await found("topic=Other")));
	assert.ok(!(await found("cursor=" + id)));
	assert.ok(await found("cursor=" + second));
	await get("/public?cursor=.", 400);
	await get("/public?q=" + "a".repeat(201), 400);
	const src = html.match(/src="(\/public\/images\/[^"]+)"/)[1];
	assert.equal((await get(src, 200)).headers.get("content-type"), "image/png");
	await get(src.replace(image, other), 404);
	await save("Later draft", false, id, 1);
	assert.doesNotMatch(await (await get(path, 200)).text(), /Later draft/);
	await save("Replacement", true, id, 2);
	assert.match(await (await get(path, 200)).text(), /Replacement/);
	await get(src, 200);
	await change("disable", 0, 409);
	await change("disable", 1, 303);
	await get(path, 404);
	await get(src, 404);
	await get("/public", 404);
	assert.match(await memberPage(), /Team only/);
	await closed([path, src, "/public/articles/" + draft]);
	await change("enable", 2, 303);
	await get(path, 200);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_public_log").first("n"),
		3,
	);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_outbox").first("n"),
		0,
	);

	// 0.4 approved posts one by one. Upgrading must not open the others.
	const upgrade = async (approved) => {
		await db.batch([
			...readFileSync(runtime + "/migrations/0010.down.sql", "utf8")
				.split("\n-- next\n")
				.map((sql) => db.prepare(sql)),
			db.prepare("DELETE FROM tp_migrations WHERE id='0010'"),
			...approved.map((post) =>
				db
					.prepare(
						"INSERT INTO tp_public_releases(revision) SELECT v.seq FROM tp_posts p JOIN tp_versions v ON v.post=p.id AND v.version=p.published WHERE p.id=?",
					)
					.bind(post),
			),
		]);
		await host.migrate(db);
	};
	await upgrade([id, second]);
	await get("/public/articles/" + second, 200);
	await upgrade([id]);
	await closed([path, "/public/articles/" + second]);
	assert.match(await settingsPage(), /An update turned public reading off/);
	await change("enable", 3, 409);
	await change("enable", 4, 303);
	await get("/public/articles/" + second, 200);
	await change("disable", 5, 303);
	assert.doesNotMatch(await settingsPage(), /An update turned/);
});

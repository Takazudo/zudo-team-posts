import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { migrate, worker, post, seed } from "../scripts/local.mjs";

test("only the approved current team revision and its referenced PNG are public", async (t) => {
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
	await save("Hidden draft", false);
	await save("Internal article");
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
		revision,
		cookie = admin,
		source = origin,
		ack = "yes",
	) => {
		const body = new URLSearchParams({ action, generation, ack });
		if (revision) body.set("revision", revision);
		const res = await fetch(origin + "/?view=public", {
			method: "POST",
			redirect: "manual",
			headers: { cookie, origin: source },
			body,
		});
		assert.equal(res.status, status, action + " " + generation);
	};
	await get("/public", 404);
	await change("enable", 0, 401, null, "");
	await change("enable", 0, 403, null, member);
	await change("enable", 0, 403, null, admin, "https://other.example.test");
	await change("enable", 0, 400, null, admin, origin, "");
	await change("approve", 0, 409, 1);
	await change("enable", 0, 303);
	assert.match(await (await get("/public", 200)).text(), /No public articles/);
	await change("approve", 1, 409, 2);
	await change("approve", 1, 303, 1);
	const list = await (await get("/public", 200)).text();
	const path = list.match(/href="(\/public\/articles\/[a-f0-9]+)"/)[1];
	const memberPage = async () =>
		(
			await fetch(origin + "/?view=post&id=" + id, {
				headers: { cookie: member },
			})
		).text();
	assert.ok((await memberPage()).includes('href="' + path + '">Public</a>'));
	const html = await (await get(path, 200)).text();
	assert.match(html, /日本語/);
	assert.doesNotMatch(
		html + list,
		/Internal article|Hidden draft|Synthetic Admin|example.test|Private label|Hidden folder|view=|<script|data-reader/,
	);
	const src = html.match(/src="(\/public\/images\/[^"]+)"/)[1];
	assert.equal((await get(src, 200)).headers.get("content-type"), "image/png");
	await get(src.replace(image, other), 404);
	await save("Later draft", false, id, 1);
	await get(path, 200);
	await save("Replacement", true, id, 2);
	await get(path, 404);
	await get(src, 404);
	await change("approve", 2, 409, 1);
	await change("approve", 2, 303, 5);
	const again = await (await get("/public", 200)).text();
	const next = again.match(/href="(\/public\/articles\/[a-f0-9]+)"/)[1];
	const latest = (await (await get(next, 200)).text()).match(
		/src="(\/public\/images\/[^"]+)"/,
	)[1];
	await change("revoke", 3, 303, 5);
	await get(next, 404);
	await get(latest, 404);
	assert.match(await memberPage(), /Team only/);
	await change("approve", 2, 409, 5);
	await change("approve", 4, 303, 5);
	const finalPath = (await (await get("/public", 200)).text()).match(
		/href="(\/public\/articles\/[a-f0-9]+)"/,
	)[1];
	assert.notEqual(next, finalPath);
	await get(next, 404);
	const finalImage = (await (await get(finalPath, 200)).text()).match(
		/src="(\/public\/images\/[^"]+)"/,
	)[1];
	await change("disable", 5, 303);
	await get(finalPath, 404);
	await get(finalImage, 404);
	await get("/public", 404);
	await change("enable", 6, 303);
	assert.match(await (await get("/public", 200)).text(), /No public articles/);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_public_log").first("n"),
		7,
	);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_outbox").first("n"),
		0,
	);
});

test("publishing a saved checkpoint and publishing directly both support public approval and one Slack summary", async (t) => {
	const generated = process.env.PROTOCOL_GENERATED === "1";
	const host = generated
		? await import(resolve("local.mjs"))
		: { worker, migrate };
	const runtime = generated
		? resolve("node_modules/@takazudo/zudo-team-posts")
		: resolve("packages/zudo-team-posts");
	const { memberLifecycle, simulateNext, FakeNotifications } = await import(
		runtime + "/dist/server.js"
	);
	const mf = await host.worker(false);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await host.migrate(db);
	const { origin } = await mf.ready;
	const cookie = await seed(mf, "Synthetic Admin");
	const headers = { origin, cookie };
	const env = await mf.getBindings();
	const api = memberLifecycle(
		env,
		new Request(origin, { method: "POST", headers }),
	);
	const change = async (path, body, status) => {
		const res = await fetch(origin + path, {
			method: "POST",
			headers,
			redirect: "manual",
			body: new URLSearchParams(body),
		});
		assert.equal(res.status, status, path + " " + body.action);
	};
	const publicSettings = "/?view=public";
	await change(
		publicSettings,
		{ action: "enable", generation: "0", ack: "yes" },
		303,
	);
	await change(
		"/?view=slack",
		{
			action: "enable",
			version: "0",
			authors: "all",
			excerpt: "80",
			destination: "fixture-news",
			ack: "yes",
		},
		303,
	);
	let generation = 1;
	for (const named of [false, true]) {
		const title = named ? "Named checkpoint note" : "Direct publish note";
		const fields = {
			title,
			summary: "Original summary",
			topic: "Studio",
			body: "Original body",
		};
		const { id } = await api.sync(undefined, {
			revision: 0,
			fields,
			key: crypto.randomUUID(),
		});
		if (named) {
			assert.equal(
				(
					await api.checkpoint(id, {
						head: 0,
						revision: 1,
						name: "Named checkpoint",
						key: crypto.randomUUID(),
					})
				).version,
				1,
			);
		}
		const key = crypto.randomUUID();
		const input = { head: named ? 1 : 0, revision: 1, key };
		assert.deepEqual(await api.publish(id, input), { id, version: 1 });
		assert.deepEqual(await api.publish(id, input), { id, version: 1 });
		const snapshot = await db
			.prepare("SELECT seq,live FROM tp_versions WHERE post=? AND version=1")
			.bind(id)
			.first();
		assert.equal(
			snapshot.live,
			named ? 0 : 1,
			"History created during checkpoint stays immutable",
		);
		const review = await fetch(
			origin + publicSettings + "&review=" + snapshot.seq,
			{ headers },
		);
		assert.equal(review.status, 200, title + " has an admin review");
		assert.match(await review.text(), /Make public/);
		const approval = {
			action: "approve",
			revision: String(snapshot.seq),
			ack: "yes",
		};
		await change(
			publicSettings,
			{ ...approval, generation: String(generation++) },
			303,
		);
		const publicList = await (await fetch(origin + "/public")).text();
		assert.match(publicList, new RegExp(title));

		// Notify on the first published snapshot even when a newer version is live.
		await api.sync(id, {
			revision: 1,
			fields: { ...fields, summary: "Changed later" },
			key: crypto.randomUUID(),
		});
		const update = { head: 1, revision: 2, key: crypto.randomUUID() };
		assert.equal((await api.publish(id, update)).version, 2);
		await change(
			publicSettings,
			{ ...approval, generation: String(generation) },
			409,
		);
		assert.doesNotMatch(
			await (await fetch(origin + "/public")).text(),
			new RegExp(title),
		);
		const sink = new FakeNotifications([
			{ outcome: "accepted", timestamp: "123.456789" },
		]);
		assert.equal(await simulateNext(env, sink), "simulated:123.456789", title);
		assert.equal(sink.messages.length, 1);
		assert.match(sink.messages[0].text, /Original summary/);
		assert.doesNotMatch(sink.messages[0].text, /Changed later/);
		await api.withdraw(id, { published: 2 });
		const republication = await api.publish(id, {
			head: 2,
			revision: 2,
			key: crypto.randomUUID(),
		});
		assert.equal(republication.version, 2);
		assert.doesNotMatch(
			await (await fetch(origin + "/public")).text(),
			new RegExp(title),
		);
		assert.equal(await simulateNext(env, sink), "idle");
		assert.equal(sink.messages.length, 1);
	}
	// A withdrawal before delivery suppresses a pending first summary.
	// Republishing the same saved checkpoint does not allocate another event.
	const { id: held } = await api.sync(undefined, {
		revision: 0,
		fields: {
			title: "Withdrawn before delivery",
			summary: "",
			topic: "Studio",
			body: "Not public",
		},
		key: crypto.randomUUID(),
	});
	await api.checkpoint(held, {
		head: 0,
		revision: 1,
		name: "Held",
		key: crypto.randomUUID(),
	});
	await api.publish(held, { head: 1, revision: 1, key: crypto.randomUUID() });
	await api.withdraw(held, { published: 1 });
	const idleSink = new FakeNotifications([]);
	assert.equal(await simulateNext(env, idleSink), "suppressed");
	assert.equal(idleSink.messages.length, 0);
	await api.publish(held, { head: 1, revision: 1, key: crypto.randomUUID() });
	assert.equal(await simulateNext(env, idleSink), "idle");
	assert.equal(idleSink.messages.length, 0);
});

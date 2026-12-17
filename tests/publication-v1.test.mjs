import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { migrate, worker, seed } from "../scripts/local.mjs";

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

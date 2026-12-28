import test from "node:test";
import assert from "node:assert/strict";
import { worker, migrate, seed, post } from "../scripts/local.mjs";
import {
	handle,
	simulateNext,
	FakeNotifications,
	reconcileSimulation,
	memberArticles,
	agentArticles,
} from "../packages/zudo-team-posts/dist/server.js";
import { notificationPreview } from "../packages/zudo-team-posts/dist/notifications.js";
const article = {
	title: "First",
	topic: "News",
	summary: "初公開",
	body: "## Heading\n日本語",
};
test("plain excerpts use graphemes, safe attribution and no links", () => {
	for (const limit of [80, 180]) {
		const sample = {
			...article,
			name: "@here",
			client: "fixture",
			agent: "Notebook",
			summary: "日".repeat(limit - 1) + "👩‍💻末",
		};
		const preview = notificationPreview(sample, limit);
		assert.equal(
			preview,
			"First\nNotebook · AI · ＠here\n" + "日".repeat(limit - 1) + "👩‍💻",
		);
		const fallback = notificationPreview(
			{
				...sample,
				agent: null,
				summary: "<@team> https://example.test",
				body: "~~~\n~~~\n![Image](asset:icon)\n[link](https://example.test)\nHello @channel",
			},
			limit,
		);
		assert.equal(fallback, "First\nAI · ＠here\nlink Hello ＠channel");
		assert.match(
			notificationPreview(
				{ ...sample, summary: "asset:private", body: "<Bad>" },
				limit,
			),
			/Sign in to read/,
		);
	}
});
test("admin policy, first revision, lease fencing and simulated outcomes", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await db.prepare("INSERT INTO tp_ai_identity VALUES(1,1,1)").run();
	const env = await mf.getBindings(),
		url = await mf.ready;
	const admin = await seed(mf, "Yuki Mori");
	await post(mf, { action: "invite", email: "peer@example.test" }, admin);
	const peer = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const path = new URL("/?view=slack", url);
	const call = (cookie, body, origin = url.origin) =>
		fetch(path, {
			redirect: "manual",
			headers: { cookie, origin },
			method: body ? "POST" : "GET",
			body: body ? new URLSearchParams(body) : undefined,
		});
	const policy = {
		action: "enable",
		version: "0",
		authors: "all",
		excerpt: "80",
		destination: "fixture-news",
		ack: "yes",
	};
	for (const body of [undefined, policy]) {
		assert.equal((await call("", body)).status, 401);
		assert.equal((await call(peer, body)).status, 403);
	}
	assert.equal(
		(await call(admin, policy, "https://other.invalid")).status,
		403,
	);
	for (const invalid of [
		{ destination: "other" },
		{ ack: "no" },
		{ authors: "editor" },
		{ excerpt: 81 },
		{ endpoint: "invalid" },
	])
		assert.equal((await call(admin, { ...policy, ...invalid })).status, 400);
	const save = async (overrides) => {
		assert.equal((await call(admin, { ...policy, ...overrides })).status, 303);
		policy.version = String(Number(policy.version) + 1);
	};
	const api = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { cookie: admin, origin: url.origin },
		}),
	);
	const fresh = () => ({
		key: crypto.randomUUID(),
		publish: true,
		expected: 0,
	});
	const publish = () => api.save(article, fresh());
	const count = () => db.prepare("SELECT count(*) n FROM tp_outbox").first("n");
	await publish();
	assert.equal(await count(), 0);
	assert.equal(
		(await call(admin, { ...policy, action: "preview" })).status,
		200,
	);
	await save({});
	assert.equal((await call(admin, { ...policy, version: 0 })).status, 409);
	await api.save(article, { ...fresh(), publish: false });
	const op = fresh(),
		first = await api.save(article, op);
	await api.save(article, op);
	await api.save(
		{ ...article, summary: "Second" },
		{ ...fresh(), id: first.id, expected: first.version },
	);
	await api.organize({ action: "star", post: first.id, add: true });
	await post(
		mf,
		{ action: "profile", name: "Yuki Mori", intro: "Testing" },
		admin,
	);
	assert.equal(await count(), 1);
	const accepted = { outcome: "accepted", timestamp: "123.456789" };
	const sink = new FakeNotifications([accepted]);
	const next = (fake = sink) => simulateNext(env, fake);
	assert.deepEqual((await Promise.all([next(), next()])).sort(), [
		"idle",
		"simulated:123.456789",
	]);
	assert.equal(sink.messages.length, 1);
	const message = sink.messages[0];
	assert.equal(message.text, "First\nYuki Mori\n初公開");
	assert.equal(message.link, url.origin + "/?view=post&id=" + first.id);
	assert.equal(
		message.unfurl_links || message.unfurl_media || message.mrkdwn,
		false,
	);
	await publish();
	await save({ destination: "fixture-updates" });
	assert.equal(await next(), "suppressed");
	await publish();
	await save({ action: "disable" });
	assert.equal(await next(), "suppressed");
	assert.equal(sink.messages.length, 1);
	await save({ authors: "agent" });
	await publish();
	assert.equal(await next(), "idle");
	const owner = await db
		.prepare("SELECT id FROM user WHERE email='admin@example.test'")
		.first("id");
	const agent = agentArticles(env, async () => ({
		member: owner,
		client: "fixture",
		scopes: ["publish", "draft", "read"],
		expiresAt: Date.now() + 60000,
	}));
	await agent.save({ ...article, agentName: "Notebook" }, fresh());
	const refusal = new FakeNotifications([{ outcome: "rejected" }]);
	assert.equal(await next(refusal), "rejected");
	assert.match(refusal.messages[0].text, /Notebook · AI · Yuki Mori/);
	await agent.save({ ...article, agentName: "Notebook" }, fresh());
	await db.prepare("UPDATE tp_ai_identity SET enabled=0").run();
	const hidden = new FakeNotifications([{ outcome: "rejected" }]);
	assert.equal(await next(hidden), "rejected");
	assert.match(hidden.messages[0].text, /AI · Yuki Mori/);
	assert.doesNotMatch(hidden.messages[0].text, /Notebook/);
	await db.prepare("UPDATE tp_ai_identity SET enabled=1").run();
	await save({});
	const unknown = await publish();
	assert.equal(await next(), "unknown");
	assert.equal(await next(), "idle");
	assert.equal(
		await reconcileSimulation(env, unknown.id, 2, accepted.timestamp),
		false,
	);
	assert.equal(
		await reconcileSimulation(env, unknown.id, 1, accepted.timestamp),
		true,
	);
	assert.equal(
		await reconcileSimulation(env, unknown.id, 1, accepted.timestamp),
		false,
	);
	await publish();
	await db
		.prepare(
			"UPDATE tp_outbox SET status='sending',retry_at=0,attempts=1 WHERE status='pending'",
		)
		.run();
	assert.equal(await next(), "idle");
	assert.equal(
		await db
			.prepare("SELECT count(*) n FROM tp_outbox WHERE status='unknown'")
			.first("n"),
		1,
	);
	await publish();
	const limited = new FakeNotifications(
		Array(3).fill({ outcome: "retry", afterSeconds: 90 }),
	);
	for (const status of ["pending", "pending", "exhausted"]) {
		assert.equal(await next(limited), status);
		assert.equal(await next(limited), "idle");
		await db
			.prepare("UPDATE tp_outbox SET retry_at=0 WHERE status='pending'")
			.run();
	}
	assert.equal(limited.messages.length, 3);
	const peerApi = memberArticles(
		env,
		new Request(url, {
			method: "POST",
			headers: { cookie: peer, origin: url.origin },
		}),
	);
	await peerApi.save(article, fresh());
	const peerId = await db
		.prepare("SELECT id FROM user WHERE email='peer@example.test'")
		.first("id");
	await post(mf, { action: "revoked", id: peerId }, admin);
	assert.equal((await call(peer)).status, 401);
	assert.equal(await next(), "suppressed");
	await publish();
	await db
		.prepare(
			"UPDATE tp_outbox SET destination='fixture-removed' WHERE status='pending'",
		)
		.run();
	assert.equal(await next(), "suppressed");
	await save({ authors: "human" });
	await agent.save(article, fresh());
	assert.equal(await next(), "idle");
	await publish();
	assert.equal(
		await simulateNext(
			{ ...env, BETTER_AUTH_URL: "https://example.invalid" },
			sink,
		),
		"unavailable",
	);
	// Another host has neither the page nor the row that leads to it.
	const elsewhere = async (path, method = "GET") => {
		const other = "https://team.example.test";
		const response = await handle(
			new Request(other + path, {
				method,
				headers: {
					cookie: "__Secure-" + admin,
					origin: other,
					accept: "text/html",
				},
			}),
			{ ...env, BETTER_AUTH_URL: other },
			"home",
		);
		return [response.status, await response.text()];
	};
	const [status, list] = await elsewhere("/?view=team");
	assert.equal(status, 200);
	assert.match(list, /Public reading/);
	assert.doesNotMatch(list, /Slack/);
	for (const method of ["GET", "POST"]) {
		const [missing, page] = await elsewhere("/?view=slack", method);
		assert.equal(missing, 404, method);
		assert.doesNotMatch(page, /Slack/);
	}
	const timedOut = new FakeNotifications([]);
	timedOut.send = () => {
		throw new Error("simulated timeout");
	};
	assert.equal(await next(timedOut), "unknown");
	assert.equal(await next(), "idle");
	await publish();
	await next(new FakeNotifications([{ outcome: "retry", afterSeconds: 120 }]));
	const retry = await db
		.prepare("SELECT retry_at FROM tp_outbox WHERE status='pending'")
		.first("retry_at");
	const [, day, month, year, clock] = new Date(retry * 1000)
		.toUTCString()
		.split(" ");
	assert.ok(
		(await (await call(admin)).text()).includes(
			`${month} ${+day}, ${year}, ${clock.slice(0, 5)} UTC`,
		),
	);
	await save({ destination: "fixture-updates" });
	const history = await call(admin);
	assert.equal(history.headers.get("cache-control"), "private, no-store");
	const html = await history.text();
	assert.match(html, /simulated:123.456789/);
	assert.match(html, /Removed destination/);
	assert.doesNotMatch(html, /fixture-removed/);
	assert.match(
		html,
		/class="delivery"[^>]*>\s*<strong>#team-posts \(simulation\)/,
	);
	assert.doesNotMatch(html, /Next retry/);
	assert.match(html, /Reconcile before retrying/);
	const team = new URL("/?view=team", url);
	assert.equal((await fetch(team, { headers: { cookie: peer } })).status, 401);
	assert.equal((await fetch(team, { headers: { cookie: admin } })).status, 200);
});

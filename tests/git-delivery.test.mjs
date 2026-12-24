import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { repositoryPresence } from "@takazudo/zudo-artifacts-store";
import { deliveryStoreConformance } from "@takazudo/zudo-artifacts-store/testing";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import {
	afterGitWrites,
	gitDeliveryStore,
	gitHistoryRoute,
	TOKEN_WINDOW_SECONDS,
	TOKENS_PER_WINDOW,
} from "../packages/zudo-team-posts/dist/delivery.js";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import { setup } from "./git-fixture.mjs";

const key = () => crypto.randomUUID();
const fields = (body, title = "Harbour notes") => ({
	title,
	summary: "Delivery test",
	topic: "Design",
	body,
});

const opened = [];
after(() => Promise.all(opened.map((m) => m.dispose())));

// The shared package's DeliveryStore conformance suite against the 0009 tables.
for (const c of deliveryStoreConformance(async () => {
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: "export default { fetch() { return new Response(null) } }",
			d1Databases: ["DB"],
			compatibilityDate: "2026-07-01",
		}),
	);
	opened.push(mf);
	const db = await mf.getD1Database("DB");
	await migrate(db);
	await db.batch([
		db.prepare(
			"INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES('u','U','u@example.test',1,'x','x')",
		),
		db.prepare("INSERT INTO tp_members(id,role,changed_by) VALUES('u','admin','u')"),
	]);
	const known = new Set();
	return {
		store: gitDeliveryStore(db),
		async enqueue(intent) {
			const k = intent.repositoryKey;
			if (!known.has(k)) {
				known.add(k);
				await db.batch([
					db.prepare("INSERT INTO tp_posts(id,owner,client) VALUES(?,'u','')").bind(k),
					db
						.prepare(
							"INSERT INTO tp_git_repos(post,repository_key,generation,opted_by) VALUES(?,?,?,'u')",
						)
						.bind(k, k, intent.destinationGeneration),
				]);
			}
			await db
				.prepare(`INSERT INTO tp_git_intents(operation_id,post,version,repository_key,generation,sequence,ownership_scope,
 aggregate_id,source_revision,snapshot_ref,snapshot_digest,manifest,author,committer,message,trailers) VALUES(?,?,?,?,?,?,?,?,?,?,?,'{}',?,?,?,?)`)
				.bind(
					intent.operationId,
					k,
					intent.sequence,
					k,
					intent.destinationGeneration,
					intent.sequence,
					intent.ownershipScope,
					intent.aggregateId,
					intent.sourceRevision,
					intent.snapshotRef,
					intent.snapshotDigest,
					JSON.stringify(intent.author),
					JSON.stringify(intent.committer),
					intent.message,
					JSON.stringify(intent.trailers),
				)
				.run();
		},
		async state(id) {
			return (
				(await db
					.prepare("SELECT state FROM tp_git_intents WHERE operation_id=?")
					.bind(id)
					.first("state")) ?? undefined
			);
		},
		async head(k) {
			return (
				(await db
					.prepare("SELECT head FROM tp_git_repos WHERE repository_key=?")
					.bind(k)
					.first("head")) ?? null
			);
		},
	};
}))
	test("conformance: " + c.name, async () => {
		await c.run();
	});

test("an opted-in Save reaches Git through the binding; autosaves do not", async (t) => {
	const { kit, db, slice, optIn, commits, repoKey } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("One"), key: key() });
	await optIn(id);
	await kit.sync(id, { revision: 1, fields: fields("One!"), key: key() });
	assert.equal((await slice()).outcome, "idle");
	await kit.checkpoint(id, { head: 0, revision: 2, name: "First outline", key: key() });
	const report = await slice();
	assert.deepEqual(report.entries.map((e) => e.action), ["delivered"], JSON.stringify(report));
	const log = commits(id);
	assert.equal(log.length, 1);
	assert.match(log[0].text, /\n\nFirst outline\n/);
	const repo = await db
		.prepare("SELECT head,head_sequence FROM tp_git_repos WHERE repository_key=?")
		.bind(repoKey(id))
		.first();
	assert.equal(repo.head, log[0].oid);
	assert.equal(repo.head_sequence, 1);
});

test("without the binding delivery is disabled and intents wait", async (t) => {
	const { kit, db, slice, optIn } = await setup(t, { binding: false });
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Waiting"), key: key() });
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Waiting", key: key() });
	assert.equal((await slice()).outcome, "disabled");
	assert.equal(
		await db.prepare("SELECT state FROM tp_git_intents WHERE post=?").bind(id).first("state"),
		"queued",
	);
});

test("History shows each version's Git status", async (t) => {
	const { mf, db, url, kit, admin, slice, optIn } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Status"), key: key() });
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Before opting in", key: key() });
	await optIn(id);
	await kit.sync(id, { revision: 1, base: 1, fields: fields("Status two"), key: key() });
	const s = await kit.draft(id);
	await kit.checkpoint(id, { head: 1, revision: s.revision, name: "Opted in", key: key() });
	const statuses = async () =>
		Object.fromEntries(
			(await kit.timeline(id))
				.filter((e) => e.kind === "checkpoint")
				.map((e) => [e.version, e.git]),
		);
	const page = async () =>
		(
			await mf.dispatchFetch(new URL("/?view=history&layout=rows&id=" + id, url), {
				headers: { cookie: admin },
			})
		).text();
	assert.deepEqual(await statuses(), { 1: null, 2: "pending" });
	assert.match(await page(), /class="event-git" data-git="pending">Waiting for Git history</);
	await slice();
	assert.deepEqual(await statuses(), { 1: null, 2: "kept" });
	assert.match(await page(), /data-git="kept">In Git history</);
	// A refused delivery needs attention.
	await kit.sync(id, { revision: s.revision, fields: fields("Status three"), key: key() });
	const next = await kit.draft(id);
	await kit.checkpoint(id, { head: 2, revision: next.revision, name: "Refused", key: key() });
	await db
		.prepare("UPDATE tp_git_intents SET state='conflict' WHERE post=? AND version=3")
		.bind(id)
		.run();
	assert.deepEqual(await statuses(), { 1: null, 2: "kept", 3: "attention" });
	assert.match(await page(), /data-git="attention">Git history needs attention</);
});

test("owner and co-editors get read access and exports; other members do not", async (t) => {
	const { kit, env, admin, mina, coeditor, request, slice, optIn } = await setup(t);
	const media = memberMedia(env, request(admin));
	const bytes = readFileSync("scripts/studio/zudo-team-posts-slack.png");
	const asset = await media.upload(new File([bytes], "logo.png", { type: "image/png" }), "Logo", "Work");
	const { id } = await kit.sync(undefined, {
		revision: 0,
		fields: fields("![Logo](asset:" + asset + ")"),
		key: key(),
	});
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "With image", key: key() });
	await slice();
	const access = (cookie) =>
		gitHistoryRoute(request(cookie, "/git?action=access&id=" + id), env);
	const exported = (cookie) =>
		gitHistoryRoute(request(cookie, "/git?action=export&version=1&id=" + id, "GET"), env);
	assert.equal((await access(mina)).status, 404, "a member who is not an editor");
	assert.equal((await exported(mina)).status, 404);
	assert.equal((await access("")).status, 401, "no session, no access");
	await memberArticles(env, request(admin)).share(id, coeditor, true, 1);
	for (const cookie of [admin, mina]) {
		const response = await access(cookie);
		assert.equal(response.status, 200);
		const body = await response.json();
		assert.match(body.remote, /\S/);
		assert.match(body.token, /\S/);
		assert.ok(Date.parse(body.expiresAt) > Date.now());
		assert.equal(response.headers.get("cache-control"), "private, no-store");
	}
	const zip = await exported(admin);
	assert.equal(zip.status, 200);
	assert.equal(zip.headers.get("content-type"), "application/zip");
	const archive = Buffer.from(await zip.arrayBuffer());
	assert.equal(archive.readUInt32LE(0), 0x04034b50);
	const text = archive.toString("latin1");
	assert.ok(text.includes("article.md"));
	assert.ok(text.includes("assets/" + asset + ".png"));
	const stored = Buffer.from(await (await env.MEDIA.get("articles/" + asset)).arrayBuffer());
	assert.ok(archive.includes(stored), "asset bytes hydrated from storage");
	assert.match(text, /"complete":true/);
});

async function panelSetup(t, available = true) {
	const mf = await worker(false, undefined, [], undefined, undefined, available
		? { ARTIFACTS: "fixture", ARTIFACTS_NAMESPACE: "default" }
		: {});
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const admin = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "mina@example.test" }, admin);
	const mina = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	const env = await mf.getBindings();
	const request = (cookie) =>
		new Request(url, { method: "POST", headers: { cookie, origin: url.origin } });
	const kit = memberLifecycle(env, request(admin));
	const coeditor = await db
		.prepare("SELECT id FROM user WHERE email='mina@example.test'")
		.first("id");
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Panel"), key: key() });
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Before Git", key: key() });
	await memberArticles(env, request(admin)).share(id, coeditor, true, 1);
	// Saves a new version with fresh content and returns its number.
	let n = 0;
	const save = async (name) => {
		const before = await kit.draft(id);
		await kit.sync(id, { revision: before.revision, fields: fields("Panel " + ++n), key: key() });
		const s = await kit.draft(id);
		await kit.checkpoint(id, { head: s.head, revision: s.revision, name, key: key() });
	};
	const page = async (cookie) =>
		(
			await mf.dispatchFetch(new URL("/?view=history&id=" + id, url), {
				headers: { cookie },
			})
		).text();
	const act = (cookie, action) =>
		mf.dispatchFetch(new URL("/?view=history&id=" + id, url), {
			method: "POST",
			redirect: "manual",
			headers: {
				cookie,
				origin: url.origin,
				"content-type": "application/x-www-form-urlencoded",
			},
			body: "action=" + action,
		});
	return { mf, db, env, admin, mina, kit, id, page, act, save };
}

test("the owner turns Git history on, pauses and resumes it; co-editors only see it", async (t) => {
	const { db, admin, mina, id, page, act, save } = await panelSetup(t);
	assert.match(await page(admin), />Turn on Git history</);
	assert.doesNotMatch(await page(mina), /git-panel/, "nothing to show a co-editor before opt-in");
	assert.equal((await act(mina, "git-on")).status, 404, "only the owner opts in");
	const on = await act(admin, "git-on");
	assert.equal(on.status, 303);
	assert.match(on.headers.get("location"), /notice=gitOn/);
	const repo = await db.prepare("SELECT repository_key,state FROM tp_git_repos WHERE post=?").bind(id).first();
	assert.match(repo.repository_key, /^tp-[0-9a-f]{32}$/);
	assert.ok(!repo.repository_key.includes(id.replaceAll("-", "").slice(0, 12)));
	assert.equal(repo.state, "active");
	assert.match(await page(admin), />Pause Git history</);
	assert.match(await page(mina), /Git history is on\./);
	assert.doesNotMatch(await page(mina), /Pause Git history/);
	await save("Captured");
	assert.match(await page(admin), /1 version is waiting to be copied/);
	assert.equal((await act(admin, "git-pause")).status, 303);
	await save("Not captured");
	assert.equal(await db.prepare("SELECT count(*) n FROM tp_git_intents WHERE post=?").bind(id).first("n"), 1);
	assert.match(await page(admin), />Resume Git history</);
	assert.equal((await act(admin, "git-on")).status, 303);
	assert.equal(
		await db.prepare("SELECT repository_key FROM tp_git_repos WHERE post=?").bind(id).first("repository_key"),
		repo.repository_key,
		"resuming keeps the repository",
	);
});

test("without Artifacts configured nothing is offered", async (t) => {
	const { admin, page, act } = await panelSetup(t, false);
	assert.doesNotMatch(await page(admin), /git-panel/);
	assert.match((await act(admin, "git-on")).headers.get("location"), /notice=gitUnavailable/);
});

test("an opted-in post says when this site can't copy to Git", async (t) => {
	const { db, admin, mina, id, page, save } = await panelSetup(t, false);
	const owner = await db.prepare("SELECT owner FROM tp_posts WHERE id=?").bind(id).first("owner");
	await db
		.prepare("INSERT INTO tp_git_repos(post,repository_key,opted_by) VALUES(?,?,?)")
		.bind(id, "tp-" + "0".repeat(32), owner)
		.run();
	assert.match(await page(admin), /Every version is kept here and copied once it is back/);
	await save("While unavailable");
	assert.match(await page(admin), /copying isn’t available on this site right now\. 1 version is kept here/);
	assert.match(await page(mina), /copying isn’t available on this site right now/);
	assert.doesNotMatch(await page(admin), /waiting to be copied/);
});

test("stopped deliveries show the owner a banner and a retry", async (t) => {
	const { db, admin, mina, id, page, act, save } = await panelSetup(t);
	await act(admin, "git-on");
	await save("Refused");
	await db.prepare("UPDATE tp_git_intents SET state='failed',error_class='retry-exhausted' WHERE post=?").bind(id).run();
	assert.match(await page(admin), /role="alert"><p>Git history couldn’t copy some versions/);
	assert.doesNotMatch(await page(mina), /git-problem/, "co-editors see the version badge only");
	assert.equal((await act(mina, "git-retry")).status, 404);
	assert.match((await act(admin, "git-retry")).headers.get("location"), /notice=gitRetry/);
	assert.equal(await db.prepare("SELECT state FROM tp_git_intents WHERE post=?").bind(id).first("state"), "queued");
	await db.prepare("UPDATE tp_git_intents SET state='conflict' WHERE post=?").bind(id).run();
	const html = await page(admin);
	assert.match(html, /repository was changed outside zudo-team-posts\. Nothing was overwritten/);
	assert.match(html, /Check the repository outside zudo-team-posts/, "an admin owner is not told to ask an admin");
	assert.doesNotMatch(html, />Try again</, "a conflict is never retried from here");
	assert.match(html, /copying has stopped/);
	assert.doesNotMatch(html, /Saved versions are copied/);
	assert.match(await page(mina), /the post’s owner can see what to do/);
	assert.match((await act(admin, "git-retry")).headers.get("location"), /notice=gitNoRetry/, "the server refuses too");
	assert.equal(await db.prepare("SELECT state FROM tp_git_intents WHERE post=?").bind(id).first("state"), "conflict");
	for (const [state, text, retry] of [
		["repository-capacity", "this post’s repository is full\\. Every version is kept here\\. You can pause", false],
		["account-capacity", "the team’s Git storage is full\\. Every version is kept here\\. Add storage", true],
	]) {
		await db.prepare("UPDATE tp_git_intents SET state=? WHERE post=?").bind(state, id).run();
		const shown = await page(admin);
		assert.match(shown, new RegExp(text));
		assert.equal(/>Try again</.test(shown), retry, state);
	}
	assert.match((await act(admin, "git-retry")).headers.get("location"), /notice=gitRetry/);
});

test("read tokens are rate limited per member and repository", async (t) => {
	const { kit, env, admin, request, optIn, slice, remote } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Limit"), key: key() });
	await optIn(id);
	const access = () => gitHistoryRoute(request(admin, "/git?action=access&id=" + id), env);
	const exported = (version) =>
		gitHistoryRoute(request(admin, "/git?action=export&version=" + version + "&id=" + id, "GET"), env);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "Not yet in Git", key: key() });
	for (let i = 0; i < TOKENS_PER_WINDOW + 2; i++)
		assert.deepEqual(await (await access()).json(), { state: "empty", remote: null });
	assert.equal(remote.requests.length, 0);
	assert.equal(await env.ARTIFACTS.get("tp-" + id.replaceAll("-", "").slice(0, 32)).then(() => "present", () => "absent"), "absent", "no repository is created by asking");
	assert.equal((await exported(1)).status, 404, "a waiting version is not exported");
	await slice();
	assert.equal((await exported(1)).status, 200);
	for (let i = 0; i < TOKENS_PER_WINDOW; i++) assert.equal((await access()).status, 200);
	const refused = await access();
	assert.equal(refused.status, 429);
	assert.equal(refused.headers.get("retry-after"), String(TOKEN_WINDOW_SECONDS));
});

test("delivery starts after the response, only for writes and history views", async (t) => {
	const { kit, env, url, slice, optIn, db } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("After"), key: key() });
	await optIn(id);
	await kit.checkpoint(id, { head: 0, revision: 1, name: "After", key: key() });
	const pending = [];
	const ctx = { waitUntil: (p) => pending.push(p) };
	const ok = new Response(null, { status: 200 });
	afterGitWrites(new Request(new URL("/?view=feed", url)), ok, env, ctx);
	afterGitWrites(new Request(new URL("/?view=history&id=" + id, url)), new Response(null, { status: 404 }), env, ctx);
	afterGitWrites(new Request(new URL("/", url), { method: "POST" }), new Response(null, { status: 409 }), env, ctx);
	assert.equal(pending.length, 0, "reads, refused writes and unauthorized history views start nothing");
	const { ARTIFACTS: _, ...unbound } = env;
	afterGitWrites(new Request(new URL("/", url), { method: "POST" }), ok, unbound, ctx);
	assert.equal(pending.length, 0, "no binding, no delivery");
	assert.equal(
		afterGitWrites(new Request(new URL("/?view=history&id=" + id, url)), ok, env, ctx, {
			fetch: (input, init) => slice.fetch(input, init),
		}),
		ok,
	);
	assert.equal(pending.length, 1);
	await Promise.all(pending);
	assert.equal(await db.prepare("SELECT state FROM tp_git_intents WHERE post=?").bind(id).first("state"), "delivered");
});

// Fault injection: every fault leaves D1 authoritative, never force-pushes,
// never resends an uncertain push blindly, and never blocks editing.
async function saved(kit, id, name, body) {
	const before = await kit.draft(id);
	await kit.sync(id, { revision: before.revision, fields: fields(body ?? name), key: key() });
	const s = await kit.draft(id);
	await kit.checkpoint(id, { head: s.head, revision: s.revision, name, key: key() });
}
const stateOf = (db, id) =>
	db.prepare("SELECT state,error_class FROM tp_git_intents WHERE post=? ORDER BY version DESC").bind(id).first();
const actions = (report) => report.entries.map((e) => e.action);

for (const kind of ["drop-response", "truncate-response"])
	test(`fault ${kind}: the push is reconciled, never resent`, async (t) => {
		const { kit, db, remote, slice, optIn, commits, repoKey } = await setup(t);
		const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Lost"), key: key() });
		await optIn(id);
		await saved(kit, id, "First");
		await slice();
		await saved(kit, id, "Second");
		remote.inject({ kind });
		const first = await slice();
		assert.ok(actions(first).includes("unknown"), JSON.stringify(first));
		assert.equal((await stateOf(db, id)).state, "unknown");
		const pushes = remote.pushCount(repoKey(id));
		await kit.sync(id, { revision: (await kit.draft(id)).revision, fields: fields("Editing goes on"), key: key() });
		const second = await slice(1000);
		assert.ok(actions(second).includes("reconciled-present"), JSON.stringify(second));
		assert.equal((await stateOf(db, id)).state, "delivered");
		assert.equal(remote.pushCount(repoKey(id)), pushes, "no second push");
		assert.deepEqual(commits(id).map((c) => c.text.match(/\n\n([^\n]+)/)[1]), ["First", "Second"]);
	});

test("the repositories of a deleted account's posts are deleted", async (t) => {
	const { mf, db, env, admin, mina, coeditor, request, slice, optIn, commits, repoKey } = await setup(t);
	const member = memberLifecycle(env, request(mina));
	const { id } = await member.sync(undefined, { revision: 0, fields: fields("Mine"), key: key() });
	await optIn(id);
	await saved(member, id, "Delivered");
	await slice();
	assert.equal(commits(id).length, 1);
	const left = await post(mf, { action: "leave", id: coeditor, email: "mina@example.test", posts: "delete" }, mina);
	assert.equal(left.status, 303);
	const presence = () => repositoryPresence(env.ARTIFACTS, repoKey(id));
	assert.equal(await presence(), "present");
	const listed = () => db.prepare("SELECT count(*) n FROM tp_trash").first("n");
	assert.equal(await listed(), 1);
	const waits = [];
	const opened = await fetch(new URL("/?view=write", request(admin).url), { headers: { cookie: admin } });
	afterGitWrites(request(admin), opened, env, { waitUntil: (work) => waits.push(work) }, { fetch: slice.fetch });
	assert.equal(waits.length, 1);
	await waits[0];
	assert.equal(await presence(), "absent");
	assert.equal(await listed(), 1, "a push under way may still create it again");
	await db.prepare("UPDATE tp_trash SET queued=queued-3601").run();
	await slice();
	assert.equal(await listed(), 0);
});

test("fault server-error: an unapplied push is proven absent before it is resent", async (t) => {
	const { kit, db, remote, slice, optIn, commits, repoKey } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Retry"), key: key() });
	await optIn(id);
	await saved(kit, id, "Retried");
	remote.inject({ kind: "server-error" });
	assert.deepEqual(actions(await slice()), ["unknown"]);
	assert.equal((await stateOf(db, id)).state, "unknown");
	assert.equal((await kit.timeline(id)).find((e) => e.version === 1).git, "pending");
	assert.equal(remote.pushCount(repoKey(id)), 0, "the refused push applied nothing");
	assert.deepEqual(actions(await slice(1000)), ["reconciled-absent", "delivered"]);
	assert.equal((await stateOf(db, id)).state, "delivered");
	assert.equal(commits(id).length, 1);
});

test("fault move-head: a foreign head is a conflict and is never overwritten", async (t) => {
	const { kit, db, remote, slice, optIn, repoKey } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Conflict"), key: key() });
	await optIn(id);
	await saved(kit, id, "Mine");
	await slice();
	const delivered = remote.head(repoKey(id));
	await saved(kit, id, "Next");
	const foreign = "f".repeat(40);
	remote.inject({ kind: "move-head", head: foreign });
	await slice();
	await slice(3_600_000);
	assert.equal((await stateOf(db, id)).state, "conflict");
	assert.notEqual(remote.head(repoKey(id)), delivered);
	assert.equal(remote.head(repoKey(id)), foreign, "the foreign head is left in place");
	assert.equal(
		await db.prepare("SELECT head FROM tp_git_repos WHERE post=?").bind(id).first("head"),
		delivered,
		"D1 keeps the last head it delivered",
	);
	const timeline = await kit.timeline(id);
	assert.equal(timeline.find((e) => e.kind === "checkpoint" && e.label === "Next").git, "attention");
});

for (const [kind, expected] of [
	["capacity-repository", "repository-capacity"],
	["capacity-account", "account-capacity"],
])
	test(`fault ${kind}: delivery stops as ${expected} and editing goes on`, async (t) => {
		const { kit, db, remote, slice, optIn } = await setup(t);
		const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Full"), key: key() });
		await optIn(id);
		await saved(kit, id, "Too big");
		remote.inject({ kind });
		await slice();
		assert.equal((await stateOf(db, id)).state, expected);
		await saved(kit, id, "Still saving");
		assert.equal((await slice(3_600_000)).outcome, "idle", "a stopped repository is not retried on its own");
		assert.equal(await db.prepare("SELECT count(*) n FROM tp_git_intents WHERE post=? AND state='queued'").bind(id).first("n"), 1);
	});

test("fault lease expiry after dispatch: the slice reconciles before any resend", async (t) => {
	const { kit, db, remote, slice, optIn, commits, repoKey } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Crash"), key: key() });
	await optIn(id);
	await saved(kit, id, "Crashed");
	// A slice claimed and dispatched, then the isolate died before recording anything.
	const store = gitDeliveryStore(db);
	const lease = await store.claim(repoKey(id), Date.now(), 1_000, 10);
	assert.ok(lease);
	assert.ok(await store.markDispatched(lease));
	const report = await slice(5_000);
	assert.ok(actions(report).some((a) => a.startsWith("reconciled")), JSON.stringify(report));
	await slice(3_600_000);
	assert.equal((await stateOf(db, id)).state, "delivered");
	assert.equal(commits(id).length, 1);
	assert.equal(remote.pushCount(repoKey(id)), 1, "the one real push happens after reconciliation");
});

test("fault missing asset bytes: the version is never delivered with substitute content", async (t) => {
	const { kit, env, db, remote, slice, optIn, request, admin, repoKey } = await setup(t);
	const media = memberMedia(env, request(admin));
	const bytes = readFileSync("scripts/studio/zudo-team-posts-slack.png");
	const asset = await media.upload(new File([bytes], "logo.png", { type: "image/png" }), "Logo", "Work");
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Asset"), key: key() });
	await optIn(id);
	await saved(kit, id, "With image", "![Logo](asset:" + asset + ")");
	await slice();
	assert.equal((await stateOf(db, id)).state, "delivered", "the manifest is committed, not the bytes");
	await env.MEDIA.delete("articles/" + asset);
	const zip = await gitHistoryRoute(request(admin, "/git?action=export&version=1&id=" + id, "GET"), env);
	const archive = Buffer.from(await zip.arrayBuffer()).toString("latin1");
	assert.match(archive, /"complete":false/, "an export never substitutes missing bytes");
	assert.match(archive, /"kind":"asset-missing"/);
	assert.equal(remote.pushCount(repoKey(id)), 1);
});

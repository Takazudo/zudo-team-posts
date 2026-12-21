// Integrated acceptance measurements for Git history. Numbers are printed as
// `git-metric <json>` lines and, with GIT_METRICS=<file>, written as JSON.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { gitHistoryRoute } from "../packages/zudo-team-posts/dist/delivery.js";
import { renderArticle } from "../packages/zudo-team-posts/dist/githistory.js";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { fields, key, setup } from "./git-fixture.mjs";

const metrics = {};
const record = (name, value) => {
	metrics[name] = value;
	console.log("git-metric " + JSON.stringify({ [name]: value }));
};
after(() => {
	if (process.env.GIT_METRICS)
		writeFileSync(process.env.GIT_METRICS, JSON.stringify(metrics, null, 2));
});

/** Counts every call on the Artifacts binding and on the repository handles it returns. */
function countBinding(env) {
	const counts = { binding: 0 };
	const inner = env.ARTIFACTS;
	const wrapHandle = (handle) =>
		new Proxy(handle, {
			get(target, prop) {
				const value = target[prop];
				if (typeof value !== "function") return value;
				return (...args) => {
					counts.binding += 1;
					return value.apply(target, args);
				};
			},
		});
	env.ARTIFACTS = {
		async create(...args) {
			counts.binding += 1;
			return inner.create(...args);
		},
		async get(...args) {
			counts.binding += 1;
			return wrapHandle(await inner.get(...args));
		},
		async delete(...args) {
			counts.binding += 1;
			return inner.delete(...args);
		},
	};
	return counts;
}

/** Every object reachable from a commit: commits, trees and blobs. */
function reachable(remote, name, head) {
	const seen = new Map();
	const visit = (oid) => {
		if (!oid || seen.has(oid)) return;
		const object = remote.object(name, oid);
		assert.ok(object, "missing object " + oid);
		seen.set(oid, object);
		if (object.type === "commit") {
			const text = new TextDecoder().decode(object.content);
			visit(text.match(/^tree ([0-9a-f]{40})$/m)[1]);
			for (const [, parent] of text.matchAll(/^parent ([0-9a-f]{40})$/gm)) visit(parent);
		} else if (object.type === "tree") {
			const bytes = object.content;
			for (let i = 0; i < bytes.length; ) {
				const nul = bytes.indexOf(0, i);
				visit(Buffer.from(bytes.subarray(nul + 1, nul + 21)).toString("hex"));
				i = nul + 21;
			}
		}
	};
	visit(head);
	return seen;
}
const bytesOf = (objects) => [...objects.values()].reduce((n, o) => n + o.content.byteLength, 0);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const p95 = (xs) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.95))];

async function checkpoint(kit, id, name, body) {
	const before = await kit.draft(id);
	await kit.sync(id, { revision: before.revision, fields: fields(body ?? name), key: key() });
	const s = await kit.draft(id);
	const started = performance.now();
	await kit.checkpoint(id, { head: s.head, revision: s.revision, name, key: key() });
	return performance.now() - started;
}

test("1,000 autosaves make no commit and no Git operation; one Save makes one commit", async (t) => {
	const { kit, env, db, remote, slice, optIn, commits } = await setup(t);
	const counts = countBinding(env);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Autosave 0"), key: key() });
	await optIn(id);
	let revision = (await kit.draft(id)).revision;
	const started = performance.now();
	for (let i = 1; i <= 1000; i++) {
		const result = await kit.sync(id, { revision, fields: fields("Autosave " + i), key: key() });
		revision = result.revision;
	}
	record("autosave_ms_per_1000", Math.round(performance.now() - started));
	assert.equal((await slice()).outcome, "idle");
	assert.equal(await db.prepare("SELECT count(*) n FROM tp_git_intents").first("n"), 0);
	assert.equal(remote.requests.length, 0, "no Git request");
	assert.equal(counts.binding, 0, "no Artifacts binding call");
	record("autosaves_git_requests", remote.requests.length);
	record("autosaves_binding_calls", counts.binding);
	const s = await kit.draft(id);
	await kit.checkpoint(id, { head: s.head, revision: s.revision, name: "After 1,000 autosaves", key: key() });
	await slice();
	assert.equal(commits(id).length, 1);
	assert.match(commits(id)[0].text, /Autosave 1000|After 1,000 autosaves/);
	record("commits_after_1000_autosaves_and_one_save", commits(id).length);
});

test("save latency with Git history on and off, operations and object growth per checkpoint", async (t) => {
	const { kit, env, remote, slice, optIn, repoKey } = await setup(t);
	const counts = countBinding(env);
	const off = await kit.sync(undefined, { revision: 0, fields: fields("Off"), key: key() });
	const on = await kit.sync(undefined, { revision: 0, fields: fields("On"), key: key() });
	await optIn(on.id);
	const rounds = 20;
	const timings = { off: [], on: [] };
	for (let i = 0; i < rounds; i++) {
		timings.off.push(await checkpoint(kit, off.id, "Off " + i));
		timings.on.push(await checkpoint(kit, on.id, "On " + i));
	}
	assert.equal(remote.requests.length, 0, "a Save never waits for Git");
	assert.equal(counts.binding, 0);
	const latency = Object.fromEntries(
		Object.entries(timings).map(([k, xs]) => [k, { median_ms: +median(xs).toFixed(1), p95_ms: +p95(xs).toFixed(1) }]),
	);
	record("checkpoint_latency", latency);
	// One delivery of a whole backlog, then one checkpoint at a time.
	await slice();
	const name = repoKey(on.id);
	let objects = reachable(remote, name, remote.head(name));
	const growth = [];
	const ops = [];
	for (let i = 0; i < 10; i++) {
		await checkpoint(kit, on.id, "Growth " + i, "Growth paragraph " + i + "\n\n" + "Steady text. ".repeat(40));
		const requests = remote.requests.length;
		const calls = counts.binding;
		await slice(1000);
		ops.push({ git_requests: remote.requests.length - requests, binding_calls: counts.binding - calls });
		const next = reachable(remote, name, remote.head(name));
		growth.push({ objects: next.size - objects.size, bytes: bytesOf(next) - bytesOf(objects) });
		objects = next;
	}
	record("git_operations_per_checkpoint", ops[ops.length - 1]);
	record("object_growth_per_checkpoint", growth[growth.length - 1]);
	record("repository_after_30_checkpoints", { objects: objects.size, bytes: bytesOf(objects), pushes: remote.pushCount(name) });
	for (const g of growth) assert.equal(g.objects, 3, "one commit, one root tree and one article blob per checkpoint");
});

test("while delivery is offline the backlog waits in D1 and catches up in order", async (t) => {
	const { kit, env, db, remote, slice, optIn, commits, repoKey } = await setup(t);
	const binding = env.ARTIFACTS;
	delete env.ARTIFACTS;
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Backlog"), key: key() });
	await optIn(id);
	for (let i = 1; i <= 25; i++) await checkpoint(kit, id, "Offline " + i);
	for (let i = 0; i < 3; i++) assert.equal((await slice(60_000)).outcome, "disabled");
	const waiting = await db.prepare("SELECT count(*) n FROM tp_git_intents WHERE post=? AND state='queued'").bind(id).first("n");
	assert.equal(waiting, 25);
	assert.equal(remote.requests.length, 0);
	env.ARTIFACTS = binding;
	let slices = 0;
	while ((await db.prepare("SELECT count(*) n FROM tp_git_intents WHERE post=? AND state!='delivered'").bind(id).first("n")) > 0) {
		await slice(1000);
		slices += 1;
		assert.ok(slices < 30, "the backlog drains");
	}
	const log = commits(id);
	assert.deepEqual(log.map((c) => c.text.match(/\n\n([^\n]+)/)[1]), Array.from({ length: 25 }, (_, i) => "Offline " + (i + 1)));
	record("offline_backlog", { checkpoints: 25, slices_to_drain: slices, pushes: remote.pushCount(repoKey(id)) });
});

test("an export rebuilds offline with plain git and unzip, including replaced and lost images", async (t) => {
	const { kit, env, db, remote, slice, optIn, request, admin, repoKey } = await setup(t);
	const media = memberMedia(env, request(admin));
	const png = readFileSync("scripts/studio/zudo-team-posts-slack.png");
	const upload = (label) => media.upload(new File([png], label + ".png", { type: "image/png" }), label, "Work");
	const first = await upload("First map");
	const second = await upload("Second map");
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Images"), key: key() });
	await optIn(id);
	await checkpoint(kit, id, "First image", "![First](asset:" + first + ")");
	await checkpoint(kit, id, "Image replaced", "![Second](asset:" + second + ")");
	await checkpoint(kit, id, "No image", "Text only now.");
	await slice();
	// The replaced image stays referenced by the version that used it.
	await assert.rejects(media.remove(first), /in-use/);
	// Storage loses the second image out of band; history must say so, not hide it.
	await env.MEDIA.delete("articles/" + second);

	const dir = mkdtempSync(join(tmpdir(), "tp-git-rebuild-"));
	const clean = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };
	const git = (...args) => execFileSync("git", ["-C", join(dir, "repo.git"), ...args], { env: clean, encoding: "utf8" });
	execFileSync("git", ["init", "--quiet", "--bare", join(dir, "repo.git")], { env: clean });
	const name = repoKey(id);
	const head = remote.head(name);
	for (const [oid, object] of reachable(remote, name, head)) {
		const written = execFileSync(
			"git",
			["-C", join(dir, "repo.git"), "hash-object", "-w", "--literally", "-t", object.type, "--stdin"],
			{ env: clean, input: Buffer.from(object.content), encoding: "utf8" },
		).trim();
		assert.equal(written, oid, "plain git computes the same object id");
	}
	git("update-ref", "refs/heads/main", head);
	git("fsck", "--full", "--strict");
	const subjects = git("log", "--reverse", "--format=%s", "main").trim().split("\n");
	assert.deepEqual(subjects, ["First image", "Image replaced", "No image"]);

	const versions = (
		await db.prepare("SELECT version,title,summary,topic,body FROM tp_versions WHERE post=? AND version IN (SELECT version FROM tp_git_intents WHERE post=?) ORDER BY version").bind(id, id).all()
	).results;
	const shas = git("rev-list", "--reverse", "main").trim().split("\n");
	const results = [];
	for (const [i, version] of versions.entries()) {
		assert.equal(git("show", shas[i] + ":article.md"), renderArticle(version));
		const manifest = JSON.parse(git("show", shas[i] + ":.zudo-artifacts/assets.json"));
		const response = await gitHistoryRoute(
			request(admin, "/git?action=export&version=" + version.version + "&id=" + id, "GET"),
			env,
		);
		const zipPath = join(dir, "v" + version.version + ".zip");
		writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
		const out = join(dir, "v" + version.version);
		execFileSync("unzip", ["-q", zipPath, "-d", out], { env: clean });
		assert.equal(readFileSync(join(out, "article.md"), "utf8"), renderArticle(version));
		const report = JSON.parse(readFileSync(join(out, ".zudo-artifacts/export-report.json"), "utf8"));
		const restored = [];
		for (const asset of manifest.assets ?? []) {
			let bytes = null;
			try {
				bytes = readFileSync(join(out, asset.path));
			} catch {}
			if (bytes) {
				assert.equal(createHash("sha256").update(bytes).digest("hex"), asset.sha256);
				restored.push(asset.id === first ? "first" : "second");
			}
		}
		results.push({ version: version.version, complete: report.complete, restored, problems: report.problems.map((p) => p.kind) });
	}
	assert.deepEqual(results, [
		{ version: 1, complete: true, restored: ["first"], problems: [] },
		{ version: 2, complete: false, restored: [], problems: ["asset-missing"] },
		{ version: 3, complete: true, restored: [], problems: [] },
	]);
	record("offline_reconstruction", { commits: subjects.length, fsck: "clean", exports: results });
});

test("two editors saving at once: one wins, the other retries, history stays linear", async (t) => {
	const { kit, env, db, slice, optIn, commits, request, admin, mina: minaCookie, coeditor } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Together"), key: key() });
	const start = await kit.draft(id);
	await kit.checkpoint(id, { head: start.head, revision: start.revision, name: "Shared start", key: key() });
	await memberArticles(env, request(admin)).share(id, coeditor, true, 1);
	await optIn(id);
	const mina = memberLifecycle(env, request(minaCookie));
	const editors = [kit, mina];
	const outcomes = [];
	for (let round = 0; round < 5; round++) {
		// Both edit and save from the same head at the same moment.
		const results = await Promise.allSettled(
			editors.map(async (who, i) => {
				const s = await who.draft(id);
				const synced = await who.sync(id, { revision: s.revision, fields: fields(`Round ${round} by ${i}`), key: key() });
				return who.checkpoint(id, { head: s.head, revision: synced.revision, name: `Round ${round} by ${i}`, key: key() });
			}),
		);
		outcomes.push(results.map((r) => r.status));
		for (const [i, r] of results.entries())
			if (r.status === "rejected") {
				// The loser reloads and saves again.
				const s = await editors[i].draft(id);
				const synced = await editors[i].sync(id, { revision: s.revision, fields: fields(`Round ${round} retry by ${i}`), key: key() });
				await editors[i].checkpoint(id, { head: s.head, revision: synced.revision, name: `Round ${round} retry by ${i}`, key: key() });
			}
	}
	await slice();
	const intents = (await db.prepare("SELECT version,sequence,state FROM tp_git_intents WHERE post=? ORDER BY sequence").bind(id).all()).results;
	assert.ok(intents.every((r) => r.state === "delivered" && r.sequence === r.version));
	const log = commits(id);
	assert.equal(log.length, intents.length, "one commit per captured version");
	const authors = new Set(log.map((c) => c.text.match(/^author (.+) <(m-[0-9a-f]{32})@members\.invalid>/m)[2]));
	assert.equal(authors.size, 2, "each editor keeps one pseudonym");
	record("concurrent_editors", { rounds: 5, outcomes, commits: log.length });
});

test("revoking a co-editor during delivery keeps captured history and ends their access", async (t) => {
	const { kit, env, db, slice, optIn, commits, request, admin, mina: minaCookie, coeditor } = await setup(t);
	const { id } = await kit.sync(undefined, { revision: 0, fields: fields("Revoke"), key: key() });
	const start = await kit.draft(id);
	await kit.checkpoint(id, { head: start.head, revision: start.revision, name: "Start", key: key() });
	await memberArticles(env, request(admin)).share(id, coeditor, true, 1);
	await optIn(id);
	const mina = memberLifecycle(env, request(minaCookie));
	await checkpoint(mina, id, "Mina's change");
	const access = (cookie) => gitHistoryRoute(request(cookie, "/git?action=access&id=" + id), env);
	assert.equal((await access(minaCookie)).status, 200);
	const head = (await kit.draft(id)).head;
	// Delivery and the revoke race.
	await Promise.all([slice(), memberArticles(env, request(admin)).share(id, coeditor, false, head)]);
	await slice(1000);
	assert.equal(await db.prepare("SELECT state FROM tp_git_intents WHERE post=? ORDER BY version DESC").bind(id).first("state"), "delivered");
	assert.equal(commits(id).at(-1).text.match(/\n\n([^\n]+)/)[1], "Mina's change", "a permission change is never a commit");
	assert.equal((await access(minaCookie)).status, 404, "no new token after revoke");
	assert.equal((await access(admin)).status, 200);
	record("revoke_during_delivery", { delivered: true, coeditor_access_after: 404 });
});

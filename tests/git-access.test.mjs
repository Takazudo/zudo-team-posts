// Who can read a post's Git repository, exports, and the status in Team settings.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { copies } from "../packages/zudo-team-posts/dist/copies.js";
import {
	gitHistoryRoute,
	TOKEN_WINDOW_SECONDS,
	TOKENS_PER_WINDOW,
} from "../packages/zudo-team-posts/dist/delivery.js";
import { renderArticle } from "../packages/zudo-team-posts/dist/githistory.js";
import {
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, seed, worker } from "../scripts/local.mjs";
import { fields, key, setup } from "./git-fixture.mjs";
import { jpeg } from "./pictures.mjs";

const picture = readFileSync("scripts/studio/zudo-team-posts-slack.png");
const upload = (env, request) =>
	memberMedia(env, request).upload(
		new File([picture], "logo.png", { type: "image/png" }),
		"Logo",
		"Work",
	);
const routes = ({ request, env }) => ({
	access: (cookie, id) => gitHistoryRoute(request(cookie, "/git?action=access&id=" + id), env),
	exported: (cookie, id, version) =>
		gitHistoryRoute(request(cookie, `/git?action=export&version=${version}&id=${id}`, "GET"), env),
});

test("only the owner and co-editors get a read token or an export", async (t) => {
	const s = await setup(t);
	const { access, exported } = routes(s);
	const id = await s.save(undefined, "Private", "Private");
	await s.copy();
	assert.equal((await access(s.mina, id)).status, 404);
	assert.equal((await exported(s.mina, id, 1)).status, 404);
	assert.equal((await access("", id)).status, 401);
	await s.share(id, s.coeditor, true, 0);
	for (const cookie of [s.admin, s.mina]) {
		const response = await access(cookie, id);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		const body = await response.json();
		assert.equal(body.state, "ready");
		assert.match(body.remote, /\S/);
		assert.match(body.token, /\S/);
		assert.equal((await exported(cookie, id, 1)).status, 200);
	}
	await s.share(id, s.coeditor, false, 1);
	assert.equal((await access(s.mina, id)).status, 404);
	assert.equal((await exported(s.mina, id, 1)).status, 404);
});

test("asking before anything is copied creates nothing, and tokens are limited", async (t) => {
	const s = await setup(t);
	const { access, exported } = routes(s);
	const id = await s.save(undefined, "Limit", "Limit");
	assert.equal((await access(s.admin, id)).status, 404, "not copied yet");
	s.remote.inject({ kind: "server-error" });
	await s.copy();
	const requests = s.remote.requests.length;
	for (let i = 0; i < TOKENS_PER_WINDOW + 2; i++)
		assert.deepEqual(await (await access(s.admin, id)).json(), { state: "empty", remote: null });
	assert.equal(s.remote.requests.length, requests);
	assert.equal((await exported(s.admin, id, 1)).status, 404);
	await s.copy(3600_000);
	for (let i = 0; i < TOKENS_PER_WINDOW; i++)
		assert.equal((await access(s.admin, id)).status, 200);
	const refused = await access(s.admin, id);
	assert.equal(refused.status, 429);
	assert.equal(refused.headers.get("retry-after"), String(TOKEN_WINDOW_SECONDS));
});

test("an export has the article and its images, and says which are missing", async (t) => {
	const s = await setup(t);
	const { exported } = routes(s);
	const photo = (size) =>
		new File([jpeg({ width: size, height: size })], "photo.jpg", { type: "image/jpeg" });
	const first = await memberMedia(s.env, s.request(s.admin)).upload(
		photo(400),
		"Photo",
		"",
		undefined,
		photo(192),
	);
	const second = await upload(s.env, s.request(s.admin));
	const id = await s.save(undefined, `![First](asset:${first})`, "First image");
	await s.save(id, `![Second](asset:${second})`, "Image replaced");
	await s.save(id, "Text only now.", "No image");
	// As if it was uploaded before checksums were stored, and lost before the first copy.
	const third = await upload(s.env, s.request(s.admin));
	await s.save(id, `![Third](asset:${third})`, "Lost image");
	await s.run("DELETE FROM tp_asset_hashes WHERE asset=?", third);
	await s.env.MEDIA.delete("articles/" + third);
	await s.copy();
	await s.env.MEDIA.delete("articles/" + second);
	const dir = mkdtempSync(join(tmpdir(), "tp-export-"));
	t.after(() => rmSync(dir, { recursive: true }));
	const results = [];
	for (const version of await s.all("SELECT * FROM tp_versions WHERE post=? ORDER BY version", id)) {
		const response = await exported(s.admin, id, version.version);
		assert.equal(response.headers.get("content-type"), "application/zip");
		const out = join(dir, String(version.version));
		writeFileSync(out + ".zip", Buffer.from(await response.arrayBuffer()));
		execFileSync("unzip", ["-q", out + ".zip", "-d", out]);
		const read = (path) => readFileSync(join(out, path));
		assert.equal(read("article.md").toString(), renderArticle(version));
		const report = JSON.parse(read(".zudo-artifacts/export-report.json"));
		const { assets } = JSON.parse(read(".zudo-artifacts/assets.json"));
		for (const asset of report.complete ? assets : [])
			assert.equal(createHash("sha256").update(read(asset.path)).digest("hex"), asset.sha256);
		results.push([
			assets.map((asset) => [asset.path, asset.mediaType]),
			report.complete,
			report.problems.map((p) => p.kind),
		]);
	}
	assert.deepEqual(results, [
		[[[`assets/${first}.jpg`, "image/jpeg"]], true, []],
		[[[`assets/${second}.png`, "image/png"]], false, ["asset-missing"]],
		[[], true, []],
		[[[`assets/${third}.png`, "image/png"]], false, ["asset-missing"]],
	]);
});

test("the app saves to Git by itself, and plain git clones the result", async (t) => {
	// The local Artifacts simulator, as in the packaged app.
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const cookie = await seed(mf, "Kit Vale");
	const env = await mf.getBindings();
	const request = (path, method = "POST") =>
		new Request(new URL(path, url), { method, headers: { cookie, origin: url.origin } });
	const articles = memberArticles(env, request("/"));
	const lifecycle = memberLifecycle(env, request("/"));
	const texts = ["一行目\n最後に改行なし", "Two\n", "Three\u2028"];
	const { id } = await articles.save(fields(texts[0], "港"), { expected: 0, publish: true, key: key() });
	for (const [i, body] of texts.slice(1).entries())
		await articles.save(fields(body, "港"), { id, expected: i + 1, publish: false, key: key() });
	assert.equal((await lifecycle.timeline(id)).filter((e) => e.kind === "version").length, 3);
	const team = async () => (await fetch(request("/?view=team", "GET"))).text();
	const until = Date.now() + 20_000;
	while ((await copies(env)).verified < 3) {
		assert.ok(Date.now() < until, "copied in time");
		await team();
		await new Promise((done) => setTimeout(done, 200));
	}
	assert.match(await team(), /Every saved version is in Git and checked \(3\)\./);
	assert.deepEqual(mf.blocked, []);

	const access = await (await fetch(request("/git?action=access&id=" + id))).json();
	const dir = mkdtempSync(join(tmpdir(), "tp-clone-"));
	t.after(() => rmSync(dir, { recursive: true }));
	// Not a synchronous call: this process has a part in answering git.
	const git = async (...args) => {
		const { stdout } = await promisify(execFile)("git", args, {
			cwd: dir,
			timeout: 20_000,
			env: {
				PATH: process.env.PATH,
				HOME: dir,
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_COUNT: "1",
				GIT_CONFIG_KEY_0: "http.extraHeader",
				GIT_CONFIG_VALUE_0: "Authorization: Bearer " + access.token,
			},
		});
		return stdout;
	};
	await git("clone", "--quiet", access.remote, "copy");
	await git("-C", "copy", "fsck", "--full", "--strict");
	const ids = (await git("-C", "copy", "rev-list", "--reverse", "main")).trim().split("\n");
	assert.deepEqual(
		await Promise.all(ids.map((commit) => git("-C", "copy", "show", commit + ":article.md"))),
		texts.map((body) => renderArticle(fields(body, "港"))),
	);
});

test("Team settings shows how far the copies are, and tries again", async (t) => {
	const s = await setup(t);
	const page = async (cookie = s.admin) =>
		(await fetch(s.request(cookie, "/?view=team", "GET"))).text();
	const again = (cookie) =>
		fetch(new URL("/?view=team", s.url), {
			method: "POST",
			redirect: "manual",
			headers: { cookie, origin: s.url.origin },
			body: new URLSearchParams({ action: "copy" }),
		});
	// This app has no namespace.
	assert.match(await page(), /Cloudflare Artifacts isn’t set up for this site/);
	assert.doesNotMatch(await page(s.mina), /<h2>Saved versions/, "for administrators only");
	const id = await s.save(undefined, "Status", "Status");
	s.remote.inject({ kind: "capacity-account" });
	await s.copy();
	assert.match(await page(), new RegExp(`Post ${id}: The Cloudflare account has no room`));
	assert.equal((await again(s.mina)).status, 403);
	assert.notEqual((await s.state(id)).retry, null);
	assert.equal((await again(s.admin)).status, 303);
	assert.equal((await s.state(id)).retry, null);
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	headScript,
	themeValue,
} from "../packages/zudo-team-posts/dist/theme.js";

test("a member's theme is saved on the account and written into every page", async (t) => {
	assert.equal(themeValue("washi", "dark"), "washi:dark");
	for (const [slug, mode] of [
		["classic", "dark"],
		["washi", "sepia"],
		["washi", "constructor"],
		['"><script>', "dark"],
	])
		assert.equal(themeValue(slug, mode), null);

	const mf = await worker(false);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const admin = await seed(mf, "Synthetic Admin");
	const { origin } = await mf.ready;
	const get = (path, cookie = "", method = "GET") =>
		mf.dispatchFetch(origin + path, {
			method,
			headers: { cookie, accept: "text/html" },
			redirect: "manual",
		});
	const root = async (path, cookie) =>
		(await (await get(path, cookie)).text()).match(/<html[^>]*>/)[0];
	const save = (theme, mode, cookie = admin) =>
		post(mf, { action: "theme", theme, mode }, cookie);

	assert.equal(await root("/", admin), '<html lang="en">');
	assert.equal((await save("washi", "dark")).status, 303);
	const themed =
		'<html data-account-theme data-theme-pack="washi" data-color-mode="dark" lang="en">';
	for (const path of ["/", "/account", "/connections", "/?view=write"])
		assert.equal(await root(path, admin), themed, path);
	assert.equal(await root("/account"), '<html lang="en">', "signed out");

	for (const [theme, mode] of [
		["classic", "dark"],
		["washi", ""],
	])
		assert.equal((await save(theme, mode)).status, 400);
	assert.equal(await root("/", admin), themed, "a refused choice changes nothing");
	assert.equal((await save("graphite", "dark", "")).status, 401);
	assert.equal((await save("graphite", "system")).status, 303);
	assert.equal(
		await root("/", admin),
		'<html data-account-theme lang="en">',
	);
	// A theme that a later version no longer ships.
	await db.prepare("UPDATE tp_members SET theme='gone:dark'").run();
	assert.equal(await root("/", admin), '<html lang="en">');

	const hash = createHash("sha256").update(headScript).digest("base64");
	for (const [path, cookie] of [
		["/", admin],
		["/account", admin],
		["/account", ""],
		["/connections", admin],
	]) {
		const page = await get(path, cookie);
		const policy = page.headers.get("Content-Security-Policy");
		assert.ok(policy.includes(`script-src 'sha256-${hash}'`), path);
		assert.equal(policy.split("script-src ").length, 2, path);
		const html = await page.text();
		assert.ok(
			html.indexOf(headScript) < html.indexOf('href="/?view=stylesheet&amp;v=') &&
				html.includes(headScript),
			path,
		);
		const head = await get(path, cookie, "HEAD");
		assert.equal(head.headers.get("Content-Security-Policy"), policy, path);
	}

	// A failed theme lookup must not take a public page down with it.
	const before = (await get("/public")).status;
	await db.prepare("ALTER TABLE tp_members DROP COLUMN theme").run();
	assert.equal((await get("/public", admin)).status, before);
});

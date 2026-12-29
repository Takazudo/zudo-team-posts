// Local fixture environment (#63): schema ledger, triggers, Better Auth's D1
// pragmas, the Studio pals seed, the outbound guard, quick sign-in and the
// packaging boundary. Transferred from the demo mock work (demo PR #22).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packPair } from "../scripts/release/pack.mjs";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	agentClients,
	complete,
	people,
	seeded,
	studioPals,
} from "../scripts/fixtures/studio-pals.mjs";
import { quickSignIn, signIn } from "../scripts/fixtures/quick-signin.mjs";
import { callback, googleSimulation } from "../scripts/fixtures/google.mjs";
import { drainSlack, formatSlack } from "../scripts/fixtures/slack.mjs";

const migrations = "packages/zudo-team-posts/migrations/";
const ids = readdirSync(migrations)
	.filter((f) => /^\d{4}\.sql$/.test(f))
	.map((f) => f.slice(0, 4))
	.sort();
const schema = async (db) =>
	(
		await db
			.prepare(
				"SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY type,name",
			)
			.all()
	).results;

// One seeded Worker shared by the fixture, sign-in and trigger tests (seeding costs ~10 s).
let shared;
async function studio() {
	if (!shared) {
		const mf = await worker(false, undefined, agentClients);
		shared = {
			mf,
			db: await mf.getD1Database("DB"),
			fixture: await studioPals(mf),
		};
	}
	return shared;
}
test.after(() => shared?.mf.dispose());

async function fresh(t, clients = []) {
	const mf = await worker(false, undefined, clients);
	t.after(() => mf.dispose());
	return { mf, db: await mf.getD1Database("DB") };
}

test("every migration applies once, records its checksum, and a second run is a no-op", async (t) => {
	const { db } = await fresh(t);
	await migrate(db);
	const ledger = (
		await db.prepare("SELECT id,checksum FROM tp_migrations ORDER BY id").all()
	).results;
	assert.deepEqual(
		ledger,
		ids.map((id) => ({
			id,
			checksum: createHash("sha256")
				.update(readFileSync(migrations + id + ".sql"))
				.update(readFileSync(migrations + id + ".down.sql"))
				.digest("hex"),
		})),
	);
	const before = await schema(db);
	await migrate(db);
	assert.deepEqual(await schema(db), before);
	assert.equal(
		await db.prepare("SELECT count(*) n FROM tp_migrations").first("n"),
		ids.length,
	);
	await migrate(db, true);
	assert.deepEqual(await schema(db), [
		{
			type: "table",
			name: "tp_migrations",
			sql: "CREATE TABLE tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
		},
	]);
	await migrate(db);
	assert.deepEqual(await schema(db), before);
	await db
		.prepare("UPDATE tp_migrations SET checksum='drift' WHERE id='0003'")
		.run();
	await assert.rejects(migrate(db), /Migration checksum mismatch/);
});

test("Better Auth's D1 introspection batch sees the auth tables and unique indexes", async (t) => {
	const { db } = await fresh(t);
	await migrate(db);
	const tables = ["user", "session", "account", "verification"];
	const info = await db.batch(
		tables.map((name) =>
			db.prepare("SELECT * FROM pragma_table_info(?)").bind(name),
		),
	);
	for (const [i, result] of info.entries())
		assert.ok(result.results.length > 0, tables[i]);
	assert.ok(info[0].results.some((c) => c.name === "email"));
	const [indexes] = await db.batch([db.prepare("PRAGMA index_list('user')")]);
	const unique = indexes.results
		.filter((r) => r.unique === 1)
		.map((r) => r.name);
	const [columns] = await db.batch(
		unique.map((name) => db.prepare(`PRAGMA index_info('${name}')`)),
	);
	assert.ok(columns.results.some((c) => c.name === "email"));
});

test("Studio pals fixture covers every role and lifecycle state and seeds once", async (t) => {
	const empty = await fresh(t);
	assert.equal(await seeded(empty.db), false);
	await migrate(empty.db);
	assert.equal(await seeded(empty.db), false);
	assert.equal(await complete(empty.db), false);
	const { mf, db, fixture } = await studio();
	assert.equal(await complete(db), true);
	const all = (sql) =>
		db
			.prepare(sql)
			.all()
			.then((r) => r.results);
	assert.deepEqual(
		await all(
			"SELECT role,count(*) n FROM tp_members GROUP BY role ORDER BY role",
		),
		[
			{ role: "admin", n: 1 },
			{ role: "member", n: 2 },
			{ role: "revoked", n: 1 },
		],
	);
	assert.deepEqual(
		await all("SELECT u.email,u.name FROM user u ORDER BY email"),
		Object.values(people)
			.filter((p) => p.name)
			.map(({ email, name }) => ({ email, name }))
			.sort((a, b) => a.email.localeCompare(b.email)),
	);
	const state = Object.fromEntries(
		(await all("SELECT id,published,head,client,agent FROM tp_posts")).map(
			(r) => [r.id, r],
		),
	);
	const { posts } = fixture;
	assert.equal(state[posts.harbour].published, 2);
	assert.equal(state[posts.tide].published, 1);
	assert.equal(state[posts.samples].published, null);
	assert.equal(state[posts.timetable].published, null);
	assert.deepEqual(
		[state[posts.agent].client, state[posts.agent].agent],
		["notes", "Pico"],
	);
	const count = (sql) => db.prepare(sql).first("n");
	assert.equal(
		await count(
			"SELECT count(*) n FROM tp_publications WHERE action='withdraw'",
		),
		1,
	);
	assert.equal(await count("SELECT count(*) n FROM tp_checkpoints"), 3);
	assert.equal(await count("SELECT count(*) n FROM tp_comments"), 2);
	assert.equal(await count("SELECT count(*) n FROM tp_stars"), 1);
	assert.equal(await count("SELECT count(*) n FROM tp_bookmarks"), 1);
	assert.equal(await count("SELECT count(*) n FROM tp_editors"), 1);
	assert.equal(await count("SELECT count(*) n FROM tp_assets"), 1);
	assert.ok((await count("SELECT count(*) n FROM tp_inbox")) > 0);
	assert.equal(
		await count(
			"SELECT count(*) n FROM tp_invitations WHERE accepted IS NULL AND cancelled IS NULL",
		),
		1,
	);
	assert.equal(await seeded(db), true);
	const tables = (
		await all(
			"SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
		)
	)
		.map((r) => r.name)
		// The copies in Git go on in the background, whatever the fixture does.
		.filter((name) => !["tp_repositories", "tp_commits", "tp_asset_hashes"].includes(name));
	const snapshot = async () =>
		Object.fromEntries(
			await Promise.all(
				tables.map(async (n) => [
					n,
					await count(`SELECT count(*) n FROM "${n}"`),
				]),
			),
		);
	const before = await snapshot();
	assert.equal(await studioPals(mf), null);
	assert.deepEqual(await snapshot(), before);
	const { origin } = await mf.ready;
	const guest = await fetch(origin + "/public");
	assert.equal(guest.status, 200);
	const listing = await guest.text();
	assert.match(listing, /A fold through the harbour/);
	assert.match(listing, /海と川を刷り分ける/);
	assert.doesNotMatch(listing, /Paper samples|Old ferry timetable/);
});

test("quick sign-in creates real sessions for active synthetic members only", async () => {
	const { mf } = await studio();
	const { origin } = await mf.ready;
	for (const who of ["admin", "member", "editor"]) {
		const cookie = (await signIn(mf, who))
			.map((c) => c.split(";")[0])
			.join("; ");
		const account = await fetch(origin + "/account", { headers: { cookie } });
		assert.equal(account.status, 200);
		assert.match(await account.text(), new RegExp(people[who].name));
	}
	await assert.rejects(signIn(mf, "revoked"), /Unknown identity/);
	await assert.rejects(signIn(mf, "nobody"), /Unknown identity/);
	const anonymous = await fetch(origin + "/", { redirect: "manual" });
	assert.equal(anonymous.status, 200);
	assert.match(await anonymous.text(), /data-reader="guest"/);
});

test("Slack sink delivers each first publication through the runtime simulation", async () => {
	const { mf, db } = await studio();
	const delivered = await drainSlack(mf);
	const texts = delivered
		.filter((d) => d.status.startsWith("simulated:"))
		.map((d) => d.message.text.split("\n")[0])
		.sort();
	assert.ok(texts.length >= 3, JSON.stringify(delivered));
	for (const d of delivered.filter((d) => d.message)) {
		assert.equal(d.message.channel, "fixture-news");
		assert.match(d.message.link, /^http:\/\/127\.0\.0\.1:\d+\/\?view=post&id=/);
		assert.equal(d.message.mrkdwn, false);
	}
	assert.ok(
		delivered.some((d) => / · AI · /.test(d.message?.text ?? "")),
		"agent post attributed",
	);
	assert.equal(
		await db
			.prepare("SELECT count(*) n FROM tp_outbox WHERE status='pending'")
			.first("n"),
		0,
	);
	assert.deepEqual(await drainSlack(mf), []);
	assert.match(formatSlack(delivered[0]), /^Slack #fixture-news/);
});

test("revision, publication and public-release triggers", async () => {
	// Runs after the read-only fixture checks: it revokes and disables public reading.
	const { db, fixture } = await studio();
	const harbour = fixture.posts.harbour;
	const insert = (version, actor) =>
		db
			.prepare(
				"INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live) VALUES(?,?,?,'t','','','b','[]',0)",
			)
			.bind(harbour, version, actor)
			.run();
	await assert.rejects(insert(3, fixture.ids.admin), /not committed/);
	// As for a post whose earlier versions are still being copied.
	await db.prepare("UPDATE tp_repositories SET switched=0 WHERE post=?").bind(harbour).run();
	await assert.rejects(insert(9, fixture.ids.admin), /stale revision/);
	await assert.rejects(insert(3, fixture.ids.revoked), /unavailable/);
	await assert.rejects(
		insert(2, fixture.ids.admin),
		/UNIQUE constraint failed: tp_versions/,
	);
	const firsts = (
		await db
			.prepare(
				"SELECT first_seq FROM tp_posts WHERE first_seq IS NOT NULL ORDER BY first_seq",
			)
			.all()
	).results.map((r) => r.first_seq);
	assert.deepEqual(firsts, [1, 2, 3, 4, 5]);
	const log = (generation, action) =>
		db
			.prepare(
				"INSERT INTO tp_public_log(generation,actor,action) VALUES(?,?,?)",
			)
			.bind(generation, fixture.ids.admin, action)
			.run();
	const generation = await db
		.prepare("SELECT generation FROM tp_public_site")
		.first("generation");
	await assert.rejects(log(generation + 1, "revoke"), /invalid decision/);
	await log(generation + 1, "disable");
	assert.deepEqual(
		await db.prepare("SELECT enabled,generation FROM tp_public_site").first(),
		{
			enabled: 0,
			generation: generation + 1,
		},
	);
});

test("outbound requests fail closed unless a test supplies a simulated provider", async (t) => {
	const mf = await worker(false, undefined, [], {
		id: "fixture.apps.googleusercontent.com",
		secret: "fixture-only",
	});
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	const { origin } = await mf.ready;
	await seed(mf, "Synthetic Admin");
	const start = await post(mf, { action: "google", back: "/" });
	assert.equal(start.status, 303);
	const params = new URL(start.headers.get("location")).searchParams;
	const callback = await fetch(
		origin +
			"/api/auth/callback/google?" +
			new URLSearchParams({ state: params.get("state"), code: "mock-code" }),
		{
			redirect: "manual",
			headers: {
				cookie: start.headers
					.getSetCookie()
					.map((c) => c.split(";")[0])
					.join("; "),
			},
		},
	);
	assert.equal(
		callback.headers.get("location"),
		"/account?google=failed&back=%2F",
	);
	assert.ok(
		mf.blocked.includes("oauth2.googleapis.com"),
		JSON.stringify(mf.blocked),
	);
});

test("dev-server Google simulation connects, then signs in, through the helper", async (t) => {
	const google = googleSimulation();
	const mf = await worker(false, undefined, [], google);
	t.after(() => mf.dispose());
	await migrate(await mf.getD1Database("DB"));
	const { origin } = await mf.ready;
	await seed(mf, people.admin.name);
	const admin = (await signIn(mf, "admin")).map(c => c.split(";")[0]).join("; ");
	const helper = new URL(await quickSignIn(mf, { google }));
	t.after(() => mf.quickSignIn.close());
	const jar = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]);
	const via = async (path, cookie = "") => {
		const hop = await fetch(new URL(path, helper), {
			redirect: "manual",
			headers: { cookie },
		});
		assert.equal(hop.status, 303, await hop.clone().text());
		const location = hop.headers.get("location");
		assert.ok(location.startsWith(origin + callback), location);
		return fetch(location, {
			redirect: "manual",
			headers: { cookie: [cookie, ...jar(hop)].filter(Boolean).join("; ") },
		});
	};
	assert.match(
		await (await fetch(helper)).text(),
		/Google sign-in \(simulated\)/,
	);
	assert.equal(
		(await via("/google/as/admin")).headers.get("location"),
		"/account?step=connect",
	);
	assert.equal(
		(await via("/google/connect/admin", admin)).headers.get("location"),
		"/account",
	);
	const signedIn = await via("/google/as/admin");
	assert.equal(signedIn.headers.get("location"), "/");
	const session = jar(signedIn).join("; ");
	assert.match(session, /session_token/);
	assert.match(
		await (
			await fetch(origin + "/account", { headers: { cookie: session } })
		).text(),
		/Kit Vale/,
	);
	assert.equal(
		(await fetch(new URL("/google/as/revoked", helper))).status,
		400,
	);
});

test("fixture helpers never reach the packed tarballs or a generated app", () => {
	const markers = [
		/tp-local-quick-signin/,
		/quick-signin/,
		/Local quick sign-in/,
		/\/google\/(?:as|connect)\//,
		/studio-pals/,
		/Studio pals/,
		/scripts\/fixtures/,
		/drainSlack|googleSimulation/,
		/sora@example\.test/,
	];
	const work = mkdtempSync(join(tmpdir(), "fixture-boundary-"));
	try {
		const scan = (root) => {
			const walk = (dir) =>
				readdirSync(dir).flatMap((name) => {
					const path = join(dir, name);
					return statSync(path).isDirectory() ? walk(path) : [path];
				});
			const files = walk(root);
			for (const file of files) {
				const text = readFileSync(file, "latin1");
				for (const marker of markers) assert.doesNotMatch(text, marker, file);
			}
			return files.length;
		};
		// Exactly what release packing stages and verifies (scripts/release/pack.mjs).
		const out = join(work, "out");
		mkdirSync(out);
		const pair = packPair(out);
		let scanned = 0;
		for (const pack of pair) {
			const dir = join(work, pack.name.split("/").at(-1));
			mkdirSync(dir);
			execFileSync("tar", ["-xzf", join(out, pack.filename), "-C", dir]);
			scanned += scan(dir);
		}
		execFileSync(
			process.execPath,
			[
				join(
					work,
					"create-zudo-team-posts/package/bin/create-zudo-team-posts.js",
				),
				"generated",
				"--yes",
				"--no-install",
				"--no-git",
			],
			{ cwd: work, stdio: "ignore" },
		);
		const generated = scan(join(work, "generated"));
		assert.ok(generated > 5 && scanned > 50, `${scanned} ${generated}`);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
});

// Exercise the local backup path with articles from the actual saving code.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { splitExport } from "../ops/split-export.mjs";
import { worker } from "../scripts/local.mjs";
import { setup } from "./git-fixture.mjs";

async function mirror(s, id, root) {
	const name = await s.repository(id);
	const path = join(root, name + ".git");
	execFileSync("git", [
		"init",
		"--bare",
		"--quiet",
		"--object-format=sha1",
		path,
	]);
	const write = (oid) => {
		const { type, content } = s.remote.object(name, oid);
		const stored = execFileSync(
			"git",
			["--git-dir", path, "hash-object", "-w", "-t", type, "--stdin"],
			{ input: content },
		);
		assert.equal(stored.toString().trim(), oid);
	};
	for (const { oid, text } of s.commits(name)) {
		const tree = text.match(/^tree ([0-9a-f]{40})/)[1];
		for (const entry of await s.remote.reader.readTree({ name }, tree))
			write(entry.id);
		write(tree);
		write(oid);
	}
}

test("a restore can recover literal escapes from a local mirror before it emits SQL", async (t) => {
	const s = await setup(t);
	const dir = mkdtempSync(join(tmpdir(), "tp mirrors "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const published = "港\nconst separator = '\\n';\n";
	const latest =
		"先頭\0\uFDD0\nconst cr = '\\r';\n" + "日本語🐟".repeat(8000) + "\\n";
	const id = await s.commit(undefined, "Older version in Git");
	await s.commit(id, published);
	await s.kit.publish(id, { head: 2, key: crypto.randomUUID() });
	await s.commit(id, latest);
	await s.run(
		"UPDATE tp_versions SET body='',in_git=1 WHERE seq IN (SELECT seq FROM tp_old_texts)",
	);
	await s.type(id, "Unsaved changes");
	await mirror(s, id, dir);
	// Older installations also kept CRLF in posts. The current editor normalizes it.
	const legacy = "Line one\r\nwith literal \\r and \\n\r\n";
	const oldId = await s.save(undefined, legacy);
	await s.copy();
	await mirror(s, oldId, dir);
	const [lines] = await s.db
		.prepare("PRAGMA miniflare_d1_export(?,?,?);")
		.bind(0, 0)
		.raw();
	const sql = lines.join("\n");
	const file = join(dir, "export.sql");
	writeFileSync(file, sql);
	const run = (path) =>
		spawnSync(
			process.execPath,
			["ops/split-export.mjs", file, "--with-git", path],
			{ encoding: "utf8", maxBuffer: 3_000_000 },
		);
	const absent = run(join(dir, "missing"));
	assert.equal(absent.status, 1);
	assert.equal(absent.stdout, "");
	assert.match(absent.stderr, /local mirror/);
	assert.doesNotMatch(absent.stderr, /separator|Unsaved changes/);
	const simple = new DatabaseSync(":memory:");
	t.after(() => simple.close());
	simple.exec([...splitExport(sql)].join("\n"));
	assert.notEqual(
		simple.prepare("SELECT body FROM tp_versions WHERE version=2").get().body,
		published,
	);
	const checked = run(dir);
	assert.equal(checked.status, 0, checked.stderr);
	assert.match(checked.stderr, /checked: 3.*recovered from Git: 3/);
	const statements = [...splitExport(sql, { mirrors: dir })];
	assert.equal(checked.stdout, statements.join("\n") + "\n");
	assert.ok(
		statements.every((statement) => Buffer.byteLength(statement) < 100_000),
	);
	const empty = await worker();
	t.after(() => empty.dispose());
	const fresh = await empty.getD1Database("DB");
	await fresh.batch(statements.map((text) => fresh.prepare(text)));
	assert.deepEqual(
		(
			await fresh
				.prepare("SELECT body,in_git FROM tp_versions ORDER BY seq")
				.all()
		).results,
		[
			{ body: "", in_git: 1 },
			{ body: published, in_git: 0 },
			{ body: latest, in_git: 0 },
			{ body: legacy, in_git: 0 },
		],
	);
	assert.equal(
		await fresh
			.prepare("SELECT body FROM tp_drafts WHERE post=?")
			.bind(id)
			.first("body"),
		"Unsaved changes",
	);
	const post = await s.as(s.admin, {}, { ...s.env, DB: fresh }).draft(id);
	assert.equal(post.fields.body, "Unsaved changes");
	assert.equal(post.headFields.body, latest);
	assert.equal(post.publishedFields.body, published);
	const saved = await s.stored(id);
	const corrupt = sql.replace(saved.at(-1).digest, "0".repeat(64));
	assert.throws(
		() => splitExport(corrupt, { mirrors: dir }).next(),
		/checksum differs/,
	);
	const wrong = sql.replaceAll("const separator", "different text");
	assert.throws(
		() => splitExport(wrong, { mirrors: dir }).next(),
		/other than D1/,
	);
	const unverified = sql + "\nUPDATE tp_commits SET verified=0;";
	assert.throws(
		() => splitExport(unverified, { mirrors: dir }).next(),
		/unverified Git record/,
	);
	const wrongHeader = sql.replaceAll("Harbour notes", "Changed title");
	assert.throws(
		() => splitExport(wrongHeader, { mirrors: dir }).next(),
		/metadata differs/,
	);
	const missing = sql + "\nUPDATE tp_posts SET head=99;";
	assert.throws(
		() => splitExport(missing, { mirrors: dir }).next(),
		/latest or published/,
	);
});

test("the editor opens the restored Save and keeps a later edit even if its export looks identical", async (t) => {
	const s = await setup(t);
	const dir = mkdtempSync(join(tmpdir(), "tp editor mirrors "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const saved = "例\nconst n = '\\n';";
	const edited = saved.replace("\\n", "\n");
	const kept = await s.commit(undefined, saved, "Save code example");
	const later = await s.commit(undefined, saved);
	await s.type(later, edited);
	await mirror(s, kept, dir);
	await mirror(s, later, dir);
	const [lines] = await s.db
		.prepare("PRAGMA miniflare_d1_export(?,?,?);")
		.bind(0, 0)
		.raw();
	const sql = lines.join("\n");
	assert.throws(
		() =>
			splitExport(sql + "\nUPDATE tp_commits SET trailers='[]';", {
				mirrors: dir,
			}).next(),
		/final newline marker differs from Git/,
	);
	const reload = async (dump, editors, uncertain) => {
		const empty = await worker();
		t.after(() => empty.dispose());
		const db = await empty.getD1Database("DB");
		let stats;
		const report = (result) => {
			stats = result;
		};
		const statements = [...splitExport(dump, { mirrors: dir, report })];
		await db.batch(statements.map((text) => db.prepare(text)));
		assert.deepEqual(stats, { checked: 2, recovered: 2, editors, uncertain });
		return s.as(s.admin, {}, { ...s.env, DB: db });
	};
	const restored = await reload(sql, 1, 1);
	const clean = await restored.draft(kept);
	assert.equal(clean.headFields.body, saved);
	assert.equal(clean.fields.body, saved);
	const dirty = await restored.draft(later);
	assert.equal(dirty.headFields.body, saved);
	assert.equal(dirty.fields.body, edited);
	const missing = await reload(sql + "\nDELETE FROM tp_requests;", 0, 2);
	const ambiguous = await missing.draft(kept);
	assert.equal(ambiguous.headFields.body, saved);
	assert.equal(ambiguous.fields.body, edited);
});

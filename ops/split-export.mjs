#!/usr/bin/env node
// D1 refuses SQL statements over 100,000 bytes, but `wrangler d1 export` writes a row with a long text as
// one statement. This writes the same database as shorter statements:
//   node split-export.mjs team-posts.sql > restore.sql
//   node split-export.mjs team-posts.sql --with-git ./mirrors > restore.sql
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

/** Characters in one statement. UTF-8 needs up to 3 bytes for each, and doubled quotes 2. */
const PIECE = 20_000;
const name = (text) => `"${text.replaceAll('"', '""')}"`;
const literal = (value, zero) => {
	if (value === null) return "NULL";
	if (value instanceof Uint8Array)
		return `X'${Buffer.from(value).toString("hex")}'`;
	if (typeof value !== "string") return String(value);
	const text = `'${value.replaceAll("'", "''")}'`;
	return value.includes(zero) ? `replace(${text},'${zero}',char(0))` : text;
};
/** Stands for a zero character, at which SQLite stops reading. Unicode has 32 characters for such a use. */
function standIn(sql) {
	for (let code = 0xfdd0; code < 0xfdf0; code++) {
		const character = String.fromCharCode(code);
		if (!sql.includes(character)) return character;
	}
	throw Error(
		"The export contains every character that could stand for a zero character",
	);
}
/** Parts of a text that never cut a character in two. */
function pieces(text) {
	const parts = [];
	for (let at = 0; at < text.length; ) {
		let end = at + PIECE;
		if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end++;
		parts.push(text.slice(at, end));
		at = end;
	}
	return parts;
}

const finalNewline = "Team-Posts-Final-Newline";

function readGit(mirror, args) {
	return spawnSync(
		"git",
		["--no-replace-objects", "--git-dir=" + mirror, ...args],
		{
			env: {
				PATH: process.env.PATH,
				GIT_ALLOW_PROTOCOL: "",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_NO_LAZY_FETCH: "1",
			},
		},
	);
}

// A D1 dump can encode both a real line break and the two characters \n in
// the same way. Never guess which one the author wrote. Check the exact Git
// file for every retained version before the first line of SQL is emitted.
function savedTexts(db, mirrors, zero) {
	const corrections = new Map();
	if (
		db
			.prepare(
				"SELECT 1 FROM tp_posts p WHERE (p.head>0 AND NOT EXISTS " +
					"(SELECT 1 FROM tp_versions v WHERE v.post=p.id AND v.version=p.head AND v.in_git=0)) " +
					"OR (p.published IS NOT NULL AND NOT EXISTS " +
					"(SELECT 1 FROM tp_versions v WHERE v.post=p.id AND v.version=p.published AND v.in_git=0)) LIMIT 1",
			)
			.get()
	)
		throw Error("A latest or published version is missing from the export");
	const rows = db.prepare(
		"SELECT v.seq,v.title,v.summary,v.topic,v.body,r.repository_key,r.generation," +
			"c.commit_oid,c.digest,c.trailers,c.verified FROM tp_versions v " +
			"LEFT JOIN tp_repositories r ON r.post=v.post " +
			"LEFT JOIN tp_commits c ON c.post=v.post AND c.version=v.version " +
			"WHERE v.in_git=0 ORDER BY v.seq",
	);
	rows.setReadBigInts(true);
	let checked = 0;
	for (const row of rows.iterate()) {
		const fail = (reason) => {
			throw Error("Saved version seq " + row.seq + ": " + reason);
		};
		if (
			row.verified !== 1n ||
			!/^tp-[a-f0-9]{32}$/.test(row.repository_key) ||
			!/^[1-9][0-9]{0,3}$/.test(String(row.generation)) ||
			!/^[a-f0-9]{40}$/.test(row.commit_oid)
		)
			fail("missing or unverified Git record");
		const name = row.repository_key + "-g" + row.generation + ".git";
		const mirror = resolve(mirrors, name);
		const result = readGit(mirror, [
			"cat-file",
			"blob",
			row.commit_oid + ":article.md",
		]);
		if (result.error || result.status !== 0)
			fail("cannot read the article from the local mirror");
		const file = result.stdout;
		if (createHash("sha256").update(file).digest("hex") !== row.digest)
			fail("Git file checksum differs");
		const original = (text) => text.replaceAll(zero, "\0");
		const header =
			"---\n" +
			["title", "summary", "topic"]
				.map((key) => key + ": " + JSON.stringify(original(row[key])) + "\n")
				.join("") +
			"---\n";
		const article = file.toString("utf8");
		if (
			!Buffer.from(article).equals(file) ||
			!article.startsWith(header) ||
			!article.endsWith("\n")
		)
			fail("Git file or article metadata differs");
		let trailers;
		try {
			trailers = JSON.parse(row.trailers);
		} catch {
			fail("invalid Git trailers");
		}
		if (
			!Array.isArray(trailers) ||
			trailers.some((item) => typeof item?.key !== "string")
		)
			fail("invalid Git trailers");
		const added = trailers.filter(({ key }) => key === finalNewline);
		if (added.length > 1 || (added.length && added[0].value !== "added"))
			fail("unknown final newline marker");
		const commit = readGit(mirror, [
			"show",
			"--no-patch",
			"--no-notes",
			"--no-show-signature",
			`--format=format:%H%n%(trailers:key=${finalNewline},valueonly)`,
			row.commit_oid + "^{commit}",
		]);
		if (commit.error || commit.status !== 0)
			fail("cannot read the commit from the local mirror");
		const marker = added.length ? "added\n" : "";
		if (commit.stdout.toString("utf8") !== `${row.commit_oid}\n${marker}`)
			fail("commit or final newline marker differs from Git");
		const body = article.slice(header.length, added.length ? -1 : undefined);
		if (added.length && body.endsWith("\n"))
			fail("inconsistent final newline marker");
		if (body !== original(row.body)) {
			let exported = body;
			if (body.includes("\r")) exported = exported.replaceAll("\\r", "\r");
			if (body.includes("\n")) exported = exported.replaceAll("\\n", "\n");
			if (exported !== original(row.body) || body.includes(zero))
				fail("text differs for reasons other than D1 line endings");
			corrections.set(row.seq, body.replaceAll("\0", zero));
		}
		checked++;
	}
	return { checked, corrections, ...savedEditors(db, corrections) };
}

// The editor opens the member's draft first. A later edit can look exactly
// like the damaged export. Only the receipt of Save ties this revision to
// the version. Compare the same fields as memberLifecycle.checkpoint.
const editorKey = (row) => JSON.stringify([row.post, row.member]);
function savedEditors(db, corrections) {
	const editors = new Map();
	const matching = new Set();
	if (!corrections.size) return { editors, uncertain: 0 };
	const rows = db.prepare(
		"SELECT v.seq,v.version,d.post,d.member,d.revision,c.name,c.notes,r.digest " +
			"FROM tp_drafts d JOIN tp_versions v ON v.post=d.post AND v.version=d.base AND v.actor=d.member " +
			"LEFT JOIN tp_requests r ON r.owner=d.member AND r.client='' AND r.post=v.post AND r.version=v.version " +
			"LEFT JOIN tp_checkpoints c ON c.revision=v.seq " +
			"WHERE d.title=v.title AND d.summary=v.summary AND d.topic=v.topic AND d.body=v.body",
	);
	rows.setReadBigInts(true);
	for (const row of rows.iterate()) {
		if (!corrections.has(row.seq)) continue;
		matching.add(editorKey(row));
		const receipt = JSON.stringify([
			"checkpoint",
			row.post,
			Number(row.version) - 1,
			Number(row.revision),
			{ name: row.name ?? "", notes: row.notes ?? "" },
		]);
		if (createHash("sha256").update(receipt).digest("hex") === row.digest)
			editors.set(editorKey(row), corrections.get(row.seq));
	}
	return { editors, uncertain: matching.size - editors.size };
}

export function* splitExport(sql, { mirrors, report } = {}) {
	const db = new DatabaseSync(":memory:", {
		enableForeignKeyConstraints: false,
	});
	try {
		const zero = standIn(sql);
		db.exec(sql.replaceAll("\0", zero));
		const saved = mirrors ? savedTexts(db, mirrors, zero) : null;
		if (saved)
			report?.({
				checked: saved.checked,
				recovered: saved.corrections.size,
				editors: saved.editors.size,
				uncertain: saved.uncertain,
			});
		yield* statements(db, zero, saved);
	} finally {
		db.close();
	}
}

function* statements(db, zero, saved) {
	const schema = db
		.prepare(
			"SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid",
		)
		.all();
	yield "PRAGMA defer_foreign_keys=TRUE;";
	for (const table of schema.filter(({ type }) => type === "table")) {
		if (table.name.startsWith("sqlite_")) continue;
		const target = name(table.name);
		yield table.sql + ";";
		const rows = db.prepare(`SELECT * FROM ${target} ORDER BY rowid`);
		rows.setReadBigInts(true);
		for (const row of rows.iterate()) {
			if (table.name === "tp_versions" && saved?.corrections.has(row.seq))
				row.body = saved.corrections.get(row.seq);
			if (table.name === "tp_drafts" && saved?.editors.has(editorKey(row)))
				row.body = saved.editors.get(editorKey(row));
			const later = [];
			const values = Object.entries(row).map(([column, value]) => {
				if (typeof value !== "string" || value.length <= PIECE)
					return literal(value, zero);
				const [first, ...rest] = pieces(value);
				for (const part of rest)
					later.push([name(column), literal(part, zero)]);
				return literal(first, zero);
			});
			yield `INSERT INTO ${target} (${Object.keys(row).map(name)}) VALUES(${values});`;
			// Rows are written in the order of their row ids, so the last one is the one from before.
			for (const [column, part] of later)
				yield `UPDATE ${target} SET ${column}=${column}||${part} WHERE rowid=(SELECT max(rowid) FROM ${target});`;
		}
	}
	const counters = schema.some(({ name }) => name === "sqlite_sequence")
		? db.prepare("SELECT name,seq FROM sqlite_sequence").all()
		: [];
	if (counters.length) yield "DELETE FROM sqlite_sequence;";
	for (const { name: table, seq } of counters)
		yield `INSERT INTO sqlite_sequence(name,seq) VALUES(${literal(table, zero)},${seq});`;
	// Triggers come last, because they refuse such changes.
	for (const { type, sql: text } of schema)
		if (type !== "table") yield text + ";";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const [file, flag, mirrors, ...extra] = process.argv.slice(2);
	if (
		!file ||
		(flag !== undefined && (flag !== "--with-git" || !mirrors || extra.length))
	)
		throw Error(
			"Usage: node split-export.mjs team-posts.sql [--with-git ./mirrors]",
		);
	const report = ({ checked, recovered, editors, uncertain }) =>
		console.error(
			"Saved versions checked: " +
				checked +
				". Texts recovered from Git: " +
				recovered +
				". Saved editor copies recovered: " +
				editors +
				". Similar drafts left unchanged for review: " +
				uncertain +
				". Unsaved text and comments are not checked.",
		);
	for (const statement of splitExport(readFileSync(file, "utf8"), {
		mirrors,
		report,
	}))
		writeSync(1, statement + "\n");
}

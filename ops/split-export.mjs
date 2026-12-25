#!/usr/bin/env node
// D1 refuses SQL statements over 100,000 bytes, but `wrangler d1 export` writes a row with a long text as
// one statement. This writes the same database as shorter statements:
//   node split-export.mjs team-posts.sql > restore.sql
import { readFileSync, writeSync } from "node:fs";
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
	throw Error("The export contains every character that could stand for a zero character");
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

export function* splitExport(sql) {
	const db = new DatabaseSync(":memory:", {
		enableForeignKeyConstraints: false,
	});
	const zero = standIn(sql);
	db.exec(sql.replaceAll("\0", zero));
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
			const later = [];
			const values = Object.entries(row).map(([column, value]) => {
				if (typeof value !== "string" || value.length <= PIECE)
					return literal(value, zero);
				const [first, ...rest] = pieces(value);
				for (const part of rest) later.push([name(column), literal(part, zero)]);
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
	db.close();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
	for (const statement of splitExport(readFileSync(process.argv[2], "utf8")))
		writeSync(1, statement + "\n");

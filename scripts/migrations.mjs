import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { migrations } from "../packages/zudo-team-posts/src/migrations.ts";

const folder = "packages/zudo-team-posts/migrations/";
export const migrationFile = (name) => readFileSync(folder + name, "utf8");

/** Throws when the list in migrations.ts and the SQL files disagree. */
export function checkMigrations(
	list = migrations,
	read = migrationFile,
	files = readdirSync(folder),
) {
	for (const { id, up, down, checksum } of list) {
		const actual = createHash("sha256")
			.update(read(up))
			.update(read(down))
			.digest("hex");
		if (actual !== checksum)
			throw Error(
				`Migration ${id} does not match its checksum in src/migrations.ts. A released migration must not change: restore it and add a new one. Only for a migration that was never released, set the checksum to ${actual}.`,
			);
	}
	const listed = list.flatMap(({ up, down }) => [up, down]);
	const ids = list.map(({ id }) => id);
	if (ids.some((id, i) => i > 0 && id <= ids[i - 1]))
		throw Error("List the migrations in src/migrations.ts in ascending order");
	const extra = files.filter((file) => !listed.includes(file));
	if (extra.length)
		throw Error("Add to src/migrations.ts: " + extra.sort().join(", "));
}

if (import.meta.main) checkMigrations();

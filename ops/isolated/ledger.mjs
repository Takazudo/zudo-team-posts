// Build a reviewable plan. Execution belongs to the operator.
import { migrations } from "../../packages/zudo-team-posts/src/migrations.ts";
import { checkMigrations, migrationFile } from "../../scripts/migrations.mjs";
export const ledger =
	"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)";
export function plan(rows) {
	checkMigrations();
	const steps = migrations.map((step) => {
		const { id, checksum } = step;
		const up = migrationFile(step.up),
			down = migrationFile(step.down);
		return {
			id,
			checksum,
			up: [
				...up.split("\n-- next\n"),
				`INSERT INTO tp_migrations VALUES ('${id}','${checksum}')`,
			],
			down: [
				...down.split("\n-- next\n"),
				`DELETE FROM tp_migrations WHERE id='${id}'`,
			],
		};
	});
	for (const [i, row] of rows.entries()) {
		if (row.id !== steps[i]?.id || row.checksum !== steps[i].checksum)
			throw Error("Migration history mismatch");
	}
	return {
		apply: steps.slice(rows.length).flatMap((x) => x.up),
		rollback: steps
			.slice(0, rows.length)
			.reverse()
			.flatMap((x) => x.down),
	};
}

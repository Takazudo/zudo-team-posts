// Build a reviewable plan. Execution belongs to the operator.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
export const ledger =
	"CREATE TABLE IF NOT EXISTS tp_migrations(id TEXT PRIMARY KEY, checksum TEXT NOT NULL)";
export function plan(rows) {
	const steps = ["0001", "0002", "0003", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013"].map((id) => {
		const read = (suffix) =>
			readFileSync(
				`packages/zudo-team-posts/migrations/${id}${suffix}.sql`,
				"utf8",
			);
		const up = read(""),
			down = read(".down");
		const checksum = createHash("sha256").update(up).update(down).digest("hex");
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

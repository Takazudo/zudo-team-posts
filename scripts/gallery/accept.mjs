// Promotes reviewed captures from a visual run (local dist/visual or an
// unzipped CI artifact) into tests/visual/baselines. Dry run unless --reviewed.
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const reviewed = args.includes("--reviewed");
const [from = "dist/visual", ...only] = args.filter((a) => !a.startsWith("--"));
const captures = readdirSync(from)
	.filter((f) => /^report-\d+\.json$/.test(f))
	.flatMap((f) => JSON.parse(readFileSync(`${from}/${f}`, "utf8")).captures)
	.filter((c) => ["new", "changed", "size", "within"].includes(c.status))
	.filter((c) => !only.length || only.includes(c.screen));
for (const c of captures) {
	console.log(`${reviewed ? "accept" : "would accept"} ${c.status} ${c.name}`);
	if (!reviewed) continue;
	const target = `tests/visual/baselines/${c.name}`;
	mkdirSync(dirname(target), { recursive: true });
	copyFileSync(`${from}/actual/${c.name}`, target);
}
console.log(
	reviewed
		? `Accepted ${captures.length} captures.`
		: `${captures.length} captures. Inspect ${from}/index.html, then rerun with --reviewed.`,
);

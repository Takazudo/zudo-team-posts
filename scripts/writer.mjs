import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const result = await build({
	entryPoints: ["scripts/writing/client.ts"],
	bundle: true,
	metafile: true,
	write: false,
	// Extensions must share a single CodeMirror state and view instance.
	alias: Object.fromEntries(
		["state", "view", "commands", "language", "search"].map((name) => {
			const id = "@codemirror/" + name;
			return [id, fileURLToPath(import.meta.resolve(id))];
		}),
	),
	format: "iife",
	target: "es2022",
	minify: true,
	legalComments: "eof",
});
const preference = (
	await build({
		entryPoints: ["scripts/writing/preference.ts"],
		bundle: true,
		write: false,
		format: "iife",
		target: "es2022",
		minify: true,
	})
).outputFiles[0].text;
const preferenceHash =
	"sha256-" + createHash("sha256").update(preference).digest("base64");
const notices = new Map();
for (const file of Object.keys(result.metafile.inputs)) {
	const path = file.match(/^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//);
	if (!path || notices.has(path[2])) continue;
	const license = readdirSync(path[1]).find((name) =>
		/^licen[cs]e(?:\..*)?$/i.test(name),
	);
	if (!license) throw Error("Missing license for " + path[2]);
	notices.set(path[2], readFileSync(path[1] + "/" + license, "utf8"));
}
const credits = Array.from(
	notices,
	([name, license]) => name + "\n" + license,
).join("\n");
const source =
	result.outputFiles[0].text +
	"\n/*! " +
	credits.replaceAll("*/", "* /") +
	" */\n";
const hash = "sha256-" + createHash("sha256").update(source).digest("base64");
writeFileSync(
	"packages/zudo-team-posts/src/writerbundle.ts",
	"export const preferenceCode:string=" +
		JSON.stringify(preference) +
		";\nexport const preferenceHash:string=" +
		JSON.stringify(preferenceHash) +
		";\nexport const writerCode:string=" +
		JSON.stringify(source).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const writerHash:string=" +
		JSON.stringify(hash) +
		";\n",
);

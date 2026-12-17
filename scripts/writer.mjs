import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const editorBuild = (entry) =>
	build({
		entryPoints: [entry],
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
const result = await editorBuild("scripts/writing/client.ts");
const comment = await editorBuild("scripts/writing/comment.ts");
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
function withCredits(output) {
	const notices = new Map();
	for (const file of Object.keys(output.metafile.inputs)) {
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
	return (
		output.outputFiles[0].text +
		"\n/*! " +
		credits.replaceAll("*/", "* /") +
		" */\n"
	);
}
const digest = (code) =>
	"sha256-" + createHash("sha256").update(code).digest("base64");
const inbox = (
	await build({
		entryPoints: ["scripts/writing/inbox.ts"],
		bundle: true,
		write: false,
		format: "iife",
		target: "es2022",
		minify: true,
	})
).outputFiles[0].text;
const exported = (name, code) =>
	"export const " +
	name +
	"Code:string=" +
	JSON.stringify(code).replaceAll("$" + "{", "\\u0024{") +
	";\nexport const " +
	name +
	"Hash:string=" +
	JSON.stringify(digest(code)) +
	";\n";
writeFileSync(
	"packages/zudo-team-posts/src/writerbundle.ts",
	exported("preference", preference) +
		exported("writer", withCredits(result)) +
		exported("comment", withCredits(comment)) +
		exported("inbox", inbox),
);

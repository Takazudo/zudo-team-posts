import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { font } from "../packages/zudo-team-posts/src/inter.ts";

const editorBundle = (entry, options) =>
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
		...options,
	});
const result = await editorBundle("scripts/writing/client.ts");
// Every post that opens in place runs this script again. Each new copy of the
// editor would stay in memory, so later runs only call the first one.
const comment = await editorBundle("scripts/writing/comment.ts", {
	banner: {
		js: '"use strict";if(typeof tpComposer=="function")tpComposer();else{',
	},
	footer: { js: "}" },
});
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
const search = (
	await build({
		entryPoints: ["scripts/writing/search.ts"],
		bundle: true,
		write: false,
		format: "iife",
		target: "es2022",
		minify: true,
	})
).outputFiles[0].text;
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
// The reader script embeds this text, so both upload paths share one rule.
const picture = (
	await build({
		entryPoints: ["scripts/writing/picture.ts"],
		bundle: true,
		write: false,
		format: "iife",
		globalName: "picture",
		target: "es2022",
		minify: true,
	})
).outputFiles[0].text.trim();
const preferenceHash =
	"sha256-" + createHash("sha256").update(preference).digest("base64");
// markdown-it/browser is one prebuilt file that already contains these packages.
const prebuilt = {
	"markdown-it": ["entities", "linkify-it", "mdurl", "punycode.js", "uc.micro"],
};
function noticesFor(metafile) {
	const notices = new Map();
	const add = (modules, name) => {
		if (notices.has(name)) return;
		const license = readdirSync(modules + name).find((file) =>
			/^licen[cs]e(?:[-.].*)?$/i.test(file),
		);
		if (!license) throw Error("Missing license for " + name);
		notices.set(name, readFileSync(modules + name + "/" + license, "utf8"));
	};
	for (const file of Object.keys(metafile.inputs)) {
		const path = file.match(/^(.*node_modules\/)((?:@[^/]+\/)?[^/]+)\//);
		if (!path) continue;
		for (const name of [path[2], ...(prebuilt[path[2]] ?? [])])
			add(path[1], name);
	}
	return Array.from(notices, ([name, license]) => name + "\n" + license)
		.join("\n")
		.replaceAll("*/", "* /");
}
const withNotices = (output) =>
	output.outputFiles[0].text + "\n/*! " + noticesFor(output.metafile) + " */\n";
const digest = (text) =>
	"sha256-" + createHash("sha256").update(text).digest("base64");
const commentSource = withNotices(comment);
const commentHash = digest(commentSource);
// A new content gets a new address, so browsers may keep these files for good.
const addressed = (path, content) =>
	path +
	"&v=" +
	createHash("sha256").update(content).digest("hex").slice(0, 16);
const commentPath = addressed(
	"/?view=notifications&asset=comment",
	commentSource,
);
const navigation = await build({
	entryPoints: ["scripts/writing/navigation.ts"],
	bundle: true,
	define: {
		COMMENT_HASH: JSON.stringify(commentHash),
		COMMENT_PATH: JSON.stringify(commentPath),
	},
	metafile: true,
	write: false,
	format: "iife",
	target: "es2022",
	minify: true,
	legalComments: "eof",
});
const source = withNotices(result);
const hash = digest(source);
const navigationSource = withNotices(navigation);
const fontPath = addressed("/?view=font", Buffer.from(font, "base64"));
const typography = `@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url("${fontPath}") format("woff2")}`;
const paths = {
	comment: commentPath,
	font: fontPath,
	inbox: addressed("/?view=notifications&asset=inbox", inbox),
	navigation: addressed("/?view=navigation", navigationSource),
	preference: addressed("/?view=write&action=preference", preference),
	search: addressed("/?view=navigation&asset=search", search),
	typography: addressed("/?view=typography", typography),
	writer: addressed("/?view=write&action=client", source),
};
writeFileSync(
	"packages/zudo-team-posts/src/writerbundle.ts",
	"export const paths=" +
		JSON.stringify(paths) +
		";\nexport const typographyCode:string=" +
		JSON.stringify(typography) +
		";\nexport const pictureCode:string=" +
		JSON.stringify(picture).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const preferenceCode:string=" +
		JSON.stringify(preference) +
		";\nexport const preferenceHash:string=" +
		JSON.stringify(preferenceHash) +
		";\nexport const writerCode:string=" +
		JSON.stringify(source).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const writerHash:string=" +
		JSON.stringify(hash) +
		";\nexport const navigationCode:string=" +
		JSON.stringify(navigationSource).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const navigationHash:string=" +
		JSON.stringify(digest(navigationSource)) +
		";\nexport const commentCode:string=" +
		JSON.stringify(commentSource).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const commentHash:string=" +
		JSON.stringify(commentHash) +
		";\nexport const inboxCode:string=" +
		JSON.stringify(inbox).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const inboxHash:string=" +
		JSON.stringify(digest(inbox)) +
		";\nexport const searchCode:string=" +
		JSON.stringify(search).replaceAll("$" + "{", "\\u0024{") +
		";\nexport const searchHash:string=" +
		JSON.stringify(digest(search)) +
		";\n",
);

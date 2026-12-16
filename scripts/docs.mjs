import { marked } from "marked";
import { buildNavTree } from "@takazudo/zudo-doc/site-schema";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const nav = buildNavTree(
	[{ id: "setup", data: { title: "Local installation" } }],
	"en",
	new Map(),
	(slug) => slug + ".html",
);
mkdirSync("dist/docs", { recursive: true });
const links = nav
	.map((item) => '<a href="' + item.href + '">' + item.label + "</a>")
	.join(" ");
for (const item of nav) {
	const source = readFileSync("docs/" + item.slug + ".md", "utf8");
	const text = marked.parse(source);
	writeFileSync(
		"dist/docs/" + item.href,
		'<!doctype html><meta charset="utf-8"><title>' +
			item.label +
			"</title><nav>" +
			links +
			"</nav><main>" +
			text +
			"</main>",
	);
}
writeFileSync(
	"dist/docs/index.html",
	"<!doctype html><title>Team Posts</title><h1>Team Posts</h1>" + links,
);

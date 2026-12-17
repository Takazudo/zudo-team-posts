import { marked } from "marked";
import { buildNavTree } from "@takazudo/zudo-doc/site-schema";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const nav = buildNavTree(
	[
		{ id: "setup", data: { title: "Local installation" } },
		{ id: "cloudflare", data: { title: "Cloudflare setup" } },
		{
			id: "article-contract",
			data: { title: "Article and migration contract" },
		},
		{ id: "history", data: { title: "Editing history and publication" } },
	],
	"en",
	new Map(),
	(slug) => slug + ".html",
);
const pageURLs = new Map(nav.map((item) => [item.slug + ".md", item.href]));
const links = nav
	.map((item) => '<a href="' + item.href + '">' + item.label + "</a>")
	.join(" ");

function page(title, content) {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>
	body { line-height: 1.55; }
	nav { display: flex; flex-wrap: wrap; gap: .75rem 1rem; margin-block-end: 1rem; }
	main { max-width: 76ch; }
	pre { white-space: pre-wrap; }
	code, th, td { overflow-wrap: anywhere; }
	table { border-collapse: collapse; width: 100%; }
	td, th { padding: .35rem .5rem; border: 1px solid GrayText; text-align: start; vertical-align: top; }
	a:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
</style>
<nav aria-label="Documentation">${links}</nav>
<main>${content}</main>
</html>
`;
}

mkdirSync("dist/docs", { recursive: true });
for (const item of nav) {
	const source = readFileSync("docs/" + item.slug + ".md", "utf8");
	const content = await marked.parse(source, {
		walkTokens(token) {
			if (token.type === "link")
				token.href = pageURLs.get(token.href) ?? token.href;
		},
	});
	writeFileSync("dist/docs/" + item.href, page(item.label, content));
}
writeFileSync(
	"dist/docs/index.html",
	page("Team Posts", "<h1>Team Posts</h1>"),
);

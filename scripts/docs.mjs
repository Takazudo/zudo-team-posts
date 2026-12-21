import { Marked } from "marked";
import { buildNavTree } from "@takazudo/zudo-doc/site-schema";
import {
	copyFileSync,
	readFileSync,
	writeFileSync,
	mkdirSync,
	rmSync,
} from "node:fs";

const summaries = {
	setup: "Run a private example, verify the package and configure options.",
	cloudflare: "Create, deploy and check an isolated Cloudflare installation.",
	"article-contract":
		"Article syntax, storage, media and the migration sequence.",
	history: "Working drafts, checkpoints, publication and restore.",
};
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
	.map((item) => '<a href="/' + item.href + '">' + item.label + "</a>")
	.join(" ");

function page(title, content) {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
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
<nav aria-label="Documentation"><a href="/">Team Posts</a> ${links}</nav>
<main>${content}</main>
</html>
`;
}

// Same anchors as GitHub, so links in the Markdown work in both places.
function slugger() {
	const seen = new Map();
	return (text) => {
		const slug = text
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
			.replace(/\s/g, "-");
		const count = seen.get(slug) ?? 0;
		seen.set(slug, count + 1);
		return count ? slug + "-" + count : slug;
	};
}

// Maintainer notes between these markers stay in the repository only.
function published(source) {
	const text = source.replace(
		/<!-- site:omit -->[\s\S]*?<!-- \/site:omit -->\n*/g,
		"",
	);
	if (text.includes("site:omit")) throw Error("Unbalanced site:omit markers");
	return text;
}

// null: a page this site does not publish. The caller keeps the text only.
function siteHref(href) {
	if (href.startsWith("#")) return href;
	if (/^https?:/.test(href))
		return href.includes("/zudo-team-posts/blob/main/ops/") ? null : href;
	const [file, hash] = href.replace(/^\.\//, "").split("#");
	const target = pageURLs.get(file);
	return target ? "/" + target + (hash ? "#" + hash : "") : null;
}

rmSync("dist/docs", { recursive: true, force: true });
mkdirSync("dist/docs", { recursive: true });
for (const item of nav) {
	const slug = slugger();
	const marked = new Marked({
		renderer: {
			heading({ tokens, depth, text }) {
				const id = slug(text.replace(/[`*]/g, ""));
				return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
			},
			link({ href, tokens }) {
				const target = siteHref(href);
				const label = this.parser.parseInline(tokens);
				return target ? `<a href="${target}">${label}</a>` : label;
			},
		},
	});
	const source = published(readFileSync("docs/" + item.slug + ".md", "utf8"));
	writeFileSync(
		"dist/docs/" + item.href,
		page(item.label + " · Team Posts", await marked.parse(source)),
	);
}
writeFileSync(
	"dist/docs/index.html",
	page(
		"Team Posts",
		"<h1>Team Posts</h1><ul>" +
			nav
				.map(
					(item) =>
						`<li><a href="/${item.href}">${item.label}</a><br>${summaries[item.slug]}</li>`,
				)
				.join("") +
			"</ul>",
	),
);
writeFileSync(
	"dist/docs/404.html",
	page(
		"Page not found · Team Posts",
		'<h1>Page not found</h1><p><a href="/">Open the documentation</a></p>',
	),
);
copyFileSync("examples/local/public/favicon.svg", "dist/docs/favicon.svg");

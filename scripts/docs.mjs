import { Marked } from "marked";
import { siteStyle } from "./site-style.mjs";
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

function page(title, content, current) {
	const links = nav
		.map(
			(item) =>
				`<a href="/${item.href}"${item.href === current ? ' aria-current="page"' : ""}>${item.label}</a>`,
		)
		.join(" ");
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>${title}</title>
<style>${siteStyle}
	@font-face { font-family: Inter; font-weight: 100 900; font-display: swap; src: url("/inter-latin.woff2") format("woff2"); }
	nav { display: flex; flex-wrap: wrap; gap: .25rem 1.25rem; padding: .9rem clamp(1rem, 4vw, 2rem); border-block-end: 1px solid var(--rule); font-size: .9rem; }
	nav a { color: var(--sub); text-decoration: none; }
	nav a:first-child { color: var(--text); font-weight: 700; }
	nav a:hover, nav a[aria-current] { color: var(--key); }
	main { max-width: 52rem; }
	code { padding: .1em .35em; border-radius: 4px; background: var(--soft); font-size: .875em; }
	pre { padding: 1rem; border: 1px solid var(--rule); border-radius: 6px; background: var(--soft); line-height: 1.5; white-space: pre-wrap; }
	pre code { padding: 0; background: none; }
	li + li { margin-block-start: .25rem; }
	.cards { --card: 18rem; }
	.cards li { margin: 0; }
	.cards strong { display: block; }
	.cards span { color: var(--sub); font-size: .9rem; }
	table { width: 100%; border-collapse: collapse; font-size: .9rem; }
	td, th { padding: .5rem .65rem; border: 1px solid var(--rule); text-align: start; vertical-align: top; }
	th { background: var(--soft); }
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
		page(item.label + " · Team Posts", await marked.parse(source), item.href),
	);
}
writeFileSync(
	"dist/docs/index.html",
	page(
		"Team Posts",
		'<h1>Team Posts</h1><ul class="cards">' +
			nav
				.map(
					(item) =>
						`<li><a href="/${item.href}"><strong>${item.label}</strong><span>${summaries[item.slug]}</span></a></li>`,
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
copyFileSync("scripts/studio/inter-latin.woff2", "dist/docs/inter-latin.woff2");
copyFileSync("scripts/studio/NOTICE.txt", "dist/docs/NOTICE.txt");

import { Marked } from "marked";
import { siteStyle } from "./site-style.mjs";
import { buildNavTree } from "@takazudo/zudo-doc/site-schema";
import { authoringGuide } from "../packages/zudo-team-posts/dist/guide.js";
import {
	copyFileSync,
	readFileSync,
	writeFileSync,
	mkdirSync,
	rmSync,
} from "node:fs";

const summaries = {
	notation: "Markdown, notices, tabs and code blocks in articles and comments.",
	setup: "Run a private example, verify the package and configure options.",
	cloudflare: "Create, deploy and check an isolated Cloudflare installation.",
	"article-contract":
		"Article syntax, storage, media and the migration sequence.",
	history: "Unsaved text, saved versions, publication and restore.",
};
const intro = `<h1>zudo-team-posts</h1>
<p class="lead">A team blog where people and AI write together.</p>
<section class="intro" lang="ja">
<div class="hero">
<div>
<h2>チームの発見を、<br>みんなで書き残す。</h2>
<p>zudo-team-posts は、人と AI が一緒に書けるチームブログです。制作中の小さな発見も、次のプロジェクトで読み返せる記事になります。</p>
<p><a class="button" href="https://zudo-team-posts-demo.zudolab.dev/">デモを見る</a> <a href="https://github.com/Takazudo/zudo-team-posts/blob/main/README.md">ソースコード</a></p>
</div>
<img src="/intro.svg" alt="" width="440" height="340">
</div>
<h2>Studio pals の使い方</h2>
<p>架空の制作チーム Studio pals は、プロジェクト「潮見の地図」で散歩マップを制作中。試し刷りで気づいたことを、次の担当者へ記事で引き継ぎます。</p>
<ol>
<li><h3>写真と一緒に書く</h3>ミナが試し刷りの写真を添えて、海と川の色が似て見えた場所を記録します。</li>
<li><h3>人と AI で仕上げる</h3>AI の Pico が比較の要点を整理。ミナがプレビューで確認し、ふたりの署名を添えます。</li>
<li><h3>あとから探す</h3>次の担当者は「印刷」で記事を検索。前回の紙とインクの組み合わせを確かめます。</li>
</ol>
</section>
<h2>Documentation</h2>
`;
const nav = buildNavTree(
	[
		{ id: "notation", data: { title: "Article notation" } },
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
	.lead { margin: -1rem 0 2.5rem; color: var(--sub); font-size: 1.1rem; }
	.intro :is(h2, h3) { word-break: auto-phrase; }
	.hero { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 1.5rem 2.5rem; align-items: center; }
	.hero h2 { margin-block-start: 0; font-size: clamp(1.6rem, 4.5vw, 2.1rem); }
	.hero img { width: 100%; height: auto; border-radius: 12px; background: #f7f1ea; }
	.button { display: inline-block; margin-inline-end: .75rem; padding: .5rem 1rem; border-radius: 6px; background: var(--key); color: var(--base); font-weight: 600; text-decoration: none; }
	.intro ol { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 1rem 2rem; margin: 1.5rem 0 0; padding: 0; list-style: none; counter-reset: step; }
	.intro li { margin: 0; padding-block-start: .75rem; border-block-start: 2px solid var(--rule); counter-increment: step; }
	.intro h3 { margin: 0 0 .25rem; }
	.intro h3::before { content: counter(step) ". "; color: var(--key); }
	table { width: 100%; border-collapse: collapse; font-size: .9rem; }
	td, th { padding: .5rem .65rem; border: 1px solid var(--rule); text-align: start; vertical-align: top; }
	th { background: var(--soft); }
</style>
<nav aria-label="Documentation"><a href="/">zudo-team-posts</a> ${links}</nav>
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
	// The notation page is the guide that AI clients read, from one registry.
	const source =
		item.slug === "notation"
			? authoringGuide
			: published(readFileSync("docs/" + item.slug + ".md", "utf8"));
	writeFileSync(
		"dist/docs/" + item.href,
		page(item.label + " · zudo-team-posts", await marked.parse(source), item.href),
	);
}
writeFileSync(
	"dist/docs/index.html",
	page(
		"zudo-team-posts",
		intro +
			'<ul class="cards">' +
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
		"Page not found · zudo-team-posts",
		'<h1>Page not found</h1><p><a href="/">Open the documentation</a></p>',
	),
);
copyFileSync("examples/local/public/favicon.svg", "dist/docs/favicon.svg");
copyFileSync("scripts/docs-intro.svg", "dist/docs/intro.svg");
copyFileSync("scripts/studio/inter-latin.woff2", "dist/docs/inter-latin.woff2");
copyFileSync("scripts/studio/NOTICE.txt", "dist/docs/NOTICE.txt");

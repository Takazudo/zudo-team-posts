import { cpSync, copyFileSync, writeFileSync } from "node:fs";
import catalog from "@takazudo/zudo-doc/catalog";
import { createRouteContextPayload } from "@takazudo/zudo-doc/route-context-payload";
import { createRouteContext } from "@takazudo/zudo-doc/route-context";
import { createChrome } from "@takazudo/zudo-doc/chrome";
import { TeamShell } from "../packages/zudo-team-posts/dist/index.js";

// Reuse registry projection only. Full chrome would duplicate the Team Posts header and routes.
const payload = createRouteContextPayload({
	siteTitle: "Team Posts",
	catalog,
	themePack: "graphite",
	settings: { themePackSwitcher: true },
});
const chrome = createChrome(createRouteContext(payload, { stableDocs: [] }));
if (
	!chrome.HeadWithDefaults ||
	!chrome.BodyEndIslands ||
	payload.themePackRegistry.length !== 34
)
	throw Error("Review upstream appearance contract");
// Classic stays in zudo-doc for its history only; its contrast is too strong here.
// Graphite is the look of team.css itself, so it leads the list and loads no pack.
const packs = payload.themePackRegistry
	.filter(({ slug }) => slug !== "classic")
	.sort((a, b) => Number(b.slug === "graphite") - Number(a.slug === "graphite"))
	.map(({ slug, meta: { name, fonts, preview } }) => ({
		slug,
		name,
		font: fonts.sans,
		background: `light-dark(${preview.light.bg}, ${preview.dark.bg})`,
		accent: `light-dark(${preview.light.accent}, ${preview.dark.accent})`,
	}));
if (packs.length !== 33 || packs[0].slug !== "graphite")
	throw Error("Review the theme list");
export function studioAssets(out) {
	// Brand source files stay out: no story uses them.
	cpSync("scripts/studio", out, {
		recursive: true,
		filter: (file) => !file.includes("zudo-team-posts-"),
	});
	for (const { slug } of packs)
		if (slug !== "graphite") {
			const dir = new URL(
				".",
				import.meta.resolve(
					"@takazudo/zudo-doc/theme-packs/" + slug + "/pack.css",
				),
			);
			cpSync(dir, out + "/" + slug, { recursive: true });
		}
	copyFileSync(
		"packages/zudo-team-posts/dist/appearance.js",
		out + "/appearance.js",
	);
	writeFileSync(
		out + "/head.js",
		`try{
 const [slug,mode]=(localStorage.getItem("tp.appearance.v1")||"").split(":")
 const html=document.documentElement
 html.style.colorScheme=["dark","light"].includes(mode)?mode:matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"
 if(slug!=="graphite"&&${JSON.stringify(packs.map((p) => p.slug))}.includes(slug)){
 const sheet=document.createElement("link")
 sheet.rel="stylesheet";sheet.href="/studio/"+slug+"/pack.css";sheet.dataset.activePack=""
 sheet.setAttribute("blocking","render");html.dataset.themePack=slug
 sheet.onerror=()=>{html.dataset.themePack="graphite";sheet.remove()}
 document.head.append(sheet)
 }
 }catch{}`,
	);
	writeFileSync(
		out + "/host.css",
		'@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url("./inter-latin.woff2") format("woff2")}',
	);
}
export const head =
	'<link rel="stylesheet" href="/studio/host.css"><script src="/studio/head.js"></script>';
export const client =
	'<script type="module">import {mountTeam} from "/studio/appearance.js";mountTeam(document.querySelector(".tp"),"story")</script>';
const people = ["Yuki Mori", "Kai Sato", "Hana Ito", "Emi Lee", "Ren Park"].map(
	(name, i) => ({ name, id: String(i), image: "/studio/person" + i + ".svg" }),
);
const viewer = people[0],
	agent = {
		id: "nori",
		name: "Nori",
		image: "/studio/mist.svg",
	};
const sections = [
	"A shorter path to review",
	"Links to changed pages",
	"Repeatable layout checks",
	"Fewer lost edits",
	"Recovery for drafts",
	"Stable image placement",
	"What’s still open",
	"Next week",
	"日本語",
	"日本語",
].map((title, i) => ({
	title,
	depth: [1, 2, 4, 5].includes(i) ? 3 : 2,
	text: [
		"When a pull request changed one page, our preview bot used to send everyone to the home page. This week Nori started linking directly to the first changed route. A reviewer can open the page and see the change before reading the rest of the thread.",
		"The report lists up to five pages in the order they appear in the navigation. For a change that touches the entire site, the report links to the component catalog and two representative articles.",
		"Reviewers can compare keyboard focus, wrapping, contrast and reading position across sizes. We also check the fallback when a font fails to load.",
	][i % 3],
}));
const posts = [
	{
		id: "1",
		title: "What our AI agents shipped this week",
		summary:
			"A roundup of the fixes, experiments, and open questions from our latest sprint.",
		time: "2h ago",
		topic: "Weekly recap",
		member: viewer,
		agent,
		stars: 14,
		saved: true,
		canEdit: true,
		sections,
	},
	{
		id: "2",
		title: "Faster previews with Cloudflare Workers",
		summary:
			"How we cut preview times by building only the routes that changed.",
		time: "4h ago",
		topic: "Engineering",
		member: people[1],
		stars: 9,
		saved: true,
		starred: true,
	},
	{
		id: "3",
		title: "A closer look at our new type scale",
		summary: "Testing a simpler set of sizes for headings and body text.",
		time: "6h ago",
		topic: "Design",
		member: people[2],
		stars: 8,
		saved: true,
	},
	{
		id: "4",
		title: "週次レビュー",
		summary: "デザインと開発の記録",
		member: viewer,
		agent: { name: "", id: "anon" },
		time: "Yesterday",
		topic: "Team",
		stars: 3,
	},
];
const profile = {
	...viewer,
	role: "Admin",
	bio: "Design systems, writing tools, and small improvements to our daily workflow.",
	collections: ["Read later", "Design notes", "Engineering"].map((name, i) => ({
		id: String(i),
		name,
		count: i === 1 ? 3 : 4,
		shared: i !== 0,
	})),
};
const base = {
	screen: "feed",
	viewer,
	team: "Zudo Lab",
	admin: true,
	people,
	agents: 3,
	profile,
	posts,
	packs,
	connections: [
		{
			...agent,
			access: "Read and publish · via Yuki Mori",
			activity: "Last used 2 hours ago",
		},
		{
			name: "Orbit",
			id: "orbit",
			access: "Read and publish · via Kai Sato",
			activity: "Last used yesterday",
		},
	],
	companions: [
		{ ...agent, source: "MCP · 2 posts" },
		{ name: "Patch", id: "patch", source: "API · 1 post" },
	],
};
const profilePosts = [
	{
		id: "5",
		time: "Dec 14",
		title: "A first draft of the team writing guide",
		summary:
			"A few conventions for short introductions, useful headings, and lasting links.",
		topic: "Team",
		member: viewer,
		stars: 12,
	},
];
export const stories = {
	Feed: {},
	Article: {
		screen: "article",
		posts: [{ ...posts[0], sections: sections.slice(0, 8) }],
	},
	RepeatedHeadings: { screen: "article" },
	Owner: { screen: "profile", posts: profilePosts },
	Teammate: {
		screen: "profile",
		viewer: people[1],
		admin: false,
		posts: profilePosts,
	},
	Personal: { screen: "personal" },
	Disabled: { screen: "personal", status: "disabled" },
	Settings: { screen: "settings" },
	Restricted: { screen: "settings", admin: false },
	Empty: { posts: [] },
	Loading: { status: "loading" },
	Error: { status: "error" },
	Long: {
		posts: [
			{
				...posts[0],
				agent: { name: "日本語とLongLabel".repeat(15), id: "long" },
			},
		],
	},
	Unnamed: { posts: [posts[3]] },
	Pagination: {
		posts: Array.from({ length: 24 }, (_, i) => ({
			...posts[i % 4],
			id: String(i + 1),
		})),
	},
};
export const studioStories = {
	default: { title: "Studio", category: "Team Posts" },
	...Object.fromEntries(
		Object.entries(stories).map(([name, options]) => [
			name,
			{ name, render: () => TeamShell({ ...base, ...options }) },
		]),
	),
};

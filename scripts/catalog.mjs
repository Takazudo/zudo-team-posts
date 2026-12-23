import { studioAssets, studioStories, head, client } from "./studio.mjs";
import { siteStyle } from "./site-style.mjs";
import { createRegistry } from "@takazudo/zudo-sg/registry";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { TeamPanel } from "../packages/zudo-team-posts/dist/index.js";
import {
	copyFileSync,
	cpSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
const registry = createRegistry({
	"./studio.stories.tsx": studioStories,
	"./panel.stories.tsx": {
		default: { title: "Session panel", category: "Foundation" },
		Member: { name: "Member", render: () => TeamPanel({ name: "Yuki Mori" }) },
		Long: {
			name: "Long label",
			render: () => TeamPanel({ name: "長い名前のテスト".repeat(8) }),
		},
	},
});
rmSync("dist/catalog", { recursive: true, force: true });
mkdirSync("dist/catalog", { recursive: true });
studioAssets("dist/catalog/studio");
copyFileSync("examples/local/public/team.css", "dist/catalog/team.css");
cpSync("packages/zudo-team-posts/team-fonts", "dist/catalog/team-fonts", {
	recursive: true,
});
const groups = [];
for (const story of registry.storyEntries) {
	const links = [];
	for (const variant of story.variants) {
		const file = story.slug + "-" + variant.exportName + ".html";
		links.push('<li><a href="' + file + '">' + variant.name + "</a></li>");
		writeFileSync(
			"dist/catalog/" + file,
			'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="team.css"><title>' +
				story.meta.title +
				" · " +
				variant.name +
				"</title>" +
				(story.slug === "studio" ? head : "") +
				"<body>" +
				renderToString(variant.story.render()) +
				(story.slug === "studio" ? client : "") +
				"</body></html>",
		);
	}
	groups.push(
		"<h2>" +
			story.meta.title +
			'</h2><ul class="cards">' +
			links.join("") +
			"</ul>",
	);
}
if (groups.length < 2) throw Error("Missing panel stories");
const page = (title, content) =>
	'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/studio/host.css"><style>' +
	siteStyle +
	"</style><title>" +
	title +
	"</title><main>" +
	content +
	"</main></html>";
writeFileSync(
	"dist/catalog/index.html",
	page("zudo-team-posts stories", "<h1>zudo-team-posts stories</h1>" + groups.join("")),
);
writeFileSync(
	"dist/catalog/404.html",
	page(
		"Story not found · zudo-team-posts stories",
		'<h1>Story not found</h1><p>Links inside a story point to routes of an installed app, which this catalog does not include.</p><p><a href="/">Open the story list</a></p>',
	),
);
copyFileSync("examples/local/public/favicon.svg", "dist/catalog/favicon.svg");

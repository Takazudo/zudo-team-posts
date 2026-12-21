import { studioAssets, studioStories, head, client } from "./studio.mjs";
import { createRegistry } from "@takazudo/zudo-sg/registry";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { TeamPanel } from "../packages/zudo-team-posts/dist/index.js";
import { mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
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
const links = [];
for (const story of registry.storyEntries) {
	for (const variant of story.variants) {
		const file = story.slug + "-" + variant.exportName + ".html";
		links.push(
			'<li><a href="' +
				file +
				'">' +
				story.meta.title +
				" · " +
				variant.name +
				"</a></li>",
		);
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
}
if (links.length < 2) throw Error("Missing panel stories");
const page = (title, content) =>
	'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><title>' +
	title +
	"</title><main>" +
	content +
	"</main></html>";
writeFileSync(
	"dist/catalog/index.html",
	page(
		"Team Posts stories",
		"<h1>Team Posts stories</h1><ul>" + links.join("") + "</ul>",
	),
);
writeFileSync(
	"dist/catalog/404.html",
	page(
		"Story not found · Team Posts stories",
		'<h1>Story not found</h1><p>Links inside a story point to routes of an installed app, which this catalog does not include.</p><p><a href="/">Open the story list</a></p>',
	),
);
copyFileSync("examples/local/public/favicon.svg", "dist/catalog/favicon.svg");

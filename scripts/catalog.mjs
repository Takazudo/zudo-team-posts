import { studioAssets, studioStories, head, client } from "./studio.mjs";
import { createRegistry } from "@takazudo/zudo-sg/registry";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { TeamPanel } from "../packages/zudo-team-posts/dist/index.js";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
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
			'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="team.css"><title>Session story</title>' +
				(story.slug === "studio" ? head : "") +
				"<body>" +
				renderToString(variant.story.render()) +
				(story.slug === "studio" ? client : "") +
				"</body></html>",
		);
	}
}
if (links.length < 2) throw Error("Missing panel stories");
writeFileSync(
	"dist/catalog/index.html",
	'<!doctype html><meta charset="utf-8"><title>Stories</title><h1>Team Posts stories</h1><ul>' +
		links.join("") +
		"</ul>",
);

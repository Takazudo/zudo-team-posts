// The theme list of the app and the styleguide, from zudo-doc's registry.
// Run directly, it writes the colors the app ships: packages/zudo-team-posts/themes.css
// and src/themelist.ts. The styleguide loads the full packs with their fonts.
import { readFileSync, writeFileSync } from "node:fs";
import catalog from "@takazudo/zudo-doc/catalog";
import { createRouteContextPayload } from "@takazudo/zudo-doc/route-context-payload";

// Reuse registry projection only. Full chrome would duplicate the zudo-team-posts header and routes.
export const payload = createRouteContextPayload({
	siteTitle: "zudo-team-posts",
	catalog,
	themePack: "graphite",
	settings: { themePackSwitcher: true },
});
if (payload.themePackRegistry.length !== 34)
	throw Error("Review upstream appearance contract");
// Classic stays in zudo-doc for its history only; its contrast is too strong here.
// Graphite is the look of team.css itself, so it leads the list and loads no pack.
export const themes = payload.themePackRegistry
	.filter(({ slug }) => slug !== "classic")
	.sort(
		(a, b) => Number(b.slug === "graphite") - Number(a.slug === "graphite"),
	);
if (themes.length !== 33 || themes[0].slug !== "graphite")
	throw Error("Review the theme list");

if (import.meta.main) {
	const panel = readFileSync("packages/zudo-team-posts/panel.css", "utf8");
	const used = new Set(panel.match(/--(?:zd|zfb)-[a-z-]+/g));
	const block = ({ slug }) => {
		if (slug === "graphite")
			// A sample of the built-in look, also inside another theme.
			return Array.from(used, (name) => `\t${name}: initial;`);
		const css = readFileSync(
			new URL(
				import.meta.resolve(`@takazudo/zudo-doc/theme-packs/${slug}/pack.css`),
			),
			"utf8",
		).replace(/\/\*[\s\S]*?\*\//g, "");
		const [, body] =
			css.match(
				new RegExp(`html\\[data-theme-pack="${slug}"\\]\\s*\\{([^}]*)\\}`),
			) ?? [];
		if (!body) throw Error("Missing colors of " + slug);
		return Array.from(body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
			.filter(([, name]) => used.has(name))
			.map(([, name, value]) => {
				const refs = value.match(/--[\w-]+/g) ?? [];
				if (/url\(/.test(value) || refs.some((ref) => !used.has(ref)))
					throw Error(`Review ${name} of ${slug}: ${value}`);
				return `\t${name}: ${value.trim().replace(/\s+/g, " ")};`;
			});
	};
	writeFileSync(
		"packages/zudo-team-posts/themes.css",
		"/* Colors of zudo-doc's theme packs. Written by scripts/themes.mjs. */\n" +
			themes
				.map(
					(theme) =>
						`${theme.slug === "graphite" ? ".theme-sample" : ":is(html, .theme-sample)"}[data-theme-pack="${theme.slug}"] {\n${block(theme).join("\n")}\n}\n`,
				)
				.join(""),
	);
	writeFileSync(
		"packages/zudo-team-posts/src/themelist.ts",
		"// Written by scripts/themes.mjs.\nexport const themes: readonly { slug: string; name: string }[] = " +
			JSON.stringify(themes.map(({ slug, meta }) => ({ slug, name: meta.name }))) +
			";\n",
	);
}

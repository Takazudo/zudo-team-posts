// The theme list of the app and the styleguide, from zudo-doc's registry.
// Run directly, it writes what the app ships of them: packages/zudo-team-posts/themes.css
// (colors, backgrounds, text and heading fonts), team-fonts/ and src/themelist.ts.
// The styleguide loads the full packs.
import {
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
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
const order =
	"graphite blueprint matcha sakura riso nocturne warm-mineral fjord broadsheet academia bauhaus beacon botanica brutalist drift eink foundry futura-editorial hearth hollow ledger manuscript observatory onyx phosphor quiet-slate scandi solar sumi swissgrid tidepool timberline washi".split(
		" ",
	);
export const themes = order.map((slug) =>
	payload.themePackRegistry.find((theme) => theme.slug === slug),
);
if (themes.length !== 33 || themes.includes(undefined))
	throw Error("Review the theme list");

const packFile = (slug, file) =>
	new URL(
		file,
		import.meta.resolve(`@takazudo/zudo-doc/theme-packs/${slug}/pack.css`),
	);
const packCss = (slug) =>
	readFileSync(packFile(slug, "pack.css"), "utf8").replace(
		/\/\*[\s\S]*?\*\//g,
		"",
	);
const declarations = (body) =>
	Array.from(body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g), ([, name, value]) => [
		name,
		value.trim().replace(/\s+/g, " "),
	]);
/** The rules of a stylesheet as [selector, body, media query]. */
function* rules(css) {
	for (const [, media, inner, selector, body] of css.matchAll(
		/(@media[^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}]+)\{([^{}]*)\}/g,
	))
		if (media)
			for (const [name, content] of rules(inner))
				yield [name, content, media.trim()];
		else yield [selector.trim(), body, ""];
}

// The type of a page's body belongs to the documentation layout, not to the app.
const typeOfBody = [
	"font-size",
	"font-feature-settings",
	"font-variant-numeric",
	"letter-spacing",
	"line-height",
];
/** What a pack paints behind its pages, or over them in the case of Phosphor. */
function background(slug, used) {
	const found = [];
	for (const [selector, body, media] of rules(packCss(slug))) {
		if (!/(^|[\s>+~,])body(?![\w-])/.test(selector)) continue;
		const [, layer] =
			selector.match(
				new RegExp(`^html\\[data-theme-pack="${slug}"\\] body(::\\w+)?$`),
			) ?? [];
		const lines = declarations(body).filter(([name, value]) => {
			if (!layer && typeOfBody.includes(name)) return false;
			const known = layer
				? /^(content|position|inset|z-index|pointer-events|background)$/
				: /^background-(color|image|size|position|repeat|attachment)$/;
			if (
				!known.test(name) ||
				/url\(/.test(value) ||
				value.match(/--[\w-]+/g)?.some((token) => !used.has(token))
			)
				throw Error(`Review ${name} of ${slug}: ${value}`);
			return true;
		});
		if (
			!selector.startsWith(`html[data-theme-pack="${slug}"] body`) ||
			selector.includes(",") ||
			(layer && slug !== "phosphor") ||
			(media && media !== "@media (pointer: coarse)")
		)
			throw Error(`Review ${media} ${selector}`);
		if (!lines.length) continue;
		const rule = `${selector} {\n${lines.map(([name, value]) => `\t${name}: ${value};`).join("\n")}\n}\n`;
		found.push(media ? `${media} {\n${rule}}\n` : rule);
	}
	return found.join("");
}

const typeTokens =
	/^--(font-(sans|display)|zdc-doc-(title|h2)-(font|weight|tracking))$/;
/** The tokens of a pack's text and headings. */
function type(slug) {
	const lines = [];
	for (const [selector, body] of rules(packCss(slug)))
		if (selector.endsWith(`html[data-theme-pack="${slug}"]`))
			for (const [name, value] of declarations(body))
				if (typeTokens.test(name)) {
					if (value.match(/--[\w-]+/g)?.some((ref) => !typeTokens.test(ref)))
						throw Error(`Review ${name} of ${slug}: ${value}`);
					lines.push(`\t${name}: ${value};\n`);
				}
	return lines.length
		? `html[data-theme-pack="${slug}"] {\n${lines.join("")}}\n`
		: "";
}

// The copyright holder in the packs' OFL.txt, where it does not name the family.
const holders = {
	"Atkinson Hyperlegible": "Braille Institute of America, Inc\\. \\(.*hyperlegible\\)",
	"Cormorant Garamond": "The Cormorant Project",
	"IBM Plex Sans": "IBM Corp",
	"Noto Sans": "The Noto Project",
	"Shippori Mincho B1": "The Shippori Mincho Project",
	"Zen Kaku Gothic New": "The Zen Kaku Gothic Project",
};
// Small faces. Their packs enlarge the page or the headings for them by about
// this much; the app keeps its sizes, so only these letters grow, not the
// Japanese beside them.
const enlarged = {
	"Crimson Pro": "115%",
	"EB Garamond": "114%",
	VT323: "130%",
};
/**
 * The faces of the text and heading families, one per file. Browsers fetch only
 * those a page uses. Left out: Inter, which the app serves itself, the code
 * fonts, the italics of heading fonts and the extended Latin files.
 */
function fonts() {
	const faces = new Map();
	const notices = new Set();
	let license;
	for (const { slug } of themes) {
		const css = packCss(slug);
		const family = (token) =>
			css.match(new RegExp(`--font-${token}:\\s*"([^"]+)"`))?.[1];
		const text = family("sans");
		const wanted = new Set([text, family("display")]);
		for (const [, body] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
			const face = Object.fromEntries(declarations(body));
			const name = face["font-family"].slice(1, -1);
			const file = face.src.match(/^url\("\.\/fonts\/([\w-]+\.woff2)"\)/)?.[1];
			if (!file) throw Error(`Review a font of ${slug}: ${face.src}`);
			if (
				!wanted.has(name) ||
				name === "Inter" ||
				file.includes("latin-ext") ||
				(face["font-style"] === "italic" && name !== text)
			)
				continue;
			const bytes = readFileSync(packFile(slug, "fonts/" + file));
			const weights = face["font-weight"].split(" ").map(Number);
			const known = faces.get(file);
			if (known && !known.bytes.equals(bytes))
				throw Error(`Two different files are named ${file}`);
			// Packs declare the part of a variable font that they use.
			if (known) weights.push(...known.weights);
			const [min, max] = [Math.min(...weights), Math.max(...weights)];
			faces.set(file, { bytes, name, face, weights: [min, max] });

			const [head, terms] = readFileSync(
				packFile(slug, "fonts/OFL.txt"),
				"utf8",
			).split("\nThis Font Software is licensed under");
			license ??= "\nThis Font Software is licensed under" + terms;
			const holder = new RegExp(holders[name] ?? name);
			const notice = head.split("\n").find((line) => holder.test(line));
			if (!notice) throw Error(`Missing copyright notice of ${name} in ${slug}`);
			notices.add(name + "\n" + notice);
		}
	}
	return {
		css: Array.from(
			faces,
			([file, { name, face, weights: [min, max] }]) =>
				`@font-face {\n\tfont-family: "${name}";\n\tfont-style: ${face["font-style"]};\n\tfont-weight: ${min === max ? min : `${min} ${max}`};\n\tfont-display: swap;${enlarged[name] ? `\n\tsize-adjust: ${enlarged[name]};` : ""}\n\tsrc: url("/team-fonts/${file}") format("woff2");\n\tunicode-range: ${face["unicode-range"]};\n}\n`,
		).join(""),
		files: Array.from(faces, ([file, { bytes }]) => [file, bytes]),
		license: Array.from(notices).sort().join("\n\n") + "\n" + license,
	};
}

if (import.meta.main) {
	const panel = readFileSync("packages/zudo-team-posts/panel.css", "utf8");
	const used = new Set(panel.match(/--(?:zd|zfb)-[a-z-]+/g));
	const block = ({ slug }) => {
		if (slug === "graphite")
			// A sample of the built-in look, also inside another theme.
			return Array.from(used, (name) => `\t${name}: initial;`);
		const [, body] =
			packCss(slug).match(
				new RegExp(`html\\[data-theme-pack="${slug}"\\]\\s*\\{([^}]*)\\}`),
			) ?? [];
		if (!body) throw Error("Missing colors of " + slug);
		return declarations(body)
			.filter(([name]) => used.has(name))
			.map(([name, value]) => {
				const refs = value.match(/--[\w-]+/g) ?? [];
				if (/url\(/.test(value) || refs.some((ref) => !used.has(ref)))
					throw Error(`Review ${name} of ${slug}: ${value}`);
				return `\t${name}: ${value};`;
			});
	};
	const packs = themes.filter(({ slug }) => slug !== "graphite");
	const { css, files, license } = fonts();
	writeFileSync(
		"packages/zudo-team-posts/themes.css",
		"/* Colors, backgrounds and fonts of zudo-doc's theme packs. Written by scripts/themes.mjs. */\n" +
			css +
			themes
				.map(
					(theme) =>
						`${theme.slug === "graphite" ? ".theme-sample" : ":is(html, .theme-sample)"}[data-theme-pack="${theme.slug}"] {\n${block(theme).join("\n")}\n}\n`,
				)
				.join("") +
			packs.map(({ slug }) => type(slug)).join("") +
			// Paper and forced colors get the text without a pattern.
			`@media screen and (forced-colors: none) {\n${packs.map(({ slug }) => background(slug, used)).join("")}}\n`,
	);
	const out = "packages/zudo-team-posts/team-fonts/";
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out);
	for (const [file, bytes] of files) writeFileSync(out + file, bytes);
	writeFileSync(out + "OFL.txt", license);
	writeFileSync(
		"packages/zudo-team-posts/src/themelist.ts",
		"// Written by scripts/themes.mjs.\nexport const themes: readonly { slug: string; name: string }[] = " +
			JSON.stringify(
				themes.map(({ slug, meta }) => ({ slug, name: meta.name })),
			) +
			";\n",
	);
}

// Colors, backgrounds and fonts of the built-in look and of every theme pack the
// picker offers.
// Needs `pnpm run catalog`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const minimum = 4.5;
// Pairs below the minimum. Foundry's comment color is the pack's own. The others
// pass on the pack's page color and fall just below it on the light tints that
// panel.css mixes from the pack. The value is what was measured; it may not get worse.
const exceptions = {
	"foundry light code comment": 4.27,
	"solar light inserted row": 4.34,
	"solar dark inserted row": 4.23,
	"solar dark deleted row": 4.12,
	"swissgrid light accent on tint": 4.17,
};
// The same for text directly on a pack's background, on its worst pixel. These
// are lines and dots one pixel wide, not areas; text rows, boxes and buttons cover them.
const patternExceptions = {
	"blueprint light muted": 2.84,
	"blueprint light accent": 2.91,
	"blueprint dark muted": 3.55,
	"observatory dark muted": 4.34,
	"swissgrid light accent": 4.29,
	"washi light muted": 4.39,
};
const patterned =
	"blueprint botanica broadsheet drift fjord hearth hollow manuscript matcha nocturne observatory onyx phosphor riso sakura scandi solar sumi swissgrid timberline washi".split(
		" ",
	);
const packs = readdirSync("dist/catalog/studio", { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name);
assert.equal(packs.length, 32, "Graphite is built in and has no stylesheet");
const packCss = (slug) =>
	readFileSync(
		new URL(
			import.meta.resolve(`@takazudo/zudo-doc/theme-packs/${slug}/pack.css`),
		),
		"utf8",
	);
const states = {
	tip: "success",
	info: "info",
	warning: "warning",
	danger: "danger",
};
const roles =
	"comment string number type keyword callable name inserted deleted".split(
		" ",
	);
// The markup and classes are the ones the app renders. A pair is the element's
// own color on everything painted below it.
const sample = `
<main>
	<p data-pair="text" style="color:var(--text)">x</p>
	<p data-pair="heading" style="color:var(--heading)">x</p>
	<p data-pair="muted" style="color:var(--sub)">x</p>
	<p data-pair="accent" style="color:var(--key)">x</p>
	${Object.values(states)
		.map(
			(name) =>
				`<p data-pair="${name}" style="color:var(--${{ success: "green", info: "info", warning: "amber", danger: "red" }[name]})">x</p>`,
		)
		.join("")}
	<div style="background:var(--soft)">
		<i data-pair="text on surface" style="color:var(--text)">x</i>
		<i data-pair="muted on surface" style="color:var(--sub)">x</i>
		<i data-pair="accent on surface" style="color:var(--key)">x</i>
		<i data-pair="success on surface" style="color:var(--green)">x</i>
		<i data-pair="info on surface" style="color:var(--info)">x</i>
		<i data-pair="warning on surface" style="color:var(--amber)">x</i>
		<i data-pair="danger on surface" style="color:var(--red)">x</i>
	</div>
	<div style="background:var(--side)">
		<i data-pair="text on navigation" style="color:var(--text)">x</i>
		<i data-pair="muted on navigation" style="color:var(--sub)">x</i>
		<i data-pair="accent on navigation" style="color:var(--key)">x</i>
	</div>
	<div style="background:var(--tint)">
		<i data-pair="text on tint" style="color:var(--text)">x</i>
		<i data-pair="muted on tint" style="color:var(--sub)">x</i>
		<i data-pair="accent on tint" style="color:var(--key)">x</i>
	</div>
	<div style="background:var(--key)"><i data-pair="button" style="color:var(--on-fill)">x</i></div>
	<div style="background:var(--key-hover)"><i data-pair="button hover" style="color:var(--on-fill)">x</i></div>
	<div style="background:var(--red)"><i data-pair="unread count" style="color:var(--on-fill)">x</i></div>
	<span class="status-tag" data-pair="draft tag">x</span>
	<span class="status-tag" data-status="published" data-pair="published tag">x</span>
	<span class="credit"><small data-pair="agent tag">AI</small></span>
	<div class="search-panel"><mark data-pair="search match">x</mark></div>
	<div class="article-body">
		<div class="admonition" data-admonition="note"><p class="admonition-title" data-pair="note title">x</p><p data-pair="note text">x</p></div>
		${Object.entries(states)
			.map(
				([kind, name]) =>
					`<div class="admonition" data-admonition="${kind}"><p class="admonition-title" data-pair="${name} title">x</p><p data-pair="${name} text">x</p></div>`,
			)
			.join("")}
		<figure class="code-block"><figcaption data-pair="code caption">x</figcaption><pre><code data-pair="code">x${roles
			.map(
				(role) =>
					`<span class="syntax-${role}" data-pair="${{ inserted: "inserted row", deleted: "deleted row" }[role] ?? "code " + role}">x</span>`,
			)
			.join("")}</code></pre></figure>
	</div>
	<div id="historyScreen">
		<span class="plus" data-pair="added count">+1</span><span class="minus" data-pair="removed count">−1</span>
		${["add", "del"]
			.map(
				(kind) =>
					`<div class="dline ${kind}"><span data-pair="history ${kind} number">1</span><code data-pair="history ${kind}">x<mark data-pair="history ${kind} mark">x</mark></code></div>`,
			)
			.join("")}
	</div>
</main>`;

function measure() {
	const ctx = document
		.createElement("canvas")
		.getContext("2d", { willReadFrequently: true });
	const luminance = (color) => {
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
			const v = byte / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	return Array.from(document.querySelectorAll("[data-pair]"), (node) => {
		const layers = [];
		for (let el = node; el; el = el.parentElement)
			layers.unshift(getComputedStyle(el).backgroundColor);
		let paper = 0;
		for (const color of ["white", ...layers]) paper = luminance(color);
		const ink = luminance(getComputedStyle(node).color);
		return [
			node.dataset.pair,
			(Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05),
		];
	});
}
/** Computed colors of CSS values as #rrggbb. */
function colors(values) {
	const ctx = document
		.createElement("canvas")
		.getContext("2d", { willReadFrequently: true });
	const probe = document
		.querySelector(".tp")
		.appendChild(document.createElement("i"));
	const found = values.map((value) => {
		probe.style.color = "";
		probe.style.color = value;
		ctx.clearRect(0, 0, 1, 1);
		ctx.fillStyle = getComputedStyle(probe).color;
		ctx.fillRect(0, 0, 1, 1);
		return (
			"#" +
			Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (byte) =>
				byte.toString(16).padStart(2, "0"),
			).join("")
		);
	});
	probe.remove();
	return found;
}

/** What a page paints behind and over its content, with the pack's type tokens. */
function painted() {
	const read = (pseudo, names) => {
		const style = getComputedStyle(document.body, pseudo);
		return names.map((name) => style.getPropertyValue(name));
	};
	const layer =
		"content position top right bottom left z-index pointer-events background-image".split(
			" ",
		);
	const type =
		"font-sans font-display zdc-doc-title-font zdc-doc-title-weight zdc-doc-title-tracking zdc-doc-h2-font zdc-doc-h2-weight zdc-doc-h2-tracking".split(
			" ",
		);
	const root = getComputedStyle(document.documentElement);
	return {
		body: ["image", "size", "position", "repeat", "attachment"].map((name) =>
			getComputedStyle(document.body)
				.getPropertyValue("background-" + name)
				// The top edge, which minifying writes as 0.
				.replace(/( at \S+) 0px/g, "$1 0%"),
		),
		before: read("::before", layer),
		after: read("::after", layer),
		// The packs are not minified: 0.02em is .02em here, and lists have breaks.
		type: type.map((name) =>
			root
				.getPropertyValue("--" + name)
				.replace(/\s+/g, " ")
				.replace(/^(-?)0\./, "$1."),
		),
	};
}
/** The lowest contrast of some colors against any pixel of a screenshot. */
async function worst({ shot, inks }) {
	const bitmap = await createImageBitmap(
		await (await fetch("data:image/png;base64," + shot)).blob(),
	);
	const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
	ctx.drawImage(bitmap, 0, 0);
	const pixels = new Uint32Array(
		ctx.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer,
	);
	const luminance = (rgb) => {
		const [r, g, b] = [0, 8, 16].map((shift) => {
			const v = ((rgb >> shift) & 255) / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const papers = Array.from(new Set(pixels), luminance);
	return inks.map((hex) => {
		const [r, g, b] = hex.match(/\w\w/g).map((part) => parseInt(part, 16));
		const ink = luminance(r | (g << 8) | (b << 16));
		return Math.min(
			...[Math.min(...papers), Math.max(...papers)].map(
				(paper) =>
					(Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05),
			),
			...(ink > Math.min(...papers) && ink < Math.max(...papers) ? [1] : []),
		);
	});
}

const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
	const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	const css = readFileSync("dist/catalog/team.css", "utf8");
	const open = (slug, styles = css) =>
		p.setContent(
			`<!doctype html><html data-theme-pack="${slug}"><style>${styles}</style><body><div class="tp" data-reader="x">${sample}</div>`,
		);
	const scheme = (mode) =>
		p.evaluate((value) => {
			document.documentElement.style.colorScheme = value;
		}, mode);

	const tokens = {
		"--base": "--zd-bg",
		"--text": "--zd-fg",
		"--soft": "--zd-surface",
		"--sub": "--zd-muted",
		"--key": "--zd-accent",
		"--key-hover": "--zd-accent-hover",
		"--code-base": "--zd-code-bg",
		"--code-text": "--zd-code-fg",
		"--green": "--zd-success",
		"--red": "--zd-danger",
		"--amber": "--zd-warning",
		"--info": "--zd-info",
		"--inserted": "--zd-syntax-inserted",
		"--deleted": "--zd-syntax-deleted",
		"--inserted-row": "--zfb-hi-ins-bg",
		"--deleted-row": "--zfb-hi-del-bg",
		// What the syntax classes fall back to, see .syntax-* in panel.css.
		"--sub ": "--zd-syntax-comment",
		"--green ": "--zd-syntax-string",
		"--amber ": "--zd-syntax-number",
		"--amber  ": "--zd-syntax-type",
		"--key ": "--zd-syntax-keyword",
		"--info ": "--zd-syntax-callable",
		"--text ": "--zd-syntax-name",
	};
	const graphite = packCss("graphite");
	const built = {},
		packed = {};
	const literals = ["--heading", "--rule", "--edge"];
	for (const [target, styles, names] of [
		[built, css, Object.keys(tokens).concat(literals)],
		[packed, graphite, Object.values(tokens)],
	]) {
		await open("graphite", styles);
		for (const mode of ["light", "dark"]) {
			await scheme(mode);
			target[mode] = await p.evaluate(
				colors,
				names.map((name) => `var(${name.trim()})`),
			);
		}
	}
	for (const mode of ["light", "dark"])
		assert.deepEqual(
			built[mode].slice(0, -literals.length),
			packed[mode],
			`Built-in ${mode} colors drifted from zudo-doc's Graphite`,
		);
	for (const [i, name] of literals.entries()) {
		const at = i - literals.length;
		const pair = `light-dark(${built.light.at(at)}, ${built.dark.at(at)})`;
		assert.ok(graphite.toLowerCase().includes(pair), `${name} ${pair}`);
	}

	const low = [],
		excepted = new Set();
	let checked = 0;
	for (const slug of ["graphite", ...packs]) {
		const shipped = Object.values(tokens);
		const original = {};
		if (slug !== "graphite") {
			await open(slug, packCss(slug));
			for (const mode of ["light", "dark"]) {
				await scheme(mode);
				original[mode] = await p.evaluate(
					colors,
					shipped.map((name) => `var(${name}, transparent)`),
				);
			}
		}
		await open(slug);
		for (const mode of ["light", "dark"]) {
			await scheme(mode);
			if (slug !== "graphite") {
				assert.deepEqual(
					await p.evaluate(
						colors,
						shipped.map((name) => `var(${name}, transparent)`),
					),
					original[mode],
					`${slug} ${mode} differs from zudo-doc's pack`,
				);
				// The built-in grays must not leak into another theme.
				const [line, edge, heading, text] = await p.evaluate(colors, [
					"var(--rule)",
					"var(--edge)",
					"var(--heading)",
					"var(--zd-fg)",
				]);
				assert.notEqual(line, built[mode].at(-2), slug);
				assert.notEqual(edge, built[mode].at(-1), slug);
				assert.equal(heading, text, slug);
			}
			for (const [pair, ratio] of await p.evaluate(measure)) {
				checked++;
				const name = `${slug} ${mode} ${pair}`;
				const floor = exceptions[name] ?? minimum;
				if (name in exceptions) {
					excepted.add(name);
					if (ratio >= minimum)
						low.push(`${name}: ${ratio.toFixed(2)}, drop the exception`);
				}
				if (ratio < floor) low.push(`${name}: ${ratio.toFixed(3)}`);
			}
		}
	}
	// Backgrounds and fonts.
	const reader = await browser.newPage();
	const drawn = [];
	let patterns = 0;
	for (const slug of ["graphite", ...packs]) {
		const own = {};
		for (const styles of [css, packCss(slug)]) {
			await open(slug, styles);
			for (const mode of ["light", "dark"]) {
				await scheme(mode);
				own[mode] ??= [];
				own[mode].push(await p.evaluate(painted));
			}
		}
		for (const mode of ["light", "dark"]) {
			const [ours, theirs] = own[mode];
			assert.deepEqual(ours, theirs, `${slug} ${mode} background or type`);
		}
		await p.setContent(
			`<!doctype html><html data-theme-pack="${slug}"><style>${css}</style><body><div class="tp"><h1></h1><div class="posts"><h3></h3></div><b style="font-family:var(--zdc-doc-title-font, inherit);font-weight:var(--zdc-doc-title-weight, 680)"></b><b style="font-family:var(--zdc-doc-h2-font, inherit);font-weight:var(--zdc-doc-h2-weight, 675)"></b></div>`,
		);
		const [title, entry, ...theirs] = await p.evaluate(() =>
			[...document.querySelectorAll("h1, h3, b")].map((node) => {
				const { fontFamily, fontWeight } = getComputedStyle(node);
				return `${fontWeight} ${fontFamily}`;
			}),
		);
		if (slug !== "graphite")
			assert.deepEqual([title, entry], theirs, `${slug} heading fonts`);
		const { body, before } = own.light[0];
		const plain = body[0] === "none" && before[0] === "none";
		if (!plain) drawn.push(slug);
		await p.setContent(
			`<!doctype html><html data-theme-pack="${slug}"><style>${css}</style><body><div class="tp"></div>`,
		);
		if (plain) {
			for (const media of [{ media: "screen" }, { media: "print" }]) {
				await p.emulateMedia(media);
				assert.equal((await p.evaluate(painted)).body[0], "none", slug);
			}
			await p.emulateMedia({ media: "screen" });
			continue;
		}
		for (const mode of ["light", "dark"]) {
			await scheme(mode);
			const inks = await p.evaluate(colors, [
				"var(--text)",
				"var(--sub)",
				"var(--key)",
			]);
			const shot = (await p.screenshot()).toString("base64");
			const ratios = await reader.evaluate(worst, { shot, inks });
			for (const [i, ink] of ["text", "muted", "accent"].entries()) {
				const name = `${slug} ${mode} ${ink}`;
				const known = patternExceptions[name];
				if (known) patterns++;
				if (known && ratios[i] >= minimum)
					low.push(`${name}: ${ratios[i].toFixed(2)}, drop the exception`);
				if (ratios[i] < (known ?? minimum))
					low.push(`${name} on the background: ${ratios[i].toFixed(3)}`);
			}
		}
		for (const media of [
			{ media: "print" },
			{ media: "screen", forcedColors: "active" },
		]) {
			await p.emulateMedia(media);
			const { body, before, after } = await p.evaluate(painted);
			assert.deepEqual(
				[body[0], before[0], after[0]],
				["none", "none", "none"],
				`${slug} ${JSON.stringify(media)}`,
			);
		}
		await p.emulateMedia({ media: "screen", forcedColors: "none" });
	}
	assert.deepEqual(drawn, patterned);
	assert.equal(patterns, Object.keys(patternExceptions).length);

	assert.deepEqual(low, []);
	assert.equal(excepted.size, Object.keys(exceptions).length);
	console.log(
		`Themes: ${checked} pairs in ${packs.length + 1} packs, ${excepted.size} named exceptions, ${drawn.length} backgrounds`,
	);
} finally {
	await browser.close();
}

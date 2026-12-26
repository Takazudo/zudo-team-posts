import { currentStyleLink, styleLink } from "./assets.js";
import { clickCode } from "./clicks.js";
import type { SiteGateBindings } from "./gate.js";
import { Icon } from "./icons.js";
import { themes } from "./themelist.js";
import { zoneCode } from "./time.js";

/*
 * A member's theme is on the account and written into <html> by the server.
 * Without one, `headScript` applies the choice this browser keeps in
 * localStorage before the first paint. Both use the form "slug:mode".
 * Graphite is the look without a theme, so it leaves the colors of a host that
 * sets its own --zd-* tokens alone.
 */
const modes = { system: "System", light: "Light", dark: "Dark" };

/** The value to save, or null when a part of it is unknown. */
export function themeValue(slug: string, mode: string) {
	return Object.hasOwn(modes, mode) && themes.some((t) => t.slug === slug)
		? slug + ":" + mode
		: null;
}
function parse(value: string | null) {
	const [slug = "", mode = ""] = value?.split(":") ?? [];
	return themeValue(slug, mode) ? { slug, mode } : null;
}

// Fixed text: the response policy is derived from exactly these UTF-8 bytes.
export const headScript: string = String.raw`(() => {
	${zoneCode}
	${clickCode}
	// Safari before 26.2, Firefox before 144 and Chrome before 135 don't know commandfor.
	if (!("commandForElement" in HTMLButtonElement.prototype))
		document.addEventListener("click", (event) => {
			const button = event.target.closest("[commandfor]");
			const dialog = document.getElementById(button?.getAttribute("commandfor"));
			if (button?.getAttribute("command") === "close") dialog?.close();
			else if (!dialog?.open) dialog?.showModal();
		});
	const root = document.documentElement;
	if (root.hasAttribute("data-account-theme")) return;
	try {
		const [slug, mode] = (localStorage.getItem("team-posts:theme") || "").split(":");
		if (/^[a-z0-9-]+$/.test(slug) && slug !== "graphite") root.dataset.themePack = slug;
		if (mode === "light" || mode === "dark") root.dataset.colorMode = mode;
	} catch {}
})();`;
const sources = new Map<string, Promise<string>>();
/** The policy source that allows exactly this inline script. */
export function scriptSource(code: string) {
	let source = sources.get(code);
	if (!source) {
		source = crypto.subtle
			.digest("SHA-256", new TextEncoder().encode(code))
			.then(
				(hash) =>
					"'sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash))) + "'",
			);
		sources.set(code, source);
	}
	return source;
}

// A sandboxed document is an email. It must stay exactly as it was made.
const isPage = (response: Response) =>
	response.headers.get("Content-Type")?.startsWith("text/html") &&
	!response.headers.get("Content-Security-Policy")?.includes("; sandbox");
async function edit(response: Response, change: (html: string) => string) {
	return response.body
		? new Response(change(await response.text()), response)
		: response;
}

/** Writes the account's theme into a member's page. Unset or unknown leaves it to the browser. */
export async function accountTheme(response: Response, value: string | null) {
	const theme = parse(value);
	if (!theme || !isPage(response)) return response;
	return edit(response, (html) =>
		html.replace(
			// A page that already carries the theme starts differently.
			/<html (?!data-account-theme)/,
			"<html data-account-theme" +
				(theme.slug === "graphite" ? "" : ` data-theme-pack="${theme.slug}"`) +
				(theme.mode === "system" ? " " : ` data-color-mode="${theme.mode}" `),
		),
	);
}
/**
 * Adds the script for this browser's own theme, and allows it in the policy.
 * With `files` the stylesheet gets the address that the browser may keep.
 */
export async function browserTheme(
	response: Response,
	files?: SiteGateBindings,
) {
	if (!isPage(response)) return response;
	const [source, link] = await Promise.all([
		scriptSource(headScript),
		files ? currentStyleLink(files) : styleLink,
	]);
	const result = await edit(response, (html) =>
		html.replace(styleLink, () => `<script>${headScript}</script>${link}`),
	);
	return allowScript(result, source);
}
/** Adds one script source to a page's policy. */
export function allowScript(page: Response, source: string) {
	const rules = page.headers.get("Content-Security-Policy");
	if (!rules) return page;
	const allowed = new Response(page.body, page);
	allowed.headers.set(
		"Content-Security-Policy",
		rules.includes("script-src ")
			? rules.replace("script-src ", () => `script-src ${source} `)
			: `${rules}; script-src ${source}`,
	);
	return allowed;
}

/** Shown by the reader script, which also applies and saves each choice. */
export function ThemeButton() {
	return (
		<button
			type="button"
			hidden
			data-action="theme"
			aria-label="Appearance"
			aria-haspopup="dialog"
		>
			<Icon name="palette" />
		</button>
	);
}
// No form: Enter in the filter must not close the panel.
export function ThemeDialog({ member }: { member: boolean }) {
	return (
		<dialog
			class="theme-picker"
			data-themes=""
			aria-labelledby="appearanceTitle"
		>
			<div class="theme-head">
				<div class="line">
					<h2 id="appearanceTitle">Appearance</h2>
					<button
						type="button"
						class="push"
						data-done=""
						aria-label="Close appearance"
					>
						<Icon name="x" />
					</button>
				</div>
				<fieldset class="theme-modes">
					<legend>Color mode</legend>
					{(
						[
							["light", "sun"],
							["dark", "moon"],
							["system", "monitor"],
						] as const
					).map(([value, icon]) => (
						<label>
							<input type="radio" name="mode" value={value} />
							<Icon name={icon} />
							{modes[value]}
						</label>
					))}
				</fieldset>
				<div class="theme-now">
					<p>
						<small>Theme pack</small>
						<strong aria-live="polite">{themes[0].name}</strong>
					</p>
					<button type="button" data-step="-1" aria-label="Previous theme">
						<Icon name="chevron-left" />
					</button>
					<button type="button" data-step="1" aria-label="Next theme">
						<Icon name="chevron-right" />
					</button>
				</div>
				<label class="theme-find">
					<Icon name="search" />
					<input
						type="search"
						aria-label="Find a theme"
						placeholder="Find a theme"
						autocomplete="off"
					/>
				</label>
			</div>
			<fieldset class="theme-list">
				<legend>Theme pack</legend>
				{themes.map(({ slug, name }) => (
					<label>
						<input type="radio" name="theme" value={slug} />
						<span class="theme-sample" data-theme-pack={slug} aria-hidden="true">
							Aa
							<i />
							<b />
						</span>
						<span class="theme-name">
							{name}
							<Icon name="check" />
						</span>
					</label>
				))}
				<output data-none="" />
			</fieldset>
			<div class="theme-foot">
				<div class="theme-note">
					<p>
						{member
							? "Saved to your account and used on all your devices."
							: "Remembered in this browser."}
					</p>
					<output data-result="" />
				</div>
				<button type="button" data-reset="">
					Reset
				</button>
				<button type="button" class="primary push" data-done="">
					Done
				</button>
			</div>
		</dialog>
	);
}
/** The same setting on the account page, as a form that needs no script. */
export function ThemeSettings({ value }: { value: string | null }) {
	const now = parse(value) ?? { slug: themes[0].slug, mode: "system" };
	return (
		<section class="box" id="theme" tabindex={-1} aria-labelledby="theme-title">
			<h2 id="theme-title">Theme</h2>
			<form class="fields" method="post" action="/account#theme">
				<label>
					Colors
					<select name="theme">
						{themes.map(({ slug, name }) => (
							<option value={slug} selected={slug === now.slug}>
								{name}
							</option>
						))}
					</select>
				</label>
				<label>
					Color mode
					<select name="mode">
						{Object.entries(modes).map(([mode, label]) => (
							<option value={mode} selected={mode === now.mode}>
								{label}
							</option>
						))}
					</select>
				</label>
				<button type="submit" name="action" value="theme">
					Save theme
				</button>
			</form>
		</section>
	);
}

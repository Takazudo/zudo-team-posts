import { Icon } from "./icons.js";
import { themes } from "./themelist.js";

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
	const root = document.documentElement;
	if (root.hasAttribute("data-account-theme")) return;
	try {
		const [slug, mode] = (localStorage.getItem("team-posts:theme") || "").split(":");
		if (/^[a-z0-9-]+$/.test(slug) && slug !== "graphite") root.dataset.themePack = slug;
		if (mode === "light" || mode === "dark") root.dataset.colorMode = mode;
	} catch {}
})();`;
let policy: Promise<string> | undefined;
function headScriptSource() {
	policy ??= crypto.subtle
		.digest("SHA-256", new TextEncoder().encode(headScript))
		.then(
			(hash) =>
				"'sha256-" +
				btoa(String.fromCharCode(...new Uint8Array(hash))) +
				"'",
		);
	return policy;
}

const isPage = (response: Response) =>
	response.headers.get("Content-Type")?.startsWith("text/html");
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
			"<html ",
			"<html data-account-theme" +
				(theme.slug === "graphite" ? "" : ` data-theme-pack="${theme.slug}"`) +
				(theme.mode === "system" ? " " : ` data-color-mode="${theme.mode}" `),
		),
	);
}
/** Adds the script for this browser's own theme, and allows it in the policy. */
export async function browserTheme(response: Response) {
	if (!isPage(response)) return response;
	const source = await headScriptSource();
	const result = await edit(response, (html) =>
		html.replace(
			'<link rel="stylesheet" href="/team.css">',
			(link) => `<script>${headScript}</script>${link}`,
		),
	);
	const rules = result.headers.get("Content-Security-Policy");
	if (!rules) return result;
	const themed = new Response(result.body, result);
	themed.headers.set(
		"Content-Security-Policy",
		rules.includes("script-src ")
			? rules.replace("script-src ", () => `script-src ${source} `)
			: `${rules}; script-src ${source}`,
	);
	return themed;
}

/** Shown by the reader script, which also applies and saves each choice. */
export function ThemeButton() {
	return (
		<button
			type="button"
			hidden
			data-action="theme"
			aria-label="Theme"
			aria-haspopup="dialog"
		>
			<Icon name="palette" />
		</button>
	);
}
export function ThemeDialog({ member }: { member: boolean }) {
	return (
		<dialog class="theme-picker" data-themes="" aria-labelledby="theme-title">
			<form method="dialog">
				<div class="line">
					<h2 id="theme-title">Theme</h2>
					<output />
					<button type="submit" class="push">
						Close
					</button>
				</div>
				<p>
					<span data-kept="account" hidden={!member}>
						Saved to your account and used on all your devices.
					</span>
					<span data-kept="browser" hidden={member}>
						Remembered in this browser.
					</span>
				</p>
				<fieldset class="theme-modes">
					<legend>Color mode</legend>
					{Object.entries(modes).map(([value, label]) => (
						<label>
							<input type="radio" name="mode" value={value} /> {label}
						</label>
					))}
				</fieldset>
				<fieldset class="theme-list">
					<legend>Colors</legend>
					{themes.map(({ slug, name }) => (
						<label>
							<input type="radio" name="theme" value={slug} />
							<span class="theme-sample" data-theme-pack={slug} aria-hidden="true">
								Aa
							</span>
							{name}
						</label>
					))}
				</fieldset>
			</form>
		</dialog>
	);
}
/** The same setting on the account page, as a form that needs no script. */
export function ThemeSettings({ value }: { value: string | null }) {
	const now = parse(value) ?? { slug: themes[0].slug, mode: "system" };
	return (
		<section class="box" id="theme" tabindex={-1} aria-labelledby="theme-title">
			<h2 id="theme-title">Theme</h2>
			<form class="fields" method="post" action="/account">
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

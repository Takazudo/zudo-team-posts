import type { SiteGateBindings } from "./gate.js";
import { paths } from "./writerbundle.js";

/*
 * Fixed files carry a hash of their content in the address, so a browser may
 * keep them for good. `private` because a site password may protect the site.
 */
const kept = "private, max-age=31536000, immutable";
/** For pictures: a browser may keep them, but asks each time before it shows them. */
export const asked = "private, no-cache";
/** Whether an answer says itself how a browser keeps it. Everything else is `no-store`. */
export const isKept = (response: Response) =>
	[kept, asked].includes(response.headers.get("Cache-Control") ?? "");

/**
 * Answers a fixed file. Another or a missing hash gets the current content
 * without storing it, so a page from an older version keeps working.
 */
export function fixed(
	request: Request,
	path: string,
	body: BodyInit,
	type: string,
) {
	const url = new URL(request.url);
	return new Response(body, {
		headers: {
			"Cache-Control":
				url.pathname + url.search === path ? kept : "private, no-store",
			"Content-Type": type,
			"X-Content-Type-Options": "nosniff",
		},
	});
}
export const script = (request: Request, path: string, code: string) =>
	fixed(request, path, code, "text/javascript; charset=utf-8");

export const typographyLink = `<link rel="stylesheet" href="${paths.typography.replace("&", "&amp;")}">`;
/** The stylesheet that every page names. A host compiles it, so its hash is known only here. */
export const styleLink = '<link rel="stylesheet" href="/team.css">';
type Sheet = { css: string; path: string };
const sheets = new WeakMap<object, Sheet>();
async function stylesheet(env: SiteGateBindings) {
	const files = (env.SITE_ASSETS ?? env.ASSETS) as
		| SiteGateBindings["SITE_ASSETS"]
		| undefined;
	if (typeof files?.fetch !== "function") return;
	let sheet = sheets.get(files);
	if (!sheet) {
		const response = await files.fetch(
			new Request(new URL("/team.css", env.BETTER_AUTH_URL)),
		);
		if (!response.ok) return;
		const css = await response.text();
		const hash = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(css),
		);
		const version = Array.from(new Uint8Array(hash).slice(0, 8), (byte) =>
			byte.toString(16).padStart(2, "0"),
		).join("");
		sheet = { css, path: "/?view=stylesheet&v=" + version };
		sheets.set(files, sheet);
	}
	return sheet;
}
/** The page's stylesheet link with its hash. Without one, the plain file still works. */
export async function currentStyleLink(env: SiteGateBindings) {
	const sheet = await stylesheet(env).catch(() => undefined);
	return sheet
		? `<link rel="stylesheet" href="${sheet.path.replace("&", "&amp;")}">`
		: styleLink;
}
export async function styleAsset(request: Request, env: SiteGateBindings) {
	const sheet = await stylesheet(env);
	return sheet
		? fixed(request, sheet.path, sheet.css, "text/css; charset=utf-8")
		: new Response(null, { status: 404 });
}

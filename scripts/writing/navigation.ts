import { init } from "@takazudo/zfb-runtime/client-router";
import { commentScript } from "../../packages/zudo-team-posts/src/commentmarkup.js";
import { loading } from "./loading.js";

const persist = "data-zfb-transition-persist";
const readerOf = (doc: Document) =>
	doc.querySelector<HTMLElement>("[data-reader]")?.dataset.reader;
const reader = readerOf(document);
const guest = reader === "guest";
// The build's hash of the comment bundle, set in scripts/writer.mjs.
declare const COMMENT_HASH: string;
const pinned = (src: string, integrity: string) =>
	new URL(src, location.href).href + " " + integrity;
const identify = (script: HTMLScriptElement) => {
	const src = script.getAttribute("src");
	return src ? pinned(src, script.integrity) : script.text;
};
// The response policy pins these exact scripts; a page that needs another one,
// or a newer version of one, loads normally.
const known = new Set(Array.from(document.scripts, identify));
// Every member page allows the comment composer, so any of them can open an article.
if (!guest) known.add(pinned(commentScript, COMMENT_HASH));

/** Whether an address can be shown inside this reader; others load normally at once. */
function inside(url: URL) {
	const view = url.searchParams.get("view");
	// A notification redirects to its comment, and fetch hides that fragment.
	if (view === "notifications" && url.searchParams.has("open")) return false;
	// Attachments are files, not pages.
	if (view === "media") return false;
	return guest
		? view === null && /^\/(public(\/articles\/[^/]+)?)?$/.test(url.pathname)
		: url.pathname === "/" && view !== "write" && view !== "settings";
}

const choices = {
	sort: ["oldest", "stars"],
	layout: ["cards", "list"],
};
/**
 * Adds this device's stored feed order and layout, as the reader script does
 * on a full load. Without it that script would load the swapped page again.
 */
function preferred(url: URL) {
	const view = url.searchParams.get("view");
	const feed = guest
		? !url.pathname.startsWith("/public/")
		: view === null ||
			["feed", "starred", "profile", "collection"].includes(view);
	if (!feed || url.searchParams.has("cursor")) return url;
	const next = new URL(url);
	try {
		for (const [name, values] of Object.entries(choices)) {
			const stored = localStorage.getItem("team-posts:" + reader + ":" + name);
			if (!next.searchParams.get(name) && stored && values.includes(stored))
				next.searchParams.set(name, stored);
		}
	} catch {
		/* Device preferences are optional. */
	}
	return next;
}

function signature(root: Element) {
	return Array.from(
		root.querySelectorAll("a,img,form,input,button,strong,hr"),
		(node) =>
			[
				node.tagName,
				node.getAttribute("href"),
				node.getAttribute("src"),
				node.getAttribute("action"),
				node.getAttribute("name"),
				node.matches("a,strong") ? node.textContent?.trim() : "",
			].join("\u0000"),
	).join("\n");
}

document.addEventListener(
	"submit",
	(event) => {
		const form = event.target;
		if (form instanceof HTMLFormElement && form.method === "post")
			form.setAttribute("data-zfb-reload", "");
	},
	true,
);

// Pages outside the reader have their own scripts and policy, so their links skip the swap fetch.
document.addEventListener(
	"click",
	(event) => {
		const link = (event.target as Element | null)?.closest?.("a[href]");
		if (link instanceof HTMLAnchorElement && !inside(new URL(link.href)))
			link.setAttribute("data-zfb-reload", "");
	},
	true,
);

loading();

document.addEventListener("zfb:before-preparation", (event) => {
	const preparation = event as Event & {
		loader: () => Promise<void>;
		navigationType: string;
		newDocument: Document;
		to: URL;
	};
	// Unsynchronized work must pass through the full-page unload flush.
	if (document.querySelector("[data-unsynced]")) {
		event.preventDefault();
		return;
	}
	if (preparation.navigationType !== "traverse")
		preparation.to = preferred(preparation.to);
	const load = preparation.loader;
	preparation.loader = async () => {
		await load();
		const next = preparation.newDocument;
		if (
			next !== document &&
			// Signing in, out or as someone else changes the reader and its policy.
			(readerOf(next) !== reader ||
				Array.from(next.scripts).some((script) => !known.has(identify(script))))
		)
			event.preventDefault();
	};
});

document.addEventListener("zfb:before-swap", (event) => {
	const next = (event as Event & { newDocument: Document }).newDocument;
	const drawer = document.querySelector<HTMLDialogElement>("[data-drawer]");
	const nav = drawer?.querySelector("nav");
	if (nav) document.querySelector("[data-reader] .rail")?.append(nav);
	if (drawer?.open) drawer.close();
	// The reader script applies these again, but only after the first new frame is captured.
	const app = document.querySelector("[data-reader]");
	for (const name of ["icons", "collapsed"])
		if (app?.classList.contains(name))
			next.querySelector("[data-reader]")?.classList.add(name);
	for (const old of Array.from(document.querySelectorAll(`[${persist}]`))) {
		const key = old.getAttribute(persist);
		const fresh = Array.from(next.querySelectorAll(`[${persist}]`)).find(
			(node) => node.getAttribute(persist) === key,
		);
		if (!fresh) continue;
		if (signature(old) !== signature(fresh)) {
			old.removeAttribute(persist);
			continue;
		}
		const links = old.querySelectorAll("a");
		fresh.querySelectorAll("a").forEach((link, index) => {
			const current = link.getAttribute("aria-current");
			if (current === null) links[index]?.removeAttribute("aria-current");
			else links[index]?.setAttribute("aria-current", current);
		});
		const fields = old.querySelectorAll("input");
		fresh.querySelectorAll("input").forEach((input, index) => {
			const field = fields[index];
			if (field && field !== document.activeElement) field.value = input.value;
		});
	}
});

// Images and scripts change the height above a hash target after the swap.
// Keep it in view until they are done or the visitor takes over.
let traversing = false;
let settled = new AbortController();
document.addEventListener("zfb:before-swap", (event) => {
	settled.abort();
	traversing =
		(event as Event & { navigationType: string }).navigationType === "traverse";
});
document.addEventListener("zfb:after-swap", () => {
	if (traversing || !location.hash) return;
	let id = location.hash.slice(1);
	try {
		id = decodeURIComponent(id);
	} catch {
		/* A malformed escape is looked up as written. */
	}
	const target = document.getElementById(id);
	if (!target) return;
	settled = new AbortController();
	const { signal } = settled;
	const align = () => target.scrollIntoView();
	for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
		addEventListener(type, () => settled.abort(), { signal, passive: true });
	document.addEventListener("zfb:page-load", align, { signal });
	for (const image of document.querySelectorAll<HTMLImageElement>("main img"))
		if (!image.complete) image.addEventListener("load", align, { signal });
});

// Focus in the kept header or rail stays there, and the browser handles hash targets.
document.addEventListener("zfb:after-swap", () => {
	const active = document.activeElement;
	if ((active && active !== document.body) || location.hash) return;
	const main = document.querySelector<HTMLElement>(".tp > main");
	if (!main) return;
	main.tabIndex = -1;
	main.focus({ preventScroll: true });
});

init();

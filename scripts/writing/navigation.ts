import { init } from "@takazudo/zfb-runtime/client-router";
import { loading } from "./loading.js";
import { arriving, staying } from "./outlets.js";

const persist = "data-zfb-transition-persist";
const readerOf = (doc: Document) =>
	doc.querySelector<HTMLElement>("[data-reader]")?.dataset.reader;
const reader = readerOf(document);
const guest = reader === "guest";
// The address and hash of the comment bundle, set in scripts/writer.mjs.
declare const COMMENT_PATH: string;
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
if (!guest) known.add(pinned(COMMENT_PATH, COMMENT_HASH));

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

/**
 * Shows the layout control and the stored layout before the first new frame,
 * so the control keeps its place and focus. The reader script does the same on
 * a full load.
 */
function arrange(next: Document) {
	const app = next.querySelector<HTMLElement>("[data-reader]");
	const layouts = app?.querySelector<HTMLElement>("[data-layouts]");
	if (!app || !layouts) return;
	layouts.hidden = false;
	try {
		const stored = localStorage.getItem("team-posts:" + reader + ":layout");
		if (stored !== "cards" && stored !== "list") return;
		app.dataset.layout = stored;
		for (const button of layouts.querySelectorAll("button"))
			button.setAttribute("aria-pressed", String(button.value === stored));
	} catch {
		/* Device preferences are optional. */
	}
}

// Signing in leads back to the open page, so this address changes with it.
const signIn = "a.sign-in";
function signature(root: Element) {
	return Array.from(
		root.querySelectorAll("a,img,form,input,button,strong,hr"),
		(node) =>
			[
				node.tagName,
				node.matches(signIn) ? "" : node.getAttribute("href"),
				node.getAttribute("src"),
				node.getAttribute("action"),
				node.getAttribute("name"),
				// The number of the bell is counted again after every page change.
				node.matches("a:not([data-bell]),strong") ? node.textContent?.trim() : "",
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

// "Back" on a post returns to the page that it was opened from, where the reader left it.
// Each entry of the history keeps how many steps after that page it is. A post that was
// opened directly has no steps, and there the link leads to the team feed.
const onPost = () =>
	!!document.querySelector('[data-screen="article"],[data-screen="history"]');
/** The steps from the list to the page on screen. */
const taken = (): number | undefined =>
	// Open search results are a page of their own, although they cover a post.
	onPost() && !history.state?.search ? history.state?.steps : 0;
let from: number | undefined;
let left = "";
function step() {
	// The same address keeps its entry, for example when the search panel closes.
	if (from === undefined || location.href === left || !onPost()) return;
	if (history.state?.steps === undefined)
		history.replaceState({ ...history.state, steps: from + 1 }, "");
}
document.addEventListener(
	"click",
	(event) => {
		const steps: number | undefined = history.state?.steps;
		from = taken();
		// The router can write the new address a moment before the old page goes away.
		left = onPost() ? location.href : "";
		// A link within the page has added its entry by then.
		setTimeout(step);
		if (!(event.target as Element | null)?.closest?.("a[data-back]")) return;
		if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		// Browsers drop the oldest entries of a tab, in Chrome from the 51st on.
		if (!steps || steps >= history.length) return;
		event.preventDefault();
		history.go(-steps);
	},
	true,
);
document.addEventListener("zfb:after-swap", () => {
	if (!traversing) step();
});
// A notification and a form load the next page normally, with a new run of this script.
const parting = "team-posts:left";
const here = () => [location.href, history.length, window.navigation?.currentEntry?.index].join();
addEventListener("pagehide", () => {
	try {
		sessionStorage.setItem(
			parting,
			JSON.stringify({ steps: taken(), page: location.href, entry: here() }),
		);
	} catch {
		/* "Back" leads to the team feed then. */
	}
});
function arrive() {
	try {
		const last = JSON.parse(sessionStorage.getItem(parting) ?? "null");
		sessionStorage.removeItem(parting);
		if (last?.steps === undefined || !onPost() || history.state?.steps !== undefined) return;
		// Pages without this script, such as the editor, leave the note of an earlier page.
		if (document.referrer !== last.page.split("#")[0]) return;
		// Firefox keeps the entry when a form leads to the address that it was sent from.
		const steps = last.steps + (here() === last.entry ? 0 : 1);
		history.replaceState({ ...history.state, steps }, "");
	} catch {
		/* "Back" leads to the team feed then. */
	}
}

/**
 * Safari before 27 doesn't hold the text in place when a picture above it loads
 * late. There all pictures load with the page.
 */
function complete(page: Document) {
	if (CSS.supports("overflow-anchor", "auto")) return;
	for (const image of page.querySelectorAll<HTMLImageElement>("img[loading=lazy]"))
		image.loading = "eager";
}
complete(document);

/**
 * A browser soon forgets the pictures of a page that was left. On the way back their
 * height is needed at once, or the reader arrives at another line.
 */
const sizes = new Map<string, { width: number; height: number }>();
function measured(page: Document) {
	for (const { src, naturalWidth: width, naturalHeight: height } of document.images)
		if (width) sizes.set(src, { width, height });
	for (const image of page.querySelectorAll<HTMLImageElement>(
		":is(.article-body, .comment-body) img",
	))
		Object.assign(image, sizes.get(image.src));
}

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

/** What the fields that stay said when the page change began. */
const said = new WeakMap<HTMLInputElement, string>();
document.addEventListener("zfb:before-preparation", () => {
	for (const field of document.querySelectorAll<HTMLInputElement>(`[${persist}] input`))
		said.set(field, field.value);
});
document.addEventListener("zfb:before-swap", (event) => {
	const next = (event as Event & { newDocument: Document }).newDocument;
	// The swap replaces the root's attributes; the theme on screen stays.
	for (const name of ["data-account-theme", "data-theme-pack", "data-color-mode"]) {
		const value = document.documentElement.getAttribute(name);
		if (value === null) next.documentElement.removeAttribute(name);
		else next.documentElement.setAttribute(name, value);
	}
	const drawer = document.querySelector<HTMLDialogElement>("[data-drawer]");
	const nav = drawer?.querySelector("nav");
	if (nav) document.querySelector("[data-reader] .rail")?.append(nav);
	if (drawer?.open) drawer.close();
	// The reader script applies these again, but only after the first new frame is captured.
	const app = document.querySelector("[data-reader]");
	for (const name of ["icons", "collapsed"])
		if (app?.classList.contains(name))
			next.querySelector("[data-reader]")?.classList.add(name);
	arrange(next);
	complete(next);
	measured(next);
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
			if (link.matches(signIn))
				links[index]?.setAttribute("href", link.getAttribute("href") ?? "");
		});
		const fields = old.querySelectorAll("input");
		fresh.querySelectorAll("input").forEach((input, index) => {
			const field = fields[index];
			// What is being typed while the page loads stays.
			if (field && (field !== document.activeElement || field.value === said.get(field)))
				field.value = input.value;
		});
	}
});

// Animate only what differs. Around it, focus and scrolling stay as they were.
const controls = "a,button,input,select,summary";
const describe = (node: Element) =>
	[
		node.tagName,
		node.getAttribute("name"),
		node.matches("button") ? node.getAttribute("value") : "",
		// Counts in a label can differ between two pages.
		(node.getAttribute("aria-label") ?? node.textContent)?.replace(/\d+/g, ""),
	].join("\u0000");
let restore: (() => void) | undefined;
document.addEventListener("zfb:before-swap", (event) => {
	const { newDocument, from, to, navigationType, sourceElement } =
		event as Event & {
			newDocument: Document;
			from: URL;
			to: URL;
			navigationType: string;
			sourceElement?: Element;
		};
	restore = undefined;
	const old = document.querySelector<HTMLElement>(".tp > main");
	const fresh = newDocument.querySelector<HTMLElement>(".tp > main");
	if (!old || !fresh) return;
	const parts = arriving(old, fresh, from, to);
	if (parts.length > 2 || parts.some((part) => part.fresh === fresh)) {
		fresh.dataset.arriving = "main";
		return;
	}
	parts.forEach((part, index) => {
		part.fresh.dataset.arriving = String(index + 1);
	});
	const kept = (node?: Element | null): node is Element =>
		!!node &&
		old.contains(node) &&
		!parts.some((part) => part.old?.contains(node));
	const same = (root: Element, key: string) =>
		Array.from(root.querySelectorAll(controls)).filter(
			(node) =>
				describe(node) === key &&
				!parts.some(
					(part) => part.old?.contains(node) || part.fresh.contains(node),
				),
		);
	const active = document.activeElement;
	let focus: Element | undefined;
	if (kept(active) && active.matches(controls)) {
		const key = describe(active);
		focus = same(fresh, key)[same(old, key).indexOf(active)];
	}
	// The clicked control stays under the pointer, even in an inner scroller
	// where something above it closes.
	let anchor: Element | undefined;
	let place = 0;
	if (kept(sourceElement)) {
		const key = describe(sourceElement);
		anchor = same(fresh, key)[same(old, key).indexOf(sourceElement)];
		place = sourceElement.getBoundingClientRect().top;
	}
	const y =
		navigationType !== "traverse" &&
		!to.hash &&
		kept(sourceElement) &&
		// A link below the changed part starts at its top.
		parts.every(
			(part) => !part.old || place < part.old.getBoundingClientRect().bottom,
		)
			? scrollY
			: undefined;
	const scrolled = staying(old, fresh, parts).map(
		(part) => [part.fresh, part.old.scrollTop] as const,
	);
	restore = () => {
		// The router has just moved to the top, as for a new page.
		if (y !== undefined) scrollTo({ top: y, behavior: "instant" });
		for (const [node, top] of scrolled) if (top) node.scrollTop = top;
		if (anchor) {
			const target = anchor;
			const scroller = scrolled
				.filter(
					([node]) =>
						node.contains(target) && node.scrollHeight > node.clientHeight,
				)
				.pop();
			if (scroller)
				scroller[0].scrollTop += target.getBoundingClientRect().top - place;
		}
		if (focus instanceof HTMLElement) focus.focus({ preventScroll: true });
	};
});
document.addEventListener("zfb:after-swap", () => {
	restore?.();
	restore = undefined;
});

// Images and scripts change the height above a hash target after the swap.
// Keep it in view until they are done or the visitor scrolls. Images further
// down load only then, and must not bring the visitor back.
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
	const top = () => target.getBoundingClientRect().top;
	let place = 0,
		y = 0;
	const align = () => {
		target.scrollIntoView();
		place = top();
		y = scrollY;
	};
	align();
	addEventListener(
		"scroll",
		() => {
			// The browser scrolls too, to keep the target where it is.
			if (scrollY !== y && Math.abs(top() - place) > 2) settled.abort();
		},
		{ signal, passive: true },
	);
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
	// The browser itself follows autofocus only on the first page.
	const chosen = main.querySelector<HTMLElement>(
		"[autofocus]:not(dialog [autofocus])",
	);
	if (chosen) return chosen.focus();
	main.tabIndex = -1;
	main.focus({ preventScroll: true });
});

init();
arrive();

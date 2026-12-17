import { init } from "@takazudo/zfb-runtime/client-router";

const persist = "data-zfb-transition-persist";
// The response policy pins these exact scripts; a page that needs another one loads normally.
const known = new Set(
	Array.from(document.scripts, (script) => script.src || script.text),
);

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

// The writer has its own scripts and policy, so its links skip the swap fetch.
document.addEventListener(
	"click",
	(event) => {
		const link = (event.target as Element | null)?.closest?.("a[href]");
		if (
			link instanceof HTMLAnchorElement &&
			new URL(link.href).searchParams.get("view") === "write"
		)
			link.setAttribute("data-zfb-reload", "");
	},
	true,
);

document.addEventListener("zfb:before-preparation", (event) => {
	const preparation = event as Event & {
		loader: () => Promise<void>;
		newDocument: Document;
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
			Array.from(next.scripts).some(
				(script) =>
					!known.has(
						script.getAttribute("src")
							? new URL(script.getAttribute("src") ?? "", location.href).href
							: script.text,
					),
			)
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

init();

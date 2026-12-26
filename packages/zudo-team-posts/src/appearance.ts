// Standalone ES module, shared by the catalog and the private shell.
const key = "tp.appearance.v1";
function read(name: string) {
	try {
		return localStorage.getItem(name);
	} catch {
		return null;
	}
}
function save(name: string, value: string) {
	try {
		localStorage.setItem(name, value);
	} catch {
		/* Device preferences remain usable in memory. */
	}
}
export function mountTeam(root: HTMLElement, scope: string) {
	const controller = new AbortController(),
		{ signal } = controller;
	const one = <T extends HTMLElement = HTMLElement>(selector: string) =>
		root.querySelector<T>(selector);
	const required = <T extends HTMLElement = HTMLElement>(selector: string) => {
		const element = one<T>(selector);
		if (!element) throw Error("Missing shell control " + selector);
		return element;
	};
	const all = <T extends HTMLElement = HTMLElement>(selector: string) =>
		Array.from(root.querySelectorAll<T>(selector));
	one<HTMLInputElement>("[data-search-pack]")?.addEventListener(
		"input",
		(e) => {
			if (e.target instanceof HTMLInputElement) {
				const query = e.target.value.trim().toLowerCase();
				for (const b of choices)
					b.hidden = !b.textContent?.toLowerCase().includes(query);
			}
		},
		{ signal },
	);
	const html = document.documentElement,
		os = matchMedia("(prefers-color-scheme: dark)");
	const mode = required<HTMLSelectElement>("[data-mode]");
	const failed = (img: HTMLImageElement) => {
		if (img.closest(".portrait")) img.hidden = true;
	};
	root.addEventListener(
		"error",
		(e) => {
			if (e.target instanceof HTMLImageElement) failed(e.target);
		},
		{ capture: true, signal },
	);
	for (const img of all<HTMLImageElement>(".portrait img"))
		if (img.complete && !img.naturalWidth) failed(img);
	const choices = all("[data-pack]");
	let slug = "graphite",
		generation = 0;
	let current = document.querySelector<HTMLLinkElement>(
		"link[data-active-pack]",
	);
	function colors() {
		html.style.colorScheme =
			mode.value === "system" ? (os.matches ? "dark" : "light") : mode.value;
	}
	async function apply(requested: string, persist = true) {
		const ticket = ++generation;
		const pack = choices.some((x) => x.dataset.pack === requested)
			? requested
			: "graphite";
		const status = required("[data-theme] output");
		status.textContent = "";
		let next: HTMLLinkElement | null = null;
		if (pack !== "graphite") {
			next = document.createElement("link");
			next.rel = "stylesheet";
			next.href = "/studio/" + pack + "/pack.css";
			const loaded = await new Promise<boolean>((resolve) => {
				if (!next) return;
				next.onload = () => resolve(true);
				next.onerror = () => resolve(false);
				document.head.append(next);
			});
			if (ticket !== generation || signal.aborted || !loaded) {
				next.remove();
				if (ticket === generation && !loaded)
					status.textContent = "Theme unavailable. Previous theme retained.";
				return;
			}
		}
		const anchor = position();
		current?.remove();
		current = next;
		if (next) next.dataset.activePack = "";
		slug = pack;
		html.dataset.themePack = slug;
		colors();
		restore(anchor);
		for (const button of choices)
			button.setAttribute("aria-pressed", String(button.dataset.pack === slug));
		if (persist) save(key, slug + ":" + mode.value);
	}
	function sync() {
		const [pack, m] = read(key)?.split(":") ?? [];
		mode.value = ["dark", "light"].includes(m) ? m : "system";
		colors();
		void apply(pack, false);
	}
	function position() {
		const target = all(".reading h2,.reading h3,.posts article").find(
			(el) => !el.hidden && el.getBoundingClientRect().bottom > 74,
		);
		return target && { target, y: target.getBoundingClientRect().top };
	}
	function restore(anchor: ReturnType<typeof position>) {
		if (anchor)
			window.scrollBy(0, anchor.target.getBoundingClientRect().top - anchor.y);
	}
	const vimKey = "team-posts:" + scope + ":vim";
	const vim = one<HTMLInputElement>("[data-pref=vim]");
	os.addEventListener("change", colors, { signal });
	window.addEventListener(
		"storage",
		(e) => {
			if (e.key === key || !e.key) sync();
			if (vim && (e.key === vimKey || e.key === null))
				vim.checked = read(vimKey) === "on";
		},
		{ signal },
	);
	mode.addEventListener(
		"change",
		() => {
			colors();
			save(key, slug + ":" + mode.value);
		},
		{ signal },
	);
	sync();
	const prefix = "tp." + scope + ".";
	const pref = (name: string) =>
		name === "vim" ? String(read(vimKey) === "on") : read(prefix + name);
	const update = (name: string, value: string) => {
		if (name === "vim") save(vimKey, value === "true" ? "on" : "off");
		else save(prefix + name, value);
		root.dispatchEvent(
			new CustomEvent("team-preference", {
				bubbles: true,
				detail: { name, value },
			}),
		);
	};
	const drawer = required<HTMLDialogElement>("[data-drawer]");
	const desktop = matchMedia("(min-width:1024px)");
	desktop.addEventListener(
		"change",
		() => {
			if (desktop.matches) drawer.close();
		},
		{ signal },
	);
	const posts = one(".posts"),
		items = all(".posts article");
	let filter = "all",
		page = 1;
	let auto = pref("auto") === "true";
	const pages = one("[data-pages]");
	function paginate() {
		if (!pages) return;
		const matches = all(".posts article").filter(
			(item) => filter === "all" || item.dataset.kind === filter,
		);
		const last = Math.max(1, Math.ceil(matches.length / 10));
		page = Math.min(last, Math.max(page, 1));
		for (const item of items) {
			const i = matches.indexOf(item);
			item.hidden = i < 0 || i >= page * 10 || (!auto && i < (page - 1) * 10);
		}
		required("[data-empty]").hidden = !!matches.length;
		pages.hidden = !matches.length;
		required("[data-range]").textContent =
			(auto ? 1 : (page - 1) * 10 + 1) +
			"–" +
			Math.min(page * 10, matches.length) +
			" of " +
			matches.length +
			" posts";
		required("[data-action=loading] span").textContent = auto
			? "Auto-load"
			: "Pagination";
		required("[data-action=prev]").hidden = auto || last === 1;
		required("[data-action=next]").hidden =
			last === 1 || (auto && page === last);
		required<HTMLButtonElement>("[data-action=prev]").disabled =
			auto || page === 1;
		required<HTMLButtonElement>("[data-action=next]").disabled = page === last;
	}
	function applySort(order: string) {
		// The original SSR order is newest first, including the tie-breaker for stars.
		const sorted = [...items];
		if (order === "oldest") sorted.reverse();
		if (order === "stars")
			sorted.sort((a, b) => Number(b.dataset.stars) - Number(a.dataset.stars));
		posts?.append(...sorted);
		page = 1;
		paginate();
	}
	if (pages) {
		const sort = required<HTMLSelectElement>("[data-sort]");
		const saved = pref("sort");
		sort.value = saved === "oldest" || saved === "stars" ? saved : "latest";
		applySort(sort.value);
		const observer = new IntersectionObserver((entries) => {
			if (auto && entries[0].isIntersecting) {
				page++;
				paginate();
			}
		});
		observer.observe(pages);
		signal.addEventListener("abort", () => observer.disconnect());
	}
	function layout(value: string) {
		root.dataset.layout = value;
		for (const button of all(".seg button"))
			button.setAttribute(
				"aria-pressed",
				String(button.dataset.action === value),
			);
	}
	layout(pref("layout") || "blog");
	root.dataset.outline = String(pref("outline") !== "false");
	for (const option of all<HTMLInputElement | HTMLSelectElement>(
		"[data-pref]",
	)) {
		const value = pref(option.dataset.pref ?? "");
		if (value === null) continue;
		if (option instanceof HTMLInputElement) option.checked = value === "true";
		else if (Array.from(option.options).some((o) => o.value === value))
			option.value = value;
	}
	root.addEventListener(
		"change",
		(e) => {
			const el = e.target;
			if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement))
				return;
			if (el.hasAttribute("data-search-pack")) return;
			const { pref: name, icon, share } = el.dataset;
			if (name)
				update(
					name,
					el instanceof HTMLInputElement ? String(el.checked) : el.value,
				);
			if (el instanceof HTMLSelectElement && el.hasAttribute("data-sort")) {
				update("sort", el.value);
				applySort(el.value);
			}
			if (el instanceof HTMLInputElement && share) {
				const text = el.closest("label")?.querySelector("span");
				if (text) text.textContent = el.checked ? "Public" : "Private";
				const card = el.closest<HTMLElement>("[data-private]");
				if (card) card.dataset.private = String(!el.checked);
			}
			if (el instanceof HTMLInputElement && (icon || share)) {
				const file = el.files?.[0];
				if (
					icon &&
					(!file ||
						file.size > 2097152 ||
						!["image/jpeg", "image/png", "image/webp"].includes(file.type))
				) {
					el.value = "";
					required("[data-notice]").textContent =
						"Choose a PNG, JPEG or WebP up to 2 MB.";
					return;
				}
				if (icon && file) {
					const portrait = el.closest("label")?.querySelector(".portrait");
					if (portrait) {
						const image = new Image();
						const src = URL.createObjectURL(file);
						image.alt = "";
						image.onload = () => {
							URL.revokeObjectURL(src);
							portrait.replaceChildren(image);
						};
						image.onerror = () => {
							URL.revokeObjectURL(src);
							required("[data-notice]").textContent =
								"Image could not be read.";
						};
						image.src = src;
					}
				}
				root.dispatchEvent(
					new CustomEvent("team-change", {
						bubbles: true,
						detail: { icon, share, file, visible: el.checked },
					}),
				);
			}
		},
		{ signal },
	);
	root.addEventListener(
		"click",
		(e) => {
			const el =
				e.target instanceof Element ? e.target.closest("button,a") : null;
			if (!(el instanceof HTMLElement)) return;
			const { action, pack, filter: kind } = el.dataset;
			if (el.dataset.reaction) {
				const active = el.getAttribute("aria-pressed") !== "true";
				el.setAttribute("aria-pressed", String(active));
				const count = el.querySelector("span");
				if (count)
					count.textContent = String(
						Number(count.textContent) + (active ? 1 : -1),
					);
				root.dispatchEvent(
					new CustomEvent("team-change", {
						bubbles: true,
						detail: {
							post: el.dataset.id,
							reaction: el.dataset.reaction,
							active,
						},
					}),
				);
			}
			if (pack) void apply(pack);
			if (kind) {
				filter = kind;
				page = 1;
				paginate();
				for (const b of all("[data-filter]"))
					b.setAttribute("aria-pressed", String(b === el));
			}
			if (el.closest(".reading details") && el instanceof HTMLAnchorElement)
				el.closest("details")?.removeAttribute("open");
			const anchor = position();
			switch (action) {
				case "loading":
					auto = !auto;
					update("auto", String(auto));
					paginate();
					break;
				case "preview": {
					const viewing = root.classList.toggle("as-teammate");
					el.setAttribute("aria-pressed", String(viewing));
					required("[data-action=preview] span").textContent = viewing
						? "Exit preview"
						: "View as teammate";
					const cards = Array.from(required("[data-collections]").children);
					for (const card of cards)
						if (card instanceof HTMLElement)
							card.hidden = viewing && card.dataset.private === "true";
					required("[data-total]").textContent = String(
						cards.filter((card) => !card.hasAttribute("hidden")).length,
					);
					break;
				}
				case "edit":
					required<HTMLDialogElement>("[data-edit]").showModal();
					break;
				case "create":
					required<HTMLDialogElement>("[data-create]").showModal();
					break;
				case "appearance":
					required<HTMLDialogElement>("[data-theme]").showModal();
					break;
				case "close":
					el.closest("dialog")?.close();
					break;
				case "open":
					drawer.showModal();
					break;
				case "compact":
					root.classList.toggle("icons");
					break;
				case "sidebar":
					root.classList.toggle("collapsed");
					break;
				case "outline":
					root.dataset.outline = String(root.dataset.outline !== "true");
					update("outline", root.dataset.outline);
					break;
				case "cards":
				case "blog":
				case "list":
					layout(action);
					update("layout", action);
					break;
				case "prev":
				case "next":
					page += action === "prev" ? -1 : 1;
					paginate();
					break;
			}
			if (
				["sidebar", "compact", "outline", "cards", "blog", "list"].includes(
					action ?? "",
				)
			)
				restore(anchor);
		},
		{ signal },
	);
	root.addEventListener(
		"submit",
		(e) => {
			const form = e.target;
			if (!(form instanceof HTMLFormElement) || !form.dataset.editor) return;
			e.preventDefault();
			const values = new FormData(form);
			const name = String(values.get("name") ?? "").trim();
			if (!name) {
				form.querySelector("input")?.focus();
				return;
			}
			const bio = String(values.get("bio") ?? "").trim();
			const visible = values.has("visible");
			if (form.dataset.editor === "profile") {
				required("[data-name]").textContent = name;
				required("[data-bio]").textContent = bio;
			} else {
				const box = document.createElement("div");
				box.className = "box";
				box.dataset.private = String(!visible);
				const title = document.createElement("strong");
				title.textContent = name;
				const description = document.createElement("p");
				description.textContent =
					"0 posts · " + (visible ? "Public" : "Private");
				box.append(title, description);
				required("[data-collections]").append(box);
				required("[data-total]").textContent = String(
					required("[data-collections]").childElementCount,
				);
				form.reset();
			}
			form.closest("dialog")?.close();
			root.dispatchEvent(
				new CustomEvent("team-change", {
					bubbles: true,
					detail: { editor: form.dataset.editor, name, bio, visible },
				}),
			);
		},
		{ signal },
	);
	document.addEventListener(
		"keydown",
		(e) => {
			if (
				!e.defaultPrevented &&
				(e.ctrlKey || e.metaKey) &&
				e.key.toLowerCase() === "k" &&
				!e.altKey &&
				!e.shiftKey &&
				!document.querySelector("dialog:modal") &&
				!(
					e.target instanceof Element &&
					e.target.closest("input,textarea,select,[contenteditable]")
				)
			) {
				const search = one<HTMLInputElement>("header input");
				if (search?.offsetWidth) {
					e.preventDefault();
					search.focus();
				}
			}
		},
		{ signal },
	);
	// The same rule as in resources.ts, also for short sections at the end of a page.
	function highlight() {
		const headings = all(".reading [id]");
		const links = all<HTMLAnchorElement>("aside a,.reading details a");
		const top = (h: HTMLElement) => h.getBoundingClientRect().top;
		const end =
			scrollY > 0 &&
			scrollY + innerHeight > document.documentElement.scrollHeight - 2;
		const seen = headings.filter(
			(h) => end && top(h) >= 0 && top(h) < innerHeight,
		);
		const named = links.find((a) => a.hash === location.hash);
		const active =
			seen.find((h) => "#" + h.id === named?.getAttribute("href")) ??
			seen.at(-1) ??
			headings.filter((h) => top(h) <= 100).at(-1) ??
			headings[0];
		for (const link of links) {
			if (link.getAttribute("href") === "#" + active?.id)
				link.setAttribute("aria-current", "location");
			else link.removeAttribute("aria-current");
		}
	}
	highlight();
	window.addEventListener("scroll", highlight, { signal, passive: true });
	window.addEventListener("hashchange", highlight, { signal });
	return () => controller.abort();
}

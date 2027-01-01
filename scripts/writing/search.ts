// Search while typing. The header's field opens a panel under the header with
// server-rendered results; without this script the field is an ordinary form.
// In-place navigation keeps this script but replaces the page, and sometimes
// the header, so every element is looked up again.
type Saved = {
	q: string;
	kind: string;
	topic: string;
	sort: string;
	pages: number;
	y: number;
	/** The result the visitor opened. */
	at: number;
};
const longest = 200;
const pause = 180;
const root = document.documentElement;
const narrow = matchMedia("(max-width: 740px)");
const find = <T extends HTMLElement>(selector: string, from: ParentNode = document) =>
	from.querySelector<T>(selector);
const fieldOf = (page: ParentNode = document) =>
	find<HTMLInputElement>("[data-search] input[name=q]", page);
const panelOf = () => find<HTMLElement>("[data-search-panel]");
const part = <T extends HTMLElement>(name: string) =>
	find<T>("[" + name + "]", panelOf() ?? document) as T;
const hits = () =>
	Array.from(
		panelOf()?.querySelectorAll<HTMLAnchorElement>("[data-hits] h3 a") ?? [],
	);

const blank = { q: "", kind: "", topic: "", sort: "" };
let query = { ...blank };
let pages = 0;
let next = "";
/** What the visible list answers, and what the running request asks for. */
let answered = "";
let asked = "";
/** Each new wish of the visitor ends a restoration that is still loading. */
let turn = 0;
/** From leaving a page until the next one is there, its entry is not ours. */
let leaving = false;
let here = "";
/** What the field says without being typed into: as before the page change, or as on the new page. */
let said = [fieldOf()?.defaultValue];
let timer: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | undefined;
let covered: Element[] = [];
/** Where the panel covers the whole page, Android's Back closes it first. */
let watcher: CloseWatcher | undefined;

const text = () => fieldOf()?.value.trim() ?? "";
const place = () => location.pathname + location.search;
function stop() {
	clearTimeout(timer);
	request?.abort();
	asked = "";
}
const isOpen = () => panelOf()?.hidden === false;
const layoutKey = () =>
	"team-posts:" + find("[data-reader]")?.dataset.reader + ":layout";

/** Remembered in the page's own history entry, never in its address. */
function remember(at = -1) {
	if (leaving) return;
	const panel = panelOf();
	const { search: _, ...rest } = history.state ?? {};
	const search: Saved | undefined =
		isOpen() && panel && query.q
			? { ...query, pages, y: panel.scrollTop, at }
			: undefined;
	if (!search && !history.state?.search) return;
	history.replaceState(search ? { ...rest, search } : rest, "");
}

function press(group: HTMLElement | null, value: string) {
	for (const button of group?.querySelectorAll("button") ?? [])
		button.setAttribute("aria-pressed", String(button.value === value));
}
function arrange(value: string) {
	const panel = panelOf();
	if (!panel) return;
	panel.dataset.layout = value;
	press(part("data-arrange"), value);
}
function storedLayout() {
	try {
		const stored = localStorage.getItem(layoutKey());
		if (stored === "cards" || stored === "list") return stored;
	} catch {
		/* Device preferences are optional. */
	}
	return "blog";
}

/** Keeps the height of the tools above the results. They wrap on small screens. */
const clearance = new ResizeObserver(([tools]) => {
	panelOf()?.style.setProperty(
		"--tools",
		tools.borderBoxSize[0].blockSize + "px",
	);
});

function open() {
	const panel = panelOf();
	const app = panel?.closest<HTMLElement>(".tp");
	if (!panel || !app || isOpen()) return;
	arrange(storedLayout());
	// The page's scrollbar goes away, so the header keeps its room.
	root.style.setProperty(
		"--scrollbar",
		innerWidth - root.clientWidth + "px",
	);
	root.classList.add("searching");
	covered = Array.from(app.children).filter(
		(node) =>
			node !== panel &&
			!node.matches("header, dialog, script") &&
			!node.hasAttribute("inert"),
	);
	for (const node of covered) node.setAttribute("inert", "");
	panel.hidden = false;
	panel.scrollTop = 0;
	const tools = find(".search-tools", panel);
	if (tools) clearance.observe(tools);
	if (narrow.matches && "CloseWatcher" in window) {
		watcher = new CloseWatcher();
		watcher.onclose = () => close(true);
	}
}

function reset() {
	stop();
	clearance.disconnect();
	watcher?.destroy();
	root.classList.remove("searching");
	root.style.removeProperty("--scrollbar");
	for (const node of covered) node.removeAttribute("inert");
	covered = [];
	query = { ...blank };
	pages = 0;
	next = "";
}

/** Searches again with a changed filter, for what the field says by now. */
function refine(change: Partial<typeof blank>) {
	turn++;
	query = { ...query, q: text() || query.q, ...change };
	return load();
}

function close(focus: boolean) {
	const panel = panelOf();
	if (!panel || !isOpen()) return;
	panel.hidden = true;
	reset();
	clear();
	remember();
	if (focus) {
		const field = fieldOf();
		if (field?.offsetParent) field.focus();
		else find("[data-search-open]:not([hidden])")?.focus();
		// Leaving the field can end a word there, which is no new search.
		stop();
	}
}

function clear() {
	const panel = panelOf();
	if (!panel) return;
	answered = "";
	part("data-hits").replaceChildren();
	part("data-topic").replaceChildren();
	part("data-total").textContent = "";
	part("data-more-hits").hidden = true;
	panel.removeAttribute("aria-busy");
	note("");
}

type Action = [label: string, run: string | (() => void)];
function note(text: string, action?: Action, alert = false) {
	const box = part("data-note");
	box.replaceChildren();
	box.hidden = !text;
	box.setAttribute("role", alert ? "alert" : "status");
	if (!text) return;
	const line = document.createElement("p");
	line.textContent = text;
	box.append(line);
	if (!action) return;
	const [label, run] = action;
	const control = document.createElement(
		typeof run === "string" ? "a" : "button",
	);
	control.className = "outlined";
	control.textContent = label;
	if (typeof run === "string") (control as HTMLAnchorElement).href = run;
	else {
		(control as HTMLButtonElement).type = "button";
		control.onclick = run;
	}
	box.append(control);
}

const filtered = () => !!(query.kind || query.topic);
function show() {
	press(part("data-kind"), query.kind);
	part<HTMLSelectElement>("data-order-hits").value = query.sort;
	part("data-heading").textContent = query.q
		? "Results for “" + query.q + "”"
		: "Search posts";
	part("data-filters").hidden = !query.q || query.q.length > longest;
}

function address(cursor: string) {
	const url = new URL(panelOf()?.dataset.searchPanel ?? "/", location.href);
	for (const [name, value] of Object.entries({ ...query, cursor }))
		if (value) url.searchParams.set(name, value);
	url.searchParams.set("panel", "1");
	return url;
}

/** Loads the first page, or the next one. Resolves to whether it arrived. */
async function load(more = false): Promise<boolean> {
	stop();
	request = new AbortController();
	const { signal } = request;
	const panel = panelOf();
	if (!panel) return false;
	show();
	if (query.q.length > longest) {
		clear();
		note(
			"Shorten the search to " + longest + " characters or fewer.",
			undefined,
			true,
		);
		return false;
	}
	const button = part<HTMLButtonElement>("data-more-hits");
	const wanted = JSON.stringify(query);
	asked = wanted;
	panel.setAttribute("aria-busy", "true");
	note(hits().length ? "" : "Searching…");
	let status = 0;
	try {
		const response = await fetch(address(more ? next : ""), {
			headers: { Accept: "text/html" },
			credentials: "same-origin",
			// A redirect leads to a sign-in page.
			redirect: "manual",
			cache: "no-store",
			signal,
		});
		status = response.type === "opaqueredirect" ? 401 : response.status;
		const found =
			response.ok &&
			new DOMParser()
				.parseFromString(await response.text(), "text/html")
				.querySelector<HTMLElement>("[data-found]");
		if (signal.aborted) return false;
		if (!found) throw Error(String(status));
		const items = Array.from(found.querySelector("ol")?.children ?? []);
		const list = part("data-hits");
		if (more) list.append(...items);
		else {
			list.replaceChildren(...items);
			panel.scrollTop = 0;
		}
		const topics = part("data-topic");
		const active = topics.contains(document.activeElement);
		topics.replaceChildren(
			...(found.querySelector("[data-topics]")?.children ?? []),
		);
		if (active)
			topics.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
		const total = Number(found.dataset.found);
		part("data-total").textContent =
			total + (total === 1 ? " post" : " posts");
		next = found.dataset.next ?? "";
		pages = more ? pages + 1 : 1;
		answered = wanted;
		asked = "";
		button.hidden = !next;
		panel.removeAttribute("aria-busy");
		if (!total)
			note(
				"No posts match.",
				filtered()
					? [
							"Clear filters",
							() => {
								part("data-kind").querySelector("button")?.focus();
								void refine({ kind: "", topic: "" });
							},
						]
					: undefined,
			);
		else note("");
		remember();
		return true;
	} catch {
		if (signal.aborted) return false;
		asked = "";
		panel.removeAttribute("aria-busy");
		const ended = status === 401 || status === 404;
		if (!more || ended) clear();
		if (ended)
			note(
				find("[data-reader=guest]")
					? "Sign in to search."
					: "Your session has ended.",
				["Sign in", "/account?back=" + encodeURIComponent(location.pathname + location.search)],
				true,
			);
		else
			note(
				"The search did not go through.",
				["Retry", () => void load(more)],
				true,
			);
		return false;
	}
}

/** Follows the field: opens, searches after a pause, or closes when blank. */
function follow(field: HTMLInputElement) {
	turn++;
	clearTimeout(timer);
	const q = field.value.trim();
	const same = JSON.stringify({ ...query, q });
	if (q && isOpen() && same === asked) return;
	stop();
	if (!q) {
		if (!narrow.matches) return close(false);
		query.q = "";
		clear();
		if (isOpen()) idle();
		remember();
		return;
	}
	// The list on screen already answers it, unless another search has begun since.
	if (isOpen() && same === answered && q === query.q) {
		panelOf()?.removeAttribute("aria-busy");
		return;
	}
	timer = setTimeout(() => {
		query.q = q;
		open();
		void load();
	}, pause);
}
function idle() {
	show();
	note("Type to search titles, text, topics and authors.");
}

/** On phones the header hides its field until the panel is open. */
function begin() {
	const field = fieldOf();
	if (!field) return;
	if (narrow.matches && !isOpen()) {
		open();
		if (field.value.trim()) {
			query.q = field.value.trim();
			void load();
		} else idle();
	}
	field.focus();
	field.select();
}

async function restore() {
	reset();
	const saved = history.state?.search as Saved | undefined;
	const field = fieldOf();
	const panel = panelOf();
	if (!saved?.q || !field || !panel) return;
	query = {
		q: saved.q,
		kind: saved.kind,
		topic: saved.topic,
		sort: saved.sort,
	};
	field.value = saved.q;
	open();
	// Somebody who goes on in the list meanwhile stays there. Input counts only if it
	// scrolls or moves the focus: the swipe that goes back runs on for a while.
	const reading = new AbortController();
	let from = 0;
	let touched = false;
	let inside = false;
	panel.addEventListener("focusin", () => (inside = true), { signal: reading.signal });
	panel.addEventListener(
		"scroll",
		() => {
			if (!touched) from = panel.scrollTop;
		},
		{ signal: reading.signal },
	);
	for (const type of ["wheel", "touchmove", "pointerdown", "keydown"])
		addEventListener(type, () => (touched = true), { signal: reading.signal });
	// Loading writes the entry too; what it held is applied at the end.
	const mine = ++turn;
	// A search that failed has no pages yet.
	for (let page = 0; page < Math.max(1, saved.pages); page++)
		if (
			!(await load(page > 0)) ||
			turn !== mine ||
			(page + 1 < saved.pages && !next)
		)
			break;
	reading.abort();
	if (turn !== mine || !pages || inside || (touched && panel.scrollTop !== from)) return;
	panel.scrollTop = saved.y;
	hits()[saved.at]?.focus({ preventScroll: true });
	remember(saved.at);
}

const focusable = (area: Element | null | undefined) =>
	Array.from(
		area?.querySelectorAll<HTMLElement>("a[href], button, select, input") ?? [],
	).filter((node) => node.checkVisibility() && !node.matches("[type=hidden]"));

/** The panel comes right after the field, although the header has more controls. */
function tab(event: KeyboardEvent) {
	const inside = focusable(panelOf());
	const header = focusable(find(".tp > header"));
	const field = fieldOf();
	const after = field && header[header.indexOf(field) + 1];
	const target = event.target;
	const to = event.shiftKey
		? target === inside[0]
			? field
			: target === after
				? inside.at(-1)
				: undefined
		: target === field
			? inside[0]
			: target === inside.at(-1)
				? after
				: undefined;
	if (!to) return;
	event.preventDefault();
	to.focus();
}

// Some keyboards of Android compose every word, and end it only with a space. Words of
// Chinese, Japanese and Korean wait, because their letters still change.
const early = (text: string) =>
	/Android/.test(navigator.userAgent) && !/[\u1100-\u11ff\u2e80-\uffef]/.test(text);
document.addEventListener("input", (event) => {
	const field = fieldOf();
	if (!field || event.target !== field) return;
	if (!(event as InputEvent).isComposing || early(field.value)) follow(field);
});
document.addEventListener("compositionend", (event) => {
	if (event.target === fieldOf()) follow(event.target as HTMLInputElement);
});

// Native focus scrolling can leave a result under the sticky tools despite its scroll margin.
document.addEventListener("focusin", (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement) || !target.matches(".hits a, [data-more-hits]"))
		return;
	// Moving a pressed link before pointer release can send the click to the row instead.
	if (target.matches(":active")) return;
	const panel = target.closest<HTMLElement>("[data-search-panel]");
	const tools = panel?.querySelector(".search-tools");
	if (!panel || !tools) return;
	const overlap = tools.getBoundingClientRect().bottom - target.getBoundingClientRect().top;
	if (overlap > 0) panel.scrollTop -= overlap + 10;
});

document.addEventListener("keydown", (event) => {
	if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
		return;
	const target = event.target as HTMLElement;
	const field = fieldOf();
	const command = event.metaKey || event.ctrlKey || event.altKey;
	if (
		event.key === "/"
			? !command
			: event.key.toLowerCase() === "k" &&
				(event.metaKey || event.ctrlKey) &&
				!event.altKey &&
				!event.shiftKey
	) {
		if (
			!field ||
			document.querySelector("dialog[open]") ||
			target.closest("input, textarea, select, [contenteditable]")
		)
			return;
		event.preventDefault();
		return begin();
	}
	if (command) return;
	if (event.key === "ArrowDown" && target === field && !isOpen()) {
		if (!field.value.trim()) return;
		event.preventDefault();
		query.q = field.value.trim();
		open();
		void load();
		return;
	}
	if (!isOpen() || document.querySelector("dialog[open]")) return;
	if (event.key === "Escape") {
		event.preventDefault();
		return close(true);
	}
	if (event.key === "Tab") return tab(event);
	if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
	const links = hits();
	const at = links.indexOf(target as HTMLAnchorElement);
	if (at < 0 && target !== field) return;
	const to = event.key === "ArrowDown" ? at + 1 : at - 1;
	if (at < 0 && to < 0) return;
	event.preventDefault();
	if (to < 0) field?.focus();
	else links[Math.min(to, links.length - 1)]?.focus();
});

document.addEventListener(
	"click",
	(event) => {
		const target = event.target as Element;
		const plain =
			event.button === 0 &&
			!event.metaKey &&
			!event.ctrlKey &&
			!event.shiftKey &&
			!event.altKey;
		if (target.closest("[data-search-open]") && plain) {
			event.preventDefault();
			event.stopPropagation();
			return begin();
		}
		const panel = panelOf();
		if (!panel || !isOpen()) return;
		if (!panel.contains(target)) {
			// The field and the theme button leave the panel where it is.
			if (
				plain &&
				target.closest(".tp > header :is(a, button)") &&
				!target.closest("[data-action=theme]")
			)
				close(false);
			return;
		}
		const link = target.closest("a");
		if (link) {
			const at = hits().indexOf(link);
			if (at < 0 || !plain || link.pathname + link.search !== place()) {
				// A scroll just before must not write the entry again without the result.
				clearTimeout(settle);
				return remember(at);
			}
			// The article is already here, under the panel.
			event.preventDefault();
			return close(false);
		}
		const button = target.closest("button");
		if (!button) return;
		if (button.closest("[data-close]")) return close(true);
		if (button.closest("[data-more-hits]")) {
			// The next part belongs to the list on screen, not to a search that is under way.
			if (text() !== query.q || JSON.stringify(query) !== answered)
				return void refine({});
			const count = hits().length;
			turn++;
			void load(true).then((done) => {
				// The button may be gone, and the new results start here.
				if (done && document.activeElement?.matches("body, [data-more-hits]"))
					hits()[count]?.focus({ preventScroll: true });
			});
			return;
		}
		if (button.closest("[data-kind]")) void refine({ kind: button.value });
		else if (button.closest("[data-topic]")) {
			press(part("data-topic"), button.value);
			void refine({ topic: button.value });
		} else if (button.closest("[data-arrange]")) {
			arrange(button.value);
			try {
				localStorage.setItem(layoutKey(), button.value);
			} catch {
				/* Device preferences are optional. */
			}
			// The feed underneath has the same preference.
			return find(
				`[data-layouts] button[value="${button.value}"]`,
			)?.click();
		}
	},
	true,
);
/** The filters that Enter takes along, by their names in the address. */
let chosen: Record<string, string> = {};
// Enter leaves for the page of results, so this page keeps no panel.
document.addEventListener(
	"submit",
	(event) => {
		if ((event.target as Element).matches("[data-search]")) {
			clearTimeout(timer);
			const { q: _, ...filters } = query;
			chosen = filters;
			close(false);
		}
	},
	true,
);
document.addEventListener("formdata", (event) => {
	if (!(event.target as Element).matches("[data-search]")) return;
	for (const [name, value] of Object.entries(chosen))
		if (value) event.formData.set(name, value);
});
document.addEventListener("change", (event) => {
	const select = event.target as HTMLSelectElement;
	if (!select.matches?.("[data-order-hits]")) return;
	void refine({ sort: select.value });
});
// A scroll does not bubble, and the panel is replaced with the page.
let settle: ReturnType<typeof setTimeout> | undefined;
document.addEventListener(
	"scroll",
	(event) => {
		if (event.target !== panelOf()) return;
		clearTimeout(settle);
		settle = setTimeout(() => {
			// Also the scroll that brings back a list keeps the result that was opened.
			if (pages && isOpen())
				remember(hits().indexOf(document.activeElement as HTMLAnchorElement));
		}, 150);
	},
	{ capture: true, passive: true },
);

/** The icon has a purpose only while this script runs. */
function ready() {
	for (const icon of document.querySelectorAll<HTMLElement>(
		"[data-search-open]",
	))
		icon.hidden = false;
	here = place();
	leaving = false;
	const field = fieldOf();
	if (field && field === document.activeElement && !said.includes(field.value)) {
		reset();
		follow(field);
	} else void restore();
}
document.addEventListener("zfb:after-swap", ready);
document.addEventListener("zfb:before-preparation", () => {
	said = [fieldOf()?.value];
});
document.addEventListener("zfb:before-swap", (event) => {
	said.push(fieldOf((event as Event & { newDocument: Document }).newDocument)?.value);
});
for (const step of ["zfb:before-preparation", "zfb:before-swap"])
	document.addEventListener(step, () => {
		leaving = true;
		stop();
		clearTimeout(settle);
	});
// Entries of one page, such as its headings, change without a swap.
addEventListener("popstate", () => {
	const panel = panelOf();
	if (!panel || place() !== here) return;
	panel.hidden = true;
	clear();
	void restore();
});
ready();

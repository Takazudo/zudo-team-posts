import { pictureCode } from "./writerbundle.js";
// Fixed text only. The response policy is derived from exactly these UTF-8 bytes.
// The picture code is built from scripts/writing/picture.ts, which the editor shares.
export const script: string = String.raw`// The Worker hashes these exact bytes. No account data or user strings are embedded.
// Page navigation can run this again, so listeners end with the document they belong to.
(() => {
	${pictureCode}
	const controller = new AbortController();
	const { signal } = controller;
	document.addEventListener("zfb:after-swap", () => controller.abort(), {
		once: true,
	});
	(() => {
		const feed = document.querySelector("[data-reader] .posts");
		if (!feed) return refocus();
		const more = document.querySelector("[data-more]");
		const status = document.querySelector("[data-progress]");
		const automatic = document.querySelector("[data-auto]");
		const app = feed.closest("[data-reader]");
		const key = "team-posts:" + app.dataset.reader;
		// Addresses saved before the layout became a device preference.
		const url = new URL(location.href);
		if (url.searchParams.has("layout")) {
			url.searchParams.delete("layout");
			history.replaceState(history.state, "", url);
		}
		const layouts = app.querySelector("[data-layouts]");
		function arrange(value) {
			app.dataset.layout = value;
			for (const button of layouts.children)
				button.setAttribute("aria-pressed", String(button.value === value));
		}
		layouts.hidden = false;
		for (const button of layouts.children)
			button.addEventListener("click", () => {
				if (app.dataset.layout === button.value) return;
				arrange(button.value);
				try {
					localStorage.setItem(key + ":layout", button.value);
				} catch {}
				if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
					feed.animate(
						{
							opacity: [0.2, 1],
							transform: ["translateY(-0.75rem)", "none"],
						},
						{ duration: 300, easing: "ease-out" },
					);
			});
		try {
			automatic.checked = localStorage.getItem(key + ":auto") !== "off";
			const stored = localStorage.getItem(key + ":layout");
			arrange(["cards", "list"].includes(stored) ? stored : "blog");
		} catch {
			/* Device preferences are optional. */
		}
		const offer = () => {
			automatic.parentElement.hidden = !more || more.hidden;
		};
		offer();
		let observer;
		let loading;
		let failed = false;
		let returning = false;
		const address = () => location.pathname + location.search;
		const own = address();
		// The addresses of the added pages. Back asks for all of them at once.
		const trail = [];
		const remember = () => {
			// From "Back" on, the entry is that of the page that still loads.
			if (!returning && address() === own)
				history.replaceState({ ...history.state, trail, y: scrollY }, "");
		};
		window.addEventListener("pagehide", remember, { signal });
		document.addEventListener(
			"click",
			(event) => {
				if (event.target.closest("a")) remember();
			},
			{ signal },
		);
		// Swapped navigation never unloads, so the entry is updated before leaving and while reading.
		document.addEventListener(
			"zfb:before-preparation",
			(event) => {
				if (event.navigationType !== "traverse") remember();
			},
			{ signal },
		);
		if ("onscrollend" in window) addEventListener("scrollend", remember, { signal });
		else {
			// Safari before 26.2.
			let rest;
			const later = () => {
				clearTimeout(rest);
				rest = setTimeout(() => signal.aborted || remember(), 100);
			};
			addEventListener("scroll", later, { signal, passive: true });
		}
		signal.addEventListener("abort", () => observer?.disconnect());
		function watch() {
			observer?.disconnect();
			observer = undefined;
			if (
				!signal.aborted &&
				!failed &&
				automatic.checked &&
				more &&
				!more.hidden &&
				"IntersectionObserver" in window
			) {
				observer = new IntersectionObserver(
					(entries, source) => {
						if (source !== observer || !automatic.checked) return;
						if (entries.some((item) => item.isIntersecting)) append();
					},
					{ rootMargin: "120px" },
				);
				observer.observe(more);
			}
		}
		automatic.addEventListener("change", () => {
			// Retire the automatic load, but let Back restore its saved pages.
			if (loading && loading === observer) {
				loading = undefined;
				status.textContent = "";
			}
			failed = false;
			try {
				localStorage.setItem(key + ":auto", automatic.checked ? "on" : "off");
			} catch {}
			watch();
		});
		async function load(next) {
			const response = await fetch(next, {
				mode: "same-origin",
				redirect: "error",
				cache: "no-store",
				signal,
			});
			if (
				!response.ok ||
				response.url !== next ||
				!response.headers.get("content-type")?.startsWith("text/html")
			)
				throw Error();
			const doc = new DOMParser().parseFromString(
				await response.text(),
				"text/html",
			);
			const batch = doc.querySelector("[data-reader] .posts");
			if (
				!batch ||
				batch.closest("[data-reader]").dataset.reader !== app.dataset.reader
			)
				throw Error();
			const link = doc.querySelector("[data-more]");
			if (link && link.href === next) throw Error();
			return { batch, link };
		}
		async function append(early) {
			if (loading || signal.aborted || !more || more.hidden) return false;
			const attempt = early ?? observer;
			loading = attempt;
			const current = () => !signal.aborted && loading === attempt;
			observer?.disconnect();
			status.textContent = "Loading…";
			try {
				const next = more.href;
				const { batch, link } = await (early?.get(next) ?? load(next));
				if (!current()) return false;
				const count = batch.children.length;
				feed.append(...batch.children);
				trail.push(next);
				remember();
				if (link) more.href = link.href;
				else more.hidden = true;
				offer();
				status.textContent =
					count + " more posts loaded." + (link ? "" : " End of feed.");
				return true;
			} catch {
				if (!current()) return false;
				failed = true;
				status.textContent =
					"Automatic loading stopped. Use Load more to continue.";
				return false;
			} finally {
				if (current()) {
					loading = undefined;
					watch();
				}
			}
		}
		async function resume() {
			const saved = history.state;
			let moved = false;
			if (saved?.trail?.length) {
				// Input counts only if it scrolls: the swipe that goes back runs on for a while.
				let from = scrollY;
				let touched = false;
				addEventListener(
					"scroll",
					() => {
						if (!touched) from = scrollY;
					},
					{ signal },
				);
				for (const type of ["wheel", "touchmove", "pointerdown", "keydown"])
					addEventListener(type, () => (touched = true), { signal });
				// A list that has changed goes on with other addresses, which load as usual.
				const early = new Map(saved.trail.map((next) => [next, load(next)]));
				for (const page of early.values()) page.catch(() => {});
				returning = true;
				while (trail.length < saved.trail.length && (await append(early))) {}
				returning = false;
				if (signal.aborted) return;
				moved = touched && from !== scrollY;
				if (!moved) scrollTo(0, saved.y);
			} else watch();
			refocus(moved);
		}
		resume();
	})();

	// Small changes keep the place in a long list. A star and a deleted image change where they
	// are. The others change more than their own line, so the page loads again and returns to its place.
	function staying() {
		return Array.from(document.querySelectorAll("form[data-stay] button"));
	}
	function refocus(moved) {
		const { pressed, near } = history.state ?? {};
		if (pressed === undefined) return;
		history.replaceState({ ...history.state, pressed: undefined }, "");
		if (moved) return;
		const buttons = staying();
		// The last one of a list is gone: the one before it is next, or what the form names.
		const button =
			buttons[pressed] ?? buttons.findLast((other) => other.closest("dialog"));
		// A button in a dialog, which is closed now, is reached through the one that opens it.
		const opener = button?.closest("dialog")?.previousElementSibling;
		const target = opener ?? button ?? document.getElementById(near);
		target?.focus({ preventScroll: true });
	}
	document.addEventListener(
		"submit",
		async (event) => {
			const form = event.target;
			if (!form.matches("[data-stay]")) return;
			event.preventDefault();
			if (form.hasAttribute("aria-busy")) return;
			form.setAttribute("aria-busy", "true");
			const button = event.submitter ?? form.querySelector("button");
			const body = new URLSearchParams(new FormData(form));
			body.set(button.name, button.value);
			const status = await fetch(location.href, {
				method: "POST",
				headers: { Accept: "application/json" },
				body,
				keepalive: true,
			}).then(
				(response) => response.status,
				() => 0,
			);
			if (signal.aborted) return;
			form.removeAttribute("aria-busy");
			if (!status) {
				// Sent the normal way, the browser's own page would take the place of this one.
				button.setCustomValidity("Could not reach the server. Try again.");
				button.reportValidity();
				// Else the browser refuses the next press.
				button.addEventListener("click", () => button.setCustomValidity(""), { once: true });
				return;
			}
			if (status !== 204) {
				// Sent the normal way, the answer says what is wrong.
				form.removeAttribute("data-stay");
				form.requestSubmit(button);
				return;
			}
			if (button.value === "delete") {
				// An image keeps its line. If the list moved up, somebody who deletes
				// several in a row would hit the wrong one.
				form.removeAttribute("data-stay");
				button.type = "button";
				button.setAttribute("aria-disabled", "true");
				button.textContent = "Deleted";
				return;
			}
			if (!button.matches(".reaction")) {
				if (form.querySelector(":focus-visible"))
					history.replaceState(
						{
							...history.state,
							pressed: staying().indexOf(button),
							near: form.dataset.stay,
						},
						"",
					);
				location.reload();
				return;
			}
			const starred = button.value === "star";
			// Not counted from the text: a browser that translates the page may change
			// its digits, and puts an element around them.
			const count = (node) =>
				(node.dataset.count = Number(node.dataset.count) + (starred ? 1 : -1));
			button.value = starred ? "unstar" : "star";
			button.setAttribute("aria-pressed", String(starred));
			button.setAttribute(
				"aria-label",
				(starred ? "Unstar" : "Star") + " · " + count(button),
			);
			button.lastChild.replaceWith(" " + button.dataset.count);
			// Under "Starred" the post keeps its place too. Only their number follows.
			const total = form
				.closest('[data-outlet="starred"]')
				?.querySelector("h1 small");
			if (total) total.textContent = count(total);
		},
		{ signal },
	);

	// The old name of a collection is selected, so typing replaces it.
	const renamed = document.querySelector(".collection-tools [name=name]");
	renamed?.addEventListener(
		"focus",
		() => {
			renamed.select();
			// Safari sets the cursor after this event. What was typed by then stays.
			setTimeout(() => {
				if (renamed.value === renamed.defaultValue) renamed.select();
			});
		},
		{ once: true },
	);

	for (const form of document.querySelectorAll("form[data-upload]")) {
		const field = form.querySelector("input[type=file]");
		const button = form.querySelector("button");
		const notice = form.querySelector("output");
		if (!window.createImageBitmap || !window.DataTransfer) continue;
		field.accept = picture.formats;
		button.textContent = form.elements.companion ? "Set image" : "Upload image";
		notice.textContent = picture.hint;
		let ready;
		let small;
		form.addEventListener("formdata", ({ formData }) => {
			if (small) formData.set("small", small);
		});
		form.addEventListener("submit", async (event) => {
			const file = field.files[0];
			if (!file || file === ready) return;
			event.preventDefault();
			if (button.disabled) return;
			button.disabled = field.disabled = true;
			notice.textContent = "Preparing image…";
			try {
				const result = await picture.prepare(file, !form.elements.companion);
				small = result.small;
				if (result.file !== file) {
					const transfer = new DataTransfer();
					transfer.items.add(result.file);
					field.files = transfer.files;
				}
				ready = field.files[0];
				notice.textContent = result.resized
					? "Image resized to " +
						result.resized.width +
						" × " +
						result.resized.height +
						". Uploading…"
					: "Uploading…";
			} catch (error) {
				notice.textContent =
					error instanceof picture.PictureError
						? error.message
						: picture.unreadable;
				return;
			} finally {
				button.disabled = field.disabled = false;
			}
			if (!signal.aborted) form.requestSubmit(button);
		});
	}

	const app = document.querySelector("[data-reader]");
	const preference = "team-posts:" + app.dataset.reader + ":";
	function getChoice(name) {
		try {
			return localStorage.getItem(preference + name);
		} catch {
			return null;
		}
	}
	function setChoice(name, value) {
		try {
			localStorage.setItem(preference + name, value);
		} catch {}
	}
	const themes = app.querySelector("[data-themes]");
	const palette = app.querySelector('[data-action="theme"]');
	if (themes?.showModal && palette) {
		const root = document.documentElement;
		const cards = Array.from(themes.querySelectorAll("[name=theme]"));
		const modes = Array.from(themes.querySelectorAll("[name=mode]"));
		const find = themes.querySelector("[type=search]");
		const none = themes.querySelector("[data-none]");
		const result = themes.querySelector("[data-result]");
		const chosen = { theme: "graphite", mode: "system" };
		let timer, latest, sending;
		let unsent = false;
		// A member with a saved theme can also be on a public page.
		const onAccount = () =>
			app.dataset.reader !== "guest" || root.hasAttribute("data-account-theme");
		const unsaved = (place) => {
			result.textContent =
				"Could not save to " +
				place +
				". The theme lasts until you reload the page.";
		};
		async function save(leaving) {
			clearTimeout(timer);
			timer = undefined;
			const body = new URLSearchParams({
				action: "theme",
				...chosen,
			});
			const request = (latest = {});
			// One at a time, so an older choice cannot arrive last.
			if (!leaving) while (sending) await sending;
			if (latest !== request) return;
			unsent = false;
			let done;
			sending = new Promise((resolve) => (done = resolve));
			let saved = false;
			try {
				// The account answers a saved form with a redirect to its page.
				const response = await fetch("/account", {
					method: "POST",
					body,
					redirect: "manual",
					keepalive: true,
				});
				saved = response.type === "opaqueredirect";
			} catch {}
			sending = undefined;
			done();
			if (latest !== request) return;
			if (saved) result.textContent = "Saved.";
			else unsaved("your account");
		}
		// Writing the same words again would make a screen reader repeat them.
		function say(node, text) {
			if (node.textContent !== text) node.textContent = text;
		}
		function show() {
			for (const input of modes) input.checked = input.value === chosen.mode;
			for (const input of cards) {
				input.checked = input.value === chosen.theme;
				if (input.checked)
					say(
						themes.querySelector("strong"),
						input.parentElement.querySelector(".theme-name").textContent,
					);
			}
		}
		function filter() {
			const text = find.value.trim().toLowerCase();
			let count = 0;
			for (const input of cards) {
				const label = input.parentElement;
				const match = label
					.querySelector(".theme-name")
					.textContent.toLowerCase()
					.includes(text);
				label.hidden = !match;
				// A checked radio that is hidden would keep Tab away from its group.
				input.name = match ? "theme" : "";
				count += match;
			}
			say(none, count ? "" : "No matching themes");
			show();
		}
		function reveal() {
			find.value = "";
			filter();
			cards
				.find((input) => input.checked)
				.parentElement.scrollIntoView({ block: "nearest" });
		}
		function apply(choice) {
			Object.assign(chosen, choice);
			show();
			if (chosen.theme === "graphite") delete root.dataset.themePack;
			else root.dataset.themePack = chosen.theme;
			if (chosen.mode === "system") delete root.dataset.colorMode;
			else root.dataset.colorMode = chosen.mode;
			result.textContent = "";
			if (!onAccount()) {
				try {
					localStorage.setItem(
						"team-posts:theme",
						chosen.theme + ":" + chosen.mode,
					);
				} catch {
					unsaved("this browser");
				}
				return;
			}
			root.dataset.accountTheme = "";
			// Arrow keys pass over many themes; only the one they stop at is saved.
			unsent = true;
			clearTimeout(timer);
			timer = setTimeout(save, 400);
		}
		palette.hidden = false;
		palette.addEventListener(
			"click",
			() => {
				if (onAccount())
					themes.querySelector(".theme-note p").textContent =
						"Saved to your account and used on all your devices.";
				const slug = root.dataset.themePack;
				chosen.theme = cards.some((input) => input.value === slug)
					? slug
					: "graphite";
				chosen.mode = root.dataset.colorMode ?? "system";
				result.textContent = "";
				themes.showModal();
				reveal();
			},
			{ signal },
		);
		themes.addEventListener("click", (event) => {
			const button = event.target.closest("button");
			if (button) {
				if ("done" in button.dataset) themes.close();
				if ("reset" in button.dataset) {
					apply({ theme: "graphite", mode: "system" });
					reveal();
				}
				if (button.dataset.step) {
					const now = cards.findIndex((input) => input.value === chosen.theme);
					const next = now + Number(button.dataset.step) + cards.length;
					apply({ theme: cards[next % cards.length].value });
					reveal();
				}
				return;
			}
			// The dialog is also the target of a click on its own padding.
			const box = themes.getBoundingClientRect();
			if (
				event.target === themes &&
				(event.clientX < box.left ||
					event.clientX > box.right ||
					event.clientY < box.top ||
					event.clientY > box.bottom)
			)
				themes.close();
		});
		find.addEventListener("input", filter);
		// The filter has a change event of its own, which saves nothing.
		themes.addEventListener("change", ({ target }) => {
			if (cards.includes(target)) apply({ theme: target.value });
			if (modes.includes(target)) apply({ mode: target.value });
		});
		themes.addEventListener("close", () => {
			if (timer) save();
			palette.focus();
		});
		addEventListener(
			"pagehide",
			() => {
				if (unsent) save(true);
			},
			{ signal },
		);
	}
	const order = app.querySelector("[data-order]");
	if (order) {
		order.form.querySelector("button").hidden = true;
		order.addEventListener("change", () => order.form.requestSubmit());
	}
	const desktop = matchMedia("(min-width:1024px)");
	const panel = app.querySelector(".rail");
	for (const a of panel.querySelectorAll("a")) {
		if (a.querySelector(".nav-label")) continue;
		const label = a.textContent.trim();
		a.setAttribute("aria-label", label);
		a.title = label;
		const span = document.createElement("span");
		span.className = "nav-label";
		while (a.firstChild !== a.lastChild) span.prepend(a.lastChild);
		a.append(span);
	}
	const headings = Array.from(app.querySelectorAll("[data-section]"));
	const links = Array.from(app.querySelectorAll("a[data-level]"));
	function current() {
		const top = (h) => h.getBoundingClientRect().top;
		const passed = headings.filter((h) => top(h) <= 100).at(-1) ?? headings[0];
		// The last sections can be too short to reach the top of the window. At the
		// end of the page, the one in the address counts, or else the last one.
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
			passed;
		for (const a of links) {
			if (a.getAttribute("href") === "#" + active?.id)
				a.setAttribute("aria-current", "location");
			else a.removeAttribute("aria-current");
		}
		return passed;
	}
	for (const a of links)
		a.addEventListener("click", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
				return;
			const target = document.getElementById(a.getAttribute("href").slice(1));
			if (!target) return;
			const inline = a.closest("details");
			if (inline) inline.open = false;
			target.focus({ preventScroll: true });
			requestAnimationFrame(() => {
				target.scrollIntoView();
				current();
			});
		});
	if (headings.length) {
		current();
		addEventListener("scroll", current, { passive: true, signal });
		addEventListener("hashchange", current, { signal });
		addEventListener(
			"resize",
			() => {
				const focused = document.activeElement;
				if (
					focused?.matches("[data-section]") &&
					Math.abs(focused.getBoundingClientRect().top) < 200
				)
					focused.scrollIntoView();
				current();
			},
			{ signal },
		);
	}
	function toggle(name, on, off, apply) {
		const button = app.querySelector('[data-action="' + name + '"]');
		if (!button) return;
		let selected = getChoice(name) === "yes";
		button.hidden = false;
		function sync() {
			const label = selected ? off : on;
			button.setAttribute("aria-label", label);
			button.title = label;
			button.setAttribute("aria-expanded", String(!selected));
			apply(selected);
		}
		sync();
		button.addEventListener(
			"click",
			() => {
				const anchor = current();
				const before = anchor?.getBoundingClientRect().top;
				selected = !selected;
				setChoice(name, selected ? "yes" : "no");
				sync();
				if (anchor && before <= 100)
					scrollBy(0, anchor.getBoundingClientRect().top - before);
				current();
			},
			{ signal },
		);
	}
	toggle("compact", "Compact navigation", "Expand navigation", (value) =>
		app.classList.toggle("icons", value),
	);
	toggle("sidebar", "Hide navigation", "Show navigation", (value) =>
		app.classList.toggle("collapsed", value),
	);
	toggle(
		"outline",
		"Hide outline",
		"Show outline",
		(value) => (app.dataset.outline = String(!value)),
	);
	const tabSets = [];
	// Comments show every tab, so only the article's own sets become controls.
	const sets = Array.from(app.querySelectorAll(".article-body .tabs"));
	for (const [index, set] of sets.entries()) {
		const id = index + 1;
		const sections = Array.from(set.children);
		const list = document.createElement("div");
		list.setAttribute("role", "tablist");
		list.setAttribute("aria-label", "Article tabs " + id);
		sections[0].before(list);
		const group = sections[0].dataset.group;
		const buttons = sections.map((section, i) => {
			const label = section.firstElementChild;
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = label.textContent;
			label.hidden = true;
			button.id = "reader:tab:" + id + ":" + i;
			section.id = button.id + ":panel";
			button.setAttribute("role", "tab");
			button.setAttribute("aria-controls", section.id);
			section.setAttribute("role", "tabpanel");
			section.setAttribute("aria-labelledby", button.id);
			section.tabIndex = 0;
			list.append(button);
			button.addEventListener("click", () => move(i));
			button.addEventListener("keydown", (event) => {
				// The browser goes back and forward with some of them.
				if (event.altKey || event.ctrlKey || event.metaKey) return;
				const dest = {
					ArrowRight: (i + 1) % sections.length,
					ArrowLeft: (i + sections.length - 1) % sections.length,
					Home: 0,
					End: sections.length - 1,
				}[event.key];
				if (typeof dest !== "number") return;
				event.preventDefault();
				move(dest);
			});
			return button;
		});
		function select(index) {
			buttons.forEach((button, i) => {
				button.setAttribute("aria-selected", String(i === index));
				button.tabIndex = i === index ? 0 : -1;
				sections[i].hidden = i !== index;
			});
		}
		function choose(index) {
			select(index);
			if (group)
				for (const other of tabSets) {
					if (group !== other.group || sections === other.sections) continue;
					const peer = other.sections.findIndex(
						(s) => s.dataset.key === sections[index].dataset.key,
					);
					if (peer >= 0) other.select(peer);
				}
		}
		function move(index) {
			choose(index);
			buttons[index].focus();
			keep();
		}
		select(
			Math.max(
				0,
				sections.findIndex((s) => s.dataset.selected === "true"),
			),
		);
		tabSets.push({ group, sections, select, choose });
	}
	const address = () => location.href.split("#")[0];
	const own = address();
	/** An entry of the history keeps the open tabs, or Back would lead to another text. */
	function keep() {
		// From "Back" on, the entry is that of the page that still loads.
		if (!history.state || address() !== own) return;
		const tabs = tabSets.map(({ sections }) => sections.findIndex((s) => !s.hidden));
		history.replaceState({ ...history.state, tabs }, "");
	}
	if (tabSets.length) {
		/** The browser can't go to a place in a tab that isn't selected. */
		const go = () => {
			let place = null;
			try {
				place = document.getElementById(decodeURIComponent(location.hash.slice(1)));
			} catch {}
			for (const { sections, choose } of tabSets) {
				const index = sections.findIndex((s) => s.hidden && s.contains(place));
				if (index < 0) continue;
				choose(index);
				place.scrollIntoView();
				return;
			}
		};
		/** Shows the tabs and the place that the entry of the history keeps. */
		const show = () => {
			const { tabs, scrollY: y } = history.state ?? {};
			if (!tabs) return go();
			tabSets.forEach(({ sections, select }, i) => {
				if (sections[tabs[i]]) select(tabs[i]);
			});
			// The router was there before the tabs changed. Firefox has followed its text since.
			scrollTo(0, y);
		};
		show();
		keep();
		// The first page has no entry to keep them in before its load.
		document.addEventListener("zfb:page-load", keep, { once: true, signal });
		// Another entry of this page is there without a load.
		addEventListener(
			"popstate",
			() => {
				if (address() !== own) return;
				show();
				keep();
			},
			{ signal },
		);
		document.addEventListener(
			"click",
			(event) => {
				const [page, part] = event.target.closest("a")?.href.split("#") ?? [];
				if (!part || page !== own) return;
				// By then the router has kept the place in the entry that the reader leaves.
				setTimeout(() => {
					if (!event.defaultPrevented) return;
					go();
					keep();
				});
			},
			{ signal },
		);
		document.addEventListener(
			"zfb:before-preparation",
			({ navigationType, sourceElement, to }) => {
				// A link to the page itself loads it into the same entry, and leads to its top.
				if (
					navigationType !== "traverse" &&
					sourceElement?.matches("a") &&
					to.href === location.href
				)
					history.replaceState({ ...history.state, tabs: undefined }, "");
			},
			{ signal },
		);
	}
	const copied = document.createElement("output");
	copied.className = "copy-status";
	const figures = navigator.clipboard
		? app.querySelectorAll(".article-body .code-block")
		: [];
	if (figures.length) app.append(copied);
	for (const figure of figures) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "copy-code";
		button.textContent = "Copy";
		button.setAttribute("aria-label", "Copy code");
		let timer;
		button.addEventListener("click", async () => {
			clearTimeout(timer);
			copied.textContent = "";
			let done = true;
			try {
				await navigator.clipboard.writeText(
					figure.querySelector("code").textContent,
				);
			} catch {
				done = false;
			}
			button.textContent = done ? "Copied" : "Copy failed";
			copied.textContent = done
				? "Code copied."
				: "Could not copy. Select the code instead.";
			timer = setTimeout(() => {
				button.textContent = "Copy";
				copied.textContent = "";
			}, 2000);
		});
		figure.append(button);
	}
	current();

	const menu = document.querySelector("[data-menu]");
	const drawer = document.querySelector("[data-drawer]");
	const rail = document.querySelector("[data-reader] .rail");
	if (menu && drawer?.showModal && rail) {
		menu.hidden = false;
		menu.addEventListener(
			"click",
			() => {
				drawer.append(rail.querySelector("nav"));
				drawer.showModal();
			},
			{ signal },
		);
		drawer.addEventListener(
			"close",
			() => {
				const nav = drawer.querySelector("nav");
				if (nav) rail.append(nav);
				menu.focus();
			},
			{ signal },
		);
		// A link to a part of the open page loads nothing that would close it.
		drawer.addEventListener(
			"click",
			(e) => {
				const [page, part] = e.target.closest("a")?.href.split("#") ?? [];
				if (part && page === location.href.split("#")[0]) drawer.close();
			},
			{ signal },
		);
		desktop.addEventListener(
			"change",
			(e) => {
				if (e.matches && drawer.open) drawer.close();
			},
			{ signal },
		);
	}
})();
`;
export async function integrity() {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(script),
	);
	return "sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash)));
}

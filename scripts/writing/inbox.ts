// Opens the notifications view as a menu under the header bell. Without this
// script the bell is an ordinary link to the same server-rendered view. In-place
// navigation can replace the header, so the bell is always looked up again.
const bellOf = () => document.querySelector<HTMLAnchorElement>("[data-bell]");
if (bellOf()) {
	const menu = document.createElement("dialog");
	menu.className = "pop inbox-pop";
	menu.setAttribute("aria-label", "Notifications");
	menu.tabIndex = -1;
	let current = new URL("/?view=notifications", location.href);
	let loading = 0;
	/** Counts what can change the number of unread ones, because answers can overtake each other. */
	let news = 0;

	const badge = (unread: number) => {
		const bell = bellOf();
		if (!bell) return;
		bell.setAttribute("aria-label", "Notifications, " + unread + " unread");
		let mark = bell.querySelector(".badge");
		if (!unread) return mark?.remove();
		if (!mark) {
			mark = document.createElement("span");
			mark.className = "badge";
			bell.append(mark);
		}
		mark.textContent = unread > 99 ? "99+" : String(unread);
	};
	/** Any other click opens the link in a tab or a window of its own. */
	const plain = (event: MouseEvent) =>
		!(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
	const place = (bell: HTMLElement) => {
		const box = bell.getBoundingClientRect();
		const view = document.documentElement.clientWidth;
		const width = menu.offsetWidth || Math.min(408, view - 16);
		menu.style.top = Math.round(box.bottom + 6) + "px";
		menu.style.left =
			Math.round(
				Math.max(8, Math.min(box.right + 8 - width, view - width - 8)),
			) + "px";
	};
	const addClose = () => {
		const close = document.createElement("button");
		close.type = "button";
		close.className = "inbox-close";
		close.setAttribute("aria-label", "Close notifications");
		close.textContent = "×";
		close.onclick = () => menu.close();
		menu.prepend(close);
	};
	/** New content must not drop the focus: Escape closes the menu from inside. */
	const fill = (change: () => void, target: string) => {
		const inside = menu.contains(document.activeElement);
		change();
		addClose();
		if (inside)
			(menu.querySelector<HTMLElement>(target) ?? menu).focus();
	};
	const message = (text: string, ...actions: HTMLElement[]) => {
		const box = document.createElement("div");
		box.className = "nothing";
		box.setAttribute("role", actions.length ? "alert" : "status");
		box.append(text, ...actions);
		fill(() => menu.replaceChildren(box), ".nothing :is(a, button)");
	};
	const anchor = (text: string, href: string) => {
		const a = document.createElement("a");
		a.href = href;
		a.textContent = text;
		return a;
	};
	const failed = (text: string, status?: number) => {
		if (status === 401)
			return message(
				"Your session has ended.",
				anchor(
					"Sign in",
					"/account?back=" +
						encodeURIComponent(location.pathname + location.search),
				),
			);
		const again = document.createElement("button");
		again.type = "button";
		again.className = "quiet";
		again.textContent = "Try again";
		again.onclick = () => void load(current);
		message(text, again, anchor("Open notifications", current.href));
	};
	async function load(url: URL) {
		current = new URL(url);
		const ticket = ++loading;
		const before = news;
		const request = new URL(url);
		request.searchParams.set("panel", "1");
		if (!menu.querySelector(".inbox")) message("Loading notifications…");
		menu.setAttribute("aria-busy", "true");
		let status: number | undefined;
		try {
			const response = await fetch(request, {
				credentials: "same-origin",
				headers: { Accept: "text/html" },
				// A redirect leads to a sign-in page.
				redirect: "manual",
			});
			status = response.type === "opaqueredirect" ? 401 : response.status;
			if (!response.ok) throw Error(String(status));
			const panel = new DOMParser()
				.parseFromString(await response.text(), "text/html")
				.querySelector<HTMLElement>(".inbox");
			if (ticket !== loading) return;
			// Another page answers when the team was closed meanwhile.
			if (!panel) return location.assign(current);
			fill(() => menu.replaceChildren(panel), ".switch [aria-current=page]");
			if (before !== news) return;
			news++;
			badge(Number(panel.dataset.unread ?? 0));
		} catch {
			if (ticket === loading) failed("Couldn’t load notifications.", status);
		} finally {
			if (ticket === loading) menu.removeAttribute("aria-busy");
		}
	}
	document.addEventListener(
		"click",
		(event) => {
			const bell = (
				event.target as Element | null
			)?.closest?.<HTMLAnchorElement>("[data-bell]");
			if (!bell || !plain(event)) return;
			event.preventDefault();
			event.stopPropagation();
			if (menu.open) return menu.close();
			const root = bell.closest(".tp") ?? document.body;
			if (menu.parentElement !== root) root.append(menu);
			menu.show();
			place(bell);
			void load(new URL(bell.href));
		},
		true,
	);
	menu.addEventListener("click", (event) => {
		const link = (event.target as Element).closest<HTMLAnchorElement>(
			".switch a, .inbox-more",
		);
		if (!link || !plain(event)) return;
		event.preventDefault();
		event.stopPropagation();
		void load(new URL(link.href));
	});
	/** The line keeps its place. A new list would lead back to its top, and the next press to another post. */
	const markRead = (mark: HTMLButtonElement, unread: number) => {
		mark.type = "button";
		mark.setAttribute("aria-disabled", "true");
		mark.setAttribute("aria-label", mark.getAttribute("aria-label")?.replace("Mark as read", "Read") ?? "Read");
		mark.title = "Read";
		mark.closest(".noti")?.classList.remove("unread");
		const panel = mark.closest(".inbox");
		const filter = panel?.querySelector('.switch [href$="unread"]');
		if (filter) filter.textContent = "Unread " + unread;
		const all = panel?.querySelector<HTMLButtonElement>("[value=read-all]");
		if (all) all.disabled = !unread;
	};
	// Several can be under way at once. Each answer says how many are left, so the lowest one is right.
	let underWay = 0;
	let left = Infinity;
	const change = async (event: SubmitEvent) => {
		const form = event.target as HTMLFormElement;
		const button = event.submitter as HTMLButtonElement | null;
		event.preventDefault();
		event.stopPropagation();
		if (form.hasAttribute("aria-busy")) return;
		form.setAttribute("aria-busy", "true");
		const inMenu = menu.contains(form);
		const body = new URLSearchParams(
			new FormData(form, button) as unknown as Record<string, string>,
		);
		let status: number | undefined;
		underWay++;
		news++;
		try {
			const response = await fetch(
				// form.action would name the submit button called "action".
				new URL(form.getAttribute("action") ?? "", location.href),
				{
					method: "POST",
					credentials: "same-origin",
					headers: {
						Accept: "application/json",
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body,
					keepalive: true,
				},
			);
			status = response.status;
			if (!response.ok) throw Error(String(status));
			left = Math.min(left, ((await response.json()) as { unread: number }).unread);
			badge(left);
			// Another list that was asked for meanwhile may not know it yet.
			const outdated = inMenu && (!menu.contains(form) || menu.hasAttribute("aria-busy"));
			if (button?.value === "read" && !outdated) return markRead(button, left);
		} catch {
			if (inMenu) return failed("Couldn’t update notifications.", status);
			if (!status && button) {
				// Sent the normal way, the browser's own page would take the place of this one.
				button.setCustomValidity("Could not reach the server. Try again.");
				button.reportValidity();
				// Else the browser refuses the next press.
				button.addEventListener("click", () => button.setCustomValidity(""), { once: true });
				return;
			}
			// Sent the normal way, the answer says what is wrong.
			form.dataset.plain = "";
			return form.requestSubmit(button);
		} finally {
			form.removeAttribute("aria-busy");
			news++;
			if (!--underWay) left = Infinity;
		}
		await load(current);
	};
	menu.addEventListener("submit", change);
	document.addEventListener("submit", (event) => {
		if ((event.target as Element).matches(".inbox-page .noti form:not([data-plain])")) void change(event);
	});
	menu.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			menu.close();
		}
	});
	menu.addEventListener("close", () => {
		const active = document.activeElement;
		// A click outside can have moved the focus already, for example into the search field.
		if (!active || active === document.body || menu.contains(active)) bellOf()?.focus();
	});
	document.addEventListener("pointerdown", (event) => {
		const node = event.target as Node;
		if (menu.open && !menu.contains(node) && !bellOf()?.contains(node))
			menu.close();
	});
	document.addEventListener("zfb:before-swap", () => {
		if (menu.open) menu.close();
	});
	addEventListener("resize", () => {
		const bell = bellOf();
		if (menu.open && bell) place(bell);
	});
	const recount = async () => {
		const ticket = ++news;
		try {
			const count = new URL("/?view=notifications&count=1", location.href);
			const response = await fetch(count, {
				credentials: "same-origin",
				headers: { Accept: "application/json" },
			});
			const { unread } = (await response.json()) as { unread: number };
			if (response.ok && ticket === news) badge(unread);
		} catch {
			/* Keep the last known count. */
		}
	};
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") recount();
	});
	// The persisted header keeps its old badge across in-place navigation.
	document.addEventListener("zfb:after-swap", recount);
}

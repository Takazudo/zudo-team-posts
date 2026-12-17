// Opens the notifications view as a menu under the header bell. Without this
// script the bell is an ordinary link to the same server-rendered view.
const bell = document.querySelector<HTMLAnchorElement>("[data-bell]");
if (bell) {
	const base = new URL(bell.href);
	const menu = document.createElement("dialog");
	menu.className = "pop inbox-pop";
	menu.setAttribute("aria-label", "Notifications");
	(bell.closest(".tp") ?? document.body).append(menu);
	let current = new URL(base);
	let loading = 0;

	const badge = (unread: number) => {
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
	const place = () => {
		const box = bell.getBoundingClientRect();
		const view = document.documentElement.clientWidth;
		const width = menu.offsetWidth || Math.min(408, view - 16);
		menu.style.top = Math.round(box.bottom + 6) + "px";
		menu.style.left =
			Math.round(
				Math.max(8, Math.min(box.right + 8 - width, view - width - 8)),
			) + "px";
	};
	const message = (text: string, retry: boolean) => {
		const box = document.createElement("div");
		box.className = "nothing";
		box.setAttribute("role", retry ? "alert" : "status");
		box.append(text);
		if (retry) {
			const again = document.createElement("button");
			again.type = "button";
			again.className = "quiet";
			again.textContent = "Try again";
			again.onclick = () => void load(current);
			const full = document.createElement("a");
			full.href = current.href;
			full.textContent = "Open notifications";
			box.append(again, full);
		}
		menu.replaceChildren(box);
		addClose();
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
	async function load(url: URL, focus = false) {
		current = new URL(url);
		const ticket = ++loading;
		const request = new URL(url);
		request.searchParams.set("panel", "1");
		if (!menu.querySelector(".inbox")) message("Loading notifications…", false);
		menu.setAttribute("aria-busy", "true");
		try {
			const response = await fetch(request, {
				credentials: "same-origin",
				headers: { Accept: "text/html" },
			});
			if (!response.ok) throw Error(String(response.status));
			const html = await response.text();
			if (ticket !== loading) return;
			menu.innerHTML = html;
			addClose();
			const panel = menu.querySelector<HTMLElement>(".inbox");
			badge(Number(panel?.dataset.unread ?? 0));
			if (focus)
				menu.querySelector<HTMLElement>(".switch [aria-current=page]")?.focus();
		} catch {
			if (ticket === loading) message("Couldn’t load notifications.", true);
		} finally {
			if (ticket === loading) menu.removeAttribute("aria-busy");
		}
	}
	bell.addEventListener("click", (event) => {
		if (
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		)
			return;
		event.preventDefault();
		if (menu.open) return menu.close();
		menu.show();
		place();
		void load(base, true);
	});
	menu.addEventListener("click", (event) => {
		const link = (event.target as Element).closest<HTMLAnchorElement>(
			".switch a, .inbox-more",
		);
		if (!link) return;
		event.preventDefault();
		void load(new URL(link.href), true);
	});
	menu.addEventListener("submit", async (event) => {
		const form = event.target as HTMLFormElement;
		event.preventDefault();
		const body = new URLSearchParams(
			new FormData(form, event.submitter) as unknown as Record<string, string>,
		);
		try {
			const response = await fetch(
				new URL(form.getAttribute("action") ?? "", location.href),
				{
					method: "POST",
					credentials: "same-origin",
					headers: {
						Accept: "application/json",
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body,
				},
			);
			if (!response.ok) throw Error(String(response.status));
			badge(((await response.json()) as { unread: number }).unread);
		} catch {
			return message("Couldn’t update notifications.", true);
		}
		await load(current);
	});
	menu.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			menu.close();
		}
	});
	menu.addEventListener("close", () => bell.focus());
	document.addEventListener("pointerdown", (event) => {
		const node = event.target as Node;
		if (menu.open && !menu.contains(node) && !bell.contains(node)) menu.close();
	});
	addEventListener("resize", () => menu.open && place());
	document.addEventListener("visibilitychange", async () => {
		if (document.visibilityState !== "visible") return;
		try {
			const count = new URL(base);
			count.searchParams.set("count", "1");
			const response = await fetch(count, {
				credentials: "same-origin",
				headers: { Accept: "application/json" },
			});
			if (response.ok)
				badge(((await response.json()) as { unread: number }).unread);
		} catch {
			/* Keep the last known count. */
		}
	});
}

/** Puts a popup under a button, inside the window. */
export function placeUnder(popup: HTMLElement, button: HTMLElement) {
	const { left, right, bottom } = button.getBoundingClientRect();
	const start = left < innerWidth / 2 ? left : right - popup.offsetWidth;
	popup.style.left = Math.max(8, Math.min(start, innerWidth - popup.offsetWidth - 8)) + "px";
	popup.style.top = Math.max(8, Math.min(bottom + 6, innerHeight - popup.offsetHeight - 8)) + "px";
}

/** A menu that opens from a button, with arrow keys and Escape. */
export function menu(button: HTMLElement, popup: HTMLElement, choose: (item: HTMLElement) => void) {
	const items = () =>
		[...popup.querySelectorAll<HTMLElement>("button,a")].filter((node) => !node.closest("[hidden]"));
	function toggle(open = popup.hidden) {
		popup.hidden = !open;
		button.setAttribute("aria-expanded", String(open));
		if (!open) return;
		placeUnder(popup, button);
		(popup.querySelector<HTMLElement>("[aria-checked=true]") ?? items()[0])?.focus();
	}
	button.onclick = () => toggle();
	popup.addEventListener("click", (event) => {
		const item = (event.target as Element).closest<HTMLElement>("button");
		if (!item || item.getAttribute("aria-disabled") === "true") return;
		toggle(false);
		button.focus();
		choose(item);
	});
	popup.addEventListener("keydown", (event) => {
		const all = items();
		const at = all.indexOf(document.activeElement as HTMLElement);
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			toggle(false);
			button.focus();
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			all[(at + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
		}
	});
	document.addEventListener("click", (event) => {
		const target = event.target as Node;
		if (!popup.hidden && !popup.contains(target) && !button.contains(target)) toggle(false);
	});
}

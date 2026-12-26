import { element } from "./preview.js";

export interface Message {
	text?: string;
	tone?: "success" | "danger" | "info";
	/** Milliseconds, or 0 to stay until it is closed or replaced. */
	stay?: number;
	actions?: { label: string; run: () => void }[];
}
/** One message at a time in the corner. A new one replaces it. `show` returns how to close that one. */
export function messages(region: HTMLElement) {
	const template = region.querySelector("template") as HTMLTemplateElement;
	let shown: HTMLElement | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	function close() {
		clearTimeout(timer);
		shown?.remove();
		shown = null;
	}
	function show(title: string, { text = "", tone = "success", stay = 6000, actions = [] }: Message = {}) {
		close();
		const node = template.content.firstElementChild?.cloneNode(true) as HTMLElement;
		node.dataset.tone = tone;
		for (const [part, value] of [
			["strong", title],
			["p", text],
		])
			(node.querySelector(part) as HTMLElement).textContent = value;
		for (const { label, run } of actions) {
			const button = element("button", label);
			button.type = "button";
			button.onclick = () => {
				close();
				run();
			};
			node.querySelector(".toast-actions")?.append(button);
		}
		(node.querySelector("[data-close]") as HTMLElement).onclick = close;
		// Nobody has to hurry while reading or reaching for a button.
		const held = new Set<string>();
		const wait = () => {
			clearTimeout(timer);
			if (stay && !held.size) timer = setTimeout(close, stay);
		};
		for (const [begins, ends] of [
			["pointerenter", "pointerleave"],
			["focusin", "focusout"],
		]) {
			node.addEventListener(begins, () => {
				held.add(begins);
				wait();
			});
			node.addEventListener(ends, () => {
				held.delete(begins);
				wait();
			});
		}
		region.append(node);
		shown = node;
		wait();
		return () => {
			if (shown === node) close();
		};
	}
	return { show, close };
}

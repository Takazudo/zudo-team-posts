import type { Editor } from "@takazudo/zudo-editor";
export const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
	document.getElementById(id) as T;
export function layout(
	editor: Editor,
	composing: () => boolean,
	vim: () => boolean,
	canSplit: (width: number) => boolean,
	onMaximize: (on: boolean) => void = () => {},
) {
	const desk = byId("desk"),
		bar = byId("divider"),
		zoom = byId("zoom"),
		paper = byId("paper");
	let ratio = 50,
		preview = false;
	function resize(value: number) {
		ratio = Math.max(20, Math.min(80, Math.round(value)));
		bar.setAttribute("aria-valuenow", String(ratio));
		desk.style.setProperty("--ratio", ratio + "%");
	}
	bar.onkeydown = (e) => {
		// With Alt an arrow goes back or forward.
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Enter") {
			e.preventDefault();
			resize(
				e.key === "Enter" ? 50 : ratio + (e.key === "ArrowRight" ? 5 : -5),
			);
		}
	};
	bar.ondblclick = () => resize(50);
	// The second press would select a word beside it.
	bar.onmousedown = (e) => {
		if (e.detail > 1) e.preventDefault();
	};
	bar.onpointerdown = (e) => bar.setPointerCapture(e.pointerId);
	bar.onpointermove = (e) => {
		if (!bar.hasPointerCapture(e.pointerId)) return;
		const rect = desk.getBoundingClientRect();
		resize((100 * (e.clientX - rect.left)) / rect.width);
	};
	function sync() {
		const split = canSplit(desk.getBoundingClientRect().width);
		if (!split && desk.dataset.split === "true") {
			if (editor.hasFocus()) preview = false;
			else if (paper.contains(document.activeElement)) preview = true;
		}
		desk.dataset.split = String(split);
		desk.dataset.preview = String(preview);
		byId("write").setAttribute("aria-pressed", String(!preview));
		byId("preview").setAttribute("aria-pressed", String(preview));
	}
	new ResizeObserver(sync).observe(desk);
	sync();
	byId("preview").onclick = () => {
		preview = true;
		sync();
		paper.focus();
	};
	byId("write").onclick = () => {
		preview = false;
		sync();
		editor.focus();
	};
	let scroll = 0;
	function maximize(on: boolean) {
		if (on) scroll = window.scrollY;
		for (
			let node: HTMLElement = desk;
			node.parentElement && node !== document.body;
			node = node.parentElement
		) {
			for (const sibling of node.parentElement.children)
				// The bar of the maximized editor opens the autosave panel, too.
				if (sibling !== node && sibling.id !== "sync-panel" && sibling instanceof HTMLElement) {
					if (on && !sibling.inert) {
						sibling.inert = true;
						sibling.dataset.writerInert = "";
					} else if (!on && sibling.hasAttribute("data-writer-inert")) {
						sibling.inert = false;
						delete sibling.dataset.writerInert;
					}
				}
		}
		desk.classList.toggle("maximized", on);
		onMaximize(on);
		document.documentElement.classList.toggle("writing-full", on);
		zoom.setAttribute("aria-label", on ? "Restore editor" : "Maximize editor");
		zoom.title = on ? "Restore editor" : "Maximize editor";
		sync();
		if (!on) {
			window.scrollTo(0, scroll);
			zoom.focus({ preventScroll: true });
		} else if (!composing()) {
			if (preview) paper.focus({ preventScroll: true });
			else editor.focus();
		}
	}
	zoom.onclick = () => maximize(!desk.classList.contains("maximized"));
	document.addEventListener("keydown", (e) => {
		if (
			e.key === "Escape" &&
			!e.defaultPrevented &&
			!e.isComposing &&
			e.keyCode !== 229 &&
			!e.altKey &&
			!e.ctrlKey &&
			!e.shiftKey &&
			!e.metaKey &&
			!composing() &&
			!document.querySelector("dialog[open],.cm-tooltip") &&
			!(
				vim() &&
				(editor.hasFocus() || byId("mount").contains(document.activeElement))
			) &&
			desk.classList.contains("maximized")
		) {
			e.preventDefault();
			maximize(false);
		}
	});
	return {
		sync,
		maximize,
		get maximized() {
			return desk.classList.contains("maximized");
		},
	};
}

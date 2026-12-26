import { parseArticle } from "../../packages/zudo-team-posts/src/content.js";
import {
	type Child,
	type Element as Drawn,
	view,
} from "../../packages/zudo-team-posts/src/view.js";
import { nodes } from "./elements.js";
import type { Fields } from "./merge.js";
export function element<K extends keyof HTMLElementTagNameMap>(
	name: K,
	text = "",
) {
	const el = document.createElement(name);
	el.textContent = text;
	return el;
}
/** The preview follows after this pause, so that no key has to wait for it. */
export const previewDelay = 150;
/** What a block looks like. Its numbers also change with the blocks above it. */
const looks = (block: Drawn) =>
	JSON.stringify(block, (name, value) =>
		name === "id" || name === "data-tab" ? undefined : value,
	);
/** The names of the headings, in the order of the text. */
const names = (parts: Child[]): unknown[] =>
	parts.flatMap((part) =>
		typeof part === "string"
			? []
			: [...("id" in part.attributes ? [part.attributes.id] : []), ...names(part.children)],
	);
/** Draws the article into `paper` while it can be seen, or to print it. */
export function articlePreview(paper: HTMLElement) {
	const body = element("div");
	body.className = "article-body";
	paper.replaceChildren(body);
	let wanted: Fields | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let drawnHead = "";
	let drawnBlocks: string[] = [];
	let headings: unknown[] = [];

	/** Selects a tab of a set by its key, or leaves the set as it is. */
	const choosers = new WeakMap<Element, (key?: string) => void>();
	/** The tab that the reader chose. It outlives the redrawing of its block. */
	const chosen = new WeakMap<Element, string>();
	const tabSets = (root: ParentNode) =>
		Array.from(root.querySelectorAll<HTMLElement>(".tabs"));
	let sets = 0;
	/** Turns a drawn tab set into keyboard tabs, as the reader script does. */
	function enhance(set: HTMLElement) {
		const number = ++sets;
		const panels = Array.from(set.children) as HTMLElement[];
		const { group } = panels[0].dataset;
		const list = element("div");
		list.setAttribute("role", "tablist");
		set.prepend(list);
		const buttons = panels.map((panel, index) => {
			const label = panel.firstElementChild as HTMLElement;
			const button = element("button", label.textContent ?? "");
			label.hidden = true;
			button.type = "button";
			button.id = "preview-tab-" + number + "-" + index;
			panel.id = button.id + "-panel";
			panel.tabIndex = 0;
			button.setAttribute("role", "tab");
			button.setAttribute("aria-controls", panel.id);
			panel.setAttribute("role", "tabpanel");
			panel.setAttribute("aria-labelledby", button.id);
			list.append(button);
			button.onclick = () => choose(index);
			button.onkeydown = (e) => {
				if (e.altKey || e.ctrlKey || e.metaKey) return;
				const dest = new Map([
					["ArrowRight", (index + 1) % panels.length],
					["ArrowLeft", (index + panels.length - 1) % panels.length],
					["Home", 0],
					["End", panels.length - 1],
				]).get(e.key);
				if (dest === undefined) return;
				e.preventDefault();
				choose(dest);
			};
			return button;
		});
		function select(selected: number) {
			panels.forEach((panel, index) => {
				buttons[index].tabIndex = index === selected ? 0 : -1;
				buttons[index].setAttribute(
					"aria-selected",
					String(index === selected),
				);
				panel.hidden = index !== selected;
			});
		}
		function choose(selected: number) {
			buttons[selected].focus();
			const { key } = panels[selected].dataset;
			for (const peer of group ? tabSets(body) : [set])
				if ((peer.children[1] as HTMLElement).dataset.group === group)
					choosers.get(peer)?.(key);
		}
		choosers.set(set, (key) => {
			const index = panels.findIndex((panel) => panel.dataset.key === key);
			if (key === undefined || index < 0) return;
			select(index);
			chosen.set(set, key);
		});
		select(
			Math.max(
				0,
				panels.findIndex((panel) => panel.dataset.selected === "true"),
			),
		);
	}
	/** Replaces only what changed: pictures, tabs and the scroll position stay. */
	function drawBody(blocks: Drawn[]) {
		const next = blocks.map(looks);
		const shorter = Math.min(next.length, drawnBlocks.length);
		let start = 0,
			end = 0;
		while (start < shorter && next[start] === drawnBlocks[start]) start++;
		while (
			end < shorter - start &&
			next[next.length - 1 - end] === drawnBlocks[drawnBlocks.length - 1 - end]
		)
			end++;
		const range = document.createRange();
		range.setStart(body, start);
		range.setEnd(body, drawnBlocks.length - end);
		const old = range.extractContents();
		const before = tabSets(old).map((set) => chosen.get(set));
		const open = Array.from(old.querySelectorAll("details"), (box) => box.open);
		const fresh = document.createDocumentFragment();
		fresh.append(...nodes(blocks.slice(start, next.length - end)));
		// The page around the preview has its own ids.
		for (const node of fresh.querySelectorAll("[id]"))
			node.removeAttribute("id");
		const boxes = fresh.querySelectorAll("details");
		if (boxes.length === open.length)
			for (const [index, box] of boxes.entries()) box.open = open[index];
		const added = tabSets(fresh);
		for (const [index, set] of added.entries()) {
			enhance(set);
			if (added.length === before.length) choosers.get(set)?.(before[index]);
		}
		body.insertBefore(fresh, body.childNodes[start] ?? null);
		drawnBlocks = next;
		headings = names(blocks);
		for (const [index, set] of tabSets(body).entries())
			set.children[0].setAttribute("aria-label", "Article tabs " + (index + 1));
	}
	/** The address belongs to the page around the preview, so links to a heading scroll here. */
	body.addEventListener("click", (event) => {
		const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
		if (!link) return;
		event.preventDefault();
		const at = headings.indexOf(decodeURIComponent(link.hash.slice(1)));
		const heading = body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")[at];
		for (let box = heading?.parentElement; box && box !== body; box = box.parentElement) {
			if (box instanceof HTMLDetailsElement) box.open = true;
			if (box.parentElement) choosers.get(box.parentElement)?.(box.dataset.key);
		}
		if (!heading) return;
		heading.focus({ preventScroll: true });
		const top = paper.getBoundingClientRect().top + 12;
		paper.scrollTop += heading.getBoundingClientRect().top - top;
	});
	function drawHead(title: string, summary: string, problem: string) {
		const key = JSON.stringify([title, summary, problem, !drawnBlocks.length]);
		if (key === drawnHead) return;
		drawnHead = key;
		const head = [];
		if (problem) {
			const line = element("p", problem);
			line.className = "preview-problem";
			head.push(line);
		}
		if (title) head.push(element("h1", title));
		if (summary) {
			const line = element("p", summary);
			line.className = "preview-summary";
			head.push(line);
		}
		if (!drawnBlocks.length && !problem)
			head.push(element("small", "Your article preview will appear here."));
		while (body.previousSibling) body.previousSibling.remove();
		body.before(...head);
	}
	/** Safari before 27 moves what is being read when something above it changes. */
	const steady = CSS.supports("overflow-anchor", "auto");
	/** The first block that can be seen, for a preview that is scrolled. */
	function reading() {
		if (steady || !paper.scrollTop) return;
		const edge = paper.getBoundingClientRect().top;
		for (const block of body.children) {
			const { top, bottom } = block.getBoundingClientRect();
			if (bottom > edge) return { block, top };
		}
	}
	function draw(printing = false) {
		clearTimeout(timer);
		timer = undefined;
		if (!wanted || !(printing || paper.offsetWidth)) return;
		const fields = wanted;
		wanted = undefined;
		const place = reading();
		let problem = "";
		try {
			drawBody(view(parseArticle(fields.body).blocks, { blank: true }));
		} catch (error) {
			// The last article that could be read stays below the message.
			problem =
				error instanceof Error ? error.message : "Check the article syntax.";
		}
		drawHead(fields.title, fields.summary, problem);
		if (place?.block.isConnected)
			paper.scrollTop += place.block.getBoundingClientRect().top - place.top;
	}
	// What changed while the preview was hidden is drawn when it appears.
	new ResizeObserver(() => draw()).observe(paper, { box: "border-box" });
	addEventListener("beforeprint", () => draw(true));
	let started = false;
	return (fields: Fields) => {
		wanted = fields;
		clearTimeout(timer);
		if (started) timer = setTimeout(draw, previewDelay);
		else draw();
		started = true;
	};
}

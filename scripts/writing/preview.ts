import { parseArticle } from "../../packages/zudo-team-posts/src/content.js";
import { view } from "../../packages/zudo-team-posts/src/view.js";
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
type Peers = Map<string, ((value: string) => void)[]>;
/** Turns a drawn tab set into keyboard tabs, as the reader script does. */
function enhance(set: HTMLElement, number: number, groups: Peers) {
	const panels = Array.from(set.children) as HTMLElement[];
	const list = element("div");
	list.setAttribute("role", "tablist");
	list.setAttribute("aria-label", "Article tabs " + number);
	set.prepend(list);
	const group = panels[0].dataset.group;
	const peers = group ? (groups.get(group) ?? []) : [];
	if (group) groups.set(group, peers);
	const entries = panels.map((panel, index) => {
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
		button.onclick = () => select(index, true);
		button.onkeydown = (e) => {
			const dest = new Map([
				["ArrowRight", (index + 1) % panels.length],
				["ArrowLeft", (index + panels.length - 1) % panels.length],
				["Home", 0],
				["End", panels.length - 1],
			]).get(e.key);
			if (dest === undefined) return;
			e.preventDefault();
			select(dest, true);
		};
		return { button, panel };
	});
	function select(selected: number, focus = false) {
		entries.forEach(({ button, panel }, index) => {
			button.tabIndex = index === selected ? 0 : -1;
			button.setAttribute("aria-selected", String(index === selected));
			panel.hidden = index !== selected;
		});
		if (focus) {
			entries[selected].button.focus();
			for (const sync of peers) sync(panels[selected].dataset.key ?? "");
		}
	}
	if (group)
		peers.push((value) => {
			const index = panels.findIndex((p) => p.dataset.key === value);
			if (index >= 0) select(index);
		});
	select(
		Math.max(
			0,
			panels.findIndex((p) => p.dataset.selected === "true"),
		),
	);
}
export function preview(paper: HTMLElement, fields: Fields) {
	const scroll = paper.scrollTop;
	paper.replaceChildren();
	if (fields.title) paper.append(element("h1", fields.title));
	if (fields.summary) {
		const summary = element("p", fields.summary);
		summary.className = "preview-summary";
		paper.append(summary);
	}
	try {
		const { blocks } = parseArticle(fields.body);
		if (!blocks.length)
			paper.append(element("small", "Your article preview will appear here."));
		const body = element("div");
		body.className = "article-body";
		body.append(...nodes(view(blocks, { blank: true })));
		// The page around the preview has its own ids.
		for (const node of body.querySelectorAll("[id]"))
			node.removeAttribute("id");
		const groups: Peers = new Map();
		body.querySelectorAll<HTMLElement>(".tabs").forEach((set, index) => {
			enhance(set, index + 1, groups);
		});
		paper.append(body);
	} catch (error) {
		paper.append(
			element(
				"p",
				error instanceof Error ? error.message : "Check the article syntax.",
			),
		);
	}
	paper.scrollTop = scroll;
}

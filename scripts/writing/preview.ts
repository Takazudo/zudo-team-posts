import {
	parseArticle,
	type Block,
} from "../../packages/zudo-team-posts/src/content.js";
import type { Fields } from "./merge.js";
export function element<K extends keyof HTMLElementTagNameMap>(
	name: K,
	text = "",
) {
	const el = document.createElement(name);
	el.textContent = text;
	return el;
}
function inline(tag: "p" | "h1", text: string) {
	const node = element(tag);
	text.split(/(`[^`]+`)/).forEach((part, index) => {
		node.append(index % 2 ? element("code", part.slice(1, -1)) : part);
	});
	return node;
}
type Tab = Extract<Block, { kind: "tab" }>;
function previewTabs(
	paper: HTMLElement,
	tabs: Tab[],
	groups: Map<string, ((value: string) => void)[]>,
) {
	const list = element("div");
	list.setAttribute("role", "tablist");
	list.setAttribute("aria-label", "Article tabs " + tabs[0].group);
	paper.append(list);
	const group = tabs[0].groupId;
	const peers = group ? (groups.get(group) ?? []) : [];
	if (group) groups.set(group, peers);
	const entries = tabs.map((tab, index) => {
		const button = element("button", tab.label),
			panel = element("section");
		button.type = "button";
		button.id = "preview-tab-" + tab.group + "-" + index;
		panel.id = button.id + "-panel";
		panel.dataset.tab = String(tab.group);
		panel.tabIndex = 0;
		button.setAttribute("role", "tab");
		button.setAttribute("aria-controls", panel.id);
		panel.setAttribute("role", "tabpanel");
		panel.setAttribute("aria-labelledby", button.id);
		panel.append(inline("p", tab.text));
		list.append(button);
		paper.append(panel);
		button.onclick = () => select(index, true);
		button.onkeydown = (e) => {
			const dest = new Map([
				["ArrowRight", (index + 1) % tabs.length],
				["ArrowLeft", (index + tabs.length - 1) % tabs.length],
				["Home", 0],
				["End", tabs.length - 1],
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
			for (const sync of peers) sync(tabs[selected].value);
		}
	}
	if (group)
		peers.push((value) => {
			const index = tabs.findIndex((t) => t.value === value);
			if (index >= 0) select(index);
		});
	select(
		Math.max(
			0,
			tabs.findIndex((t) => t.selected),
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
		const groups = new Map<string, ((value: string) => void)[]>();
		const tabs = new Map<number, Tab[]>();
		for (const b of blocks)
			if (b.kind === "tab") {
				const set = tabs.get(b.group) ?? [];
				set.push(b);
				tabs.set(b.group, set);
			}
		for (const b of blocks) {
			switch (b.kind) {
				case "tab": {
					const set = tabs.get(b.group);
					if (set) {
						previewTabs(paper, set, groups);
						tabs.delete(b.group);
					}
					break;
				}
				case "heading":
					paper.append(inline(("h" + b.depth) as "h1", b.text));
					break;
				case "paragraph":
					paper.append(element("p", b.text));
					break;
				case "code":
					paper.append(element("pre", b.text));
					break;
				case "table": {
					const table = element("table");
					for (const [i, row] of b.rows.entries()) {
						const tr = table.insertRow();
						for (const cell of row) tr.append(element(i ? "td" : "th", cell));
					}
					paper.append(table);
					break;
				}
				case "link":
				case "asset": {
					const link = element("a", b.text);
					link.href =
						b.kind === "link"
							? b.target
							: "/?view=media&id=" + encodeURIComponent(b.target);
					link.target = "_blank";
					link.rel = "noreferrer";
					paper.append(link);
					break;
				}
				case "image": {
					const img = element("img");
					img.alt = b.text;
					img.src = "/?view=media&id=" + encodeURIComponent(b.target);
					paper.append(img);
					break;
				}
				case "details": {
					const details = element("details");
					details.append(element("summary", b.label), element("p", b.text));
					paper.append(details);
					break;
				}
				default: {
					const block = element("blockquote");
					block.append(element("strong", b.label), element("p", b.text));
					paper.append(block);
				}
			}
		}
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

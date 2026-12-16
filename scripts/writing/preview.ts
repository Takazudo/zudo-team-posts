import { parseArticle } from "../../packages/zudo-team-posts/src/content.js";
import type { Fields } from "./merge.js";
export function element<K extends keyof HTMLElementTagNameMap>(
	name: K,
	text = "",
) {
	const el = document.createElement(name);
	el.textContent = text;
	return el;
}
export function preview(paper: HTMLElement, fields: Fields) {
	const scroll = paper.scrollTop;
	paper.replaceChildren();
	if (fields.title) paper.append(element("h1", fields.title));
	if (fields.summary) paper.append(element("p", fields.summary));
	try {
		const { blocks } = parseArticle(fields.body);
		if (!blocks.length)
			paper.append(element("small", "Your article preview will appear here."));
		for (const b of blocks) {
			switch (b.kind) {
				case "heading":
					paper.append(element(("h" + b.depth) as "h1", b.text));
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

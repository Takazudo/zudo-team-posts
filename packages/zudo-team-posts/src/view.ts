// Turns the article tree into plain elements. Server pages, the writer preview
// and comments all draw this same result, so they cannot drift apart. Every tag
// and attribute comes from this file; author text is only ever text.
import { type Block, type Code, type Inline, readArticle } from "./content.js";
import { highlight } from "./highlight.js";
import { limits } from "./notation.js";

export type Element = {
	tag:
		| "a"
		| "blockquote"
		| "br"
		| "code"
		| "del"
		| "details"
		| "div"
		| "em"
		| "figcaption"
		| "figure"
		| "h1"
		| "h2"
		| "h3"
		| "h4"
		| "h5"
		| "h6"
		| "hr"
		| "img"
		| "input"
		| "li"
		| "ol"
		| "p"
		| "pre"
		| "section"
		| "span"
		| "strong"
		| "summary"
		| "table"
		| "tbody"
		| "td"
		| "th"
		| "thead"
		| "tr"
		| "ul";
	attributes: Record<string, string | number | boolean>;
	children: Child[];
};
export type Child = Element | string;
export type ViewOptions = {
	/** Address of a private or published image. */
	image?: (id: string) => string;
	/** Comments: headings are plain lines without an anchor, links are not endorsed. */
	comment?: boolean;
	/** Opens links in a new tab, for the writer preview. */
	blank?: boolean;
	/** Images after the first one load when the reader comes near them. */
	lazy?: boolean;
};

const el = (
	tag: Element["tag"],
	attributes: Element["attributes"] = {},
	...children: Child[]
): Element => ({ tag, attributes, children });
/** A browser that translates a page would change code too, and "Copy" would copy that. */
const source = (...children: Child[]) => el("code", { translate: "no" }, ...children);
export const memberImage = (id: string) =>
	"/?view=media&id=" + encodeURIComponent(id);

/** Inline content without links or images, for the outline. */
export function outlineText(nodes: Inline[]): Child[] {
	return nodes.flatMap((node): Child[] =>
		node.kind === "code"
			? [source(node.text)]
			: node.kind === "break"
				? [" "]
				: "children" in node
					? outlineText(node.children)
					: [node.text],
	);
}

export function view(
	blocks: Block[],
	{
		image = memberImage,
		comment = false,
		blank = false,
		lazy = false,
	}: ViewOptions = {},
): Element[] {
	let budget = limits.highlightTotal;
	let images = 0;
	const picture = (id: string, alt: string) =>
		el("img", {
			...(images++ && lazy ? { loading: "lazy" } : {}),
			src: image(id),
			alt,
		});
	const link = (href: string, children: Child[]) => {
		const attributes: Element["attributes"] = { href };
		if (!href.startsWith("#")) {
			attributes.rel = comment ? "noreferrer nofollow ugc" : "noreferrer";
			if (blank) attributes.target = "_blank";
		}
		return el("a", attributes, ...children);
	};
	const inline = (nodes: Inline[]): Child[] => nodes.map(inlineNode);
	const inlineNode = (node: Inline): Child => {
		switch (node.kind) {
			case "text":
				return node.text;
			case "code":
				return source(node.text);
			case "break":
				return el("br");
			case "strong":
				return el("strong", {}, ...inline(node.children));
			case "emphasis":
				return el("em", {}, ...inline(node.children));
			case "strike":
				return el("del", {}, ...inline(node.children));
			case "link":
				return link(node.target, inline(node.children));
			case "asset":
				return link(image(node.target), inline(node.children));
			case "image":
				return picture(node.target, node.text);
		}
	};
	const code = (b: Code) => {
		const fits = b.language && b.text.length <= budget;
		if (fits) budget -= b.text.length;
		const tokens = fits ? highlight(b.text, b.language) : null;
		const caption = b.title || b.language;
		return el(
			"figure",
			{ class: "code-block" },
			...(caption ? [el("figcaption", {}, caption)] : []),
			// Focusable, so a keyboard can scroll long lines in every browser.
			el(
				"pre",
				{ tabindex: 0 },
				source(
					...(tokens
						? tokens.map(({ role, text }) =>
								role ? el("span", { class: "syntax-" + role }, text) : text,
							)
						: [b.text]),
				),
			),
		);
	};
	const cells = (tag: "th" | "td", row: Inline[][], align: (string | null)[]) =>
		el(
			"tr",
			{},
			...row.map((cell, i) =>
				el(
					tag,
					align[i] ? { class: "align-" + align[i] } : {},
					...inline(cell),
				),
			),
		);
	const all = (list: Block[], top = false): Element[] =>
		list.map((b) => block(b, top));
	const block = (b: Block, top: boolean): Element => {
		switch (b.kind) {
			case "heading":
				if (comment)
					return el(
						"p",
						{ class: "comment-heading", "data-level": b.depth },
						el("strong", {}, ...inline(b.children)),
					);
				return el(
					("h" + b.depth) as "h1",
					// Only headings outside other blocks are in the outline.
					top
						? { id: b.id, tabindex: -1, "data-section": "" }
						: { id: b.id, tabindex: -1 },
					...inline(b.children),
				);
			case "paragraph":
				return b.tight
					? el("span", {}, ...inline(b.children))
					: el("p", {}, ...inline(b.children));
			case "code":
				return code(b);
			case "quote":
				return el("blockquote", {}, ...all(b.children));
			case "list":
				return el(
					b.ordered ? "ol" : "ul",
					b.ordered && b.start !== 1 ? { start: b.start } : {},
					...b.items.map(({ checked, children }) =>
						checked === null
							? el("li", {}, ...all(children))
							: el(
									"li",
									{ class: "task" },
									el("input", {
										type: "checkbox",
										disabled: true,
										"aria-label": checked ? "Done" : "Not done",
										...(checked ? { checked: true } : {}),
									}),
									el("div", {}, ...all(children)),
								),
					),
				);
			case "table":
				return el(
					"div",
					{
						class: "table-scroll",
						tabindex: 0,
						role: "group",
						"aria-label": "Table",
					},
					el(
						"table",
						{},
						el("thead", {}, cells("th", b.head, b.align)),
						el("tbody", {}, ...b.rows.map((row) => cells("td", row, b.align))),
					),
				);
			case "rule":
				return el("hr");
			case "admonition":
				return el(
					"div",
					{ class: "admonition", "data-admonition": b.variant },
					el("p", { class: "admonition-title" }, b.label),
					...all(b.children),
				);
			case "details":
				return el(
					"details",
					{},
					el("summary", {}, b.label),
					...all(b.children),
				);
			case "tabs":
				return el(
					"div",
					{ class: "tabs" },
					...b.items.map((tab) =>
						el(
							"section",
							{
								"data-tab": b.group,
								"data-selected": String(tab.selected),
								"data-key": tab.value,
								...(b.groupId ? { "data-group": b.groupId } : {}),
							},
							el("strong", { class: "tab-label" }, tab.label),
							...all(tab.children),
						),
					),
				);
			case "image":
				return picture(b.target, b.text);
			case "asset":
				return el("p", {}, link(image(b.target), ["Attachment · " + b.text]));
		}
	};
	return all(blocks, true);
}

/** A stored body with its outline. Text that no longer parses is shown as written. */
export function articleView(body: string, options?: ViewOptions) {
	const { blocks, outline } = readArticle(body);
	return {
		content: blocks
			? view(blocks, { lazy: true, ...options })
			: [el("p", { class: "plain-body" }, body)],
		outline,
	};
}

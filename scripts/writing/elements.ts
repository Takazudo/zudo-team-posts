import type { Child } from "../../packages/zudo-team-posts/src/view.js";

/** Draws the shared article elements as DOM nodes. */
export function nodes(children: Child[]): (Node | string)[] {
	return children.map((child) => {
		if (typeof child === "string") return child;
		const node = document.createElement(child.tag);
		for (const [name, value] of Object.entries(child.attributes))
			node.setAttribute(name, value === true ? "" : String(value));
		node.append(...nodes(child.children));
		return node;
	});
}

import type { Child } from "./view.js";

// Plain calls, because the renderer accepts only intrinsic elements in a table.
const draw = (child: Child) => {
	if (typeof child === "string") return child;
	const Tag = child.tag as "div";
	return child.children.length ? (
		<Tag {...child.attributes}>{child.children.map(draw)}</Tag>
	) : (
		<Tag {...child.attributes} />
	);
};

/** Draws the shared article elements as JSX. */
export function Elements({ of }: { of: Child[] }) {
	return <>{of.map(draw)}</>;
}

// Pages can share more than the header and rail: a feed keeps its tabs while
// the list below them changes. The server marks such a part with data-outlet
// (its name) and data-query (the address parameters that choose its content).

const outlet = "data-outlet";

/** The outlets directly inside a node, not those nested in another outlet. */
const outlets = (root: Element) =>
	Array.from(root.querySelectorAll<HTMLElement>(`[${outlet}]`)).filter(
		(node) => {
			const outer = node.parentElement?.closest(`[${outlet}]`);
			return !outer || outer === root || !root.contains(outer);
		},
	);

function value(url: URL, name: string) {
	const found = url.searchParams.get(name) ?? "";
	return name === "view" ? found || "feed" : found;
}

const changed = (node: HTMLElement, from: URL, to: URL) =>
	(node.dataset.query ?? "")
		.split(" ")
		.some((name) => name && value(from, name) !== value(to, name));

export type Part = { old?: HTMLElement; fresh: HTMLElement };

/** The smallest parts of the next page that differ from the current one. */
export function arriving(
	old: HTMLElement,
	fresh: HTMLElement,
	from: URL,
	to: URL,
): Part[] {
	const before = new Map(
		outlets(old).map((node) => [node.dataset.outlet, node]),
	);
	const after = outlets(fresh);
	if (!after.some((node) => before.has(node.dataset.outlet)))
		return [{ old, fresh }];
	return after.flatMap((node) => nested(before.get(node.dataset.outlet), node));

	function nested(match: HTMLElement | undefined, node: HTMLElement): Part[] {
		if (!match || changed(node, from, to)) return [{ old: match, fresh: node }];
		const inner = new Map(
			outlets(match).map((child) => [child.dataset.outlet, child]),
		);
		return outlets(node).flatMap((child) =>
			nested(inner.get(child.dataset.outlet), child),
		);
	}
}

/** Outlets that stay as they are, so their own scrolling can be kept. */
export function staying(old: HTMLElement, fresh: HTMLElement, parts: Part[]) {
	return Array.from(old.querySelectorAll<HTMLElement>(`[${outlet}]`)).flatMap(
		(node) => {
			const match = Array.from(
				fresh.querySelectorAll<HTMLElement>(`[${outlet}]`),
			).find((item) => item.dataset.outlet === node.dataset.outlet);
			return match && !parts.some((part) => part.fresh.contains(match))
				? [{ old: node, fresh: match }]
				: [];
		},
	);
}

const page = (url: URL) =>
	[
		// Guests also read the feed at the top address.
		url.pathname === "/public" ? "/" : url.pathname,
		value(url, "view"),
		value(url, "id"),
		value(url, "as"),
	].join("\u0000");

/** The parts a pending address will replace; none when it is another page. */
export function pending(from: URL, to: URL) {
	const main = document.querySelector<HTMLElement>(".tp > main");
	if (!main || page(from) !== page(to)) return [];
	return Array.from(main.querySelectorAll<HTMLElement>(`[${outlet}]`)).filter(
		(node) => changed(node, from, to),
	);
}

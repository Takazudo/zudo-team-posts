import type { Edit } from "./merge.js";

/** Where a picture goes once it has arrived. `to` differs if it replaces a selection. */
export type Place = { from: number; to: number };

/** The one part in which two texts differ. It never cuts an emoji in two. */
function difference(before: string, after: string): Edit {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before.charCodeAt(from) === after.charCodeAt(from)) from++;
	if (/[\ud800-\udbff]/.test(before.charAt(from - 1))) from--;
	let to = before.length,
		end = after.length;
	while (to > from && end > from && before.charCodeAt(to - 1) === after.charCodeAt(end - 1)) {
		to--;
		end--;
	}
	if (/[\udc00-\udfff]/.test(before.charAt(to))) {
		to++;
		end++;
	}
	return { from, to, insert: after.slice(from, end) };
}

/**
 * What is typed right at a place comes after it, and so does a text that replaces the one around it.
 * An intact selection stays the place. If it was changed, the picture goes in front of it.
 */
function shift(place: Place, edits: readonly Edit[]) {
	const { from: at, to: end } = place;
	const intact = at < end && !edits.some(({ from, to }) => from < end && to > at);
	let by = 0;
	for (const { from, to, insert } of edits) {
		if (from > at || (from === at && !(intact && to === at))) break;
		by += to > at ? from - at : insert.length - (to - from);
	}
	place.from = at + by;
	place.to = intact ? end + by : place.from;
}

/**
 * Keeps the places of the pictures that are still on their way, in the order they were chosen.
 * The editor's own ranges end as soon as somebody writes on in the same place.
 */
export function keepPlaces(read: () => string) {
	const waiting: Place[] = [];
	/** The text that the places are in. */
	let text = "";
	/** After every change of the text, with the changes if they are known. */
	function follow(edits?: readonly Edit[]) {
		if (!waiting.length) return;
		const now = read();
		if (now === text) return;
		const changes = edits ?? [difference(text, now)];
		for (const place of waiting) shift(place, changes);
		text = now;
	}
	function drop(place: Place) {
		const at = waiting.indexOf(place);
		if (at >= 0) waiting.splice(at, 1);
	}
	return {
		follow,
		drop,
		add(from: number, to = from): Place {
			follow();
			text = read();
			const place = { from, to };
			waiting.push(place);
			return place;
		},
		/** Says where the picture goes in, right before that. The ones that were chosen later come after it. */
		take(place: Place, insert: string): Place {
			follow();
			const { from, to } = place;
			const order = waiting.indexOf(place);
			for (const [i, other] of waiting.entries())
				if (i > order && other.from === from) {
					const rest = Math.max(0, other.to - to);
					other.from += insert.length;
					other.to = other.from + rest;
				} else if (other !== place) shift(other, [{ from, to, insert }]);
			drop(place);
			text = text.slice(0, from) + insert + text.slice(to);
			return { from, to };
		},
	};
}

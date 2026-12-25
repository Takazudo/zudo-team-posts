import type { Edit } from "./merge.js";

/** Where a picture goes once it has arrived. `to` differs if it replaces a selection. */
export type Place = {
	from: number;
	to: number;
	/** The word right before the place was taken back, so what is typed there now ends that word. */
	open?: boolean;
};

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

/** Line by line, because one command can indent or quote several lines. */
function changesBetween(before: string, after: string): Edit[] {
	const lines = after.split("\n");
	const old = before.split("\n");
	if (lines.length !== old.length) return [difference(before, after)];
	let start = 0;
	return old.flatMap((line, i) => {
		const { from, to, insert } = difference(line, lines[i]);
		const edit = { from: start + from, to: start + to, insert };
		start += line.length + 1;
		return line === lines[i] ? [] : [edit];
	});
}

/** Moves a place along with these changes of `text`. What is typed right at it comes after the picture. */
function shift(place: Place, edits: readonly Edit[], text: string) {
	let { from: at, to: end } = place;
	// A selection that was changed isn't replaced any more. The picture goes in front of it.
	if (edits.some(({ from, to }) => from < end && to > at)) end = at;
	const word = at === end && /\S/.test(text.charAt(at - 1));
	if (word && edits.some(({ from, to }) => from < at && to === at)) place.open = true;
	// If the words around the place were replaced, it goes in front of their line and cuts none of them.
	for (let around; (around = edits.find(({ from, to }) => from < at && to > at)); )
		at = end = text.slice(0, around.from).lastIndexOf("\n") + 1;
	let by = 0;
	for (const { from, to, insert } of edits) {
		if (from > at || (from === at && (at === end || to > at))) break;
		by += insert.length - (to - from);
	}
	place.from = at + by;
	place.to = end + by;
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
	function follow(edits?: readonly Edit[] | null) {
		if (!waiting.length) return;
		const now = read();
		if (now === text) return;
		const changes = edits ?? changesBetween(text, now);
		for (const place of waiting) shift(place, changes, text);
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
			for (const each of waiting)
				if (each.open) {
					each.from = each.to = each.from + text.slice(each.from).search(/\s|$/);
					each.open = false;
				}
			const { from, to } = place;
			const order = waiting.indexOf(place);
			for (const [i, other] of waiting.entries())
				if (i > order && other.from === from) {
					const rest = Math.max(0, other.to - to);
					other.from += insert.length;
					other.to = other.from + rest;
				} else if (other !== place) shift(other, [{ from, to, insert }], text);
			drop(place);
			text = text.slice(0, from) + insert + text.slice(to);
			return { from, to };
		},
	};
}

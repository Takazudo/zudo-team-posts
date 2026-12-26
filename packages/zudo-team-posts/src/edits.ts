import { diffLines } from "diff";
import { closings } from "./content.js";
import { articleLines, type Fields } from "./fields.js";

/** What a version changed. History shows it when nobody wrote a comment. */
export interface Edits {
	/** The first part that changed: the title, topic and summary, the text before the first heading, or a section. */
	part: "fields" | "start" | "section" | "none";
	/** The heading of that section. */
	section: string;
	/** How many other parts changed. */
	more: number;
	plus: number;
	minus: number;
}
interface Lines {
	added: boolean;
	removed: boolean;
	value: string;
}
/**
 * The lines of two texts that differ. After more changes than that, everything
 * between the lines that both begin and end with counts as rewritten.
 */
export function changedLines(before: string, after: string): { parts: Lines[]; exact: boolean } {
	const exact = diffLines(before, after, { maxEditLength: 750 });
	if (exact) return { parts: exact, exact: true };
	const old = before.split(/(?<=\n)/),
		now = after.split(/(?<=\n)/);
	const shorter = Math.min(old.length, now.length);
	let start = 0,
		end = 0;
	while (start < shorter && old[start] === now[start]) start++;
	while (end < shorter - start && old.at(-1 - end) === now.at(-1 - end)) end++;
	const part = (lines: string[], from: number, to: number, removed = false, added = false) => ({
		removed,
		added,
		value: lines.slice(from, to).join(""),
	});
	const parts = [
		part(old, 0, start),
		part(old, start, old.length - end, true),
		part(now, start, now.length - end, false, true),
		part(now, now.length - end, now.length),
	];
	return { parts: parts.filter(({ value }) => value), exact: false };
}
/** The part of the article that each line of `articleLines` belongs to. */
function places(fields: Fields | null) {
	if (!fields) return [];
	const body = fields.body.split("\n");
	const fences = closings([...body]);
	// A summary can have several lines.
	const above = articleLines({ ...fields, body: "" }).split("\n").length - 2;
	const all: string[] = Array(above).fill("fields");
	let place = "start",
		fenced = -1;
	for (const [i, line] of body.entries()) {
		if (i > fenced) {
			const heading = /^#{2,3}\s+(.+)$/.exec(line)?.[1];
			if (heading) place = "section:" + heading;
			fenced = fences.get(i) ?? fenced;
		}
		all.push(place);
	}
	return all;
}
/** Stored with the version, because History can't compare every version each time. */
export function describeEdits(before: Fields | null, after: Fields): string {
	const now = articleLines(after);
	const { parts } = changedLines(before ? articleLines(before) : "", now);
	const oldPlaces = places(before),
		newPlaces = places(after);
	const known = new Set(oldPlaces),
		kept = new Set(newPlaces);
	const renamed = new Map<string, string>();
	const taken = new Set<string>();
	/** Sections that are gone go on under new headings, one under each. */
	const pair = (old: Iterable<string>, fresh: Iterable<string>) => {
		const free = [...fresh].filter((is) => !known.has(is) && !taken.has(is));
		for (const was of old) {
			const is = !kept.has(was) && !renamed.has(was) && free.shift();
			if (!is) continue;
			renamed.set(was, is);
			taken.add(is);
		}
	};
	const changed: string[] = [];
	/** Sections of the changed lines since the last line that stayed. */
	const gone = new Set<string>(),
		added = new Set<string>();
	let plus = 0,
		minus = 0,
		oldLine = 0,
		newLine = 0;
	for (const part of parts)
		for (const line of part.value.replace(/\n$/, "").split("\n")) {
			if (part.added) plus++;
			if (part.removed) minus++;
			const [was, is] = [oldPlaces[oldLine], newPlaces[newLine]];
			if (line.trim()) {
				if (part.added || part.removed) {
					changed.push(part.added ? is : was);
					if (part.added) added.add(is);
					else gone.add(was);
				} else {
					// The text of a section says more than its place.
					pair([was], [is]);
					pair(gone, added);
					gone.clear();
					added.clear();
				}
			}
			if (!part.added) oldLine++;
			if (!part.removed) newLine++;
		}
	pair(gone, added);
	const touched = new Set(changed.map((place) => renamed.get(place) ?? place));
	const [first = "none"] = touched;
	const [part, section = ""] = first.split(/:(.*)/s);
	const edits: Edits = {
		part: part as Edits["part"],
		section: [...section].slice(0, 120).join(""),
		more: Math.max(0, touched.size - 1),
		plus: before ? plus : now.split("\n").length - 1,
		minus: before ? minus : 0,
	};
	return JSON.stringify(edits);
}
/** One line about a version without a comment. */
export function editsText(edits: Edits | null, version: number | null): string {
	if (version === 1) return "First version";
	if (!edits) return version === null ? "Unsaved changes" : "Version " + version;
	const { part, section, more } = edits;
	if (part === "none") return edits.plus + edits.minus ? "Edited blank lines" : "No changes to the text";
	const first = {
		fields: "Edited the title or summary",
		start: "Edited the text",
		section: `Edited “${section}”`,
	}[part];
	const others = `${part === "fields" ? "" : "more "}${more === 1 ? "section" : "sections"}`;
	return first + (more ? ` and ${more} ${others}` : "");
}

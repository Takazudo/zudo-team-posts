import { diffChars } from "diff";
export type Fields = {
	title: string;
	topic: string;
	summary: string;
	body: string;
};
export type Edit = { from: number; to: number; insert: string };
export function edits(base: string, next: string) {
	const parts = diffChars(base, next, { maxEditLength: 1500, timeout: 80 });
	if (!parts) return null;
	let offset = 0;
	const changes: Edit[] = [];
	for (const part of parts) {
		if (part.added || part.removed) {
			let current = changes.at(-1);
			if (!current || current.to !== offset) {
				current = { from: offset, to: offset, insert: "" };
				changes.push(current);
			}
			if (part.added) current.insert += part.value;
			else current.to = offset += part.value.length;
		} else offset += part.value.length;
	}
	return changes;
}
const plain = String.raw`[^\s\p{P}\p{S}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]+`;
const sign = String.raw`[\p{Sc}+±−-]*`;
const digits = String.raw`\p{Nd}+(?:[-.,:/–〜～．，：／]\p{Nd}+)*`;
const unit = String.raw`[年月日時分秒十百千万億兆円元半\p{Sc}%‰％]`;
const katakana = String.raw`[\p{sc=Katakana}ー]`;
/**
 * Words with what joins them, such as 10:30, example.com/a, and numbers with their units:
 * 12月25日, 3万5千円, 100€. Japanese has no spaces, so its scripts separate.
 */
const words = new RegExp(
	[
		String.raw`https?://[!-~]+`,
		sign + digits + `(?:(?:${unit}+|分の)${digits})+${unit}*${katakana}*`,
		sign + digits + `(?:${unit}+${katakana}*|${katakana}+)`,
		String.raw`\p{sc=Han}+|[\p{sc=Hiragana}ー]+|${katakana}+`,
		sign + plain + String.raw`(?:[-_.,:/@+–〜～'’&=?%#~．，：／\p{Sc}]+${plain})*`,
	].join("|"),
	"gu",
);
/** False when both changed one word. 100, changed to 105 and to 200, would become 205, which nobody wrote. */
function apart(base: string, local: string, remote: string, merged: string) {
	const counts = new Map<string, number>();
	const count = (text: string, by: number) => {
		for (const [word] of text.matchAll(words)) counts.set(word, (counts.get(word) ?? 0) + by);
	};
	count(base, 1);
	count(merged, 1);
	count(local, -1);
	count(remote, -1);
	return [...counts.values()].every((left) => !left);
}
const splice = (text: string, changes: Edit[]) =>
	changes.reduceRight((t, { from, to, insert }) => t.slice(0, from) + insert + t.slice(to), text);
const without = (changes: Edit[], others: Edit[]) =>
	changes.filter(
		(a) => !others.some((b) => a.from === b.from && a.to === b.to && a.insert === b.insert),
	);
// Both diffs use the original LF document. Map only strictly separated splices.
export function mergeBody(base: string, local: string, remote: string) {
	if (local === remote || base === remote) return local;
	if (base === local) return remote;
	const mine = edits(base, local),
		theirs = edits(base, remote);
	if (!mine || !theirs) return null;
	// What both changed in the same way counts once.
	const others = without(theirs, mine);
	let result = local;
	for (const change of [...others].reverse()) {
		let delta = 0;
		for (const m of mine) {
			if (m.to < change.from) delta += m.insert.length - (m.to - m.from);
			else if (m.from <= change.to) return null;
		}
		result =
			result.slice(0, change.from + delta) +
			change.insert +
			result.slice(change.to + delta);
	}
	const shared = splice(base, without(theirs, others));
	const fits =
		apart(shared, local, remote, result) &&
		// Whole words of it: 100, changed to 205 and to 200, has only a digit in common.
		(shared === base ||
			(apart(base, shared, splice(base, without(mine, theirs)), local) &&
				apart(base, shared, splice(base, others), remote)));
	return fits ? result : null;
}
export function reconcile(base: Fields, local: Fields, remote: Fields) {
	const merged = { ...local },
		conflicts: (keyof Fields)[] = [];
	for (const key of Object.keys(merged) as (keyof Fields)[]) {
		if (local[key] === remote[key] || remote[key] === base[key]) continue;
		if (local[key] === base[key]) merged[key] = remote[key];
		else {
			const value =
				key === "body" ? mergeBody(base.body, local.body, remote.body) : null;
			if (value === null) conflicts.push(key);
			else merged[key] = value;
		}
	}
	return { merged, conflicts };
}

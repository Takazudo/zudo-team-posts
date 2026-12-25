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
// Both diffs use the original LF document. Map only strictly separated splices.
export function mergeBody(base: string, local: string, remote: string) {
	if (local === remote || base === remote) return local;
	if (base === local) return remote;
	const mine = edits(base, local),
		theirs = edits(base, remote);
	if (!mine || !theirs) return null;
	let result = local;
	for (const change of theirs.reverse()) {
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
	return result;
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

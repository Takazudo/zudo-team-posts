/** The text of an article, as drafts, versions and commits hold it. */
export interface Fields {
	title: string;
	summary: string;
	topic: string;
	body: string;
}
export const fieldNames = ["title", "summary", "topic", "body"] as const;
export function sameFields(a: Fields | null, b: Fields | null) {
	return !!a && !!b && fieldNames.every((k) => a[k] === b[k]);
}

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
/** All fields as lines, for comparing two versions. */
export const articleLines = (f: Fields) =>
	[f.title, f.topic, f.summary, "", f.body].join("\n") + "\n";
/** The line that shows an image, without the characters in its label that would break it. */
export const imageNotation = (label: string, id: string) =>
	"![" +
	(label.replace(/[\[\]<>{}\\`]/g, "").trim() || "Image") +
	"](asset:" +
	id +
	")";

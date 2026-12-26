import { componentNames } from "./notation.js";

const tags = new RegExp(`</?(?:${componentNames.join("|")})(?:\\s[^>]*)?>`, "g");
/** Where blocks of code begin and end. One can begin on the line of a list mark. */
export const fences = /^[ \t]*(?:(?:(?:[-*+]|\d+[.)])[ \t]+)*```+(?=[^`\n]*$)|~~~+)/gm;
/** The words of a piece of Markdown on one line, without its notation. Code stays as written. */
export function plainText(text: string) {
	const code: string[] = [];
	const keep = (_all: string, _marks: string, words: string) =>
		"\ue000" + (code.push(words) - 1) + "\ue000";
	return text
		.replace(
			/^[ \t]*(?:(?:(?:[-*+]|\d+[.)])[ \t]+)+(?=`))?(```+|~~~+)[^`\n]*\n([\s\S]*?)(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm,
			keep,
		)
		.replace(/(`+)(.+?)\1/g, keep)
		.replace(/^(?:[ \t]*(?:```|~~~|:::).*|[ \t:|-]+)$/gm, "")
		.replace(tags, " ")
		.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/`+/g, "")
		.replace(/[\s|]+/g, " ")
		.replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
		.replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
		.replace(/\ue000(\d+)\ue000/g, (_all, index) => code[index] ?? "")
		.replace(/\s+/g, " ")
		.trim();
}
/** The start of a text. */
export const brief = (text: string, size = 98) =>
	text.length > size
		? // A cut can fall inside a surrogate pair.
			text.slice(0, size - 1).replace(/[\ud800-\udbff]$/, "").trimEnd() + "…"
		: text;

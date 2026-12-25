// How a search matches, shared by the feeds of members, agents and guests.
export const searchPageSize = 24;
const mostWords = 10;

/** Only A–Z change case, as in SQLite's lower(), so positions stay the same. */
export const fold = (text: string) =>
	text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * The words of a query. Spaces of any width separate them; ten count. Each word
 * comes with its usual form, if a Japanese keyboard typed "ｆｏｌｄ" or "ﾎﾟｽﾄ".
 */
export const searchWords = (query: string) =>
	[...new Set(fold(query).split(/\s+/).filter(Boolean))]
		.slice(0, mostWords)
		.map((word) => [...new Set([word, fold(word.normalize("NFKC"))])]);

/** One condition for each word, bound to its forms. */
export const searchTerm = (forms: string[]) =>
	"(" +
	forms
		.map(
			() =>
				"instr(lower(v.title||char(10)||v.summary||char(10)||v.topic||char(10)||u.name||char(10)||coalesce(p.agent,'')||char(10)||v.body),lower(?))>0",
		)
		.join(" OR ") +
	")";

/** How many matches each topic has, the most frequent first. */
export type Topics = { topic: string; n: number }[];

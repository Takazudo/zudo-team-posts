// How a search matches, shared by the feeds of members, agents and guests.
export const searchPageSize = 24;
const mostWords = 10;

/** Only A–Z change case, as in SQLite's lower(), so positions stay the same. */
export const fold = (text: string) =>
	text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** The words of a query. Spaces of any width separate them; ten count. */
export const searchWords = (query: string) =>
	[...new Set(fold(query).split(/\s+/).filter(Boolean))].slice(0, mostWords);

/** One condition for each word, bound to that word. */
export const searchTerm =
	"instr(lower(v.title||char(10)||v.summary||char(10)||v.topic||char(10)||u.name||char(10)||coalesce(p.agent,'')||char(10)||v.body),lower(?))>0";

/** How many matches each topic has, the most frequent first. */
export type Topics = { topic: string; n: number }[];

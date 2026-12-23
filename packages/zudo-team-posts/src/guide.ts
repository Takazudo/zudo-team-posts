// Text for AI clients and the public notation page, derived from the registry.
import { languageNames } from "./highlight.js";
import {
	componentNames,
	directiveNames,
	limits,
	type Notation,
	notation,
} from "./notation.js";

const notices = notation
	.filter((n) => n.kind === "admonition")
	.map((n) => n.directive)
	.join(", ");
const number = (value: number) => value.toLocaleString("en-US");
const block = (source: string) => "````markdown\n" + source + "\n````";

/** The body parameter of every writing tool, for a client that skips the guide. */
export const bodyNotation = `Article text in Markdown, up to ${number(limits.body)} characters. Do not repeat the title; start at ## headings. Supports bold, italic, links to https:// addresses, nested and task lists, tables, quotes and fenced code with a language (\`\`\`ts title="file.ts"). A newline is a line break. Notices: :::note[Title], the text, then ::: on its own line (${notices}); :::details[Title] folds content. Components: <Tabs><TabItem label="…">…</TabItem></Tabs> and <CodeGroup>, each tag on its own line. No HTML, no other components, no images. Call authoring_guide for examples.`;

/** ChatGPT reads the first 512 characters on their own. */
export const instructions = `Team Posts is a team blog. An article body is Markdown plus notices (:::note, :::tip, :::info, :::warning, :::danger, :::caution), :::details, and the components ${componentNames
	.filter((name) => ["Tabs", "TabItem", "CodeGroup"].includes(name))
	.join(
		", ",
	)}. HTML is rejected. Call authoring_guide once before the first write and use this notation where it helps readers. Use create_draft unless the member asked to publish. If a write is rejected, fix the line named in the message and retry with a new key.

Search and fetch read published articles only. Every write needs a key you choose: repeat the same key only to repeat the same request. To change an article, pass its id and the last version you received as expected.`;

function entry(item: Notation) {
	const spelling = [
		item.directive ? `\`:::${item.directive}\`` : "",
		`\`<${item.name}>\``,
	]
		.filter(Boolean)
		.join(" or ");
	const attributes = item.attributes.map(
		(a) =>
			`- \`${a.type === "flag" ? a.name : a.name + '="…"'}\`${a.required ? " (required)" : ""}: ${a.description}`,
	);
	return [
		`### ${item.name}`,
		`${item.description} Write ${spelling}.`,
		...(attributes.length ? [attributes.join("\n")] : []),
		block(item.example),
	].join("\n\n");
}

export const authoringGuide =
	[
		"# Writing articles for Team Posts",
		"The title, topic and summary are separate fields. The body is Markdown and starts below the title, so its first heading is `##`. The same notation works in articles and comments.",
		"## Markdown",
		block(
			[
				"## Section",
				"",
				"**Bold**, *italic*, ~~struck~~, `code` and [a link](https://example.com).",
				"A new line is a line break.",
				"",
				"- List",
				"  - Nested item",
				"- [x] Done",
				"- [ ] Open",
				"",
				"1. First",
				"2. Second",
				"",
				"> Quote",
				"",
				"| Name | Count |",
				"| :--- | ---: |",
				"| Paper | 3 |",
				"",
				'```ts title="src/fold.ts"',
				"export const fold = 24;",
				"```",
			].join("\n"),
		),
		"Links go to `https://` addresses or to a heading of the same article with `#heading`.",
		`Give every code fence a language. These have colours: ${languageNames.join(", ")}. Other names and code over ${number(limits.highlight)} characters are shown plain. \`title="…"\` after the language adds a caption.`,
		"## Notices and components",
		`Notices start with \`:::name[Optional title]\` and end with \`:::\`, both alone on their line. The names are ${directiveNames.join(", ")}. When a notice holds another \`:::\` block, close the inner one first. The tag spelling is \`<Name title="…">\` and \`</Name>\`, each alone on its line. Attribute values are quoted text. Expressions in \`{ }\` are not supported. Content is Markdown again, so code, lists and other notices work inside.`,
		...notation.map(entry),
		"## What is rejected",
		[
			"A rejected write saves nothing. The message names the line and the fix. Correct it and send it again with a new key.",
			"",
			"| Instead of | Write |",
			"| --- | --- |",
			"| HTML such as `<div>`, `<br>` or `<img>` | Markdown, or a code block to show it as text |",
			`| Other components | ${componentNames.map((n) => "`" + n + "`").join(", ")} |`,
			'| `<Note title={x}>`, imports or exports | `<Note title="text">` |',
			"| `http://`, relative or `javascript:` links | An `https://` link |",
			"| Images from other sites | A link to the page. Members add images in the editor; AI clients cannot attach images or files |",
			"| A notice, component or code block without its closing line | The closing line, alone on its line |",
			"| `Tabs` inside `Tabs` or `CodeGroup` | `Details` or headings inside a tab |",
			"| Mermaid, math and footnotes | A code block, a list or a table |",
		].join("\n"),
		"## Limits",
		[
			`- Body: ${number(limits.body)} characters. Comments: 3,000.`,
			`- A title or label of a block: ${number(limits.text)} characters.`,
			`- Blocks inside blocks: ${limits.depth} levels.`,
			`- Headings: ${number(limits.headings)}.`,
		].join("\n"),
	].join("\n\n") + "\n";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { Elements } from "../packages/zudo-team-posts/dist/blocks.js";
import { commentView } from "../packages/zudo-team-posts/dist/commentmarkup.js";
import {
	parseArticle,
	readArticle,
} from "../packages/zudo-team-posts/dist/content.js";
import { imageNotation } from "../packages/zudo-team-posts/dist/fields.js";
import {
	authoringGuide,
	bodyNotation,
	instructions,
	literal,
	rejected,
} from "../packages/zudo-team-posts/dist/guide.js";
import {
	highlight,
	languageNames,
} from "../packages/zudo-team-posts/dist/highlight.js";
import { limits, notation } from "../packages/zudo-team-posts/dist/notation.js";
import { articleView } from "../packages/zudo-team-posts/dist/view.js";

const html = (body, options) =>
	renderToString(Elements({ of: articleView(body, options).content }));
const problem = (body) => {
	try {
		parseArticle(body);
	} catch (error) {
		assert.equal(error.code, "invalid", body);
		return error.message;
	}
	assert.fail("Accepted: " + body);
};
const has = (body, ...parts) => {
	const markup = html(body);
	for (const part of parts)
		assert.ok(markup.includes(part), `${part}\nis missing from\n${markup}`);
};

test("inline Markdown works beside Japanese punctuation", () => {
	has(
		"**日本語。**です、*「斜体」*と~~取り消し~~と`a<b`",
		"<strong>日本語。</strong>です",
		"<em>「斜体」</em>と",
		"<del>取り消し</del>",
		'<code translate="no">a&lt;b</code>',
	);
	has("one\ntwo", "<p>one<br>two</p>");
	has(
		"See https://example.com/docsを参照 and [docs](https://example.com/a?b=1&c=2).",
		'href="https://example.com/docs"',
		'href="https://example.com/a?b=1&amp;c=2"',
		'rel="noreferrer"',
	);
	has("[down](#見出し)", `href="#${encodeURIComponent("見出し")}"`);
	// An address ends before the marks around it, and what comes after it is Markdown again.
	const link = (path) =>
		`<a href="https://example.com/${path}" rel="noreferrer">https://example.com/${path}</a>`;
	for (const [body, words] of [
		["**https://example.com/a**です", `<strong>${link("a")}</strong>です`],
		["*詳細は https://example.com/?q=a*を", `<em>詳細は ${link("?q=a")}</em>を`],
		["~~https://example.com/a~~", `<del>${link("a")}</del>`],
		["**~~https://example.com/a/~~**の", `<strong><del>${link("a/")}</del></strong>の`],
		["1.https://example.com/aを**必ず**見る", `1.${link("a")}を<strong>必ず</strong>見る`],
		["https://example.com/aとhttps://example.com/bの\\*", `${link("a")}と${link("b")}の*`],
		["https://example.com/a**b", link("a**b")],
	])
		assert.equal(html(body), `<p>${words}</p>`);
});

test("lists, tasks, quotes, tables and rules nest", () => {
	has(
		"- a\n  - b\n    1. c\n- [x] done\n- [ ] open",
		"<ul><li>",
		"<ol><li>",
		'aria-label="Done"',
		'aria-label="Not done"',
	);
	has("3. x\n4. y", '<ol start="3">');
	has("> a\n>\n> - b", "<blockquote><p>a</p><ul>");
	has("a\n\n---\n\nb", "<hr>");
	has(
		"|左|Mid|R|\n|:--|:-:|--:|\n|**a**|`b\\|c`|x|",
		'<th class="align-left">左</th>',
		'<td class="align-center"><code translate="no">b|c</code></td>',
		'<td class="align-right">x</td>',
		'role="group"',
	);
});

test("a standalone plain table preserves cell boundaries and repeated separator text", () => {
	const body = "| Item 1 | 数量 |\n|--|---|\n| 東京 | 12 |\n|-|-|\n|A-2|3";
	const text = (value) => [{ kind: "text", text: value }];
	assert.deepEqual(parseArticle(body), {
		blocks: [{
			kind: "table",
			align: [null, null],
			head: [text("Item 1"), text("数量")],
			rows: [
				[text("東京"), text("12")],
				[text("-"), text("-")],
				[text("A-2"), text("3")],
			],
		}],
		assets: [],
		outline: [],
	});
	has(body, "<th>数量</th>", "<td>東京</td>", "<td>-</td>", "<td>A-2</td>");
});

test("uneven and escaped rows keep Markdown and stored table behavior", () => {
	const body = "|a|b|\n|-|\n|x|\n|one\\|two|**三**|extra|\nAfter";
	has(body, "<td>x</td><td></td>", "<td>one|two</td>", "<strong>三</strong>", "<p>After</p>");
	assert.doesNotMatch(html(body), /extra/);
});

test("plain table cells keep their text beside formatted cells and references", () => {
	const body =
		"| 左 | Qty 2 | R |\n|:--|:-:|--:|\n|東京 12| - | |\n|**太字**|a &amp; b|[資料][doc]|\n\n[doc]: asset:guide";
	const { blocks, assets } = parseArticle(body);
	const [table] = blocks;
	assert.deepEqual(table.align, ["left", "center", "right"]);
	assert.deepEqual(table.head[1], [{ kind: "text", text: "Qty 2" }]);
	assert.deepEqual(table.rows[0], [
		[{ kind: "text", text: "東京 12" }],
		[{ kind: "text", text: "-" }],
		[],
	]);
	assert.deepEqual(assets, ["guide"]);
	has(
		body,
		'<td class="align-left">東京 12</td>',
		"<strong>太字</strong>",
		'<td class="align-center">a &amp; b</td>',
	);
});

test("every registry example parses and uses its own component", () => {
	for (const item of notation) {
		const { blocks } = parseArticle(item.example);
		assert.equal(blocks.length, 1, item.name);
		const kind = {
			admonition: "admonition",
			details: "details",
		}[item.kind];
		assert.equal(blocks[0].kind, kind ?? "tabs");
		if (item.variant) assert.equal(blocks[0].variant, item.variant);
		if (item.directive)
			assert.equal(
				parseArticle(
					item.kind === "codes"
						? ":::code-group\n```js\nx\n```\n:::"
						: `:::${item.directive}\nx\n:::`,
				).blocks[0].kind,
				blocks[0].kind,
			);
	}
});

test("components take Markdown children, any attribute order and nesting", () => {
	has(
		":::warning[注意 & more]\nText\n\n- [a](https://example.com)\n\n:::tip\ninner\n:::\n\n```js\n:::\n```\n:::",
		'data-admonition="warning"><p class="admonition-title">注意 &amp; more</p>',
		'<li><span><a href="https://example.com"',
		'data-admonition="tip"',
	);
	has(
		"<Details title='A &amp; B'>\n\n<Note title=\"In\">\nx\n</Note>\n\n</Details>",
		"<summary>A &amp; B</summary>",
		'<p class="admonition-title">In</p><p>x</p>',
	);
	const [tabs] = parseArticle(
		'<Tabs groupId="os">\n<TabItem default value="b" label="B">\n## H\n</TabItem>\n<TabItem label="A">\nx\n</TabItem>\n</Tabs>',
	).blocks;
	assert.equal(tabs.groupId, "os");
	assert.deepEqual(
		tabs.items.map((t) => [t.label, t.value, t.selected]),
		[
			["B", "b", true],
			["A", "A", false],
		],
	);
	assert.equal(tabs.items[0].children[0].kind, "heading");
	const [codes] = parseArticle(
		'<CodeGroup>\n```bash title="npm"\na\n```\n```ts\nb\n```\n</CodeGroup>',
	).blocks;
	assert.deepEqual(
		codes.items.map((t) => t.label),
		["npm", "ts"],
	);
});

test("code can start on the line of a list mark", () => {
	const kinds = (body) => parseArticle(body).blocks.map(({ kind }) => kind);
	const steps = "1. ```sh\n   ls\n   ```\n2. ```sh\n   cd ..\n   ```\n";
	assert.deepEqual(kinds(steps + "\n## After\n\n```js\nx\n```\n\nEnd"), [
		"list",
		"heading",
		"code",
		"paragraph",
	]);
	const [list] = parseArticle(steps).blocks;
	assert.deepEqual(
		list.items.map(({ children }) => children.map(({ kind, text }) => [kind, text])),
		[[["code", "ls"]], [["code", "cd .."]]],
	);
	assert.deepEqual(kinds("- - ```\n    ls\n    ```\n\n| a |\n| --- |\n| b |\nEnd"), ["list", "table", "paragraph"]);
	assert.deepEqual(kinds("- ~~~gone~~~ one\n- two\n\nText\n\n~~~\nx\n~~~"), ["list", "paragraph", "code"]);
	// The same when the lines below start further left, as after pasting it there.
	assert.deepEqual(parseArticle(steps.replace(/^ +/gm, "")).blocks, [list]);
	const code = (body) => parseArticle(body).blocks[0].items[0].children[0].text;
	assert.equal(code("10. ```\n   if x:\n     go()\n   ```"), "if x:\n  go()");
	assert.equal(code("1. ```\n   if x:\n\n     go()\n```"), "if x:\n\n  go()");
	assert.equal(code("-\t```\n\tif x:\n\t\tgo()\n\t```"), "if x:\n\tgo()");
	assert.equal(code("1. ```\nall:\n\techo\n```"), "all:\n\techo");
	assert.equal(code("-\t```\nif x:\n\tgo()\n```"), "if x:\n\tgo()");
	assert.equal(code("10. ```\n  all:\n  \techo\n\tls\n```"), "  all:\n  \techo\n\tls");
	for (const box of [[":::note", ":::"], ['<Details title="Steps">', "</Details>"]]) {
		const [first, ...others] = parseArticle(`${box[0]}\n${steps}${box[1]}\n\nEnd`).blocks;
		assert.deepEqual(
			[first.children.map(({ kind }) => kind), others.map(({ kind }) => kind)],
			[["list"], ["paragraph"]],
		);
	}
});

test("a block ends at its own last line", () => {
	const names = (body) =>
		parseArticle(body).blocks.map(({ kind, children }) => [kind, children?.[0].kind]);
	assert.deepEqual(
		names('<Details title="Menu">\n<Details title="Settings > Privacy">\nOne\n</Details>\n</Details>\n\nEnd'),
		[["details", "details"], ["paragraph", "text"]],
	);
	// A "~~~" that doesn't begin a line is a decoration, also when code follows further down.
	assert.deepEqual(names(":::note\n- ~~~\n:::\n\nEnd\n\n~~~\nx\n~~~"), [
		["admonition", "list"],
		["paragraph", "text"],
		["code", undefined],
	]);
});

test("code loses the indentation of its block and keeps its own", () => {
	const inside = (body) => {
		const { blocks } = parseArticle(body + "\n\nEnd");
		assert.equal(blocks.at(-1).text, "End", body);
		return (blocks[0].items?.[0].children.at(-1) ?? blocks[0]).text;
	};
	for (const list of ["", "* a\n\n"]) {
		const code = (...lines) => inside(list + lines.join("\n"));
		for (const end of ["", "  ", "   ", "     "])
			assert.equal(code("    ```py", "    if x:", "      go()", end + "```"), "if x:\n  go()");
		// One line further left moves the others with it.
		assert.equal(code("    ~~~", "  x", "    y", "    ~~~"), "x\n  y");
		assert.equal(code("    ```", "\tall:", "\t\techo", "    ```"), "all:\n\techo");
		assert.equal(code("\t```", "    all:", "      echo", "\t```"), "all:\n  echo");
		assert.equal(code("  ```", "x", "\t```"), "x");
		// A tab that reaches past the block stays, and lines keep their places to each other.
		assert.equal(code("  ```", "\tall:", "\t\techo", "  ```"), "\tall:\n\t\techo");
		assert.equal(code("  ```", "\tx", "    y", "  ```"), "\tx\n    y");
		assert.equal(code("  ```", "x", "\u3000", "\u3000y", "  ```"), "x\n\u3000\n\u3000y");
	}
	const nested = ["- one", "", "    ```js", "    x", "    ```"];
	assert.equal(inside(["- a", "", "```md", ...nested, "```"].join("\n  ")), nested.join("\n"));
});

test("a lone ~~~ in a notice or component is a line of text", () => {
	for (const [first, last] of [[":::note", ":::"], ["<Note>", "</Note>"]]) {
		has(`${first}\n~~~\nHello\n${last}\n\nEnd`, "<p>~~~<br>Hello</p></div><p>End</p>");
		has(`${first}\n~~~ x ~~~\nHello\n${last}`, "<p>~~~ x ~~~<br>Hello</p>");
		has(`${first}\n~~~\n${last}\n~~~\nHello\n${last}`, "</code></pre></figure><p>Hello</p></div>");
	}
});

test("rejections name the line and the fix", () => {
	for (const [body, ...parts] of [
		["ok\n\n<Foo>\nx\n</Foo>", /^Line 3\b/, /Foo/, /Note/],
		["<Note>\n\n<Tip>\nx", /^Line/, /<\/Note>/],
		[":::note\nx", /^Line 1\b/, /:::/],
		[":::foo\nx\n:::", /^Line 1\b/, /foo/, /note/],
		["a\n<Note title={x}>\nx\n</Note>", /^Line 2\b/, /quote|text/i],
		['<Note class="a">\nx\n</Note>', /^Line 1\b/, /class/, /title/],
		["<div>x</div>", /^Line 1\b/, /HTML/],
		["a\n[x](http://a.example)", /^Line 2\b/, /https/],
		["[x](javascript:alert(1))", /^Line 1\b/, /https/],
		["![x](https://a.example/b.png)", /^Line 1\b/, /asset/],
		["```js\nx", /^Line 1\b/, /```/],
		["<Note>\nok\n```js\nx\n</Note>", /^Line 3\b/, /code block is not closed/],
		[":::note\n~~~\nx", /^Line 1\b/, /:::note is not closed/],
		["::::tip\nx\n:::", /^Line 1\b/, /::::tip is not closed. Add :::: on/],
		["- a\n  <Note>\n  x\n\nb", /^Line 2\b/, /list item, which ends at line 5/, /<\/Note> before/],
		["- a\n\n  :::note\n  x\n\ny\n  :::", /^Line 3\b/, /ends at line 6/, /Indent/],
		["- <Note>\n  ```\n  x\n\n  </Note>\n- b", /^Line 2\b/, /code block is not closed/],
		["<Tabs>\nx\n</Tabs>", /^Line/, /TabItem/],
		["<Tabs>\n<TabItem>\nx\n</TabItem>\n</Tabs>", /^Line 2\b/, /label/],
		['<TabItem label="x">\nx\n</TabItem>', /^Line 1\b/, /Tabs/],
	]) {
		const message = problem(body);
		for (const part of parts) assert.match(message, part, body);
		assert.ok(message.length < 400, message);
	}
});

test("author text never becomes markup, a handler or an unsafe address", () => {
	const allowedTags = new Set(
		"a blockquote br code del details div em figcaption figure h1 h2 h3 h4 h5 h6 hr img input li ol p pre section span strong summary table tbody td th thead tr ul".split(
			" ",
		),
	);
	const hostile = [
		"<script>alert(1)</script>",
		"<img src=x onerror=alert(1)>",
		"<svg/onload=alert(1)>",
		"[a](javascript:alert(1))",
		"[a](JaVaScRiPt&colon;alert(1))",
		"[a](&#106;avascript:alert(1))",
		"[a](java\tscript:alert(1))",
		"[a](data:text/html,x)",
		"[a](vbscript:x)",
		"[a](//evil.example)",
		"[a](/?view=team)",
		'[a](https://x.example/" onmouseover="alert(1))',
		"![a](javascript:alert(1))",
		"![a](asset:../../x)",
		'![" onerror="alert(1)](asset:id)',
		"[x]: javascript:alert(1)\n\n[x]",
		"<javascript:alert(1)>",
		'<Note title="&quot;><script>">\nx\n</Note>',
		'<Note title="x" onclick="alert(1)">\nx\n</Note>',
		"<Note {...props}>\nx\n</Note>",
		":::note[<img src=x onerror=1>]\nx\n:::",
		'```"><script>\nx\n```',
		'```js title="<script>"\n</code></pre><script>alert(1)</script>\n```',
		"|<script>|\n|---|\n|<img onerror=1>|",
		"# <a href=x onclick=1>",
		"`<script>`",
		"{alert(1)}",
		"[__proto__]: https://a.example\n\n[__proto__] [constructor]",
		":::constructor\nx\n:::",
		"<constructor>\nx\n</constructor>",
	];
	for (const body of hostile)
		for (const markup of [
			html(body),
			renderToString(Elements({ of: commentView(body) })),
		]) {
			for (const [, name, rest] of markup.matchAll(/<([a-z0-9]+)([^>]*)>/gi)) {
				assert.ok(allowedTags.has(name), `${body}\n${markup}`);
				const names = [...rest.matchAll(/\s([\w-]+)(?=="[^"]*"|[\s/]|$)/g)].map(
					(m) => m[1],
				);
				assert.ok(
					!names.some((n) => /^on|^style$/i.test(n)),
					`${body}\n${markup}`,
				);
			}
			for (const [, href] of markup.matchAll(/(?:href|src)="([^"]*)"/g))
				assert.match(
					href,
					/^(https:\/\/|#|\/\?view=media&amp;id=[\w-]+$)/,
					body,
				);
		}
});

test("assets are found wherever they are nested", () => {
	const { assets } = parseArticle(
		'![a](asset:one)\n\n> - ![b](asset:two)\n\n:::note\n[f](asset:three) text\n:::\n\n|h|\n|-|\n|![c](asset:four)|\n\n<Tabs>\n<TabItem label="x">\n![d](asset:five) ![a](asset:one)\n</TabItem>\n</Tabs>',
	);
	assert.deepEqual([...assets].sort(), ["five", "four", "one", "three", "two"]);
	assert.deepEqual(
		parseArticle("```\n![a](asset:no)\n```\n`![a](asset:no)`").assets,
		[],
	);
});

test("an image keeps working whatever its label is", () => {
	for (const [label, text] of [
		["Q3 [draft", "Q3 draft"],
		["a]b", "ab"],
		["ends\\", "ends"],
		["<Note>", "Note"],
		["[]", "Image"],
		["a `b", "a b"],
	]) {
		const { blocks } = parseArticle("Before\n" + imageNotation(label, "a1") + "\nAfter `it`");
		assert.deepEqual(blocks[1], { kind: "image", target: "a1", text }, label);
	}
});

test("bodies written for the earlier line parser still read the same", () => {
	for (const body of [
		"a\nb\n## Next\ntext",
		"|a|b|\n|---|---|\n|c|d|\nAfter the table",
		"- one\n- two\nafter",
		"text\n---\nmore",
		"    indented text\n    second",
		"## 見出し\n本文\n### `code` in a heading\n1. x\n2. y",
		'<Details title="Read">本文</Details>',
		'<Note title="表示">\n本文\n</Note>',
		"~~~\ncode\n~~~",
		"$ export X=1 && import y",
		"use {braces} and import module",
	])
		assert.doesNotThrow(() => parseArticle(body), body);
	assert.equal(parseArticle("text\n---\nmore").blocks[0].kind, "paragraph");
	assert.equal(parseArticle("    indented text").blocks[0].kind, "paragraph");
	assert.equal(
		parseArticle("|a|\n|---|\n|c|\nAfter").blocks.at(-1).text,
		"After",
	);
	const { blocks, outline } = readArticle("<Broken>\ntext");
	assert.equal(blocks, null);
	assert.deepEqual(outline, []);
	assert.equal(
		html("<Broken>\n<b>text</b>"),
		'<p class="plain-body">&lt;Broken&gt;\n&lt;b&gt;text&lt;/b&gt;</p>',
	);
});

test("stored lists, boxes, sources, tables and anchors keep working", () => {
	has(
		"- a\n  ```js\nconst x = 1\n  y\n  ```\n- b",
		'= <span class="syntax-number">1</span>\n  y</code>',
		"<li><span>b</span></li>",
	);
	has(
		"1. Install:\n\n    ```bash\nnpm i\n    ```\nafter",
		'<code translate="no">npm i</code>',
		"<p>after</p>",
	);
	has("- a\n  <Note>\nhi\n  </Note>\n- b", "<p>hi</p></div></li><li>");
	has('- a\n  <Note title="A > B">\nhi\n  </Note>\n- b', "<p>hi</p></div></li><li>");
	has("[1]: https://example.com/a", '<p>[1]: <a href="https://example.com/a"');
	assert.doesNotMatch(html("[1]\n\n[1]: https://example.com/a"), /\[1\]/);
	// One with an address that isn't allowed stays text. Those below it still count.
	assert.equal(
		html(
			"[A][1] and [B][2]\n\n[1]: http://example.com/a\n[2]: https://example.com/b 'B'\n[3]: LICENSE",
		),
		'<p>[A][1] and <a href="https://example.com/b" rel="noreferrer">B</a></p><p>[1]: http://example.com/a</p><p>[3]: LICENSE</p>',
	);
	has(
		"[Mina]: はい\n[Sora]: https://example.com/a\n\n[Sora] and [Mina]",
		'<p>[Mina]: はい<br>[Sora]: <a href="https://example.com/a"',
		"<p>[Sora] and [Mina]</p>",
	);
	has("| a | b |\n| --- | --- | --- |\n| 1 | 2 |", "<td>1</td><td>2</td>");
	has("~~~ x ~~~\n  ## H", "<p>~~~ x ~~~</p>", ">H</h2>");
	const ids = (body) => parseArticle(body).outline.map((h) => h.id);
	assert.deepEqual(ids("<Note>\n## Setup\n</Note>\n## Setup"), ["setup"]);
	assert.deepEqual(ids("## A __x__ https://example.com/%E3%81%82"), [
		"a-__x__-https-example-com-e3-81-82",
	]);
	has(
		"https://example.com/JR%E6%9D%B1.htmlを見る",
		'href="https://example.com/JR%E6%9D%B1.html"',
		">https://example.com/JR東.html</a>を見る",
	);
	for (const address of [
		"https://example.com/",
		"https://example.com/wiki/Fold_(paper)",
		"Https://example.com/docs/?q=a=",
	])
		has(address + "を見る", `href="${address}"`, `>${address}</a>を見る`);
	has("https://example.com/wiki/Fold_(paper)の例", "(paper)</a>の例");
	// After a slash other words can belong to the address.
	has("https://example.com/のりもの", ">https://example.com/のりもの</a>");
	has("<Https://example.com/a>", '<a href="Https://example.com/a"');
});

test("the guide, the tool text and the parser agree", () => {
	const examples = [
		...authoringGuide.matchAll(/^````markdown\n([\s\S]*?)\n````$/gm),
	].map((m) => m[1]);
	assert.equal(examples.length, notation.length + 1);
	for (const example of examples) parseArticle(example);
	for (const { name, directive, attributes, example } of notation) {
		assert.ok(examples.includes(example), name);
		const section = authoringGuide.split(`### ${name}\n`)[1].split("\n### ")[0];
		for (const attribute of attributes)
			assert.ok(section.includes(attribute.description), name);
		for (const text of [bodyNotation, instructions.slice(0, 512)])
			assert.ok(
				text.includes(directive ?? name) || text.includes(name),
				`${name} is missing from ${text}`,
			);
	}
	for (const { of, source } of rejected)
		assert.throws(() => parseArticle(source), /^\w*Error: Line \d+: /, of);
	for (const { source } of literal) parseArticle(source);
	assert.match(
		problem(rejected.at(-1).source),
		/CodeGroup cannot be placed inside Tabs/,
	);
	const names = / The names are ([^.]+)\./.exec(authoringGuide)[1].split(", ");
	assert.equal(names.length, 7);
	for (const name of names) parseArticle(`:::${name}[Title]\nx\n:::`);
	assert.equal(
		parseArticle("## Setup\n### Install steps").outline[1].id,
		"setup-install-steps",
	);
	for (const name of languageNames) assert.ok(authoringGuide.includes(name));
	parseArticle(authoringGuide.replace(/^# .*/, ""));
	assert.ok(instructions.slice(0, 512).includes("authoring_guide"));
});

test("deep nesting and long headings stay small", () => {
	for (const body of [
		"*a ".repeat(18000) + "a" + "b*".repeat(18000),
		"![".repeat(8000) + "a" + "](asset:x)".repeat(8000),
		"# " + "x".repeat(50000) + "\n" + "## a\n".repeat(1900),
		" <Note>\n".repeat(6000) + " </Note>\n".repeat(5000),
		" ".repeat(20000) + "```\n" + "a\n".repeat(30000) + "```",
	]) {
		const start = performance.now();
		assert.ok(html(body).length < 1_000_000);
		assert.ok(performance.now() - start < 2000);
	}
	const comment = "*".repeat(1499) + "a" + "*".repeat(1499);
	renderToString(Elements({ of: commentView(comment) }));
	assert.match(problem("## a\n".repeat(limits.headings + 1)), /headings/);
});

test("code keeps its text, and highlighting only adds roles", () => {
	const samples = {
		ts: "const a: Page = fold(1); // x",
		json: '{"a": [1, true]}',
		bash: 'echo "$HOME" # x',
		css: ".a { color: red; }",
		html: '<a href="x">y</a>',
		python: "def f(x):\n    return 1",
		sql: "SELECT 1 FROM t",
		diff: "- a\n+ b",
	};
	const known = new Set(languageNames);
	for (const [language, code] of Object.entries(samples)) {
		assert.ok(known.has(language), language);
		const tokens = highlight(code, language);
		assert.equal(tokens.map((t) => t.text).join(""), code);
		assert.ok(
			tokens.some((t) => t.role),
			language,
		);
		for (const { role } of tokens)
			assert.match(
				role || "name",
				/^(comment|string|number|keyword|callable|type|name|inserted|deleted)$/,
			);
	}
	for (const name of ["nope", "", "constructor", "__proto__"])
		assert.equal(highlight("x", name), null);
	has("```js\ncss`a[b=${c}] {}`\n```", ">css`a[b=${c}] {}`</code>");
	has(
		'```ts title="a.ts"\nconst a = "<b>";\n```',
		"<figcaption>a.ts</figcaption>",
		'<span class="syntax-keyword">const</span>',
		"&lt;b&gt;",
	);
	for (const line of ['<script src="a.js"></script>\n<style>a { top: 0 }</style>\n', '<style name="A" />\n'])
		assert.ok(highlight(line.repeat(30), "html")?.some((t) => t.role), line);
	const long = "const a = 1;\n".repeat(limits.highlight / 10);
	assert.doesNotMatch(html("```js\n" + long + "```"), /syntax-/);
	// Code that stays plain takes no colors from the blocks below it.
	const logs = ("```log\n" + "12:00 ok\n".repeat(2222) + "```\n\n").repeat(3);
	has(logs + "```js\nconst a = 1;\n```", '<span class="syntax-keyword">const</span>');
});

test("comments share the notation without anchors, images or endorsed links", () => {
	const markup = renderToString(
		Elements({
			of: commentView(
				"## Title\n:::note\n**b** https://example.com\n:::\n```js\nlet a\n```",
			),
		}),
	);
	assert.match(markup, /<p class="comment-heading" data-level="2">/);
	assert.match(markup, /rel="noreferrer nofollow ugc"/);
	assert.match(markup, /syntax-keyword/);
	assert.doesNotMatch(markup, /\sid=/);
});

test("the notation article uses every component and stays valid", () => {
	const body = readFileSync("scripts/fixtures/notation-article.md", "utf8");
	parseArticle(body);
	for (const { name, directive } of notation)
		assert.ok(
			body.includes("<" + name) || body.includes(":::" + directive),
			name,
		);
});

test("hostile input of the full length ends quickly", () => {
	const fill = (unit, size = limits.body) =>
		unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
	const units = {
		brackets: "[",
		images: "![",
		links: "[a](",
		stars: "*a ",
		mixed: "**a_b*~~",
		ticks: "`a``b```",
		angles: "<a ",
		tags: "<Note ",
		components: "<Note>\n",
		directives: ":::note\n",
		closes: ":::\n",
		quotes: "> ",
		nested: "> - 1. ",
		lists: "- ",
		headings: "# a\n",
		fences: "```\n",
		openFences: "~~~x\n",
		quotedFences: "> ~~~x\n",
		table: "|a",
		rows: "|a|b|\n|-|-|\n",
		definitions: "[a]: https://a.example\n",
		addresses: "https://a.example/",
		joined: "**https://a.example/a**で",
		mail: "a@b.",
		entities: "&amp",
		escapes: "\\[",
		japanese: "**「あ」。**",
		attributes: 'x="',
		blank: "\n",
		spaces: " ",
		tabs: "\t- a\n",
	};
	const slow = [];
	for (const [name, unit] of Object.entries(units))
		for (const [variant, body] of [
			["bare", fill(unit)],
			["note-prefix", "<Note " + fill(unit, limits.body - 6)],
			["table-prefix", "|a|\n|-|\n|" + fill(unit, limits.body - 9)],
		]) {
			const start = performance.now();
			html(body);
			const time = performance.now() - start;
			if (time > 1500) slow.push(name + "/" + variant + " " + Math.round(time));
		}
	assert.deepEqual(slow, []);
	// Lines of "~~~" that never end, in each of many notices.
	const lone = Array.from({ length: 10 }, (_, i) => "~".repeat(12 - i) + " x\n");
	const start = performance.now();
	html(`<Note>\n${lone.join("")}</Note>\n`.repeat(limits.body / 125));
	assert.ok(performance.now() - start < 1500);
	for (const language of languageNames)
		for (const unit of [
			"a",
			"a\n",
			'"',
			"/*",
			"{[(",
			"<a ",
			"$(",
			"`${",
			"a=",
			"a ",
			"a.",
			"\\",
			"_",
			"<script>\n",
			"<style>\n</style\n",
		]) {
			const line = fill(unit, limits.highlightLine - 1) + "\n";
			const code = fill(line, limits.highlight);
			const start = performance.now();
			highlight(code, language);
			const time = performance.now() - start;
			if (time > 800) slow.push(language + " " + unit + " " + Math.round(time));
		}
	// JSX and html`…` in JavaScript are colored as HTML.
	const scripts = (count) => "<script>\n".repeat(count);
	for (const code of ["html`" + scripts(2000), "x = " + scripts(990) + "</script>\n".repeat(990)])
		for (const language of ["js", "ts"]) {
			const start = performance.now();
			highlight(code, language);
			const time = performance.now() - start;
			if (time > 800) slow.push(language + " " + code.slice(0, 5) + " " + Math.round(time));
		}
	assert.deepEqual(slow, []);
});

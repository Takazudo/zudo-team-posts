// What a version looks like as a commit.
import assert from "node:assert/strict";
import test from "node:test";
import {
	commitText,
	commitTrailers,
	memberAddress,
	parseArticleFile,
	renderArticle,
	repositoryKeyFor,
	snapshotManifest,
} from "../packages/zudo-team-posts/dist/githistory.js";

test("an article file has a fixed form", () => {
	assert.equal(
		renderArticle({ title: 'A "q"', summary: "", topic: "x", body: "b" }),
		'---\ntitle: "A \\"q\\""\nsummary: ""\ntopic: "x"\n---\nb\n',
	);
});

test("every text comes back from its file exactly as it was", () => {
	const plain = { title: "T", summary: "S", topic: "P", body: "One\n" };
	for (const change of [
		{},
		{ body: "" },
		{ body: "\n" },
		{ body: "No line break at the end" },
		{ body: "Two at the end\n\n" },
		{ body: "Windows\r\nlines\r\n" },
		{ body: "---\ntitle: \"Not mine\"\n---\nText" },
		{ body: "```ts\nconst a = 1\n```" },
		{ body: "\ufeffStarts with a mark" },
		{ title: "港の折り目", summary: "桟橋の東側へ。", body: "一行目\n二行目に改行なし" },
		{ title: 'Quotes " and \\ and\nlines\ttoo', topic: "" },
		{ title: "Separators \u2028 and \u2029", summary: "\u0000\u001f", body: "\u2028" },
		{ title: "👩‍🚀 e\u0301" },
	]) {
		const fields = { ...plain, ...change };
		const file = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
			new TextEncoder().encode(renderArticle(fields)),
		);
		const trailers = commitTrailers({
			version: 1,
			kind: "save",
			auto: true,
			body: fields.body,
			lostImages: [],
		});
		assert.deepEqual(parseArticleFile(file, trailers), fields);
	}
});

test("a file with another form is not read as an article", () => {
	const good = renderArticle({ title: "T", summary: "S", topic: "P", body: "B" });
	for (const file of [
		"",
		"B\n",
		good.replace("title", "Title"),
		good.replace('"T"', "T"),
		good.replace('"T"', '"\\x"'),
		"\n" + good,
	])
		assert.equal(parseArticleFile(file, []), null, JSON.stringify(file));
	const added = [{ key: "Team-Posts-Final-Newline", value: "added" }];
	assert.equal(parseArticleFile(good.slice(0, -1), added), null);
});

test("a commit has the comment, or says that nobody wrote one", () => {
	const text = (input) => commitText({ version: 2, title: "Harbour", ...input });
	assert.deepEqual(text({ name: "  First\n outline ", notes: "Editors only\r\nTwo" }), {
		message: "First outline\n\nEditors only\nTwo",
		auto: false,
	});
	assert.deepEqual(text({}), { message: 'Update "Harbour"', auto: true });
	assert.deepEqual(text({ version: 1, name: "" }), { message: 'Add "Harbour"', auto: true });
	assert.equal(text({ title: " " }).message, 'Update "Untitled"');
	const long = text({ title: "👩‍🚀".repeat(40) }).message;
	assert.ok([...long].length <= 70 && long.endsWith('…"') && long.isWellFormed());
	assert.equal(text({ title: "One\u2028two\u0007" }).message, 'Update "One two"');
});

test("names in Git can't be linked to members, posts or other sites", async () => {
	const salt = "a".repeat(64);
	const mail = await memberAddress(salt, "post", "member");
	assert.match(mail, /^m-[0-9a-f]{32}@members\.invalid$/);
	assert.equal(await memberAddress(salt, "post", "member"), mail);
	assert.notEqual(await memberAddress(salt, "other", "member"), mail);
	assert.notEqual(await memberAddress("b".repeat(64), "post", "member"), mail);
	const name = await repositoryKeyFor(salt, "post");
	assert.match(name, /^tp-[0-9a-f]{32}$/);
	assert.notEqual(await repositoryKeyFor("b".repeat(64), "post"), name);
});

test("the list of images doesn't depend on their order", async () => {
	const fields = { title: "T", summary: "S", topic: "P", body: "B" };
	const a = { id: "a", bytes: 2, sha256: "b".repeat(64) };
	const b = { id: "b", bytes: 3, sha256: "a".repeat(64) };
	assert.deepEqual(
		await snapshotManifest(fields, [b, a]),
		await snapshotManifest(fields, [a, b]),
	);
});

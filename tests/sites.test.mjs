import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { check } from "../scripts/sites.mjs";

function site(files = {}) {
	const root = mkdtempSync(join(tmpdir(), "tp-sites-"));
	for (const [file, text] of Object.entries({
		"index.html": '<h1 id="top">Home</h1>',
		"404.html": '<a href="/">Home</a>',
		"favicon.svg": "<svg/>",
		...files,
	})) {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), text);
	}
	return root;
}
const page = (html) => site({ "page.html": html });

test("public sites accept only listed files, links and synthetic addresses", () => {
	check(
		"docs",
		page(
			'<a href="/#top">a</a><a href="https://mise.jdx.dev/">b</a> admin@example.test<a href="https://github.com/Takazudo/zudo-team-posts/blob/main/ops/split-export.mjs">c</a>',
		),
	);
	for (const files of [
		{ "notes.md": "" },
		{ ".env": "" },
		{ "ops/index.html": "" },
	])
		assert.throws(() => check("docs", site(files)), /unexpected file/);
	for (const html of [
		'<a href="verification.md">x</a>',
		'<a href="/missing.html">x</a>',
		'<a href="/#missing">x</a>',
		'<a href="https://github.com/example/private">x</a>',
		'<a href="https://github.com/Takazudo/zudo-team-posts/blob/main/ops/isolated/README.md">x</a>',
		'<img src="https://mise.jdx.dev/x.png">',
		'<a href="javascript:alert(1)">x</a>',
		"someone@company.dev",
	])
		assert.throws(() => check("docs", page(html)), assert.AssertionError, html);
});

test("only styleguide links may lead to app routes", () => {
	const story = { "studio-Feed.html": '<a href="/posts/1">x</a>' };
	check("styleguide", site(story));
	assert.throws(() => check("docs", page('<a href="/posts/1">x</a>')));
	assert.throws(() =>
		check("styleguide", site({ "studio-Feed.html": '<img src="/posts/1">' })),
	);
	assert.throws(() =>
		check("styleguide", site({ "studio/zudo-team-posts-slack.png": "" })),
	);
});

test("only the deploy step of the main-only workflow receives credentials", () => {
	const yaml = readFileSync(".github/workflows/deploy-sites.yml", "utf8");
	assert.doesNotMatch(yaml, /pull_request|workflow_dispatch|:\s*write\b/);
	assert.match(yaml, /on:\n {2}push:\n {4}branches: \[main\]\npermissions:/);
	const steps = yaml.split(/\n {6}- /);
	assert.deepEqual(
		steps
			.filter((step) => step.includes("secrets."))
			.map((step) => step.split("\n")[0]),
		["name: Deploy"],
	);
	for (const [, ref] of yaml.matchAll(/uses: \S+@(\S+)/g))
		assert.match(ref, /^[0-9a-f]{40}$/);
});

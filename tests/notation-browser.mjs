// The article notation in a browser: one body drawn by the reader, the guest
// page, history and the writer preview, with and without scripting.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
	agentClients,
	people,
	studioPals,
} from "../scripts/fixtures/studio-pals.mjs";
import { quickSignIn } from "../scripts/fixtures/quick-signin.mjs";
import { worker } from "../scripts/local.mjs";

const axe = readFileSync(
	createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
	"utf8",
);
const mf = await worker(false, undefined, agentClients);
const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const problems = [];
try {
	const { posts } = await studioPals(mf);
	const helper = await quickSignIn(mf);
	const origin = new URL(await mf.ready).origin;
	const context = (options = {}) =>
		browser.newContext({
			reducedMotion: "reduce",
			locale: "en-US",
			viewport: { width: 1280, height: 900 },
			...options,
		});
	const watch = async (made) => {
		const page = await (await made).newPage();
		page.setDefaultTimeout(5000);
		page.on("console", (m) => {
			if (m.type() === "error" && m.location().url.startsWith(origin))
				problems.push(m.text() + " " + m.location().url);
		});
		page.on("pageerror", (e) => problems.push(e.message));
		return page;
	};
	const member = async (options) => {
		const page = await watch(context(options));
		await page.goto(helper);
		await page.getByRole("link", { name: people.admin.name }).click();
		await page.waitForURL(origin + "/");
		return page;
	};
	const article = origin + "/?view=post&id=" + posts.notation;
	const fits = async (page) =>
		assert.ok(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
			"The page scrolls sideways",
		);

	// Member reader: structure, colours and keyboard.
	const kit = await member({
		permissions: ["clipboard-read", "clipboard-write"],
	});
	await kit.goto(article);
	const body = kit.locator(".article-body");
	assert.equal(await body.locator(".admonition").count(), 6);
	assert.equal(await body.locator(".table-scroll table").count(), 2);
	assert.equal(await body.locator("li.task input:disabled").count(), 2);
	const color = (locator) =>
		locator.evaluate((el) => getComputedStyle(el).color);
	const code = body.locator(".code-block").first();
	const plain = await color(code.locator("code"));
	for (const role of ["keyword", "comment", "number", "callable", "string"])
		assert.notEqual(
			await color(code.locator(".syntax-" + role).first()),
			plain,
			role,
		);
	assert.deepEqual(
		await kit
			.locator("aside [href^='#']")
			.evaluateAll((links) =>
				links
					.map((a) => decodeURIComponent(a.hash.slice(1)))
					.filter((id) => !document.getElementById(id)),
			),
		[],
	);
	await code.getByRole("button", { name: "Copy code" }).click();
	await kit.getByText("Copied").first().waitFor();
	const copied = await kit.evaluate(() => navigator.clipboard.readText());
	assert.equal(
		copied.trimEnd(),
		(await code.locator("code").textContent()).trimEnd(),
	);
	assert.match(copied, /^\/\/ Move the crease/);
	// Who selects a passage and copies it doesn't get the word on the button.
	await body.evaluate((el) => getSelection().selectAllChildren(el));
	await kit.keyboard.press("ControlOrMeta+c");
	const passage = await kit.evaluate(() => navigator.clipboard.readText());
	assert.match(passage, /^\/\/ Move the crease/m);
	assert.doesNotMatch(passage, /^Cop(y|ied)$/m);

	const cream = body.getByRole("tab", { name: "Cream" });
	const recycled = body.getByRole("tab", { name: "Recycled" });
	assert.equal(await recycled.getAttribute("aria-selected"), "true");
	await recycled.press("ArrowRight");
	assert.equal(await cream.getAttribute("aria-selected"), "true");
	assert.ok(await body.getByText("Grey stock keeps the blue.").isHidden());
	const summary = body.locator("summary");
	await summary.focus();
	await summary.press("Enter");
	assert.ok(await body.getByText("Second proof").isVisible());
	await fits(kit);

	// The writer preview draws the same elements.
	const shape = (locator) =>
		locator.evaluate((root) => {
			const copy = root.cloneNode(true);
			for (const el of copy.querySelectorAll(".copy-code")) el.remove();
			for (const el of copy.querySelectorAll("*"))
				for (const name of [...el.getAttributeNames()])
					if (
						["id", "target", "open", "hidden", "data-section"].includes(name) ||
						/^aria-|^tabindex$/.test(name)
					)
						el.removeAttribute(name);
			return copy.innerHTML;
		});
	const read = await shape(body);
	await kit.goto(origin + "/?view=write&id=" + posts.notation);
	await kit.locator("#paper .code-block").first().waitFor();
	assert.equal(await shape(kit.locator("#paper .article-body")), read);
	await kit.locator("#paper").getByRole("tab", { name: "npm" }).last().click();
	assert.ok(await kit.locator("#paper").getByText("npm install").isVisible());
	await kit.goto(origin + "/?view=history&id=" + posts.notation);
	await kit.locator(".article-body .admonition").first().waitFor();

	// Comments use the same notation and the preview matches the post.
	await kit.goto(article);
	const composer = kit.locator("#postComments");
	await composer.locator(".cm-content").click();
	await kit.keyboard.insertText(
		":::tip\nUse **this**:\n\n```js\nconst a = 1;\n```\n:::",
	);
	await composer.getByRole("button", { name: "Post comment" }).click();
	const posted = kit.locator(".comment-body .admonition");
	await posted.waitFor();
	assert.equal(await posted.locator(".syntax-keyword").textContent(), "const");

	// Guests, phones, both schemes and pages without scripting.
	for (const [name, options, script] of [
		["phone light", { colorScheme: "light" }, true],
		["phone dark", { colorScheme: "dark" }, true],
		["no scripting", { colorScheme: "light", javaScriptEnabled: false }, false],
	]) {
		const page = await watch(
			context({ viewport: { width: 390, height: 844 }, ...options }),
		);
		await page.goto(origin + "/public/articles/" + posts.notation);
		assert.equal(await page.locator(".admonition").count(), 6, name);
		assert.equal(await page.locator("#postComments").count(), 0, name);
		await fits(page);
		assert.equal(
			await page.getByText("Grey stock keeps the blue.").isVisible(),
			true,
		);
		assert.equal(
			await page.getByText("生成りの紙では青が").isVisible(),
			!script,
		);
		assert.equal(await page.getByRole("tab").count(), script ? 4 : 0);
		if (!script) continue;
		const { violations } = await page.evaluate(
			`(async () => { ${axe}; return axe.run(".article-body"); })()`,
		);
		assert.deepEqual(
			violations.map((v) => [v.id, v.nodes.map((n) => n.html)]),
			[],
			name,
		);
	}
	assert.deepEqual(problems, []);
	console.log("Notation browser checks passed");
} finally {
	await browser.close();
	mf.quickSignIn?.close();
	await mf.dispose();
}

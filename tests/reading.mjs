import assert from "node:assert/strict";
import { memberArticles } from "../packages/zudo-team-posts/dist/server.js";
export async function exerciseReading(mf, context, cookie) {
	const url = await mf.ready;
	const articles = memberArticles(
		await mf.getBindings(),
		new Request(url, {
			method: "POST",
			headers: { origin: url.origin, cookie },
		}),
	);
	await articles.save(
		{
			title: "Team updates · 読書",
			body: "## 更新\nThis week",
			topic: "Notes",
		},
		{ expected: 0, key: "week", publish: true },
	);
	const page = await context.newPage();
	await page.goto(url.href + "?view=feed");
	for (const width of [
		360, 390, 768, 1023, 1024, 1025, 1279, 1280, 1281, 1440,
	]) {
		await page.setViewportSize({ width, height: 900 });
		assert.equal(
			await page.evaluate(() => document.documentElement.scrollWidth),
			width,
		);
	}
	await page.getByRole("button", { name: "Cards", exact: true }).click();
	await page.locator('[data-layout="cards"] article').waitFor();
	await page.getByRole("button", { name: "Star · 0", exact: true }).click();
	await page.getByRole("button", { name: "Unstar · 1", exact: true }).waitFor();
	await page.getByRole("link", { name: "Team updates · 読書" }).click();
	await page.getByRole("link", { name: "更新", exact: true }).click();
	assert.equal(decodeURIComponent(new URL(page.url()).hash), "#更新");
	await page.getByRole("link", { name: "My profile" }).click();
	await page.locator("main summary").first().click();
	await page.locator("main input[name=name]").fill("Reading");
	await page.locator("main button[value=create]").click();
	await page.getByRole("button", { name: "Make private" }).click();
	await page.getByRole("button", { name: "Share with team" }).waitFor();
	await page.getByRole("link", { name: "Assets" }).click();
	await page.locator("input[name=label]").fill("Team icon");
	await page
		.locator("input[type=file]")
		.setInputFiles("scripts/studio/zudo-team-posts-slack.png");
	await page.getByRole("button", { name: "Upload PNG" }).click();
	await page.getByAltText("Team icon").evaluate((img) => img.decode());
	assert.equal(
		await page.getByAltText("Team icon").evaluate((img) => img.naturalWidth),
		1024,
	);
	await page.close();
	console.log("Packaged reading, collection and media forms passed");
}

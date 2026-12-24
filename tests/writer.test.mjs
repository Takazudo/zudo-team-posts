import test from "node:test";
import assert from "node:assert/strict";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

test("a text is saved only for the member whose editor sends it", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const url = await mf.ready;
	const kit = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "mina@example.test" }, kit);
	const mina = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	await post(mf, { action: "profile", name: "Mina Sato" }, mina);
	const opened = await fetch(new URL("/?view=write", url), {
		headers: { Cookie: mina },
	});
	const mark = (await opened.text()).match(/data-writer="([^"]+)"/)[1];
	const member = mark.split(".")[0];
	assert.equal(
		member,
		await db
			.prepare("SELECT id FROM user WHERE email='mina@example.test'")
			.first("id"),
	);
	/** The status and the body of an answer to an editor with this mark. */
	const ask = async (cookie, writer, action = "session", body) => {
		const response = await fetch(
			new URL("/?view=write&action=" + action, url),
			{
				method: body ? "POST" : "GET",
				headers: {
					Origin: url.origin,
					"Content-Type": "application/json",
					...(cookie && { Cookie: cookie }),
					...(writer && { "X-Team-Posts-Writer": writer }),
				},
				body: body && JSON.stringify({ action, ...body }),
			},
		);
		return [response.status, await response.text()];
	};
	const draft = {
		id: crypto.randomUUID(),
		key: crypto.randomUUID(),
		revision: 0,
		fields: { title: "Tide table", summary: "", topic: "", body: "Text" },
	};
	const drafts = () =>
		db.prepare("SELECT owner FROM tp_posts").all().then((r) => r.results);
	const other = [403, '{"code":"other"}'],
		nobody = [401, '{"error":"unauthorized"}'],
		revoked = [403, '{"error":"forbidden"}'];

	assert.deepEqual(await ask(mina, mark), [204, ""]);
	assert.deepEqual(await ask(mina), [204, ""]);
	assert.deepEqual(await ask(kit, mark), other);
	assert.deepEqual(await ask(kit, mark, "sync", draft), other);
	assert.deepEqual(await ask(kit, mark, "assets"), other);
	assert.deepEqual(await ask("", mark), nobody);
	assert.deepEqual(await ask("", mark, "sync", draft), nobody);
	assert.deepEqual(await drafts(), []);

	const [saved] = await ask(mina, mark, "sync", draft);
	assert.equal(saved, 200);
	assert.deepEqual(await drafts(), [{ owner: member }]);

	// Losing access ends the sessions too. Only that member's own page learns the reason.
	await post(mf, { action: "revoked", id: member }, kit);
	assert.deepEqual(await ask(mina, mark), revoked);
	assert.deepEqual(await ask("", mark, "sync", draft), revoked);
	for (const forged of [
		undefined,
		member,
		member + ".",
		member + "." + "0".repeat(64),
		mark + "0",
		"." + mark.split(".")[1],
	])
		assert.deepEqual(await ask("", forged), nobody, forged);
	await post(mf, { action: "restore", id: member }, kit);
	assert.deepEqual(await ask("", mark), nobody);
});

import assert from "node:assert/strict";
import test from "node:test";
import { googleSimulation } from "../scripts/fixtures/google.mjs";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { post, worker } from "../scripts/local.mjs";

// Only this dialog shows members an address, and only their own.
const withoutOwnAddress = (page) =>
	page.replace(/<dialog id="leave-dialog"[\s\S]*?<\/dialog>/, "");

test("an administrator hands the role to a member in one step", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { cookies, ids } = await studioPals(mf);
	const db = await mf.getD1Database("DB");
	const url = await mf.ready;
	const get = (path, cookie) =>
		fetch(new URL(path, url), {
			redirect: "manual",
			headers: { Cookie: cookie, Accept: "text/html" },
		});
	const transfer = (id, cookie = cookies.admin) =>
		post(mf, { action: "transfer", id }, cookie);
	const admins = async () =>
		(
			await db
				.prepare("SELECT id FROM tp_members WHERE role='admin' ORDER BY id")
				.all()
		).results.map(({ id }) => id);
	const refused = async (response, status = 409) => {
		assert.equal(response.status, status);
		if (status === 409)
			assert.match(await response.text(), /Membership has changed/);
		assert.deepEqual(await admins(), [ids.admin]);
	};

	const page = await (await get("/account", cookies.admin)).text();
	assert.match(page, /commandfor="transfer-dialog" command="show-modal"/);
	assert.doesNotMatch(page, new RegExp("revoked-" + ids.admin));

	await refused(await transfer(ids.admin));
	await refused(await transfer(ids.revoked));
	await refused(await transfer("missing"));
	await refused(await transfer(ids.editor, cookies.member), 403);
	// Revoked after the dialog was opened.
	assert.equal(
		(await post(mf, { action: "revoked", id: ids.editor }, cookies.admin))
			.status,
		303,
	);
	await refused(await transfer(ids.editor));
	await post(mf, { action: "restore", id: ids.editor }, cookies.admin);
	// Losing access ended the session, so whoever wins below has to be signed in again.
	await db.prepare("DELETE FROM tp_codes").run();
	await post(mf, { action: "request", email: "sora@example.test" });
	cookies.editor = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];

	// Two at once: exactly one of them counts.
	const both = await Promise.all([transfer(ids.member), transfer(ids.editor)]);
	const statuses = both.map(({ status }) => status);
	assert.equal(statuses.filter((status) => status === 303).length, 1);
	const winner = statuses[0] === 303 ? "member" : "editor";
	assert.deepEqual(await admins(), [ids[winner]]);
	assert.equal(
		await db
			.prepare("SELECT role FROM tp_members WHERE id=?")
			.bind(ids.admin)
			.first("role"),
		"member",
	);
	const { results } = await db
		.prepare("SELECT actor,subject,event FROM tp_audit ORDER BY id DESC LIMIT 2")
		.all();
	assert.deepEqual(results, [
		{ actor: ids.admin, subject: ids.admin, event: "member" },
		{ actor: ids.admin, subject: ids[winner], event: "admin" },
	]);

	const location = both.find(({ status }) => status === 303).headers.get(
		"location",
	);
	const again = await transfer(ids[winner]);
	assert.equal(again.status, 303, "a second click");
	assert.equal(again.headers.get("location"), location);
	await db
		.prepare("UPDATE tp_audit SET recorded=recorded-60 WHERE actor=?")
		.bind(ids.admin)
		.run();
	const after = await (await get(location, cookies.admin)).text();
	assert.match(after, /is now the administrator\. You are a member\./);
	assert.doesNotMatch(withoutOwnAddress(after), /id="members"|@example\.test/);
	for (const view of ["team", "public", "sign-in", "slack"])
		assert.equal(
			(await get("/?view=" + view, cookies.admin)).status,
			403,
			view,
		);
	const pending = await db
		.prepare("SELECT id FROM tp_invitations WHERE accepted IS NULL")
		.first("id");
	for (const values of [
		{ action: "invite", email: "new@example.test" },
		{ action: "cancel", id: pending },
		{ action: "admin", id: ids.admin },
		{ action: "transfer", id: ids.member },
	])
		assert.equal(
			(await post(mf, values, cookies.admin)).status,
			403,
			values.action,
		);
	const taken = await get("/?view=team", cookies[winner]);
	assert.equal(taken.status, 200);
	assert.match(await taken.text(), /is the only administrator/);
});

test("an administrator steps down only while another one stays", async (t) => {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const { cookies, ids } = await studioPals(mf);
	const step = () =>
		post(mf, { action: "member", id: ids.admin }, cookies.admin);
	assert.equal((await step()).status, 409);
	const promoted = await post(
		mf,
		{ action: "admin", id: ids.member },
		cookies.admin,
	);
	const page = await (
		await fetch(new URL(promoted.headers.get("location"), await mf.ready), {
			headers: { Cookie: cookies.admin },
		})
	).text();
	assert.match(page, /Mina Sato is now an administrator\./);
	assert.match(page, /commandfor="stepdown-dialog"/);
	assert.doesNotMatch(page, /transfer-dialog/);
	// Both leave at the same time: one has to stay.
	const results = await Promise.all([
		step(),
		post(mf, { action: "member", id: ids.member }, cookies.member),
	]);
	assert.deepEqual(results.map(({ status }) => status).sort(), [303, 409]);
	// A second click says the same as the first one. The other roles stay out of reach.
	const [former, other] =
		results[0].status === 303 ? ["admin", "member"] : ["member", "admin"];
	const change = (id) => post(mf, { action: "member", id }, cookies[former]);
	assert.equal(
		(await change(ids[former])).headers.get("location"),
		"/account?changed=" + ids[former],
	);
	assert.equal((await change(ids[other])).status, 403);
});

test("the role goes only to somebody who can sign in again", async (t) => {
	const mf = await worker(
		false,
		undefined,
		agentClients,
		googleSimulation(),
	);
	t.after(() => mf.dispose());
	const { cookies, ids } = await studioPals(mf);
	const db = await mf.getD1Database("DB");
	await db.prepare("UPDATE tp_sign_in SET google=1,password=0,code=0").run();
	const transfer = () =>
		post(mf, { action: "transfer", id: ids.member }, cookies.admin);
	const refused = await transfer();
	assert.equal(refused.status, 409);
	assert.match(await refused.text(), /connect Google/);
	// Making somebody an administrator first is no way around it.
	await post(mf, { action: "admin", id: ids.member }, cookies.admin);
	const stay = /no administrator who stays could sign in/;
	const down = await post(mf, { action: "member", id: ids.admin }, cookies.admin);
	assert.equal(down.status, 409);
	assert.match(await down.text(), stay);
	const leaving = await post(
		mf,
		{ action: "leave", id: ids.admin, email: "admin@example.test", posts: "keep" },
		cookies.admin,
	);
	assert.equal(leaving.status, 403);
	const page = await leaving.text();
	assert.match(page, stay);
	// The way back leads to the dialog, which is on the page.
	assert.match(page, /href="#delete-account">Review form/);
	assert.match(page, /id="delete-account"[\s\S]*id="leave-dialog"/);
	const connect = (who) =>
		db
			.prepare(
				"INSERT INTO account(id,userId,accountId,providerId,createdAt,updatedAt) VALUES(?1,?2,?1,'google','','')",
			)
			.bind(who, ids[who])
			.run();
	const take = async (action) =>
		(await post(mf, { action, id: ids.member }, cookies.admin)).status;
	assert.equal(await take("member"), 303, "neither of them could return");
	await connect("member");
	assert.equal(await take("admin"), 303);
	// Now the other one is the only administrator who could return.
	assert.equal(await take("member"), 409);
	assert.equal(await take("revoked"), 409);
	await connect("admin");
	assert.equal(await take("member"), 303);
	await db.prepare("DELETE FROM account WHERE id='admin'").run();
	assert.equal((await transfer()).status, 303);
});

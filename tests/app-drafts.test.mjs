import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
	agentArticles,
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";

const all = ["read", "draft", "publish"];
const text = (body, title = "Tide table") => ({ title, body, topic: "", summary: "" });
const refused = { code: "unavailable" };

async function team(t) {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const env = await mf.getBindings();
	const url = await mf.ready;
	const kit = await seed(mf, "Kit Vale");
	await post(mf, { action: "invite", email: "mina@example.test" }, kit);
	const joined = await post(mf, {
		action: "verify",
		code: mf.messages.at(-1).code,
	});
	const mina = joined.headers.get("set-cookie").split(";")[0];
	const id = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const person = async (cookie, email) => {
		const request = new Request(url, {
			method: "POST",
			headers: { cookie, origin: url.origin },
		});
		return {
			id: await id(email),
			...memberArticles(env, request),
			media: memberMedia(env, request),
			writing: memberLifecycle(env, request),
		};
	};
	return {
		kit: await person(kit, "admin@example.test"),
		mina: await person(mina, "mina@example.test"),
		app: (member, scopes = all, client = "notes") =>
			agentArticles(env, async () => ({
				member: member.id,
				client,
				scopes,
				expiresAt: Date.now() + 60000,
			})),
	};
}
const next = (id, expected, publish = false) => ({
	id,
	expected,
	publish,
	key: crypto.randomUUID(),
});
const first = (publish = false) => next(undefined, 0, publish);
const brief = ({ body, version, published }) => ({ body, version, published });
const listed = async (app) =>
	(await app.ownDrafts()).items.map((x) => [x.id, x.version, x.published]);

test("blanks around the topic of an app don’t make another topic", async (t) => {
	const { kit, app } = await team(t);
	const notes = app(kit);
	const { id } = await notes.save(
		{ title: " Tide table", body: "Words", topic: "Design ", summary: " High water\n" },
		first(true),
	);
	const { title, topic, summary } = await notes.read(id);
	assert.deepEqual([title, topic, summary], ["Tide table", "Design", "High water"]);
	const found = await notes.feed({ topic: "Design" });
	assert.deepEqual(found.items.map((x) => x.id), [id]);
});

test("a file from Windows or an old Mac gets the line breaks of the editor", async (t) => {
	const { kit, app } = await team(t);
	const notes = app(kit);
	const { id } = await notes.save(
		{ ...text("One\r\n\r\nTwo\rThree\n"), summary: "In\r\nshort" },
		first(),
	);
	const { summary, body } = await notes.read(id);
	assert.deepEqual([summary, body], ["In\nshort", "One\n\nTwo\nThree\n"]);
});

test("an app reads what it created itself, as it was last saved", async (t) => {
	const { kit, mina, app } = await team(t);
	const notes = app(kit);
	const { id } = await notes.save(text("From the app"), first());
	assert.deepEqual(brief(await notes.read(id)), {
		body: "From the app",
		version: 1,
		published: null,
	});

	// Somebody corrects it in the editor and types on without saving.
	await kit.save(text("Corrected"), next(id, 1));
	await kit.writing.sync(id, {
		revision: 0,
		fields: text("Corrected, and not ready yet"),
		key: crypto.randomUUID(),
	});
	const corrected = { body: "Corrected", version: 2, published: null };
	assert.deepEqual(brief(await notes.read(id)), corrected);
	assert.deepEqual(brief(await app(kit, ["draft"]).read(id)), corrected);
	assert.deepEqual(await listed(notes), [[id, 2, null]]);
	await assert.rejects(notes.save(text("Late"), next(id, 1)), { code: "stale" });
	assert.equal((await notes.save(text("Both"), next(id, 2))).version, 3);

	const others = {
		"another app": app(kit, all, "other"),
		"the same app of another member": app(mina),
		"without the permission for drafts": app(kit, ["read", "publish"]),
	};
	for (const [name, other] of Object.entries(others)) {
		await assert.rejects(other.read(id), refused, name);
		if (name.startsWith("without"))
			await assert.rejects(other.ownDrafts(), refused, name);
		else assert.deepEqual(await listed(other), [], name);
	}

	// Published, everybody reads the published text, and only this app the newer one.
	await notes.save(text("Published"), next(id, 3, true));
	assert.deepEqual(await listed(notes), []);
	await kit.save(text("Next issue"), next(id, 4));
	for (const [name, other] of Object.entries(others))
		assert.deepEqual(
			brief(await other.read(id)),
			{ body: "Published", version: 4, published: 4 },
			name,
		);
	assert.deepEqual(brief(await notes.read(id)), {
		body: "Next issue",
		version: 5,
		published: 4,
	});
	assert.deepEqual(await listed(notes), [[id, 5, 4]]);
});

test("co-editors hear that an app published a new version", async (t) => {
	const { kit, mina, app } = await team(t);
	const notes = app(kit);
	const { id } = await notes.save(text("One"), first(true));
	await kit.share(id, mina.id, true, 0);
	await notes.save(text("Two"), next(id, 1));
	await notes.save(text("Three"), next(id, 2, true));
	const heard = async ({ writing }) =>
		(await writing.notices()).items.map((notice) => [notice.kind, notice.actor]);
	assert.deepEqual(await heard(mina), [["publish", kit.id]]);
	assert.deepEqual(await heard(kit), []);
});

test("an app never reads what a person wrote before it is published", async (t) => {
	const { kit, app } = await team(t);
	const own = await kit.save(text("Private"), first());
	const live = await kit.save(text("Public"), first(true));
	await kit.save(text("Public, next issue"), next(live.id, 1));
	const notes = app(kit);
	await assert.rejects(notes.read(own.id), refused);
	assert.equal((await notes.read(live.id)).body, "Public");
	assert.deepEqual(await listed(notes), []);
	await assert.rejects(app(kit, ["draft"]).read(live.id), refused);
	await assert.rejects(app(kit, ["publish"]).read(live.id), refused);
});

test("a long list of drafts comes in pages", async (t) => {
	const { kit, app } = await team(t);
	const notes = app(kit);
	const ids = [];
	for (let n = 0; n < 12; n++)
		ids.unshift((await notes.save(text("Draft " + n), first())).id);
	const page = await notes.ownDrafts();
	assert.deepEqual(
		page.items.map((x) => x.id),
		ids.slice(0, 10),
	);
	assert.equal(page.items[0].body, undefined);
	const rest = await notes.ownDrafts(page.next);
	assert.deepEqual(
		rest.items.map((x) => x.id),
		ids.slice(10),
	);
	assert.equal(rest.next, null);
	await assert.rejects(notes.ownDrafts("1 OR 1"), { code: "invalid" });
});

test("an app keeps the pictures of an article and adds none", async (t) => {
	const { kit, mina, app } = await team(t);
	const png = new File(
		[readFileSync("scripts/studio/zudo-team-posts-slack.png")],
		"logo.png",
		{ type: "image/png" },
	);
	const notes = app(kit);
	const { id } = await notes.save(text("From the app"), first());
	const chart = await kit.media.upload(png, "Chart");
	const secret = await kit.media.upload(png, "Secret");
	const map = await mina.media.upload(png, "Map");
	const picture = (asset) => `![Picture](asset:${asset})`;
	await kit.share(id, mina.id, true, 0);
	await kit.save(text(picture(chart)), next(id, 1));
	await mina.save(text(picture(chart) + "\n\n" + picture(map)), next(id, 2));

	const { body } = await notes.read(id);
	const cannot = { ...refused, message: /cannot attach/ };
	await assert.rejects(
		notes.save(text(body + "\n\n" + picture(secret)), next(id, 3)),
		cannot,
	);
	await assert.rejects(notes.save(text(picture(chart)), first()), cannot);
	assert.equal(
		(await notes.save(text("Corrected\n\n" + body), next(id, 3))).version,
		4,
	);
	await notes.save(text("Without pictures"), next(id, 4));
	// The article no longer has it.
	await assert.rejects(notes.save(text(picture(chart)), next(id, 5)), cannot);
	await assert.rejects(notes.save(text(picture(chart)), next(id, 9)), {
		code: "stale",
	});
});

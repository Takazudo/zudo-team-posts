// Who gets a picture, what a browser may keep of it, and which files are stored.
import assert from "node:assert/strict";
import test from "node:test";
import {
	agentArticles,
	memberArticles,
	memberLifecycle,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";
import { agentClients, studioPals } from "../scripts/fixtures/studio-pals.mjs";
import { post, worker } from "../scripts/local.mjs";
import { jpeg, pixels, png } from "./pictures.mjs";

async function setup(t) {
	const mf = await worker(false, undefined, agentClients);
	t.after(() => mf.dispose());
	const pals = await studioPals(mf);
	const env = await mf.getBindings();
	const { origin } = await mf.ready;
	const request = (who) =>
		new Request(origin, {
			method: "POST",
			headers: { cookie: pals.cookies[who], origin },
		});
	/** Asks as a page does for its pictures, with the tag of the browser's copy. */
	const ask = (path, who, tag, kind = "image") =>
		fetch(origin + path, {
			redirect: "manual",
			headers: {
				...(kind && { "Sec-Fetch-Dest": kind }),
				...(who && { cookie: pals.cookies[who] }),
				...(tag && { "If-None-Match": tag }),
			},
		});
	const files = async (id) =>
		(await env.MEDIA.list({ prefix: "articles/" + id })).objects.map(
			({ key }) => key,
		);
	const stored = async (key) =>
		Buffer.from(await (await env.MEDIA.get(key)).arrayBuffer());
	return { ...pals, mf, env, origin, request, ask, files, stored };
}

test("a browser may keep a picture, but gets it only as long as the reader may see it", async (t) => {
	const { mf, env, origin, ids, posts, image, cookies, request, ask } =
		await setup(t);
	const article = await (
		await fetch(origin + "/public/articles/" + posts.harbour)
	).text();
	const address = {
		guest: article.match(/src="(\/public\/images\/[^"]+)"/)[1],
		full: "/?view=media&id=" + image,
		small: "/?view=media&size=small&id=" + image,
	};
	const readers = [
		["admin", address.full],
		["admin", address.small],
		["member", address.full],
		["member", address.small],
		["editor", address.full],
		["editor", address.small],
		[undefined, address.guest],
	];
	const tags = new Map();
	for (const reader of readers) {
		const [who, path] = reader;
		const first = await ask(path, who);
		const tag = first.headers.get("etag");
		tags.set(reader, tag);
		const label = who + " " + path;
		assert.equal(first.status, 200, label);
		const { width } = pixels(await first.arrayBuffer());
		assert.equal(width, path === address.small ? 192 : 1024, label);
		const again = await ask(path, who, tag);
		assert.equal(again.status, 304, label);
		assert.equal(await again.text(), "");
		for (const answer of [first, again]) {
			assert.equal(answer.headers.get("cache-control"), "private, no-cache");
			assert.match(answer.headers.get("vary"), /Cookie, Sec-Fetch-Dest/);
			assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
		}
		// Opened by itself, or by a program, it is not kept at all.
		for (const kind of ["document", ""]) {
			const alone = await ask(path, who, tag, kind);
			assert.equal(alone.status, 200, label);
			assert.equal(alone.headers.get("cache-control"), "private, no-store");
			assert.equal(alone.headers.get("etag"), null);
			assert.equal(pixels(await alone.arrayBuffer()).width, width);
		}
	}
	assert.equal(new Set(tags.values()).size, 2);
	/** Who may still see the copy in the browser. Nobody else gets anything. */
	const seen = async () => {
		const kept = {};
		for (const [[who = "guest", path], tag] of tags) {
			const answer = await ask(path, cookies[who] && who, tag);
			const allowed = answer.status === 304;
			assert.equal(kept[who] ?? allowed, allowed, path);
			kept[who] = allowed;
			if (allowed) continue;
			assert.ok([401, 404].includes(answer.status), who);
			assert.equal(answer.headers.get("cache-control"), "private, no-store");
			assert.equal(answer.headers.get("etag"), null);
			assert.doesNotMatch(answer.headers.get("content-type") ?? "", /image/);
		}
		return Object.keys(kept).filter((who) => kept[who]);
	};
	assert.deepEqual(await seen(), ["admin", "member", "editor", "guest"]);

	const off = await fetch(origin + "/?view=public", {
		method: "POST",
		redirect: "manual",
		headers: { cookie: cookies.admin, origin },
		body: new URLSearchParams({ action: "disable", generation: "1" }),
	});
	assert.equal(off.status, 303);
	assert.deepEqual(await seen(), ["admin", "member", "editor"]);
	// The picture's owner and the co-editor keep it when its posts are withdrawn.
	const admin = memberLifecycle(env, request("admin"));
	for (const id of [posts.harbour, posts.notation]) {
		const { published } = await admin.draft(id);
		await admin.withdraw(id, { published });
	}
	assert.deepEqual(await seen(), ["admin", "editor"]);
	await post(mf, { action: "revoked", id: ids.editor }, cookies.admin);
	assert.deepEqual(await seen(), ["admin"]);
	await post(mf, { action: "logout" }, cookies.admin);
	assert.deepEqual(await seen(), []);
});

test("a picture from an earlier version gets its small copy when it is first shown", async (t) => {
	const { env, image, ask, files, stored } = await setup(t);
	const [file, small] = await files(image);
	assert.equal(small, file + ".small");
	const copy = await stored(small);
	const { width, height, rgba } = pixels(await stored(file));
	const pixel = (x, y) => rgba.subarray((y * width + x) * 4);
	const earlier = png({ width, height, pixel });
	const path = "/?view=media&size=small&id=" + image;
	const show = async () => {
		const answer = await ask(path, "member");
		assert.equal(answer.status, 200);
		return Buffer.from(await answer.arrayBuffer());
	};
	await env.MEDIA.put(file, earlier);
	await env.MEDIA.delete(small);
	for (const shown of await Promise.all([show(), show(), show()]))
		assert.ok(shown.equals(copy));
	assert.ok((await stored(small)).equals(copy));
	assert.ok((await show()).equals(copy));

	// A file that cannot be read is sent as it is, and nothing is kept of it.
	const damaged = earlier.subarray(0, 5000);
	await env.MEDIA.put(file, damaged);
	await env.MEDIA.delete(small);
	assert.ok((await show()).equals(damaged));
	const instead = await ask(path, "member");
	assert.equal(instead.headers.get("etag"), null);
	assert.equal(instead.headers.get("cache-control"), "private, no-store");
	assert.deepEqual(await files(image), [file]);
	await env.MEDIA.delete(file);
	assert.equal((await ask(path, "member")).status, 404);
	assert.deepEqual(await files(image), []);
});

test("a photo is stored and shown as a JPEG", async (t) => {
	const { env, origin, request, ask, files, stored } = await setup(t);
	const photo = new File([jpeg({ width: 1600, height: 1200 })], "harbour.jpg", {
		type: "image/jpeg",
	});
	const copy = new File([jpeg({ width: 192, height: 144 })], "small.jpg", {
		type: "image/jpeg",
	});
	const form = new FormData();
	form.set("file", photo);
	form.set("small", copy);
	const { cookie } = Object.fromEntries(request("member").headers);
	const send = async (path, body) =>
		fetch(origin + path, {
			method: "POST",
			redirect: "manual",
			headers: { cookie, origin },
			body,
		});
	const sent = await send("/?view=write&action=upload&label=Harbour", form);
	const { id } = await sent.json();
	const [file, small] = await files(id);
	assert.ok((await stored(file)).equals(Buffer.from(await photo.arrayBuffer())));
	assert.ok((await stored(small)).equals(Buffer.from(await copy.arrayBuffer())));
	const row = await env.DB.prepare("SELECT * FROM tp_assets WHERE id=?")
		.bind(id)
		.first();
	assert.equal(row.mime, "image/jpeg");
	assert.equal(row.bytes, photo.size);

	const { save } = memberArticles(env, request("member"));
	const post = await save(
		{ title: "Harbour", body: `![Harbour](asset:${id})` },
		{ expected: 0, publish: true, key: crypto.randomUUID() },
	);
	const open = await (
		await fetch(origin + "/public/articles/" + post.id)
	).text();
	const address = {
		full: "/?view=media&id=" + id,
		small: "/?view=media&size=small&id=" + id,
		guest: open.match(/src="(\/public\/images\/[^"]+)"/)[1],
	};
	const show = async (path, who) => {
		const answer = await ask(path, who);
		assert.equal(answer.status, 200, path);
		assert.equal(answer.headers.get("content-type"), "image/jpeg", path);
		return (await answer.arrayBuffer()).byteLength;
	};
	assert.equal(await show(address.full, "editor"), photo.size);
	assert.equal(await show(address.small, "editor"), copy.size);
	assert.equal(await show(address.guest), photo.size);
	// Nothing here can make the copy again, so lists show the whole picture.
	await env.MEDIA.delete(small);
	assert.equal(await show(address.small, "editor"), photo.size);
	assert.deepEqual(await files(id), [file]);

	// The form of the page for images sends the same two files.
	const page = new FormData();
	for (const [name, value] of Object.entries({
		action: "upload",
		label: "Second",
		folder: "",
		image: photo,
		small: copy,
	}))
		page.set(name, value);
	assert.equal((await send("/?view=assets", page)).status, 303);
	const second = await env.DB.prepare(
		"SELECT id,mime FROM tp_assets WHERE label='Second'",
	).first();
	assert.equal(second.mime, "image/jpeg");
	assert.equal((await files(second.id)).length, 2);
});

test("a picture in the editor is named after its file", async (t) => {
	const { origin, request } = await setup(t);
	const { cookie } = Object.fromEntries(request("member").headers);
	for (const [name, label] of [
		["harbour.png", "harbour.png"],
		["👨\u200d👩.png", "👨\u200d👩.png"],
		["a".repeat(110), "a".repeat(99) + "…"],
		["a".repeat(98) + "👩👩.png", "a".repeat(98) + "…"],
		["\u200b", "Image"],
	]) {
		const form = new FormData();
		form.set("file", new File([png()], name, { type: "image/png" }));
		const answer = await fetch(origin + "/?view=write&action=upload", {
			method: "POST",
			headers: { cookie, origin },
			body: form,
		});
		assert.equal((await answer.json()).label, label);
	}
});

test("only the texts of its owner and saved versions keep a picture", async (t) => {
	const { env, request } = await setup(t);
	const media = memberMedia(env, request("member"));
	const id = await media.upload(new File([png()], "a.png", { type: "image/png" }), "Harbour");
	const uses = async () => (await media.list()).assets.find((a) => a.id === id)?.uses;
	const write = (who, body, { post, revision } = { revision: 0 }) =>
		memberLifecycle(env, request(who)).sync(post, {
			revision,
			fields: { title: "Notes", summary: "", topic: "", body },
			key: crypto.randomUUID(),
		});
	// Nobody else can save it, so their copy of the text doesn't count.
	await write("editor", `![Harbour](asset:${id})`);
	assert.equal(await uses(), 0);
	const mine = await write("member", `![Harbour](asset:${id})`);
	assert.equal(await uses(), 1);
	await assert.rejects(media.remove(id), { code: "in-use" });
	await write("member", "Without it", { post: mine.id, revision: mine.revision });
	await media.remove(id);
	assert.equal(await uses(), undefined);
});

test("co-editors see the image of an AI companion also while the post is a draft", async (t) => {
	const { env, ids, request } = await setup(t);
	const { id } = await agentArticles(env, async () => ({
		member: ids.member,
		client: "client-x",
		scopes: ["publish"],
		expiresAt: Date.now() + 60_000,
	})).save(
		{ title: "Tides", body: "Twice a day.", agentName: "Notebook" },
		{ expected: 0, publish: true, key: crypto.randomUUID() },
	);
	const media = (who) => memberMedia(env, request(who));
	const { companions } = await media("member").list();
	const image = await media("member").upload(
		new File([png()], "a.png", { type: "image/png" }),
		"Notebook",
		"",
		companions.find(({ name }) => name === "Notebook").id,
	);
	const articles = memberArticles(env, request("member"));
	await articles.share(id, ids.editor, true, (await articles.editors(id)).sharing);
	await media("admin").get(image);
	const lifecycle = memberLifecycle(env, request("member"));
	await lifecycle.withdraw(id, { published: (await lifecycle.draft(id)).published });
	await media("editor").get(image);
	await assert.rejects(media("admin").get(image), { code: "unavailable" });
});

test("no file stays behind when a picture goes", async (t) => {
	const { env, ids, request, files } = await setup(t);
	const media = (bucket, DB = env.DB) =>
		memberMedia(
			{
				...env,
				DB,
				MEDIA: {
					get: (...values) => env.MEDIA.get(...values),
					put: (...values) => env.MEDIA.put(...values),
					delete: (...values) => env.MEDIA.delete(...values),
					...bucket,
				},
			},
			request("member"),
		);
	const file = (options) => new File([png(options)], "a.png", { type: "image/png" });
	const id = await media().upload(file(), "Short-lived");
	assert.equal((await files(id)).length, 2);
	await media().remove(id);
	assert.deepEqual(await files(id), []);

	// Files that the storage couldn't delete go with the next picture.
	const [stuck, next] = [
		await media().upload(file(), "Stuck"),
		await media().upload(file(), "Next"),
	];
	const busyStorage = media({
		delete: () => Promise.reject(Error("Storage is busy")),
	});
	await busyStorage.remove(stuck);
	assert.equal((await files(stuck)).length, 2);
	assert.deepEqual(
		(await media().list()).assets.map(({ label }) => label),
		["Next"],
	);
	await media().remove(next);
	assert.deepEqual([...(await files(stuck)), ...(await files(next))], []);

	// Removed while its small copy is being made.
	const late = await media().upload(file(), "Short-lived");
	await env.MEDIA.delete("articles/" + late + ".small");
	const race = media({
		async put(...values) {
			await media().remove(late);
			return env.MEDIA.put(...values);
		},
	});
	await race.get(late, "small");
	assert.deepEqual(await files(late), []);

	// A small copy that cannot be stored is made later.
	const failing = media({
		async put(...values) {
			if (values[0].endsWith(".small")) throw Error("Storage is busy");
			return env.MEDIA.put(...values);
		},
	});
	const busy = await failing.upload(file({ width: 400 }), "Stored");
	assert.deepEqual(await files(busy), ["articles/" + busy]);
	const shown = await failing.get(busy, "small");
	assert.equal(pixels(await shown.arrayBuffer()).width, 192);
	assert.deepEqual(await files(busy), ["articles/" + busy]);
	await media().get(busy, "small");
	assert.equal((await files(busy)).length, 2);
	const before = await files("");
	const photo = new File([jpeg()], "a.jpg", { type: "image/jpeg" });
	await assert.rejects(
		failing.upload(photo, "Lost", "", undefined, photo),
		/Storage is busy/,
	);
	assert.deepEqual(await files(""), before);

	// The connection to the database breaks before the picture is noted there, and after it.
	const broken = (batch) =>
		media(undefined, {
			prepare: (sql) => env.DB.prepare(sql),
			exec: (sql) => env.DB.exec(sql),
			async batch(steps) {
				await batch(steps);
				throw Error("Connection lost");
			},
		});
	await assert.rejects(broken(() => {}).upload(file(), "Never noted"), /Connection lost/);
	assert.deepEqual(await files(""), before);
	await assert.rejects(
		broken((steps) => env.DB.batch(steps)).upload(file(), "Noted"),
		/Connection lost/,
	);
	const noted = (await media().list()).assets.find(({ label }) => label === "Noted");
	assert.equal((await files(noted.id)).length, 2);
	await media().remove(noted.id);
	assert.deepEqual(await files(""), before);

	// Access revoked during an upload.
	const refused = media({
		async put(...values) {
			await env.DB.prepare("UPDATE tp_members SET role='revoked' WHERE id=?")
				.bind(ids.member)
				.run();
			return env.MEDIA.put(...values);
		},
	});
	await assert.rejects(refused.upload(file(), "Too late"), {
		code: "unavailable",
	});
	assert.deepEqual(await files(""), before);
});

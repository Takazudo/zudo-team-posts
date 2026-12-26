import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { migrate, worker } from "../scripts/local.mjs";
import { confirmFixtureSave } from "../scripts/fixtures/confirm-save.mjs";
import {
	memberArticles,
	memberMedia,
} from "../packages/zudo-team-posts/dist/server.js";

export const redirect = "https://client.example.test/callback";
export const scopes = ["read", "draft", "publish"];
const clients = [{ id: "notes", redirect, scopes }];
const png = readFileSync(
	new URL("../scripts/studio/zudo-team-posts-slack.png", import.meta.url),
);

// One packaged Worker with every role the matrix needs. Synthetic data only.
// With `gate`, the site password gate is on and every request below carries a
// valid site pass, so each table must give the same answers as without it.
export const gatePassword = "synthetic matrix passphrase";
export async function matrixFixture(t, { gate = false } = {}) {
	const mf = await worker(
		false,
		undefined,
		clients,
		undefined,
		gate ? { password: gatePassword, limit: 100 } : undefined,
	);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const { origin } = await mf.ready;
	let pass = "";
	if (gate) {
		const entry = await fetch(origin + "/__site-gate", {
			method: "POST",
			redirect: "manual",
			headers: { origin },
			body: new URLSearchParams({ password: gatePassword }),
		});
		assert.equal(entry.status, 303);
		pass = entry.headers.get("set-cookie").split(";")[0];
	}
	const request = (path, { cookie = "", headers = {}, ...init } = {}) =>
		fetch(origin + path, {
			redirect: "manual",
			...init,
			headers: {
				...(cookie || pass
					? { cookie: [cookie, pass].filter(Boolean).join("; ") }
					: {}),
				...headers,
			},
		});
	const form = (path, values, cookie = "", headers = {}) =>
		request(path, {
			method: "POST",
			cookie,
			headers: { origin, ...headers },
			body: new URLSearchParams(values),
		});
	const post = (_, values, cookie = "") => form("/account", values, cookie);
	await post(mf, { action: "request", email: "admin@example.test" });
	const admin = (
		await post(mf, { action: "verify", code: mf.messages.at(-1).code })
	).headers
		.get("set-cookie")
		.split(";")[0];
	assert.equal(
		(await post(mf, { action: "profile", name: "Synthetic Admin" }, admin))
			.status,
		303,
	);
	async function join(email, name) {
		assert.equal(
			(await post(mf, { action: "invite", email }, admin)).status,
			303,
		);
		const cookie = (
			await post(mf, { action: "verify", code: mf.messages.at(-1).code })
		).headers
			.get("set-cookie")
			.split(";")[0];
		assert.equal(
			(await post(mf, { action: "profile", name }, cookie)).status,
			303,
		);
		return cookie;
	}
	const member = await join("member@example.test", "Synthetic Member");
	const leaver = await join("leaver@example.test", "Synthetic Leaver");
	// A pending invitation that is never redeemed.
	assert.equal(
		(await post(mf, { action: "invite", email: "invited@example.test" }, admin))
			.status,
		303,
	);
	const invitedCode = mf.messages.at(-1).code;
	const idOf = (email) =>
		db.prepare("SELECT id FROM user WHERE email=?").bind(email).first("id");
	const ids = {
		admin: await idOf("admin@example.test"),
		member: await idOf("member@example.test"),
		leaver: await idOf("leaver@example.test"),
	};

	const env = await mf.getBindings();
	const actor = (cookie) =>
		new Request(origin, { method: "POST", headers: { origin, cookie } });
	const seedPost = (cookie, fields, request) => {
		const articles = memberArticles(env, actor(cookie));
		return confirmFixtureSave(request, (input) => articles.save(fields, input));
	};
	const key = () => crypto.randomUUID();
	const image = await memberMedia(env, actor(member)).upload(
		new File([png], "fixture.png", { type: "image/png" }),
		"Synthetic image",
		"",
	);
	const published = await seedPost(
		member,
		{
			title: "Studio pals journal",
			topic: "Studio",
			summary: "Synthetic",
			body: "日本語の本文\n![Studio](asset:" + image + ")",
		},
		{ publish: true, expected: 0, key: key() },
	);
	const draft = await seedPost(
		member,
		{ title: "Private draft", topic: "Studio", summary: "", body: "Draft" },
		{ publish: false, expected: 0, key: key() },
	);
	const leaverPost = await seedPost(
		leaver,
		{ title: "Leaver post", topic: "Studio", summary: "", body: "Kept" },
		{ publish: true, expected: 0, key: key() },
	);
	const feed = "/?view=feed";
	const created = await form(
		feed,
		{ action: "create", name: "Synthetic shelf", visibility: "shared" },
		member,
	);
	assert.equal(created.status, 303);
	const collection = new URL(
		created.headers.get("location"),
		origin,
	).searchParams.get("id");
	assert.equal(
		(
			await form(
				"/?view=post&id=" + published.id,
				{ action: "comment", id: published.id, body: "First note", key: key() },
				admin,
			)
		).status,
		303,
	);

	// Agent tokens for every scope on both protocol resources.
	async function grant(resource, scope, cookie) {
		const verifier = randomBytes(40).toString("base64url");
		const auth = {
			client_id: "notes",
			redirect_uri: redirect,
			resource: origin + resource,
		};
		const path =
			"/oauth/authorize?" +
			new URLSearchParams({
				...auth,
				response_type: "code",
				state: "matrix",
				code_challenge: createHash("sha256")
					.update(verifier)
					.digest("base64url"),
				code_challenge_method: "S256",
				scope,
			});
		const decision = await form(
			path,
			{
				decision: "allow",
				...Object.fromEntries(scope.split(" ").map((s) => [s, "yes"])),
			},
			cookie,
		);
		const link = (await decision.text()).match(/href="(https:[^"]+)"/);
		assert.ok(link, "consent " + resource + " " + scope);
		const code = new URL(link[1].replaceAll("&amp;", "&")).searchParams.get(
			"code",
		);
		const token = await form("/oauth/token", {
			...auth,
			code,
			code_verifier: verifier,
			grant_type: "authorization_code",
		});
		assert.equal(token.status, 200);
		return (await token.json()).access_token;
	}
	const tokens = {};
	for (const resource of ["/api/v1", "/api/mcp"])
		for (const scope of scopes)
			tokens[resource.slice(5) + ":" + scope] = await grant(
				resource,
				scope,
				member,
			);
	tokens["v1:leaver"] = await grant("/api/v1", "read draft publish", leaver);

	// Public reading on, so every published post is open.
	const settings = (action, generation) =>
		form(
			"/?view=public",
			{
				action,
				generation,
				ack: "yes",
			},
			admin,
		);
	assert.equal((await settings("enable", 0)).status, 303);
	const publicArticle = "/public/articles/" + published.id;
	const publicImage = (await (await request(publicArticle)).text()).match(
		/src="(\/public\/images\/[^"]+)"/,
	)[1];

	// Revoke the leaver last so their session and token were live beforehand.
	assert.equal(
		(await post(mf, { action: "revoked", id: ids.leaver }, admin)).status,
		303,
	);
	return {
		mf,
		db,
		origin,
		pass,
		request,
		form,
		cookies: { admin, member, revoked: leaver, anonymous: "" },
		invitedCode,
		ids: {
			...ids,
			published: published.id,
			draft: draft.id,
			leaverPost: leaverPost.id,
			image,
			collection,
			publicArticle,
			publicImage,
		},
		tokens,
	};
}

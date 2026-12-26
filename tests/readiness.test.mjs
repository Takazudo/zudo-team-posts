// The log names the mistake in a setup. A visitor of /ready only sees that there is one.
import assert from "node:assert/strict";
import test from "node:test";
import {
	handle,
	handleProtocol,
} from "../packages/zudo-team-posts/dist/server.js";
import { migrate, seed, worker } from "../scripts/local.mjs";

const origin = "https://team.example.test";
const notes = {
	id: "notes",
	redirect: "https://client.example.test/callback",
	scopes: ["read", "draft"],
};
const setup = (changes = {}, row = { enrolled: 1, hasAdmin: 1 }) => ({
	BETTER_AUTH_URL: origin,
	BETTER_AUTH_SECRET: "0123456789abcdef".repeat(2),
	AGENT_CLIENTS: JSON.stringify([notes]),
	DB: { prepare: () => ({ first: async () => row }) },
	MEDIA: { head: async () => null },
	MAIL: { fetch: async () => new Response() },
	ARTIFACTS: {},
	ARTIFACTS_NAMESPACE: "team-posts",
	...changes,
});
const clients = (...list) => ({ AGENT_CLIENTS: JSON.stringify(list) });

test("the log names what keeps a site from being ready", async (t) => {
	const lines = [];
	t.mock.method(console, "error", (line) => lines.push(line));
	const ask = async (env) => {
		lines.length = 0;
		const response = await handle(new Request(origin + "/ready"), env, "ready");
		assert.equal(await response.text(), "");
		return [response.status, ...lines];
	};
	assert.deepEqual(await ask(setup()), [204]);
	assert.deepEqual(await ask(setup({ AGENT_CLIENTS: undefined })), [204]);
	const guest = { enrolled: 0, hasAdmin: 0 };
	assert.deepEqual(
		await ask(setup({ BOOTSTRAP_EMAIL: "admin@example.test" }, guest)),
		[204],
	);
	const redirect = (address) => clients({ ...notes, redirect: address });
	for (const [env, problem] of [
		[setup({ BETTER_AUTH_URL: "https://other.example.test" }), /^BETTER_AUTH_URL /],
		[setup({ BETTER_AUTH_SECRET: "short" }), /^BETTER_AUTH_SECRET /],
		[setup({ SITE_GATE: "password" }), /^SITE_PASSWORD /],
		[setup({ DB: undefined }), /^DB binding/],
		[setup({ MEDIA: undefined }), /^MEDIA binding/],
		[setup({ MAIL: undefined }), /^MAIL binding/],
		[setup({ MAIL: "login@example.test" }), /^MAIL must/],
		[setup({ ARTIFACTS: undefined }), /^ARTIFACTS binding/],
		[setup({ ARTIFACTS_NAMESPACE: "" }), /^ARTIFACTS_NAMESPACE binding/],
		[setup({}, null), /migration/],
		[setup({}, { enrolled: 1, hasAdmin: 0 }), /administrator/],
		[setup({ BOOTSTRAP_EMAIL: "admin" }, guest), /^BOOTSTRAP_EMAIL /],
		[setup({ AGENT_CLIENTS: "[{" }), /^AGENT_CLIENTS must be a JSON array$/],
		[setup({ AGENT_CLIENTS: "" }), /^AGENT_CLIENTS must be a JSON array$/],
		[setup({ AGENT_CLIENTS: "{}" }), /^AGENT_CLIENTS must be a JSON array$/],
		[setup(clients(null)), /entry 1: id /],
		[setup(clients({ ...notes, id: "my notes" })), /entry 1: id /],
		[setup(clients(notes, notes)), /entry 2: .*same id/],
		[setup(redirect("http://client.example.test/callback")), /entry 1: redirect /],
		[setup(redirect("https://client.example.test/callback?a=1")), /entry 1: redirect /],
		[setup(redirect("https://client.example.test")), /entry 1: redirect /],
		[setup(redirect(undefined)), /entry 1: redirect /],
		[setup(clients({ ...notes, scopes: ["write"] })), /entry 1: scopes /],
		[setup(clients({ ...notes, scopes: [] })), /entry 1: scopes /],
	]) {
		const [status, line, ...more] = await ask(env);
		assert.equal(status, 503, String(problem));
		assert.match(line, /^Not ready: /);
		assert.match(line.slice(11), problem);
		assert.doesNotMatch(line, /example\.test|my notes|login/);
		assert.deepEqual(more, []);
	}
});

test("a mistake in the list of apps is in the log of every app request too", async (t) => {
	const lines = [];
	t.mock.method(console, "error", (line) => lines.push(line));
	const env = setup(clients({ ...notes, scopes: ["write"] }));
	const request = new Request(origin + "/api/mcp", { method: "POST" });
	const response = await handleProtocol(request, env);
	assert.equal(response.status, 503);
	assert.deepEqual(await response.json(), { error: "unavailable" });
	assert.match(
		lines.join("\n"),
		/^Unexpected error [a-f0-9]{8} in POST \/api\/mcp: Error: AGENT_CLIENTS, entry 1: scopes must list read, draft or publish$/,
	);
});

test("members can revoke an app also while the list of apps has a mistake", async (t) => {
	const mf = await worker(false, undefined, []);
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const cookie = await seed(mf, "Yuki Mori");
	await db
		.prepare(
			`INSERT INTO tp_connections(id,member,client,redirect,resource,scopes,challenge,token_digest,expires,ends)
 SELECT ?1,id,'notes','https://client.example.test/callback','https://example.test/api/mcp','read','x','y',?2,?2 FROM user`,
		)
		.bind(crypto.randomUUID(), Date.now() + 60_000)
		.run();
	const url = await mf.ready;
	const env = { ...(await mf.getBindings()), AGENT_CLIENTS: "[{" };
	const open = (path, init) =>
		handleProtocol(
			new Request(new URL(path, url), {
				...init,
				headers: { cookie, origin: url.origin, accept: "text/html" },
			}),
			env,
		);
	const list = await open("/connections");
	assert.equal(list.status, 200);
	const [, id] = (await list.text()).match(/manage=([\w-]+)/);
	const revoked = await open("/connections?manage=" + id, {
		method: "POST",
		body: new URLSearchParams({ confirm: id }),
	});
	assert.match(await revoked.text(), /Access revoked for notes/);
});

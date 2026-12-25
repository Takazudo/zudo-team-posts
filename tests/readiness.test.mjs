// The log names the mistake in a setup. A visitor of /ready only sees that there is one.
import assert from "node:assert/strict";
import test from "node:test";
import {
	handle,
	handleProtocol,
} from "../packages/zudo-team-posts/dist/server.js";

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

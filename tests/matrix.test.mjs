import assert from "node:assert/strict";
import test from "node:test";
import { parseArticle } from "../packages/zudo-team-posts/dist/content.js";
import { matrixFixture } from "./matrix-fixture.mjs";

// Every table runs twice: open site, and behind the site password gate with a
// valid pass. The pass must not change a single answer.
const modes = [
	["", {}],
	[" (gate on, with pass)", { gate: true }],
];
const matrix = (name, body) => {
	for (const [suffix, mode] of modes) test(name + suffix, (t) => body(t, mode));
};

// Rows are [label, path(ids), expectations per role, headings]. A string expectation is
// "status" or "303>/path". Roles without an entry use the row's default. A not-found page
// is headed "Not available", except for the roles in `headings`.
const roles = ["admin", "member", "revoked", "anonymous"];
const signIn = "303>/account";
const member = (overrides = {}) => ({
	admin: 200,
	member: 200,
	revoked: signIn,
	anonymous: signIn,
	...overrides,
});
/** A member's link to something public leads everybody else to its public address. */
const open = (address) =>
	member({ revoked: "303>" + address, anonymous: "303>" + address });
const pages = [
	["home", () => "/", member({ revoked: 200, anonymous: 200 })],
	["feed", () => "/?view=feed", open("/public")],
	[
		"published post",
		(i) => "/?view=post&id=" + i.published,
		open("/public/articles/:id"),
	],
	[
		"the reading address of a member's draft",
		(i) => "/?view=post&id=" + i.draft,
		member({ admin: 404, member: 404 }),
		{ member: "This post is a draft" },
	],
	["drafts", () => "/?view=drafts", member()],
	["new draft", () => "/?view=write", member()],
	[
		"edit own draft only",
		(i) => "/?view=write&id=" + i.draft,
		member({ admin: 404 }),
	],
	["editor settings", () => "/?view=settings", member()],
	["search", () => "/?view=search&q=Studio", member()],
	["starred", () => "/?view=starred", member()],
	["assets", () => "/?view=assets", member()],
	["profile", (i) => "/?view=profile&id=" + i.member, member()],
	[
		"history for editors only",
		(i) => "/?view=history&id=" + i.published,
		member({ admin: 404 }),
	],
	["notifications", () => "/?view=notifications", member()],
	["public reading settings", () => "/?view=public", member({ member: 403 })],
	["team settings", () => "/?view=team", member({ member: 403 })],
	["sign-in settings", () => "/?view=sign-in", member({ member: 403 })],
	["Slack settings", () => "/?view=slack", member({ member: 403 })],
	[
		"shared collection",
		(i) => "/?view=collection&id=" + i.collection,
		member(),
	],
	["private image", (i) => "/?view=media&id=" + i.image, member()],
	[
		"avatar without a chosen image",
		(i) => "/account?image=" + i.member,
		member({ admin: 404, member: 404 }),
	],
	[
		"account",
		() => "/account",
		{ admin: 200, member: 200, revoked: 200, anonymous: 200 },
	],
	["connected apps", () => "/connections", member()],
	[
		"a view that does not exist",
		() => "/?view=nope",
		member({ admin: 404, member: 404 }),
	],
	[
		"public list",
		() => "/public",
		{ admin: 200, member: 200, revoked: 200, anonymous: 200 },
	],
	[
		"public article",
		(i) => i.publicArticle,
		{ admin: 200, member: 200, revoked: 200, anonymous: 200 },
	],
	[
		"public image",
		(i) => i.publicImage,
		{ admin: 200, member: 200, revoked: 200, anonymous: 200 },
	],
];
const statusOf = (response) =>
	response.status === 303
		? "303>" +
			new URL(response.headers.get("location"), "x:/").pathname.replace(
				/[0-9a-f-]{36}$/,
				":id",
			)
		: response.status;

matrix(
	"SSR pages: every role gets its expected status and private headers",
	async (t, mode) => {
		const f = await matrixFixture(t, mode);
		const failures = [];
		for (const [label, path, expected, headings] of pages)
			for (const role of roles) {
				const url = path(f.ids);
				const html = await f.request(url, {
					cookie: f.cookies[role],
					headers: { accept: "text/html" },
				});
				const got = statusOf(html);
				if (got !== expected[role])
					failures.push(`${label} ${role}: ${got} != ${expected[role]}`);
				if (html.headers.get("cache-control") !== "private, no-store")
					failures.push(
						`${label} ${role}: cache ${html.headers.get("cache-control")}`,
					);
				// A denial renders no resource HTML: only the reader's not-found page
				// (#74), the same for hidden and missing, or the page that knows
				// nothing but the status.
				const denial = html.status >= 400 ? await html.clone().text() : "";
				const heading = headings?.[role] ?? "Not available";
				if (
					denial.startsWith("<!doctype") &&
					!denial.includes(`<h1 id="not-found">${heading}</h1>`) &&
					(denial.includes("data-reader=") ||
						!denial.includes('<a href="/">Go to the top page</a>'))
				)
					failures.push(`${label} ${role}: HTML denial`);
				// Machine clients never receive the sign-in redirect.
				if (expected[role] === signIn) {
					const machine = await f.request(url, {
						cookie: f.cookies[role],
						headers: { accept: "application/json" },
					});
					if (machine.status !== 401)
						failures.push(`${label} ${role}: json ${machine.status}`);
					else
						assert.deepEqual(await machine.json(), { error: "unauthorized" });
				}
			}
		assert.deepEqual(failures, []);
	},
);

matrix("HEAD answers exactly like GET, without a body", async (t, mode) => {
	const f = await matrixFixture(t, mode);
	const failures = [];
	for (const [label, path, expected] of pages)
		for (const role of roles)
			for (const accept of ["text/html", "application/json"]) {
				const init = { cookie: f.cookies[role], headers: { accept } };
				const head = await f.request(path(f.ids), { ...init, method: "HEAD" });
				const get = await f.request(path(f.ids), init);
				await get.arrayBuffer();
				if ((await head.text()) !== "")
					failures.push(`${label} ${role} ${accept}: body`);
				for (const name of ["cache-control", "content-type", "location"])
					if (head.headers.get(name) !== get.headers.get(name))
						failures.push(`${label} ${role} ${accept}: ${name}`);
				if (head.status !== get.status)
					failures.push(
						`${label} ${role} ${accept}: ${head.status} != ${get.status}`,
					);
				if (accept === "text/html" && statusOf(head) !== expected[role])
					failures.push(`${label} ${role}: ${statusOf(head)}`);
			}
	for (const path of [
		"/ready",
		"/.well-known/oauth-authorization-server",
		"/.well-known/oauth-protected-resource/api/v1",
	]) {
		const head = await f.request(path, { method: "HEAD" });
		const get = await f.request(path);
		if (head.status !== get.status || (await head.text()) !== "")
			failures.push(`${path}: ${head.status} != ${get.status}`);
	}
	assert.deepEqual(failures, []);
});

const key = () => crypto.randomUUID();
const forms = [
	[
		"star a published post",
		(i) => ["/?view=feed", { action: "star", id: i.published }],
		// The page keeps its place and gets no other one.
		member({ revoked: 401, anonymous: 401, admin: 204, member: 204 }),
	],
	[
		"star a published post on the top page",
		(i) => ["/", { action: "star", id: i.published }],
		member({ revoked: 401, anonymous: 401, admin: 204, member: 204 }),
	],
	[
		"save to a collection",
		(i) => [
			"/?view=feed",
			{ action: "save", id: i.published, collection: i.collection },
		],
		// Only the collection's owner can add to it, even when it is shared.
		member({ revoked: 401, anonymous: 401, admin: 404, member: 204 }),
	],
	[
		"create a collection",
		() => [
			"/?view=feed",
			{ action: "create", name: "Shelf", visibility: "private" },
		],
		member({ revoked: 401, anonymous: 401, admin: 204, member: 204 }),
	],
	[
		"comment",
		(i) => [
			"/?view=post&id=" + i.published,
			{ action: "comment", id: i.published, body: "Matrix note", key: key() },
		],
		// The composer asks for JSON and receives the stored comment.
		member({ revoked: 401, anonymous: 401, admin: 200, member: 200 }),
	],
	[
		"edit profile",
		() => ["/account", { action: "profile", name: "Renamed" }],
		member({ revoked: 401, anonymous: 401, admin: 303, member: 303 }),
	],
	[
		"invite (admin only)",
		() => [
			"/account",
			{ action: "invite", email: `x${Date.now()}@example.test` },
		],
		member({ revoked: 401, anonymous: 401, admin: 303, member: 403 }),
	],
	[
		"change a role (admin only)",
		(i) => ["/account", { action: "member", id: i.member }],
		member({ revoked: 401, anonymous: 401, admin: 303, member: 403 }),
	],
	[
		"public reading settings (admin only)",
		() => ["/?view=public", { action: "disable", generation: 99, ack: "yes" }],
		member({ revoked: 401, anonymous: 401, admin: 409, member: 403 }),
	],
	[
		"rename a collection (its owner only)",
		(i) => [
			"/?view=collection&id=" + i.collection,
			{ action: "rename", id: i.collection, name: "Shelf" },
		],
		member({ revoked: 401, anonymous: 401, admin: 404, member: 204 }),
	],
	[
		"delete a collection (its owner only)",
		(i) => [
			"/?view=collection&id=" + i.collection,
			{ action: "delete-collection", id: i.collection },
		],
		member({ revoked: 401, anonymous: 401, admin: 404, member: 204 }),
	],
];

matrix(
	"form POSTs follow role permissions and reject other origins",
	async (t, mode) => {
		const f = await matrixFixture(t, mode);
		const failures = [];
		for (const [label, build, expected] of forms)
			for (const role of roles) {
				const [path, values] = build(f.ids);
				const res = await f.form(path, values, f.cookies[role], {
					accept: "application/json",
				});
				if (res.status !== expected[role])
					failures.push(`${label} ${role}: ${res.status} != ${expected[role]}`);
				const foreign = await f.form(path, values, f.cookies[role], {
					origin: "https://other.example.test",
				});
				if (foreign.status !== 403)
					failures.push(`${label} ${role}: foreign ${foreign.status}`);
			}
		assert.deepEqual(failures, []);
		// A pending invitation code still works only for its own enrollment.
		assert.equal(
			(await f.form("/account", { action: "verify", code: "0".repeat(32) }))
				.status,
			400,
		);
	},
);

const rest = [
	["catalog", "GET", "/api/v1", null],
	["guide", "GET", "/api/v1/authoring_guide", null],
	["search", "GET", "/api/v1/search?q=Studio", null],
	["fetch published", "GET", (i) => "/api/v1/articles/" + i.published, null],
	["fetch private draft", "GET", (i) => "/api/v1/articles/" + i.draft, null],
	[
		"create draft",
		"POST",
		"/api/v1/create_draft",
		() => ({ key: key(), title: "Agent draft", body: "Body" }),
	],
	[
		"publish new",
		"POST",
		"/api/v1/publish",
		() => ({ key: key(), title: "Agent post", body: "Body" }),
	],
];
// Expected status by token scope; "none" is a request without a token.
const restExpected = {
	catalog: { read: 200, draft: 200, publish: 200, leaver: 401, none: 401 },
	guide: { read: 200, draft: 200, publish: 200, leaver: 401, none: 401 },
	search: { read: 200, draft: 403, publish: 403, leaver: 401, none: 401 },
	"fetch published": {
		read: 200,
		draft: 403,
		publish: 403,
		leaver: 401,
		none: 401,
	},
	"fetch private draft": {
		read: 403,
		draft: 403,
		publish: 403,
		leaver: 401,
		none: 401,
	},
	"create draft": {
		read: 403,
		draft: 200,
		publish: 403,
		leaver: 401,
		none: 401,
	},
	"publish new": {
		read: 403,
		draft: 403,
		publish: 200,
		leaver: 401,
		none: 401,
	},
};

matrix(
	"REST v1 grants exactly the consented scope and drops revoked members",
	async (t, mode) => {
		const f = await matrixFixture(t, mode);
		const failures = [];
		for (const [label, method, path, body] of rest)
			for (const scope of Object.keys(restExpected[label])) {
				const token =
					scope === "none"
						? null
						: f.tokens[scope === "leaver" ? "v1:leaver" : "v1:" + scope];
				const url = typeof path === "function" ? path(f.ids) : path;
				const res = await f.request(url, {
					method,
					headers: {
						...(token ? { Authorization: "Bearer " + token } : {}),
						"Content-Type": "application/json",
					},
					body: body ? JSON.stringify(body()) : undefined,
				});
				if (res.status !== restExpected[label][scope])
					failures.push(
						`${label} ${scope}: ${res.status} != ${restExpected[label][scope]}`,
					);
				const type =
					label === "guide" && res.ok ? "text/markdown" : "application/json";
				if (!res.headers.get("content-type")?.startsWith(type))
					failures.push(
						`${label} ${scope}: ${res.headers.get("content-type")}`,
					);
				if (res.headers.get("cache-control") !== "private, no-store")
					failures.push(`${label} ${scope}: cache`);
			}
		// Scope is checked before the request body.
		const malformed = await f.request("/api/v1/publish", {
			method: "POST",
			headers: {
				Authorization: "Bearer " + f.tokens["v1:read"],
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ unexpected: true }),
		});
		if (malformed.status !== 403)
			failures.push("malformed out of scope " + malformed.status);
		// Tokens are bound to their resource.
		const cross = await f.request("/api/v1/search", {
			headers: { Authorization: "Bearer " + f.tokens["mcp:read"] },
		});
		if (cross.status !== 401)
			failures.push("mcp token on REST " + cross.status);
		const bogus = await f.request("/api/v1", {
			headers: { Authorization: "Bearer not-a-token" },
		});
		if (bogus.status !== 401) failures.push("bogus token " + bogus.status);
		assert.deepEqual(failures, []);
	},
);

matrix(
	"MCP lists and runs only consented tools and validates each one",
	async (t, mode) => {
		const f = await matrixFixture(t, mode);
		const rpc = async (token, method, params, id = 1) => {
			const res = await f.request("/api/mcp", {
				method: "POST",
				headers: {
					Authorization: "Bearer " + token,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
			});
			return {
				status: res.status,
				body: res.status === 200 ? await res.json() : null,
			};
		};
		const call = async (token, name, args) => {
			const { body } = await rpc(token, "tools/call", {
				name,
				arguments: args,
			});
			if (body.error) return { rpc: body.error.code };
			const { text } = body.result.content[0];
			return text.startsWith("{") ? JSON.parse(text) : { text };
		};
		const listed = {};
		for (const scope of ["read", "draft", "publish"])
			listed[scope] = (
				await rpc(f.tokens["mcp:" + scope], "tools/list", {})
			).body.result.tools
				.map((tool) => tool.name)
				.sort();
		assert.deepEqual(listed, {
			read: ["authoring_guide", "fetch", "search"],
			draft: [
				"authoring_guide",
				"create_draft",
				"fetch",
				"list_drafts",
				"update",
			],
			publish: ["authoring_guide", "publish"],
		});
		const all = [
			"authoring_guide",
			"search",
			"list_drafts",
			"fetch",
			"create_draft",
			"update",
			"publish",
		];
		const allowed = listed;
		// Agents may only update drafts their own client created.
		const own = await call(f.tokens["mcp:draft"], "create_draft", {
			key: key(),
			title: "Agent-owned draft",
			body: "Body",
		});
		assert.equal(own.version, 1);
		const foreign = await call(f.tokens["mcp:draft"], "update", {
			id: f.ids.draft,
			expected: 1,
			key: key(),
			title: "Taken over",
			body: "Body",
		});
		assert.equal(foreign.status, 403);
		const valid = {
			authoring_guide: () => ({}),
			search: () => ({ q: "Studio" }),
			list_drafts: () => ({}),
			fetch: (scope) => ({
				id: scope === "draft" ? own.id : f.ids.published,
			}),
			create_draft: () => ({ key: key(), title: "MCP draft", body: "Body" }),
			update: () => ({
				id: own.id,
				expected: 99,
				key: key(),
				title: "Stale",
				body: "Body",
			}),
			publish: () => ({ key: key(), title: "MCP post", body: "Body" }),
		};
		const failures = [];
		for (const scope of Object.keys(allowed))
			for (const tool of all) {
				const permitted = allowed[scope].includes(tool);
				const result = await call(
					f.tokens["mcp:" + scope],
					tool,
					valid[tool](scope),
				);
				// A stale update is a conflict, not a permission failure.
				if (permitted ? result.status === 403 : result.status !== 403)
					failures.push(`${scope} ${tool}: ${JSON.stringify(result)}`);
				// Scope is checked before arguments.
				if (!permitted) {
					const malformed = await call(f.tokens["mcp:" + scope], tool, {
						x: 1,
					});
					if (malformed.status !== 403)
						failures.push(
							`${scope} ${tool} malformed: ${JSON.stringify(malformed)}`,
						);
				}
				const optional = ["authoring_guide", "search", "list_drafts"];
				if (permitted && !optional.includes(tool)) {
					const empty = await call(f.tokens["mcp:" + scope], tool, {});
					if (empty.status !== 400)
						failures.push(`${scope} ${tool} empty: ${JSON.stringify(empty)}`);
				}
			}
		const read = f.tokens["mcp:read"];
		for (const [label, args, status] of [
			["unknown argument", { q: "x", extra: 1 }, 400],
			["wrong type", { q: 5 }, 400],
		]) {
			const result = await call(read, "search", args);
			if (result.status !== status)
				failures.push(label + " " + JSON.stringify(result));
		}
		const fetched = await call(read, "fetch", { id: f.ids.published });
		if (fetched.title !== "Studio pals journal")
			failures.push("fetch " + JSON.stringify(fetched));
		const hidden = await call(read, "fetch", { id: f.ids.draft });
		if (hidden.status !== 404 && hidden.status !== 403)
			failures.push("draft fetch " + JSON.stringify(hidden));
		// The permission for drafts shows nothing but the client's own articles.
		for (const id of [f.ids.published, f.ids.draft]) {
			const other = await call(f.tokens["mcp:draft"], "fetch", { id });
			if (other.error !== "unavailable")
				failures.push("fetch by drafts " + JSON.stringify(other));
		}
		const mine = await call(f.tokens["mcp:draft"], "list_drafts", {});
		if (!mine.items?.some(({ id }) => id === own.id))
			failures.push("list_drafts " + JSON.stringify(mine));
		const unknown = await call(read, "delete_everything", {});
		if (unknown.rpc === undefined && unknown.status === undefined)
			failures.push("unknown tool " + JSON.stringify(unknown));
		const method = await rpc(read, "resources/list", {});
		if (method.body?.error?.code !== -32601)
			failures.push("method " + JSON.stringify(method));
		const get = await f.request("/api/mcp", {
			headers: { Authorization: "Bearer " + read },
		});
		if (get.status !== 405) failures.push("GET mcp " + get.status);
		const anonymous = await f.request("/api/mcp", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		});
		if (anonymous.status !== 401)
			failures.push("anonymous mcp " + anonymous.status);
		assert.deepEqual(failures, []);
	},
);

matrix(
	"OAuth metadata and token endpoint refuse malformed or replayed exchanges",
	async (t, mode) => {
		const f = await matrixFixture(t, mode);
		for (const path of [
			"/.well-known/oauth-authorization-server",
			"/.well-known/oauth-protected-resource/api/v1",
			"/.well-known/oauth-protected-resource/api/mcp",
		]) {
			const res = await f.request(path);
			assert.equal(res.status, 200, path);
			const body = await res.json();
			assert.ok(JSON.stringify(body).includes(f.origin), path);
		}
		for (const [label, values] of [
			["empty", {}],
			["wrong grant", { grant_type: "client_credentials", client_id: "notes" }],
			[
				"unknown code",
				{
					grant_type: "authorization_code",
					client_id: "notes",
					redirect_uri: "https://client.example.test/callback",
					code: "0".repeat(40),
					code_verifier: "a".repeat(43),
					resource: f.origin + "/api/v1",
				},
			],
		]) {
			const res = await f.form("/oauth/token", values);
			assert.equal(res.status, 400, label);
			assert.match(res.headers.get("content-type"), /application\/json/, label);
		}
		const wrongMethod = await f.request("/oauth/token");
		assert.equal(wrongMethod.status, 405);
		assert.equal(wrongMethod.headers.get("allow"), "POST");
		// Consent requires a live member session.
		for (const role of ["revoked", "anonymous"]) {
			const res = await f.request(
				"/oauth/authorize?client_id=notes&response_type=code",
				{ cookie: f.cookies[role], headers: { accept: "text/html" } },
			);
			assert.notEqual(res.status, 200, role);
		}
	},
);

test("gate on, without a pass: every matrix route is closed, machine paths get JSON and only MCP answers its token", async (t) => {
	const f = await matrixFixture(t, { gate: true });
	const bare = (path, init = {}) =>
		fetch(f.origin + path, { redirect: "manual", ...init });
	const failures = [];
	for (const [label, path] of pages)
		for (const role of roles) {
			const cookie = f.cookies[role];
			const html = await bare(path(f.ids), {
				headers: { accept: "text/html", ...(cookie ? { cookie } : {}) },
			});
			if (html.status !== 401)
				failures.push(`${label} ${role}: ${html.status}`);
			const machine = await bare(path(f.ids), {
				headers: { accept: "application/json", ...(cookie ? { cookie } : {}) },
			});
			if (
				machine.status !== 401 ||
				/text\/html/.test(machine.headers.get("content-type") ?? "")
			)
				failures.push(`${label} ${role} json: ${machine.status}`);
		}
	for (const [label, method, path] of rest) {
		const url = typeof path === "function" ? path(f.ids) : path;
		const res = await bare(url, {
			method,
			headers: { Authorization: "Bearer " + f.tokens["v1:publish"] },
		});
		if (res.status !== 401) failures.push(`REST ${label}: ${res.status}`);
	}
	const mcp = await bare("/api/mcp", {
		method: "POST",
		headers: {
			Authorization: "Bearer " + f.tokens["mcp:read"],
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
	});
	if (mcp.status !== 200) failures.push("MCP " + mcp.status);
	const restToken = await bare("/api/mcp", {
		method: "POST",
		headers: { Authorization: "Bearer " + f.tokens["v1:publish"] },
		body: "{}",
	});
	if (restToken.status !== 401) failures.push("MCP " + restToken.status);
	assert.deepEqual(failures, []);
});

// A heading's id is its text. If the page used the same id, its links, labels and
// styles would mean the heading: "Comments" led there, "Timeline" was hidden.
test("no heading in a post can take the id of something on the page around it", async (t) => {
	const { ids, cookies, request } = await matrixFixture(t);
	const post = "/?view=post&id=" + ids.published;
	const history = "/?view=history&id=" + ids.published;
	const given = [];
	for (const [path, ...readers] of [
		[post, "admin", "member"],
		[post + "&save=1", "member"],
		[post + "&comments=2", "member"],
		["/public/articles/" + ids.published, ""],
		[history, "member"],
		[history + "&mode=changes&with=published", "member"],
		[history + "&layout=rows&comment=1", "member"],
	])
		for (const reader of readers) {
			const page = await request(path, { cookie: cookies[reader] });
			assert.equal(page.status, 200, path);
			for (const [, id] of (await page.text()).matchAll(/ id="([^"]+)"/g))
				given.push([id, reader + " " + path]);
		}
	assert.ok(given.some(([id]) => id === "historyScreen") && given.length > 40);
	// No heading gets the first two. Links to the comments that people saved lead to the third.
	const known = ["content", "save", "comments"];
	const taken = given.filter(
		([id]) =>
			!known.includes(id) &&
			!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(id) &&
			parseArticle("# " + id).outline[0]?.id === id,
	);
	assert.deepEqual(taken, []);
});

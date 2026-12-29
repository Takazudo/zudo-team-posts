import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { worker, migrate, post, seed } from "../scripts/local.mjs";

const callback = "/api/auth/callback/google";
const client = "fixture.apps.googleusercontent.com";
const failure = "/account?google=failed";
const encode = (data) =>
	Buffer.from(JSON.stringify(data)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const cookie = (res) =>
	res.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");

test("missing Google credentials preserve email-only sign-in", async (t) => {
	for (const fixture of [
		undefined,
		{ id: client },
		{ secret: "fixture-only" },
	]) {
		const mf = await worker(false, undefined, [], fixture);
		t.after(() => mf.dispose());
		await migrate(await mf.getD1Database("DB"));
		const url = await mf.ready;
		assert.doesNotMatch(
			await (await fetch(new URL("/account", url))).text(),
			/Sign in with Google/,
		);
		assert.equal((await post(mf, { action: "google" })).status, 404);
		assert.equal((await fetch(new URL(callback, url))).status, 404);
	}
});

test("packaged worker: invite-only Google connection, PKCE and Better Auth session", async (t) => {
	const { publicKey, privateKey } = generateKeyPairSync("rsa", {
		modulusLength: 2048,
	});
	const jwk = {
		...publicKey.export({ format: "jwk" }),
		kid: "fixture",
		alg: "RS256",
		use: "sig",
	};
	let expireWhileExchanging;
	let params,
		claims = {},
		exchanges = 0;
	const paths = [];
	const mf = await worker(false, undefined, [], {
		id: client,
		secret: "fixture-only",
		fetch: async (request) => {
			const url = new URL(request.url);
			paths.push(url.origin + url.pathname);
			if (
				url.origin === "https://www.googleapis.com" &&
				url.pathname === "/oauth2/v3/certs"
			)
				return Response.json({ keys: [jwk] });
			if (url.href !== "https://oauth2.googleapis.com/token")
				return new Response(null, { status: 404 });
			exchanges++;
			await expireWhileExchanging?.();
			const form = new URLSearchParams(await request.text());
			assert.equal(form.get("redirect_uri"), origin + callback);
			assert.equal(form.get("client_id"), client);
			assert.equal(
				createHash("sha256")
					.update(form.get("code_verifier"))
					.digest("base64url"),
				params.get("code_challenge"),
			);
			const payload = {
				iss: "https://accounts.google.com",
				aud: client,
				sub: "123456",
				email: "ADMIN@example.test",
				email_verified: true,
				iat: now(),
				exp: now() + 300,
				nonce: params.get("nonce"),
				...claims,
			};
			const data =
				encode({ alg: "RS256", kid: "fixture", typ: "JWT" }) +
				"." +
				encode(payload);
			return Response.json({
				token_type: "Bearer",
				access_token: "unused",
				expires_in: 300,
				id_token:
					data +
					"." +
					sign("RSA-SHA256", Buffer.from(data), privateKey).toString(
						"base64url",
					),
			});
		},
	});
	t.after(() => mf.dispose());
	const { origin } = await mf.ready;
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const get = (url, c = "") =>
		fetch(origin + url, { redirect: "manual", headers: { cookie: c } });
	const start = async (c = "", back = "/") => {
		let connection;
		if (c) {
			const review = "/account?step=google";
			const read = async () => {
				const body = await (await get(review, c)).text();
				const id = body.match(/name="connection" value="([^"]+)"/)?.[1];
				assert.ok(id, "a settings confirmation is present");
				return { id, ready: body.includes('value="connect-google"') };
			};
			assert.equal((await post(mf, { action: "review-begin" }, c)).headers.get("location"), review);
			const first = await read();
			if (!first.ready) {
				const count = mf.messages.length;
				await post(mf, { action: "review-send", connection: first.id }, c);
				assert.equal(mf.messages.length, count + 1);
				const answer = await post(mf, { action: "review-code", connection: first.id, code: mf.messages.at(-1).code }, c);
				assert.equal(answer.headers.get("location"), review);
			}
			const final = await read();
			assert.ok(final.ready);
			connection = final.id;
		}
		const res = await post(mf, c ? { action: "connect-google", connection, back } : { action: "google", back }, c);
		assert.equal(res.status, 303);
		assert.match(res.headers.getSetCookie().join(), /\.state=[^;]+; Max-Age=600;/);
		const target = new URL(res.headers.get("location"));
		assert.equal(target.origin, "https://accounts.google.com");
		params = target.searchParams;
		assert.equal(params.get("redirect_uri"), origin + callback);
		assert.equal(params.get("code_challenge_method"), "S256");
		assert.ok(params.get("state") && params.get("nonce"));
		assert.deepEqual(params.get("scope").split(" ").sort(), [
			"email",
			"openid",
		]);
		const state = params.get("state");
		return (extra = true, answer = { code: "mock-code" }, session = c) =>
			get(
				callback + "?" + new URLSearchParams({ state, ...answer }),
				[session, extra ? cookie(res) : ""].filter(Boolean).join("; "),
			);
	};
	/** `back` is the page that a sign-in keeps. Connecting an account and an answer that was used have none. */
	const denied = async (finish, back) => {
		const result = await finish();
		assert.equal(
			result.headers.get("location"),
			failure + (back ? "&back=" + encodeURIComponent(back) : ""),
			JSON.stringify([...new Set(paths)]),
		);
		assert.doesNotMatch(cookie(result), /session_token/);
	};
	const unconnected = async (finish) => {
		const answer = await finish();
		assert.equal(answer.headers.get("location"), "/account?step=connect");
		assert.doesNotMatch(cookie(answer), /session_token/);
	};
	assert.match(await (await get("/account")).text(), /Sign in with Google/);
	await unconnected(await start());
	assert.equal(
		await db.prepare("SELECT COUNT(*) FROM user").first("COUNT(*)"),
		0,
	);
	assert.equal(
		(
			await fetch(origin + "/account", {
				method: "POST",
				headers: { Origin: "https://other.example.org" },
				body: new URLSearchParams({ action: "google" }),
				redirect: "manual",
			})
		).status,
		403,
	);
	const member = await seed(mf, "Test member");
	await unconnected(await start());
	claims = { email: "other@example.test" };
	await denied(await start(member));
	claims = {};
	// Consent is single use, including when the provider is cancelled or
	// the five-minute deadline passes while the mock provider is answering.
	const no = await start(member);
	await denied(() => no(true, { error: "access_denied" }));
	await denied(no);
	const lateReturn = await start(member);
	const beforeExpiry = exchanges;
	await db.prepare("UPDATE verification SET createdAt=datetime('now','-301 seconds') WHERE identifier LIKE 'oauth:%'").run();
	await denied(lateReturn);
	assert.equal(exchanges, beforeExpiry);
	for (const [change, restore] of [
		["UPDATE verification SET expiresAt=datetime('now','-1 second') WHERE identifier LIKE 'oauth:%'"],
		["UPDATE tp_sign_in SET code=0,password=1", "UPDATE tp_sign_in SET code=1,password=0"],
		["UPDATE user SET emailVerified=0", "UPDATE user SET emailVerified=1"],
		["UPDATE user SET email='other@example.test'", "UPDATE user SET email='admin@example.test'"],
	]) {
		const attempt = await start(member);
		expireWhileExchanging = () => db.prepare(change).run();
		await denied(attempt);
		expireWhileExchanging = undefined;
		if (restore) await db.prepare(restore).run();
	}
	const once = await start(member);
	const linked = await once();
	await denied(once);
	assert.equal(
		linked.headers.get("location"),
		"/account",
		JSON.stringify([...new Set(paths)]),
	);
	assert.match(
		await (await get("/account", member)).text(),
		/Google sign-in connected/,
	);
	// The page can be older than the connection, or than the end of the session.
	for (const [session, place] of [
		[member, "/account"],
		["", "/account?back=%2Faccount"],
	]) {
		const pressed = await post(mf, { action: "connect-google" }, session);
		assert.equal(pressed.headers.get("location"), place);
	}
	assert.equal((await post(mf, { action: "logout" }, member)).status, 303);
	for (const override of [
		{ email_verified: false },
		{ email_verified: "false" },
		{ email: "other@example.test" },
		{ sub: "4567" },
		{ iss: "https://other.example.test" },
		{ aud: "foreign" },
		{ nonce: "wrong" },
		{ exp: now() - 600 },
	]) {
		claims = override;
		if (override.email || override.sub) await unconnected(await start());
		else await denied(await start(), "/");
	}
	claims = {};
	const cancelled = await start("", "/?view=team");
	await denied(() => cancelled(true, { error: "access_denied" }), "/?view=team");
	assert.match(
		await (await get(failure + "&back=%2F%3Fview%3Dteam")).text(),
		/Google sign-in was not completed.*name="back" value="\/\?view=team"/s,
	);
	const finish = await start("", "/?view=team");
	const before = exchanges;
	await denied(() => finish(false), "/?view=team");
	assert.equal(exchanges, before);
	const success = await finish();
	assert.equal(
		success.headers.get("location"),
		"/?view=team",
		JSON.stringify([...new Set(paths)]),
	);
	assert.match(cookie(success), /session_token/);
	assert.equal((await get("/", cookie(success))).status, 200);
	await denied(finish);
	assert.equal(exchanges, before + 1);
	// Two tabs asked. The one that signed in took the state of this browser with it.
	const other = await start("", "/?view=team");
	const late = await other(false, undefined, cookie(success));
	const next = late.headers.get("location");
	assert.equal(next, failure + "&back=%2F%3Fview%3Dteam");
	const told = await (await get(next, cookie(success))).text();
	assert.match(told, /You are already signed in as .*href="\/\?view=team"/s);
	assert.doesNotMatch(told, /Google sign-in was not completed/);
	assert.equal(exchanges, before + 1);
	assert.equal(
		(await (await start("", "//example.org"))()).headers.get("location"),
		"/",
	);
	// Exercise the actual form, CSP header, callback and cookie jar
	// in the repository's Chromium job. Only loopback and mocked Google exist.
	if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
		await post(mf, { action: "invite", email: "browser@example.test" }, cookie(success));
		await post(mf, { action: "verify", code: mf.messages.at(-1).code });
		claims = { email: "browser@example.test", sub: "browser" };
		const { chromium } = await import("playwright");
		const browser = await chromium.launch({
			args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
			executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		});
		try {
			const page = await browser.newPage({
				viewport: { width: 390, height: 844 },
			});
			await page.route("https://accounts.google.com/**", async (route) => {
				const url = new URL(route.request().url());
				if (url.origin !== "https://accounts.google.com") return route.abort();
				params = url.searchParams;
				const dest =
					origin +
					callback +
					"?" +
					new URLSearchParams({
						state: params.get("state"),
						code: "fixture-code",
					});
				return route.fulfill({
					contentType: "text/html",
					body: '<a href="' + dest + '">Continue fixture</a>',
				});
			});
			// Playwright does not intercept the second URL of a redirect.
			// Capture the real POST's 303 and post its destination as a link,
			// so the Google navigation is separately intercepted before DNS.
			await page.route(origin + "/account", async (route) => {
				if (route.request().method() !== "POST" || !new URLSearchParams(route.request().postData()).get("action")?.match(/^(connect-)?google$/)) return route.continue();
				const response = await route.fetch({ maxRedirects: 0 });
				assert.equal(response.status(), 303);
				const destination = new URL(response.headers().location);
				assert.equal(destination.origin, "https://accounts.google.com");
				return route.fulfill({
					status: 200,
					headers: { "set-cookie": response.headers()["set-cookie"] },
					contentType: "text/html",
					body:
						'<a href="' +
						destination.href.replaceAll("&", "&amp;") +
						'">Open fixture</a>',
				});
			});
			const entry = await page.goto(origin + "/account?back=%2F%3Fview%3Dfeed");
			assert.match(
				entry.headers()["content-security-policy"],
				/form-action 'self' https:\/\/accounts\.google\.com/,
			);
			const input = page.getByLabel("Confirmation code");
			const launch = async () => {
				await page.getByRole("button", { name: "Sign in with Google" }).click();
				await page.getByRole("link", { name: "Open fixture" }).click({ timeout: 8000 });
				await page.getByRole("link", { name: "Continue fixture" }).click({ timeout: 8000 });
				await page.getByRole("heading", { name: "Connect Google?" }).waitFor({ timeout: 8000 });
			};
			await launch();
			await page.getByRole("button", { name: "Email me a code" }).click();
			await input.waitFor({ timeout: 8000 });
			assert.equal(mf.messages.at(-1).email, "browser@example.test");
			const firstCode = mf.messages.at(-1).code;
			const focused = async selector => {
				await page.locator(selector + ":focus").waitFor({ timeout: 8000 });
			};
			await input.fill("wrong");
			await input.press("Enter");
			await focused('[name="code"][aria-invalid="true"][aria-describedby~="feedback"]');
			await db.prepare("UPDATE tp_sign_in SET code=0,password=1").run();
			await input.fill(firstCode);
			await input.press("Enter");
			await focused('[role="alert"]');
			assert.match(await page.getByRole("alert").innerText(), /no longer available/);
			const password = page.getByLabel("Team password");
			await password.fill("not the team password");
			await password.press("Enter");
			await focused('[name="password"][aria-invalid="true"][aria-describedby="feedback"]');
			await db.prepare("UPDATE tp_sign_in SET code=1,password=0").run();
			await password.fill("not the team password");
			await password.press("Enter");
			await focused('[role="alert"]');
			await page.getByRole("button", { name: "Cancel and return to sign-in" }).click();
			const email = page.getByLabel("Email", { exact: true });
			const ask = async () => {
				await email.fill("browser@example.test");
				await page.getByRole("button", { name: "Email me a code" }).click();
				await page.getByText(/Wait at least a minute/).waitFor({ timeout: 8000 });
			};
			const deliveries = mf.messages.length;
			await ask();
			assert.equal(mf.messages.length, deliveries);
			assert.doesNotMatch(await page.locator("main").innerText(), /on its way/);
			await page.getByRole("link", { name: "Back to sign-in" }).click();
			await db.prepare("UPDATE tp_codes SET expires=expires-61").run();
			await ask();
			assert.equal(mf.messages.length, deliveries + 1);
			const ordinary = page.getByLabel("Sign-in or invitation code");
			await ordinary.fill(mf.messages.at(-1).code);
			await ordinary.press("Enter");
			await page.waitForURL(origin + "/?view=feed", { timeout: 8000 });
			assert.equal(await db.prepare("SELECT count(*) n FROM account WHERE accountId='browser'").first("n"), 0);
			await page.context().clearCookies();
			await page.goto(origin + "/account?back=%2F%3Fview%3Dfeed");
			await launch();
			await db.prepare("UPDATE verification SET expiresAt=datetime('now','-1 hour') WHERE identifier LIKE 'tp-connect:%'").run();
			await page.getByRole("button", { name: "Email me a code" }).click();
			await focused('[role="alert"]');
			const recover = page.getByRole("link", { name: "Return to sign-in" });
			assert.equal(await recover.getAttribute("href"), "/account?back=%2F%3Fview%3Dfeed");
			await recover.click();
			await launch();
			await db.prepare("UPDATE tp_sign_in SET google=0").run();
			await page.getByRole("button", { name: "Email me a code" }).click();
			await focused('[role="alert"]');
			await db.prepare("UPDATE tp_sign_in SET google=1").run();
			await recover.click();
			await launch();
			await page.getByRole("button", { name: "Email me a code" }).click();
			await input.waitFor({ timeout: 8000 });
			await input.fill(mf.messages.at(-1).code);
			await input.press("Enter");
			await page.waitForURL(origin + "/?view=feed", { timeout: 8000 });
			assert.equal((await page.request.get(origin + "/")).status(), 200);
			// The account page reuses the same controls and submits a separate
			// consent after verification. No credentials enter the captured DOM.
			await page.context().clearCookies();
			claims = { email: "settings@example.test", sub: "settings" };
			await post(mf, { action: "invite", email: claims.email }, cookie(success));
			const joined = await post(mf, { action: "verify", code: mf.messages.at(-1).code });
			const [name] = cookie(joined).split(";");
			const [sessionName, sessionValue] = name.split("=");
			await page.context().addCookies([{ name: sessionName, value: sessionValue, url: origin }]);
			await page.goto(origin + "/account");
			const connect = page.getByRole("button", { name: "Connect Google", exact: true });
			await connect.press("Enter");
			await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
			await page.waitForURL(origin + "/account#sign-in");
			await connect.press("Enter");
			await page.getByRole("button", { name: "Email me a code" }).press("Enter");
			assert.equal(await input.getAttribute("autocomplete"), "one-time-code");
			await input.fill("invalid");
			await input.press("Enter");
			await focused('[name="code"][aria-invalid="true"][aria-describedby~="feedback"]');
			await input.fill(mf.messages.at(-1).code);
			await input.press("Enter");
			await page.getByText(claims.email, { exact: true }).waitFor({ timeout: 8000 });
			await connect.press("Enter");
			await page.getByRole("link", { name: "Open fixture" }).click({ timeout: 8000 });
			await page.getByRole("link", { name: "Continue fixture" }).click({ timeout: 8000 });
			await page.getByText("Google sign-in connected").waitFor({ timeout: 8000 });
		} finally {
			claims = {};
			await browser.close();
		}
	}
	const stale = await start();
	await db
		.prepare("UPDATE verification SET value=json_set(value,'$.expiresAt',0)")
		.run();
	await denied(stale, "/");
	const expired = await start();
	await db
		.prepare("UPDATE verification SET expiresAt=datetime('now','-1 hour')")
		.run();
	await denied(expired, "/");
	assert.deepEqual(
		await db
			.prepare("SELECT accessToken,idToken,refreshToken FROM account")
			.first(),
		{ accessToken: null, idToken: null, refreshToken: null },
	);
	// A genuine invited member can connect, but does not gain admin privileges.
	const admin = cookie(success);
	await post(mf, { action: "invite", email: "peer@example.test" }, admin);
	const invited = cookie(
		await post(mf, { action: "verify", code: mf.messages.at(-1).code }),
	);
	claims = { email: "peer@example.test" };
	await denied(await start(invited)); // the Google subject is already linked
	claims = { email: "peer@example.test", sub: "654321" };
	// The session is valid at the start and at callback entry. Model its
	// ordinary deadline passing while the mocked provider exchanges the code.
	const peerId = await db
		.prepare("SELECT id FROM user WHERE email='peer@example.test'")
		.first("id");
	const expiring = await start(invited);
	expireWhileExchanging = async () => {
		await db
			.prepare(
				"UPDATE session SET expiresAt=datetime('now','-1 second') WHERE userId=?",
			)
			.bind(peerId)
			.run();
	};
	await denied(expiring);
	expireWhileExchanging = undefined;
	assert.equal(
		await db
			.prepare("SELECT COUNT(*) AS n FROM account WHERE userId=?")
			.bind(peerId)
			.first("n"),
		0,
	);
	assert.equal((await get("/", admin)).status, 200);
	await post(mf, { action: "request", email: "peer@example.test" });
	const refreshed = cookie(
		await post(mf, { action: "verify", code: mf.messages.at(-1).code }),
	);
	const interrupted = await start(refreshed);
	await post(mf, { action: "logout" }, refreshed);
	await denied(interrupted);
	// The email code route limits reissuance; age the synthetic consumed code.
	await db
		.prepare("UPDATE tp_codes SET expires=0 WHERE email='peer@example.test'")
		.run();
	await post(mf, { action: "request", email: "peer@example.test" });
	const peer = cookie(
		await post(mf, { action: "verify", code: mf.messages.at(-1).code }),
	);
	assert.equal(
		(await (await start(peer))()).headers.get("location"),
		"/account",
	);
	const asPeer = cookie(await (await start())());
	assert.equal((await get("/", asPeer)).status, 200);
	assert.equal(
		(
			await post(
				mf,
				{ action: "invite", email: "another@example.test" },
				asPeer,
			)
		).status,
		403,
	);
	const pending = await start();
	const id = await db
		.prepare("SELECT id FROM user WHERE email='peer@example.test'")
		.first("id");
	assert.equal((await post(mf, { action: "revoked", id }, admin)).status, 303);
	assert.equal((await get("/", asPeer)).status, 401);
	await unconnected(pending);
});

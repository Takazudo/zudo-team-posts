import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import adapter from "../ops/isolated/mail/worker.js";
import { migrate, post, seed, worker } from "../scripts/local.mjs";
import {
	codeLife,
	invitationLife,
	lifetime,
	maskedCode,
	renderMail,
	requestLanguage,
} from "../packages/zudo-team-posts/dist/mail.js";

const code = "0123456789abcdef".repeat(2);
const origin = "https://team.example.org";
const make = (fields) =>
	renderMail({
		kind: "invite",
		language: "en",
		origin,
		code,
		inviter: "Rin Mori",
		...fields,
	});

test("invitation text in both languages", () => {
	const en = make();
	assert.equal(en.subject, "Rin Mori invited you to zudo-team-posts");
	assert.equal(
		en.text,
		`Join your team on zudo-team-posts

Rin Mori invited you to join the team at team.example.org as a member. zudo-team-posts is where the team writes, shares and finds its notes and articles.

Join the team:
https://team.example.org/account#code=${code}

The button opens the site with your code filled in. Press Continue there to finish.

If the button does not work, open this page and enter the code:
https://team.example.org/account

${code}

The code works once, within 7 days after this email was sent.

If you were not expecting an invitation from Rin Mori, you can ignore this email. Keep the code to yourself.

zudo-team-posts · team.example.org`,
	);
	const ja = make({ language: "ja", inviter: "森 凛", siteGate: true });
	assert.equal(
		ja.subject,
		"森 凛さんから zudo-team-posts への招待が届いています",
	);
	assert.equal(
		ja.text,
		`zudo-team-posts に招待されています

森 凛さんが、あなたを team.example.org のチームにメンバーとして招待しました。zudo-team-posts は、チームのメモや記事を書いて共有し、あとから探せる場所です。

チームに参加する:
https://team.example.org/account#code=${code}

ボタンを押すと、コードが入力された状態でサイトが開きます。そこで「Continue」を押すと完了です。

サイトを開くと、最初に共有パスワードの入力を求められます。パスワードは招待した人に確認してください。そのあとコードが入力されていない場合は、下のコードを入力してください。

ボタンが使えない場合は、次のページを開いてコードを入力してください。
https://team.example.org/account

${code}

コードは1回だけ使えます。有効期限はメールの送信から7日間です。

森 凛さんからの招待に心当たりがない場合は、このメールを無視してください。コードは他の人に教えないでください。

zudo-team-posts · team.example.org`,
	);
	assert.match(make({ siteGate: true }).text, /asks for a shared password/);
	assert.doesNotMatch(en.text, /password/);
});

test("every mail is complete, self-contained and in one language", () => {
	assert.equal(codeLife, 900);
	assert.equal(invitationLife, 604800);
	assert.deepEqual(
		[lifetime(900), lifetime(86400), lifetime(604800, "ja")],
		["15 minutes", "1 day", "7日間"],
	);
	const subjects = new Set();
	for (const kind of ["invite", "login", "reset", "bootstrap"]) {
		const path = kind === "reset" ? "/account?step=reset&sent=1" : "/account";
		const shown = path.replace("&", "&amp;");
		for (const language of ["en", "ja"]) {
			const mail = make({ kind, language, inviter: undefined });
			subjects.add(mail.subject);
			assert.match(
				mail.html,
				new RegExp(`^<!doctype html><html lang="${language}">`),
			);
			for (const part of [mail.text, mail.html]) {
				assert.ok(
					part
						.replaceAll("&amp;", "&")
						.includes(`${origin}${path}#code=${code}`),
				);
				assert.match(
					part,
					kind === "invite" ? /7 days|7日間/ : /15 minutes|15分/,
				);
			}
			// Nothing to load, run or track.
			assert.doesNotMatch(
				mail.html,
				/<(?:script|img|link|iframe|form)|url\(|@import|@font-face|\son\w+=/i,
			);
			assert.deepEqual(
				[...new Set(mail.html.match(/https?:\/\/[^"<#]+/g))],
				[origin + shown],
			);
			assert.doesNotMatch(mail.html + mail.text, /undefined|null/);
			if (language === "en")
				assert.doesNotMatch(
					mail.subject + mail.text,
					/[\u3040-\u30ff\u4e00-\u9fff]/,
				);
			else {
				const words = mail.text
					.replaceAll(/https?:\S+/g, "")
					.replace(code, "")
					.match(/[a-z][a-z.-]{2,}/gi);
				assert.deepEqual([...new Set(words)].sort(), [
					...(kind === "reset" ? [] : ["Continue"]),
					"team.example.org",
					"zudo-team-posts",
				]);
			}
		}
	}
	assert.equal(subjects.size, 8);
});

test("a sign-in mail leads to the place that can use its code", () => {
	for (const language of ["en", "ja"]) {
		const sign = (more) => make({ kind: "login", language, ...more });
		const gate = /shared password|共有パスワード/;
		assert.doesNotMatch(sign({ siteGate: false }).text, gate);
		const gated = sign({ siteGate: true });
		// The page of an MCP client waits for the code, so no link may use it up.
		const waiting = sign({ siteGate: true, waiting: true });
		for (const part of ["text", "html"]) {
			assert.match(gated[part], gate);
			assert.ok(waiting[part].includes(code));
			assert.doesNotMatch(waiting[part], /https?:|#code=|<a /);
			assert.match(
				waiting[part],
				language === "en"
					? /on the page where you asked for it/
					: /コードをリクエストしたページ/,
			);
		}
	}
});

test("a name cannot add markup, lines or direction changes", () => {
	const name = `<b>"Rin" & 'Co'</b>\r\nBcc: x@example.org\u2028\u202e森`;
	const mail = make({ inviter: name });
	const line = `<b>"Rin" & 'Co'</b> Bcc: x@example.org 森`;
	assert.equal(mail.subject, line + " invited you to zudo-team-posts");
	assert.ok(mail.text.includes(line));
	assert.ok(
		mail.html.includes(
			"&lt;b&gt;&quot;Rin&quot; &amp; &#39;Co&#39;&lt;/b&gt; Bcc: x@example.org 森",
		),
	);
	assert.ok(!mail.html.includes("<b>"));
	assert.ok(make({ inviter: "😀".repeat(400) }).subject.length <= 200);
	assert.equal(
		make({ inviter: " \n " }).subject,
		"An administrator invited you to zudo-team-posts",
	);
	assert.match(make({ inviter: "", language: "ja" }).subject, /^管理者から /);
});

test("Japanese only when the browser ranks it above English", () => {
	for (const [header, language] of [
		[null, "en"],
		["", "en"],
		["ja", "ja"],
		["ja-JP,ja;q=0.9,en;q=0.8", "ja"],
		["en-US,en;q=0.9,ja;q=0.8", "en"],
		["en;q=0.5, ja;q=0.7", "ja"],
		["fr, ja;q=0.2", "ja"],
		["ja;q=0, fr", "en"],
		["ja;q=junk,en;q=0.1", "en"],
		["jav,de", "en"],
	])
		assert.equal(
			requestLanguage(
				new Request(origin, {
					headers: header === null ? {} : { "Accept-Language": header },
				}),
			),
			language,
			header,
		);
});

test("the mail Worker sends the mail unchanged and still takes the old fields", async () => {
	const sent = [];
	const env = {
		APP_ORIGIN: origin,
		FROM: "sender@example.test",
		TO: "min@example.test",
		OUTBOUND: { send: async (mail) => sent.push(mail) },
	};
	const deliver = async (message) => {
		const response = await adapter.fetch(
			new Request("https://mail.internal/code", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(message),
			}),
			env,
		);
		return [response.status, response.headers.get("X-Team-Posts-Handoff")];
	};
	const old = { email: env.TO, code, origin };
	const mail = make({ language: "ja", inviter: "森 凛" });
	assert.deepEqual(await deliver({ ...old, ...mail }), [204, "accepted"]);
	assert.deepEqual(sent.pop(), { from: env.FROM, to: env.TO, ...mail });
	assert.deepEqual(await deliver(old), [204, "accepted"]);
	assert.deepEqual(sent.pop(), {
		from: env.FROM,
		to: env.TO,
		subject: "zudo-team-posts sign-in code",
		text: `Enter ${code} at ${origin}/account within 15 minutes.`,
	});
	const full = { ...old, ...mail };
	for (const bad of [
		null,
		{ ...old, subject: mail.subject },
		{ ...full, bcc: "x@example.test" },
		{ ...full, origin: "https://other.example.org" },
		{ ...full, email: "other@example.test" },
		{ ...full, subject: "" },
		{ ...full, subject: "One\nTwo" },
		{ ...full, subject: "x".repeat(201) },
		{ ...full, subject: 1 },
		{ ...full, text: "" },
		{ ...full, html: "<p>no code</p>" },
		{ ...full, html: mail.html + "x".repeat(65536) },
	])
		assert.deepEqual(await deliver(bad), [400, "rejected"]);
	assert.equal(sent.length, 0);
});

test("the mail sent is the mail previewed, and only its masked copy is kept", async (t) => {
	for (const gate of [undefined, { password: "synthetic gate passphrase" }])
		await t.test(gate ? "behind the site password" : "open site", async (t) => {
			const logged = [];
			for (const name of ["log", "warn", "error", "info"])
				t.mock.method(console, name, (...args) => logged.push(args.join(" ")));
			const mf = await worker(false, undefined, [], undefined, gate);
			t.after(() => mf.dispose());
			const url = await mf.ready;
			const db = await mf.getD1Database("DB");
			await migrate(db);
			let pass = "";
			const request = (path, { cookie = "", ...init } = {}) =>
				fetch(new URL(path, url), {
					redirect: "manual",
					...init,
					headers: {
						Origin: url.origin,
						Accept: "text/html",
						Cookie: [pass, cookie].filter(Boolean).join("; "),
						...init.headers,
					},
				});
			if (gate) {
				const entry = await request("/__site-gate", {
					method: "POST",
					body: new URLSearchParams({ password: gate.password, next: "/" }),
				});
				pass = entry.headers.get("set-cookie").split(";")[0];
			}
			const send = (fields, cookie, headers) =>
				request("/account", {
					method: "POST",
					body: new URLSearchParams(fields),
					cookie,
					headers,
				});
			const enroll = async () => {
				const res = await send({
					action: "verify",
					code: mf.messages.at(-1).code,
				});
				assert.equal(res.status, 303);
				return res.headers
					.getSetCookie()
					.find((c) => c.includes("session"))
					.split(";")[0];
			};

			// The first administrator, then a member's sign-in, by browser language.
			await send({ action: "request", email: "admin@example.test" }, "", {
				"Accept-Language": "ja,en;q=0.5",
			});
			assert.equal(
				mf.messages.at(-1).subject,
				"zudo-team-posts の管理者登録コード",
			);
			const admin = await enroll();
			assert.equal(
				(await send({ action: "profile", name: `森 "凛" <Rin>` }, admin))
					.status,
				303,
			);

			const page = async (cookie = admin, headers) =>
				(
					await request("/account?section=invitations", { cookie, headers })
				).text();
			const decode = (html) =>
				html.replace(
					/&(amp|lt|gt|quot|#39|#x27);/g,
					(_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[name] ?? "'",
				);
			const views = (html, id) => {
				const dialog = html.slice(html.indexOf(`<dialog id="${id}"`));
				return [
					...dialog
						.slice(0, dialog.indexOf("</dialog>"))
						.matchAll(
							/<strong lang="(\w+)">(.*?)<\/strong>.*?src="([^"]+)".*?<pre lang="\w+">(.*?)<\/pre>/gs,
						),
				].map(([, language, subject, src, text]) => ({
					language,
					subject: decode(subject),
					src: decode(src),
					text: decode(text),
				}));
			};
			const checked = (html, id) =>
				/value="(\w+)" checked/.exec(
					html.slice(html.indexOf(`<dialog id="${id}"`)),
				)?.[1];

			// Without an earlier invitation the browser's language is the start.
			assert.equal(
				checked(
					await page(admin, { "Accept-Language": "ja" }),
					"invite-dialog",
				),
				"ja",
			);
			assert.equal(checked(await page(), "invite-dialog"), "en");

			for (const language of ["en", "ja"]) {
				const preview = views(await page(), "invite-dialog").find(
					(v) => v.language === language,
				);
				const document = await request(preview.src, { cookie: admin });
				assert.equal(document.status, 200);
				const html = await document.text();
				assert.ok(html.includes(maskedCode));
				assert.match(
					document.headers.get("content-security-policy"),
					/^default-src 'none'; style-src 'unsafe-inline'; .*frame-ancestors 'self'; sandbox$/,
				);
				assert.equal(
					document.headers.get("cache-control"),
					"private, no-store",
				);

				const email = language + "@example.test";
				const reply = await send(
					{
						action: "invite",
						email,
						...(language === "en" ? {} : { language }),
					},
					admin,
				);
				assert.equal(reply.status, 303);
				const message = mf.messages.at(-1);
				const mask = (text) => text.replaceAll(message.code, maskedCode);
				assert.equal(message.subject, preview.subject);
				assert.equal(mask(message.text), preview.text);
				assert.equal(mask(message.html), html);
				assert.equal(
					html.includes("共有パスワード"),
					!!gate && language === "ja",
				);

				const row = await db
					.prepare("SELECT * FROM tp_invitations WHERE email=?")
					.bind(email)
					.first();
				assert.deepEqual(
					[row.language, row.mail_subject, row.mail_text, row.mail_html],
					[language, preview.subject, preview.text, html],
				);
				assert.equal(row.expires - row.issued, invitationLife);
				// The next invitation starts with the language used last.
				assert.equal(checked(await page(), "invite-dialog"), language);
			}

			// What was sent stays as sent after the inviter changes their name.
			const { id } = await db
				.prepare("SELECT id FROM tp_invitations WHERE email='ja@example.test'")
				.first();
			const before = await (
				await request("/account?mail=" + id, { cookie: admin })
			).text();
			await send({ action: "profile", name: "New Name" }, admin);
			const list = await page();
			const [kept] = views(list, "email-" + id);
			assert.match(kept.subject, /^森 "凛" <Rin>さんから/);
			assert.equal(
				await (await request(kept.src, { cookie: admin })).text(),
				before,
			);
			assert.match(views(list, "invite-dialog")[0].subject, /^New Name /);

			// A resend keeps the language unless another one is chosen.
			await db.prepare("UPDATE tp_invitations SET issued=issued-61").run();
			assert.equal(checked(await page(), "resend-" + id), "ja");
			const code = mf.messages.at(-1).code;

			// Unknown languages and ids, and people who may not look.
			for (const [path, status] of [
				["/account?mail=fr", 400],
				["/account?mail=constructor", 400],
				["/account?mail=" + "0".repeat(32), 404],
				["/account?mail=", 200],
			])
				assert.equal(
					(await request(path, { cookie: admin })).status,
					status,
					path,
				);
			const count = mf.messages.length;
			const refused = await send(
				{ action: "invite", email: "fr@example.test", language: "fr" },
				admin,
			);
			assert.equal(refused.status, 400);
			assert.match(await refused.text(), /Choose English or Japanese/);
			assert.equal(mf.messages.length, count);
			for (const path of ["/account?mail=ja", "/account?mail=" + id]) {
				const guest = await request(path);
				assert.equal(guest.status, 303);
				assert.match(guest.headers.get("location"), /^\/account\?back=/);
				const head = await request(path, { cookie: admin, method: "HEAD" });
				assert.equal(head.status, 200);
				assert.match(head.headers.get("content-security-policy"), /; sandbox$/);
			}

			// Neither the database nor a page nor a log has a code.
			const codes = mf.messages.map((m) => m.code);
			const tables = (
				await db
					.prepare(
						"SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
					)
					.all()
			).results;
			const stored = [];
			for (const { name } of tables)
				stored.push(
					JSON.stringify(
						(await db.prepare(`SELECT * FROM "${name}"`).all()).results,
					),
				);
			const everything = stored.join() + (await page()) + logged.join();
			for (const secret of codes) assert.ok(!everything.includes(secret));

			// Joining works days later; a member then sees no mails.
			await db
				.prepare(
					"UPDATE tp_codes SET expires=expires-604000 WHERE kind='invite'",
				)
				.run();
			const join = await send({ action: "verify", code });
			assert.equal(join.status, 303);
			const member = join.headers
				.getSetCookie()
				.find((c) => c.includes("session"))
				.split(";")[0];
			for (const path of ["/account?mail=ja", "/account?mail=" + id])
				assert.equal((await request(path, { cookie: member })).status, 403);
			const own = await page(member);
			assert.doesNotMatch(own, /mail-dialog|View email/);

			// The public form answers the same whatever happens behind it.
			const answers = [];
			for (const [email, language] of [
				["ja@example.test", "ja"],
				["ja@example.test", "en"],
				["nobody@example.test", "ja"],
			]) {
				const res = await send({ action: "request", email }, "", {
					"Accept-Language": language,
				});
				answers.push([
					res.status,
					res.headers.get("location"),
					await res.text(),
				]);
			}
			assert.deepEqual(answers[1], answers[0]);
			assert.deepEqual(answers[2], answers[0]);
			assert.equal(mf.messages.length, count + 1);
			assert.equal(
				mf.messages.at(-1).subject,
				"zudo-team-posts のサインインコード",
			);
		});
});

test("migration 0013 keeps invitations in both directions", async (t) => {
	const mf = await worker();
	t.after(() => mf.dispose());
	const db = await mf.getD1Database("DB");
	await migrate(db);
	const admin = await seed(mf, "Rin Mori");
	const steps = (file) =>
		readFileSync("packages/zudo-team-posts/migrations/" + file, "utf8")
			.split("\n-- next\n")
			.map((sql) => db.prepare(sql));
	const down = () =>
		db.batch([
			...steps("0013.down.sql"),
			db.prepare("DELETE FROM tp_migrations WHERE id='0013'"),
		]);
	const ready = async () =>
		(await fetch(new URL("/ready", await mf.ready))).status;
	const trigger = () =>
		db
			.prepare("SELECT sql FROM sqlite_schema WHERE name='tp_invite_issue'")
			.first("sql");
	await down();
	assert.equal(await ready(), 503);
	assert.ok(
		readFileSync(
			"packages/zudo-team-posts/migrations/0007.sql",
			"utf8",
		).includes(await trigger()),
	);
	// An invitation of the version before, still pending while the schema changes.
	await db
		.prepare(
			"INSERT INTO tp_codes SELECT 'old','old@example.test','invite',id,unixepoch()+900,NULL FROM tp_members",
		)
		.run();
	const old = () =>
		db
			.prepare(
				"SELECT id,issued,expires,handoff,cancelled FROM tp_invitations WHERE email='old@example.test'",
			)
			.first();
	const pending = await old();
	assert.equal(pending.expires - pending.issued, 900);
	await migrate(db);
	assert.equal(await ready(), 204);
	assert.deepEqual(await old(), pending);
	const list = async () =>
		(
			await fetch(new URL("/account?section=invitations", await mf.ready), {
				headers: { Cookie: admin },
			})
		).text();
	assert.doesNotMatch(await list(), /View email/);
	assert.equal(
		(await post(mf, { action: "invite", email: "new@example.test" }, admin))
			.status,
		303,
	);
	assert.equal((await list()).match(/>View email</g).length, 1);
	const { code } = mf.messages.at(-1);
	await down();
	await migrate(db);
	assert.doesNotMatch(await list(), /View email/);
	// 0007 dates a code from its end, so a further rollback puts a 7-day one in the future.
	await down();
	await db
		.prepare(
			"UPDATE tp_invitations SET issued=expires-900 WHERE email LIKE 'new@%'",
		)
		.run();
	await migrate(db);
	assert.equal(
		await db
			.prepare(
				"SELECT count(*) AS n FROM tp_invitations WHERE issued>unixepoch()",
			)
			.first("n"),
		0,
	);
	assert.equal((await post(mf, { action: "verify", code })).status, 303);
});

test("Google confirmation mail returns to the requesting page in both languages", () => {
	for (const language of ["en", "ja"]) {
		const mail = make({ kind: "connect", language });
		assert.match(mail.subject, /Google/);
		for (const body of [mail.text, mail.html]) {
			assert.match(body, /Google/);
			assert.match(body, language === "ja" ? /連携の開始から15分/ : /15 minutes of starting the connection/);
			assert.ok(body.includes(code));
			assert.doesNotMatch(body, /\/account|#code=/);
		}
	}
});

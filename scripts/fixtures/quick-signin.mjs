// tp-local-quick-signin: local development helper only. It lives outside the
// runtime package, the example Worker and the initializer template, and
// tests/fixtures.test.mjs proves the packed tarballs and a generated app
// do not contain it.
// It signs a synthetic identity in through the product's own mail-code form
// and hands the resulting Better Auth cookie to the browser. Cookies ignore
// ports, so a cookie set here for 127.0.0.1 is sent to the local Worker.
import { createServer } from "node:http";
import { post } from "../local.mjs";
import { people } from "./studio-pals.mjs";

const signable = ["admin", "member", "editor"];

export async function signIn(mf, who) {
	const person = people[who];
	if (!signable.includes(who) || !person) throw Error("Unknown identity");
	const before = mf.messages.length;
	await post(mf, { action: "request", email: person.email });
	const message = mf.messages
		.slice(before)
		.find((m) => m.email === person.email);
	if (!message) throw Error("No code issued for " + who);
	const verified = await post(mf, { action: "verify", code: message.code });
	if (verified.status !== 303) throw Error("Sign-in failed " + verified.status);
	return verified.headers.getSetCookie();
}

const html = (s) =>
	s.replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);

/**
 * Starts the helper on a loopback port and returns its URL. With `google`
 * (googleSimulation()), it also completes Google sign-in and connection.
 */
export async function quickSignIn(mf, { google, slack } = {}) {
	const target = new URL(await mf.ready);
	if (target.hostname !== "127.0.0.1")
		throw Error("Quick sign-in is loopback only");
	const server = createServer(async (req, res) => {
		const url = new URL(req.url, "http://127.0.0.1");
		const who = /^\/as\/(\w+)$/.exec(url.pathname)?.[1];
		const [, mode, viaGoogle] =
			/^\/google\/(as|connect)\/(\w+)$/.exec(url.pathname) ?? [];
		try {
			if (req.method === "GET" && url.pathname === "/") {
				const rows = Object.entries(people)
					.map(([k, p]) =>
						signable.includes(k)
							? `<li><a href="/as/${k}">${html(p.name)}</a> (${p.role}, ${p.email})</li>`
							: `<li>${html(p.name ?? p.email)} (${p.role}, cannot sign in)</li>`,
					)
					.join("");
				const googleRows = google
					? `<h2>Google sign-in (simulated)</h2><p>Connect while signed in, then sign out and use Google.</p><ul>${signable
							.map(
								(k) =>
									`<li>${html(people[k].name)}: <a href="/google/connect/${k}">connect</a> · <a href="/google/as/${k}">sign in with Google</a></li>`,
							)
							.join("")}</ul>`
					: "";
				const slackRows = slack
					? `<h2>Slack sink</h2><ul>${slack
							.map(
								(d) =>
									`<li>${d.message ? `#${html(d.message.channel)} ${html(d.message.text)} <a href="${html(d.message.link)}">open</a>` : ""} (${html(d.status)})</li>`,
							)
							.join("")}</ul>`
					: "";
				res.writeHead(200, {
					"Content-Type": "text/html; charset=utf-8",
					"Cache-Control": "no-store",
				});
				res.end(
					`<!doctype html><meta charset="utf-8"><title>Local quick sign-in</title><h1>Local quick sign-in</h1><p>Synthetic identities for this local fixture only. Guests: open <a href="${target.origin}/public">${target.origin}/public</a> in a private window.</p><ul>${rows}</ul>${googleRows}${slackRows}`,
				);
				return;
			}
			if (req.method === "GET" && who) {
				const cookies = await signIn(mf, who);
				res.writeHead(303, {
					Location: target.origin + "/",
					"Set-Cookie": cookies,
					"Cache-Control": "no-store",
				});
				res.end();
				return;
			}
			if (req.method === "GET" && google && viaGoogle) {
				if (!signable.includes(viaGoogle)) throw Error("Unknown identity");
				const { location, cookies } = await google.consent(
					mf,
					viaGoogle,
					mode === "connect" ? (req.headers.cookie ?? "") : "",
				);
				res.writeHead(303, {
					Location: location,
					"Set-Cookie": cookies,
					"Cache-Control": "no-store",
				});
				res.end();
				return;
			}
			res.writeHead(404).end();
		} catch (error) {
			res
				.writeHead(400, { "Content-Type": "text/plain" })
				.end(String(error.message));
		}
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	mf.quickSignIn = server;
	return `http://127.0.0.1:${server.address().port}/`;
}

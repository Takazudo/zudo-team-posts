// Local Google sign-in simulation for the fixture dev server (same mocked
// provider as tests/google.test.mjs). The packaged Worker keeps its real
// Better Auth Google flow; only its outbound fetch to Google is answered here,
// and the browser's visit to accounts.google.com is replaced by the
// quick sign-in helper, which completes the callback with a mock code.
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { post } from "../local.mjs";
import { people } from "./studio-pals.mjs";

const encode = (data) =>
	Buffer.from(JSON.stringify(data)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
export const googleClient = "fixture.apps.googleusercontent.com";
export const callback = "/api/auth/callback/google";

/** Pass the result to worker() as its googleFixture. */
export function googleSimulation() {
	const { publicKey, privateKey } = generateKeyPairSync("rsa", {
		modulusLength: 2048,
	});
	const jwk = {
		...publicKey.export({ format: "jwk" }),
		kid: "fixture",
		alg: "RS256",
		use: "sig",
	};
	const codes = new Map();
	return {
		id: googleClient,
		secret: "fixture-only",
		async fetch(request) {
			const url = new URL(request.url);
			if (url.href === "https://www.googleapis.com/oauth2/v3/certs")
				return Response.json({ keys: [jwk] });
			if (url.href !== "https://oauth2.googleapis.com/token")
				throw Error("Local fixture blocks outbound requests");
			const code = new URLSearchParams(await request.text()).get("code");
			const claims = codes.get(code);
			codes.delete(code);
			if (!claims)
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			const data =
				encode({ alg: "RS256", kid: "fixture", typ: "JWT" }) +
				"." +
				encode({
					iss: "https://accounts.google.com",
					aud: googleClient,
					email_verified: true,
					iat: now(),
					exp: now() + 300,
					...claims,
				});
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
		/**
		 * Starts the product's own Google form action (sign in, or connect with
		 * `cookie`) and returns the callback URL plus the state cookies, as if
		 * Google had approved `who`. `extra` adds or replaces identity claims.
		 */
		async consent(mf, who, cookie = "", extra = {}) {
			const person = people[who];
			if (!person) throw Error("Unknown identity");
			const res = await post(
				mf,
				{ action: cookie ? "connect-google" : "google", back: "/" },
				cookie,
			);
			const location = res.headers.get("location") ?? "";
			if (
				res.status !== 303 ||
				!location.startsWith("https://accounts.google.com/")
			)
				throw Error("Google start failed " + res.status);
			const params = new URL(location).searchParams;
			const code = randomUUID();
			codes.set(code, {
				sub: "fixture-" + who,
				email: person.email,
				nonce: params.get("nonce"),
				...extra,
			});
			const target = new URL(callback, await mf.ready);
			target.search = new URLSearchParams({ state: params.get("state"), code });
			return { location: target.href, cookies: res.headers.getSetCookie() };
		},
	};
}

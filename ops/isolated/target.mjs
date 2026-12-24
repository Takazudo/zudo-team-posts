export const fixture = {
	app: "tp-isolated-app",
	mail: "tp-isolated-mail",
	origin: "https://isolated.example.test",
	database: "00000000-0000-4000-8000-000000000001",
	bucket: "tp-isolated-media",
	artifacts: "tp-isolated-artifacts",
	bootstrap: true,
	sender: "sender@example.test",
	recipient: "admin@example.test",
	production: {
		app: "production-app",
		mail: "production-mail",
		origin: "https://production.example.test",
		database: "00000000-0000-4000-8000-000000000002",
		bucket: "production-media",
		artifacts: "production-artifacts",
	},
};
const domain = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function canonical(origin) {
	if (
		typeof origin !== "string" ||
		!origin.startsWith("https://") ||
		!domain.test(origin.slice(8))
	)
		return false;
	return new URL(origin).origin === origin;
}
function mailbox(address) {
	if (typeof address !== "string" || address.length > 254) return false;
	const [local, host, ...extra] = address.split("@");
	return (
		!extra.length &&
		/^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*$/.test(local) &&
		domain.test(host)
	);
}
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const firstInstall = {
	app: fixture.app,
	mail: fixture.mail,
	origin: fixture.origin,
	database: fixture.database,
	bucket: fixture.bucket,
	artifacts: fixture.artifacts,
	bootstrap: false,
	mailMode: "disabled",
	production: { status: "absent" },
};
function exact(value, shape) {
	return (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		Object.keys(value).length === Object.keys(shape).length &&
		Object.keys(shape).every((k) => Object.hasOwn(value, k))
	);
}
function disjoint(p, resources) {
	if (exact(p, firstInstall.production)) return p.status === "absent";
	return (
		exact(p, fixture.production) &&
		canonical(p.origin) &&
		typeof p.database === "string" &&
		uuid.test(p.database) &&
		Object.values(p).every(
			(x) =>
				typeof x === "string" &&
				x.trim() &&
				x === x.trim() &&
				!resources.includes(x.toLowerCase()),
		)
	);
}
export function validate(input, synthetic = false) {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw Error("Incomplete isolated inventory");
	const {
		googleSignIn = false,
		siteGate = "off",
		siteGateLimitNamespace,
		...t
	} = input;
	if (typeof googleSignIn !== "boolean")
		throw Error("googleSignIn must be true or false");
	// The password itself is a Worker secret and never part of the inventory.
	if (
		siteGate === "password"
			? typeof siteGateLimitNamespace !== "string" ||
				!/^[1-9][0-9]{0,9}$/.test(siteGateLimitNamespace)
			: siteGate !== "off" || siteGateLimitNamespace !== undefined
	)
		throw Error(
			"siteGate must be off, or password with siteGateLimitNamespace",
		);
	const disabled = exact(t, firstInstall);
	const {
		app,
		mail,
		origin,
		database,
		bucket,
		artifacts,
		bootstrap,
		sender,
		recipient,
		production,
	} = t;
	const names = [app, mail, bucket, artifacts];
	const envelope = disabled ? [] : [sender, recipient];
	if (
		(googleSignIn && disabled) ||
		(disabled
			? t.mailMode !== "disabled" || bootstrap !== false
			: !exact(t, fixture) ||
				!mailbox(sender) ||
				!mailbox(recipient) ||
				sender === recipient) ||
		names.some(
			(n) =>
				typeof n !== "string" ||
				!/^tp-isolated-[a-z0-9-]{1,48}[a-z0-9]$/.test(n),
		) ||
		new Set(names).size !== names.length ||
		typeof database !== "string" ||
		!uuid.test(database) ||
		!canonical(origin) ||
		typeof bootstrap !== "boolean" ||
		!disjoint(production, [...names, database, origin]) ||
		(!synthetic &&
			(database === fixture.database ||
				[origin, ...envelope].some((x) => x.endsWith(".test"))))
	)
		throw Error("Incomplete or overlapping isolated inventory");
	return {
		...t,
		googleSignIn,
		siteGate,
		...(siteGate === "password" ? { siteGateLimitNamespace } : {}),
	};
}

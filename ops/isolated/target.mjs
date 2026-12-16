export const fixture = {
	app: "tp-isolated-app",
	mail: "tp-isolated-mail",
	origin: "https://isolated.example.test",
	database: "00000000-0000-4000-8000-000000000001",
	bucket: "tp-isolated-media",
	bootstrap: true,
	sender: "sender@example.test",
	recipient: "admin@example.test",
	production: {
		app: "production-app",
		mail: "production-mail",
		origin: "https://production.example.test",
		database: "00000000-0000-4000-8000-000000000002",
		bucket: "production-media",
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
export function validate(t, synthetic = false) {
	const {
		app,
		mail,
		origin,
		database,
		bucket,
		bootstrap,
		sender,
		recipient,
		production,
	} = t;
	const names = [app, mail, bucket];
	if (
		Object.keys(t).sort().join() !== Object.keys(fixture).sort().join() ||
		names.some(
			(n) =>
				typeof n !== "string" ||
				!/^tp-isolated-[a-z0-9-]{1,48}[a-z0-9]$/.test(n),
		) ||
		new Set(names).size !== 3 ||
		typeof database !== "string" ||
		!uuid.test(database) ||
		!canonical(origin) ||
		typeof bootstrap !== "boolean" ||
		!mailbox(sender) ||
		!mailbox(recipient) ||
		sender === recipient ||
		!production ||
		Object.keys(production).sort().join() !==
			Object.keys(fixture.production).sort().join() ||
		!canonical(production.origin) ||
		!uuid.test(production.database) ||
		Object.values(production).some(
			(x) =>
				typeof x !== "string" ||
				!x.trim() ||
				x !== x.trim() ||
				[...names, database, origin].includes(x.toLowerCase()),
		) ||
		(!synthetic &&
			(database === fixture.database ||
				[origin, sender, recipient].some((x) => x.endsWith(".test"))))
	)
		throw Error("Incomplete or overlapping isolated inventory");
	return t;
}

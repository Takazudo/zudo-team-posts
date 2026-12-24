const reply = (status, handoff) =>
	new Response(null, {
		status,
		headers: { "Cache-Control": "no-store", "X-Team-Posts-Handoff": handoff },
	});

const limit = 65536;
async function smallJson(body) {
	const chunks = [];
	let size = 0;
	for await (const chunk of body) {
		size += chunk.byteLength;
		if (size > limit) throw Error("Body too large");
		chunks.push(chunk);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
// The app makes the whole mail and shows it to the sender, so it goes out unchanged.
function readyMail({ subject, text, html, code }) {
	return (
		typeof subject === "string" &&
		subject.trim() !== "" &&
		subject.length <= 200 &&
		!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(subject) &&
		[text, html].every(
			(part) => typeof part === "string" && part.includes(code),
		)
	);
}

export default {
	async fetch(request, env) {
		if (env.MAIL_MODE === "disabled") return reply(503, "rejected");
		if (
			request.method !== "POST" ||
			request.url !== "https://mail.internal/code" ||
			request.headers.get("content-type") !== "application/json"
		)
			return reply(400, "rejected");
		let message;
		try {
			message = await smallJson(request.body);
		} catch {
			return reply(400, "rejected");
		}
		const fields = message ? Object.keys(message).sort().join() : "";
		// Apps before 0.14.0 send only these three. They stay accepted, so either
		// side can be deployed or rolled back first.
		const plain = fields === "code,email,origin";
		if (
			(!plain && fields !== "code,email,html,origin,subject,text") ||
			typeof message.code !== "string" ||
			!/^[a-f0-9]{32}$/.test(message.code) ||
			!env.APP_ORIGIN ||
			message.origin !== env.APP_ORIGIN ||
			!env.TO ||
			message.email !== env.TO ||
			(!plain && !readyMail(message))
		)
			return reply(400, "rejected");
		// Only a separately installed transport can accept a delivery.
		if (!env.FROM || typeof env.OUTBOUND?.send !== "function")
			return reply(503, "rejected");
		try {
			await env.OUTBOUND.send({
				from: env.FROM,
				to: env.TO,
				...(plain
					? {
							subject: "zudo-team-posts sign-in code",
							text: `Enter ${message.code} at ${env.APP_ORIGIN}/account within 15 minutes.`,
						}
					: {
							subject: message.subject,
							text: message.text,
							html: message.html,
						}),
			});
			return reply(204, "accepted");
		} catch {
			// The provider may have accepted the message before the acknowledgement was lost.
			return reply(503, "unknown");
		}
	},
};

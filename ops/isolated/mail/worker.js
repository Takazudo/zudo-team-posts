const reply = (status) =>
	new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export default {
	async fetch(request, env) {
		if (env.MAIL_MODE === "disabled") return reply(503);
		if (
			request.method !== "POST" ||
			request.url !== "https://mail.internal/code" ||
			request.headers.get("content-type") !== "application/json"
		)
			return reply(400);
		let message;
		try {
			message = await request.json();
		} catch {
			return reply(400);
		}
		if (
			!message ||
			Object.keys(message).sort().join() !== "code,email,origin" ||
			typeof message.code !== "string" ||
			!/^[a-f0-9]{32}$/.test(message.code) ||
			!env.APP_ORIGIN ||
			message.origin !== env.APP_ORIGIN ||
			!env.TO ||
			message.email !== env.TO
		)
			return reply(400);
		// Only a separately installed transport can accept a delivery.
		if (!env.FROM || typeof env.OUTBOUND?.send !== "function")
			return reply(503);
		try {
			await env.OUTBOUND.send({
				from: env.FROM,
				to: env.TO,
				subject: "Team Posts sign-in code",
				text: `Enter ${message.code} at ${env.APP_ORIGIN}/account within 15 minutes.`,
			});
			return reply(204);
		} catch {
			return reply(503);
		}
	},
};

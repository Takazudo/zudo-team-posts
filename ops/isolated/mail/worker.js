const reply = (status, handoff) =>
	new Response(null, {
		status,
		headers: { "Cache-Control": "no-store", "X-Team-Posts-Handoff": handoff },
	});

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
			message = await request.json();
		} catch {
			return reply(400, "rejected");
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
			return reply(400, "rejected");
		// Only a separately installed transport can accept a delivery.
		if (!env.FROM || typeof env.OUTBOUND?.send !== "function")
			return reply(503, "rejected");
		try {
			await env.OUTBOUND.send({
				from: env.FROM,
				to: env.TO,
				subject: "zudo-team-posts sign-in code",
				text: `Enter ${message.code} at ${env.APP_ORIGIN}/account within 15 minutes.`,
			});
			return reply(204, "accepted");
		} catch {
			// The provider may have accepted the message before the acknowledgement was lost.
			return reply(503, "unknown");
		}
	},
};

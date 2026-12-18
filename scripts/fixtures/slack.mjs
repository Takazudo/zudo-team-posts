// Local Slack sink: drains the notification outbox through the runtime's own
// first-publication simulation (simulateNext + FakeNotifications, see
// docs/notification-simulation.md). No Slack client or network is involved.
import { resolve } from "node:path";

const runtime = resolve("packages/zudo-team-posts/dist/server.js");

// simulateNext only accepts this receipt shape: seconds.microseconds.
const receipt = () => {
	const ms = Date.now();
	return `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1000).padStart(6, "0")}`;
};

/** Delivers every due outbox row; returns [{status, message?}] in order. */
export async function drainSlack(mf) {
	const { FakeNotifications, simulateNext } = await import(runtime);
	const env = await mf.getBindings();
	const delivered = [];
	for (;;) {
		const sink = new FakeNotifications([
			{ outcome: "accepted", timestamp: receipt() },
		]);
		const status = await simulateNext(env, sink);
		if (status === "idle" || status === "unavailable") return delivered;
		delivered.push({ status, message: sink.messages[0] });
	}
}

export const formatSlack = ({ status, message }) =>
	message
		? `Slack #${message.channel} (${status})\n  ${message.text.replaceAll("\n", "\n  ")}\n  ${message.link}`
		: `Slack outbox row ${status}`;

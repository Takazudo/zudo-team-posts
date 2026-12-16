import type { Bindings, Delivery } from "@takazudo/zudo-team-posts/server";
export interface LocalEnv extends Bindings {
	DB: D1Database;
	MEDIA: R2Bucket;
	ASSETS: Fetcher;
}
export function fakeDelivery() {
	const messages: { channel: "mail" | "slack"; text: string }[] = [];
	const sinks: Delivery = {
		async mail(text) {
			messages.push({ channel: "mail", text });
		},
		async slack(text) {
			messages.push({ channel: "slack", text });
		},
	};
	return { messages, sinks };
}

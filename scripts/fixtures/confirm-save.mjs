import { setTimeout as pause } from "node:timers/promises";

// Synthetic setup only. When Git may already have the commit, follow the
// editor's retry schedule with the same request, including its original key.
export async function confirmFixtureSave(request, send, wait = pause) {
	for (let attempt = 0; ; attempt++) {
		try {
			return await send(request);
		} catch (error) {
			if (error?.code !== "checking" || attempt >= 3) throw error;
			await wait(1000 * 2 ** attempt);
		}
	}
}

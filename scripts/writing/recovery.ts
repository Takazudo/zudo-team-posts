import type { Fields } from "./merge.js";
import type { SyncOp } from "./sync.js";

export interface RecoveryCopy {
	tab: string;
	post: string;
	revision: number;
	/** The version of the text. Up to 0.21.0 null stood for the one of the draft. */
	base: number | null;
	/** The version of the draft on the server. Up to 0.21.0 there was none. */
	drafted?: number;
	acked: Fields;
	current: Fields;
	unsent?: SyncOp | null;
	selection?: { anchor: number; head: number };
	scrollTop?: number;
	expanded?: boolean;
	at: number;
}
export type Context = "article";

/** Recovery copies belong to one installation origin, member, post and editing context. */
export function recoveryPrefix(member: string, origin = location.origin) {
	return (
		"team-posts:recovery:" +
		encodeURIComponent(origin) +
		":" +
		encodeURIComponent(member) +
		":"
	);
}
function tabId() {
	const name = "team-posts:tab";
	try {
		let id = sessionStorage.getItem(name);
		if (!id) {
			id = crypto.randomUUID();
			sessionStorage.setItem(name, id);
		}
		return id;
	} catch {
		return crypto.randomUUID();
	}
}
export const newDraftId = () => "new-" + crypto.randomUUID();
export const isNewDraft = (post: string) => /^new-[0-9a-f-]{36}$/.test(post);

export function recovery(
	member: string,
	context: Context = "article",
	storage: Storage = localStorage,
) {
	const prefix = recoveryPrefix(member);
	const tab = tabId();
	const keyOf = (post: string, owner = tab) =>
		prefix + encodeURIComponent(post) + ":" + context + ":" + owner;
	function list(post?: string) {
		const copies: (RecoveryCopy & { key: string })[] = [];
		try {
			for (let i = 0; i < storage.length; i++) {
				const key = storage.key(i);
				if (!key?.startsWith(prefix) || !key.includes(":" + context + ":"))
					continue;
				try {
					const value = JSON.parse(storage.getItem(key) ?? "null");
					if (
						value &&
						typeof value.post === "string" &&
						(post === undefined || value.post === post)
					)
						copies.push({ ...value, key });
				} catch {}
			}
		} catch {}
		return copies.sort((a, b) => b.at - a.at);
	}
	return {
		tab,
		list,
		write(copy: Omit<RecoveryCopy, "tab" | "at">) {
			try {
				storage.setItem(
					keyOf(copy.post),
					JSON.stringify({ ...copy, tab, at: Date.now() }),
				);
				return true;
			} catch {
				return false;
			}
		},
		remove(post: string, owner = tab) {
			try {
				storage.removeItem(keyOf(post, owner));
			} catch {}
		},
		removeKey(key: string) {
			try {
				if (key.startsWith(prefix)) storage.removeItem(key);
			} catch {}
		},
		/** Remember where a new draft went, for a reload that still names its local id. */
		forward(from: string, to: string) {
			try {
				storage.setItem(prefix + "forward:" + from, Date.now() + " " + to);
			} catch {}
		},
		forwarded(from: string) {
			let to: string | null = null;
			try {
				for (let i = storage.length - 1; i >= 0; i--) {
					const key = storage.key(i);
					if (!key?.startsWith(prefix + "forward:")) continue;
					const [at, id] = (storage.getItem(key) ?? "").split(" ");
					if (key === prefix + "forward:" + from) to = id || null;
					else if (!(Number(at) > Date.now() - 86400000)) storage.removeItem(key);
				}
			} catch {}
			return to;
		},
		/** Move this tab's copy after a new draft received its server id. */
		rename(from: string, to: string) {
			try {
				const value = storage.getItem(keyOf(from));
				storage.removeItem(keyOf(from));
				if (value)
					storage.setItem(
						keyOf(to),
						JSON.stringify({ ...JSON.parse(value), post: to }),
					);
			} catch {}
		},
	};
}

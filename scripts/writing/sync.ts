import type { Fields } from "./merge.js";
import type { RecoveryCopy } from "./recovery.js";

export type SyncState =
	| "synced"
	| "saving"
	| "local"
	| "syncing"
	| "offline"
	| "error";
export interface SyncOp {
	id: string;
	revision: number;
	fields: Fields;
	key: string;
	base?: number;
}
/** Nobody is signed in any more, or somebody else is. */
export type Away = "signed-out" | "other";
export type SyncRefusal = "network" | "stale" | "denied" | "invalid" | Away;
export type SyncOutcome =
	| { ok: true; id: string; revision: number }
	/** `why` is the server's sentence about a text that it doesn't accept. */
	| { ok: false; reason: SyncRefusal; why?: string };
export interface SyncHost {
	read(): Fields;
	send(op: SyncOp): Promise<SyncOutcome>;
	/**
	 * Asks, without sending any text, whether the member of this page is signed in,
	 * and after lost access also for the post.
	 */
	present(): Promise<"" | "network" | "denied" | Away>;
	/** Persist the local recovery copy; false when storage is unavailable. */
	store(): boolean;
	/** Drop the local recovery copy after the server acknowledged everything. */
	clear(): void;
	/** Refresh the server draft and reconcile; resolves true when a retry may follow. */
	stale(): Promise<boolean>;
	delay(): number;
	online(): boolean;
	state(state: SyncState, detail: string): void;
	key(): string;
}
export const localDelay = 500;
export const maxDelay = 60000;
/** The copy on the device is no help: a post that was deleted or isn't shared any more can't be opened. */
export const lostAccess = "Access lost. Copy your changes before you leave this page.";
const same = (a: Fields, b: Fields) =>
	a.title === b.title &&
	a.summary === b.summary &&
	a.topic === b.topic &&
	a.body === b.body;
const empty = (f: Fields) => !f.title && !f.summary && !f.topic && !f.body;
/** Whether a draft of the server is this backup, whose answer is late or got lost. */
export const arrived = (
	op: SyncOp | null | undefined,
	draft: { revision: number; fields: Fields },
) => !!op && draft.revision === op.revision + 1 && same(op.fields, draft.fields);

/**
 * Working-draft autosave: a local recovery copy after a short pause, a server
 * write after the chosen delay (bounded by maxDelay while typing), no unchanged
 * writes, and a retry of the exact request after an unknown outcome.
 */
export class Autosave {
	id: string;
	revision: number;
	acked: Fields;
	/** The post was deleted, so nothing of it is sent or kept any more. */
	ended = false;
	/** The version that the text is based on. */
	basis: number;
	/** The version that the draft on the server is based on. */
	base: number;
	#started = 0;
	#acked = 0;
	#retry: SyncOp | null = null;
	#localTimer: ReturnType<typeof setTimeout> | undefined;
	#serverTimer: ReturnType<typeof setTimeout> | undefined;
	#firstChange = 0;
	#inflight: Promise<void> | null = null;
	#waiting = false;
	#composing = false;
	#stored = true;
	/**
	 * denied: cleared once the post is there again; conflict: the member is reviewing concurrent edits;
	 * rejected/stale: the server refused the write, cleared by Sync now or a Save,
	 * and rejected also by the next edit;
	 * signed-out/other: cleared once the member of this page is signed in again.
	 */
	#halted: "" | "denied" | "conflict" | "rejected" | "stale" | Away = "";
	/** The text that the server didn't accept, and why. */
	#refused: { fields: Fields; why: string } | null = null;
	#failures = 0;
	#stale = 0;
	#current: SyncState = "synced";
	#detail = "";
	readonly host: SyncHost;
	readonly now: () => number;
	constructor(
		host: SyncHost,
		start: { id: string; revision: number; fields: Fields; base: number },
		now: () => number = Date.now,
	) {
		this.host = host;
		this.now = now;
		this.id = start.id;
		this.revision = start.revision;
		this.acked = start.fields;
		this.basis = this.base = start.base;
	}
	get status() {
		return this.#current;
	}
	/** The sentence that explains the status, if it needs one. */
	get detail() {
		return this.#detail;
	}
	get halted() {
		return this.#halted;
	}
	/** Why the server doesn't accept the text, if it said so. */
	get why() {
		return (this.#halted === "rejected" && this.#refused?.why) || "";
	}
	/** The text changed while its refusal was on the way, so that says nothing about it now. */
	get #corrected() {
		return (
			this.#halted === "rejected" &&
			!!this.#refused &&
			!same(this.host.read(), this.#refused.fields)
		);
	}
	/** True while the member of this page is not signed in. */
	get away() {
		return this.#halted === "signed-out" || this.#halted === "other";
	}
	/** Nothing is sent until the server says that this is over. */
	get #barred() {
		return this.away || this.#halted === "denied";
	}
	/** True while edits exist that the server has not acknowledged. */
	get pending() {
		return (
			!this.ended &&
			(!!this.#retry ||
				this.basis !== this.base ||
				!same(this.host.read(), this.acked))
		);
	}
	#emit(state: SyncState, detail = "") {
		this.#current = state;
		this.#detail = detail;
		this.host.state(state, detail);
	}
	/** Where the text is as long as the server doesn't have it. */
	get kept() {
		return this.#stored
			? "Your changes are kept on this device."
			: "Your changes are only on this page, so keep it open.";
	}
	#report() {
		const { kept } = this;
		if (this.#halted === "denied") return this.#emit("error", lostAccess);
		if (this.#halted === "signed-out")
			return this.#emit("error", "You’re signed out. " + kept);
		if (this.#halted === "other")
			return this.#emit("error", "Someone else is signed in now. " + kept);
		if (this.#halted === "conflict")
			return this.#emit(
				"error",
				"Somebody saved a newer version. Combine the two to go on.",
			);
		if (this.#halted === "rejected")
			return this.#emit(
				"error",
				this.why
					? this.why + " " + kept
					: "The server refused this change. " + kept + " Back up now to try again.",
			);
		if (this.#halted === "stale")
			return this.#emit(
				"error",
				"This text keeps changing in another tab. Back up now to try again.",
			);
		if (this.#inflight && !this.#waiting) return this.#emit("syncing");
		if (!this.pending) return this.#emit("synced");
		if (!this.#stored)
			return this.#emit(
				"error",
				"This browser can’t keep a copy. Back up before leaving.",
			);
		if (!this.host.online())
			return this.#emit("offline", "Your text is on this device.");
		if (this.#failures)
			return this.#emit("error", "Backing up failed. Trying again soon.");
		this.#emit(this.#localTimer ? "saving" : "local");
	}
	/** For `stale`, when something has to end first. That can take long, and nothing is sent meanwhile. */
	async after(end: Promise<void>) {
		this.#waiting = true;
		this.#report();
		await end;
		this.#waiting = false;
		this.#report();
	}
	setComposing(on: boolean) {
		this.#composing = on;
		if (!on) this.changed();
	}
	/** Call after every local edit. */
	changed() {
		if (this.#halted === "rejected") this.#halted = "";
		clearTimeout(this.#localTimer);
		this.#localTimer = setTimeout(() => {
			this.#localTimer = undefined;
			this.persist();
		}, localDelay);
		if (!this.pending) {
			this.#firstChange = 0;
			this.#cancel();
			this.host.clear();
		} else {
			if (!this.#firstChange) this.#firstChange = this.now();
			// A waiting retry keeps its time: typing would put it off, or past the
			// deadline send it at every key.
			if (!this.#failures || !this.#serverTimer)
				this.#schedule(this.host.delay() * 1000, !this.#barred);
		}
		this.#report();
	}
	#cancel() {
		clearTimeout(this.#serverTimer);
		this.#serverTimer = undefined;
	}
	/** bounded: edit-driven writes honour the maxDelay deadline; failure backoff does not. */
	#schedule(wait: number, bounded: boolean) {
		this.#cancel();
		const deadline =
			bounded && this.#firstChange
				? this.#firstChange + maxDelay - this.now()
				: wait;
		this.#serverTimer = setTimeout(
			() => {
				this.#serverTimer = undefined;
				// A backup that is under way plans the next one at its end.
				if (!this.#inflight) void this.flush();
			},
			Math.max(0, Math.min(wait, deadline)),
		);
	}
	#backoff() {
		this.#schedule(
			Math.min(maxDelay, 2000 * 2 ** (this.#failures - 1)),
			false,
		);
	}
	persist() {
		clearTimeout(this.#localTimer);
		this.#localTimer = undefined;
		if (this.pending) this.#stored = this.host.store();
		else this.host.clear();
		this.#report();
	}
	/** Clear a conflict or revocation hold, e.g. after the user resolved it. */
	resume() {
		this.#halted = "";
		this.#failures = 0;
		this.#stale = 0;
		this.changed();
	}
	/** True when the local recovery copy could not be written. */
	get unstored() {
		return !this.#stored;
	}
	halt(reason: "denied" | "conflict" | Away) {
		this.#halted = reason;
		this.#cancel();
		this.#report();
	}
	/** The request whose outcome is unknown, kept so a reload can replay it. */
	get unsent() {
		return this.#retry;
	}
	/** Replay a request recorded before a reload before sending newer edits. */
	replay(op: SyncOp) {
		this.#retry = op;
		this.changed();
	}
	/** Whether the text already contains this server draft. Without one, it is the newest version. */
	knows(remote: { revision: number; base: number }) {
		return remote.revision === this.revision && (!!remote.revision || remote.base === this.base);
	}
	/**
	 * The text has this draft of the server now, and with it the version of the draft. A newer
	 * version stays, and so does the older one of a text that was put back. After the database was
	 * restored to an earlier point, the version of the text may be gone.
	 */
	adopt(draft: { revision: number; fields: Fields; base: number; head: number }) {
		if (arrived(this.#retry, draft)) this.base = this.#retry?.base ?? this.base;
		if (this.basis >= this.base) this.basis = Math.max(this.basis, draft.base);
		this.basis = Math.min(this.basis, draft.head);
		this.revision = draft.revision;
		this.acked = draft.fields;
		this.base = draft.base;
		this.#retry = null;
		this.#report();
	}
	/** The text is based on this version now. The next backup says so. */
	rebased(version: number) {
		this.basis = version;
		this.#report();
	}
	/** The draft was saved as this version, here or on another device of the member. */
	saved(version: number) {
		if (this.basis === this.base) this.basis = version;
		this.base = version;
	}
	/**
	 * Goes back to what the page knew when it wrote this copy. Without a draft, a copy of 0.21.0
	 * doesn't say its version, and the server refuses 0.
	 */
	restore(copy: Omit<RecoveryCopy, "post" | "tab" | "at">, base: number) {
		this.revision = copy.revision;
		this.acked = copy.acked;
		this.base = copy.drafted ?? (copy.revision && base);
		this.basis = copy.base ?? this.base;
		this.#retry = copy.unsent ?? null;
	}
	/** Whether the server has everything up to a flush that began after `before` others. */
	#holds(before: number) {
		return !this.pending || (this.#acked > before && this.basis === this.base);
	}
	/**
	 * Send pending edits now. Resolves once the server acknowledged the edits
	 * current at the time of the call, or when that is impossible right now.
	 * What is typed meanwhile waits for its own pause: on a slow line, one backup
	 * would follow the other as long as somebody types.
	 */
	async flush(before = this.#started): Promise<boolean> {
		if (this.#inflight) {
			await this.#inflight;
			return this.#holds(before) || this.flush(before);
		}
		this.#cancel();
		if (this.#barred)
			return (await this.#returned()) ? this.flush(before) : !this.pending;
		if (this.#corrected) this.#halted = "";
		if (this.#halted || this.#composing) {
			this.#report();
			return !this.pending;
		}
		if (!this.pending) {
			this.host.clear();
			this.#firstChange = 0;
			this.#report();
			return true;
		}
		const fields = this.host.read();
		if (!this.id && empty(fields) && !this.#retry) {
			this.#report();
			return true;
		}
		// The first write to a post names the version, too.
		const named = this.basis !== this.base || (this.id && !this.revision);
		const order = this.#retry ? 0 : ++this.#started;
		const op: SyncOp = this.#retry ?? {
			id: this.id,
			revision: this.revision,
			fields,
			key: this.host.key(),
			...(named ? { base: this.basis } : {}),
		};
		this.#retry = op;
		// The page can be closed before the answer. The next visit asks how this one went.
		this.#stored = this.host.store();
		let retry = false,
			waits = false;
		this.#inflight = (async () => {
			await null;
			const result = await this.host.send(op);
			if (result.ok) {
				this.#failures = 0;
				this.#stale = 0;
				this.#retry = null;
				this.id = result.id;
				if (order) this.#acked = order;
				// The text may have taken a newer draft while this answer was on its way.
				if (result.revision >= this.revision) {
					this.revision = result.revision;
					this.acked = op.fields;
					if (op.base !== undefined) this.base = op.base;
				}
				retry = this.pending;
				this.#firstChange = retry ? this.now() : 0;
				return;
			}
			if (result.reason === "network") {
				this.#failures++;
				return;
			}
			if (result.reason === "signed-out" || result.reason === "other") {
				this.#failures = 0;
				this.#halted = result.reason;
				return;
			}
			this.#retry = null;
			if (result.reason === "denied") this.#halted = "denied";
			else if (result.reason === "invalid") {
				this.#halted = "rejected";
				this.#refused = { fields: op.fields, why: result.why ?? "" };
				// The next text gets a whole pause, also when somebody has been typing for long.
				this.#firstChange = 0;
			} else if (++this.#stale > 3) this.#halted = "stale";
			else
				try {
					retry = await this.host.stale();
					this.#failures = 0;
					// It can't be merged now. That is no sign of a busy tab, and needs a whole pause.
					waits = !retry;
					if (waits) this.#stale = 0;
				} catch {
					// The newer text didn't come, so this is no better than a lost answer.
					this.#failures++;
					this.#stale = 0;
				}
		})();
		this.#report();
		try {
			await this.#inflight;
		} finally {
			this.#inflight = null;
		}
		if (this.#failures && !this.#halted) {
			this.#backoff();
			this.persist();
			return false;
		}
		if (retry && !this.#holds(before)) return this.flush(before);
		if (this.pending && (!this.#halted || this.#corrected) && !this.#serverTimer)
			this.#schedule(this.host.delay() * 1000, !waits);
		if (!this.pending) this.host.clear();
		else this.persist();
		this.#report();
		return this.#holds(before);
	}
	/**
	 * Backs up what is typed now, and returns the revision that holds it, or null
	 * when that is impossible. What is typed meanwhile doesn't have to be in it.
	 */
	async capture(): Promise<{ revision: number; fields: Fields } | null> {
		if (!(await this.flush())) return null;
		// The revision went with the post.
		if (this.#halted === "denied") return null;
		return { revision: this.revision, fields: this.acked };
	}
	/** Asks whether the member of this page is back, or the post. Nothing else is sent until then. */
	async #returned() {
		this.#inflight = this.host.present().then((refusal) => {
			if (refusal === "network") this.#failures++;
			else {
				this.#failures = 0;
				this.#halted = refusal;
			}
		});
		try {
			await this.#inflight;
		} finally {
			this.#inflight = null;
		}
		if (this.#failures) this.#backoff();
		this.#report();
		return !this.#barred;
	}
	/** Sync now, skipping the backoff and clearing a refusal that needs no review. */
	retryNow() {
		this.#failures = 0;
		if (this.#halted === "rejected" || this.#halted === "stale") {
			this.#halted = "";
			this.#stale = 0;
		}
		return this.flush();
	}
	dispose() {
		clearTimeout(this.#localTimer);
		clearTimeout(this.#serverTimer);
	}
	/** Call after the post was deleted. */
	end() {
		this.ended = true;
		this.dispose();
		this.host.clear();
	}
}

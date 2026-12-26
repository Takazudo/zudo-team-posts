import type { Editor } from "@takazudo/zudo-editor";
import { imageNotation } from "../../packages/zudo-team-posts/src/fields.js";
import { createEditor } from "./editor.js";
import { byId, layout } from "./layout.js";
import { articlePreview, element } from "./preview.js";
import {
	formats,
	hint,
	PictureError,
	pictured,
	prepare,
	unreadable,
	written,
} from "./picture.js";
import { edits, reconcile, type Fields } from "./merge.js";
import { keepPlaces, type Place } from "./places.js";
import {
	load,
	splitLayout,
	watch,
	type EditorPreferences,
} from "./settings.js";
import {
	applyPreferences,
	characters,
	editorSettings,
	position,
} from "./editor-settings.js";
import { isDark, watchDark } from "./scheme.js";
import { arrived, Autosave, lostAccess, type SyncRefusal, type SyncState } from "./sync.js";
import { messages } from "./messages.js";
import { menu, placeUnder } from "./popup.js";
import { isNewDraft, newDraftId, recovery } from "./recovery.js";

type Person = { id: string; name: string };
type State = {
	id: string;
	owner: string;
	coEditors: Person[];
	/** Counts the changes of co-editors. */
	sharing: number;
	head: number;
	base: number;
	revision: number;
	published: number | null;
	fields: Fields;
	publishedFields: Fields | null;
	headFields: Fields | null;
};
type Asset = { id: string; label: string };

const member =
	document.querySelector<HTMLElement>("[data-reader]")?.dataset.reader;
const root = document.querySelector<HTMLElement>(".writer[data-initial]");
const standalone = document.getElementById("editor-settings-page");
if (!member) throw Error("Missing member session");
if (standalone) {
	editorSettings(standalone, member).show();
	// Opened in the editor and then reloaded: "Back" only changes the address of such a page.
	addEventListener("popstate", () => {
		if (new URLSearchParams(location.search).get("view") !== "settings") location.reload();
	});
} else if (root) writer(root, member);

function writer(root: HTMLElement, viewer: string) {
	const same = (a: Fields | null, b: Fields | null) =>
		!!a &&
		!!b &&
		a.title === b.title &&
		a.summary === b.summary &&
		a.topic === b.topic &&
		a.body === b.body;
	const title = byId<HTMLTextAreaElement>("title"),
		summary = byId<HTMLTextAreaElement>("summary"),
		topic = byId<HTMLInputElement>("topic");
	topic.setAttribute("list", "topics");
	const dialog = byId<HTMLDialogElement>("choices"),
		answers = byId("answers");
	const desk = byId("desk");
	const panel = byId("editor-settings-panel");
	const backups = [byId<HTMLButtonElement>("backup"), byId<HTMLButtonElement>("focus-sync")];
	const syncPanel = byId("sync-panel");
	const saveButtons = [byId<HTMLButtonElement>("save"), byId<HTMLButtonElement>("quick")];
	const publishButton = byId<HTMLButtonElement>("publish");
	const toast = messages(byId("messages"));
	let state: State = JSON.parse(root.dataset.initial ?? "{}");
	const params = new URLSearchParams(location.search);
	const requestedDraft = params.get("draft") ?? "";
	const store = recovery(viewer);
	const forwarded = store.forwarded(requestedDraft);
	const moved =
		!state.id &&
		isNewDraft(requestedDraft) &&
		!store.list(requestedDraft).length
			? forwarded
			: null;
	if (moved) {
		location.replace("/?view=write&id=" + encodeURIComponent(moved));
		return;
	}
	let post =
		state.id || (isNewDraft(requestedDraft) ? requestedDraft : newDraftId());
	const localId = post;
	let preferences: EditorPreferences = load(viewer);
	let composing = false,
		mode = "",
		busy = false,
		updating = false,
		uploading = 0,
		vimOn: boolean | undefined;
	/** The text of a Save that is on its way. */
	let saving: Fields | null = null;
	/** An Update got no answer, and the post hasn't been looked at since. So who sees what isn't known. */
	let unheard = false;
	/** When this page last had the text and the versions of the server. */
	let looked = Date.now();
	const inputs = { title, summary, topic };
	const names = ["title", "summary", "topic"] as const;
	/**
	 * A title, summary or topic without blanks at its ends: phone keyboards add one after a word
	 * they suggest, and "Design " would be another topic. A text that the field was given (its
	 * `defaultValue`) stays as it is.
	 */
	function trimmed(name: keyof typeof inputs) {
		const { value, defaultValue } = inputs[name];
		return value === defaultValue ? value : value.trim();
	}
	function fill(next: Fields) {
		for (const name of names) {
			// The blank before the next word stays while somebody types.
			const shown = trimmed(name) === next[name];
			inputs[name].defaultValue = next[name];
			if (!shown) inputs[name].value = next[name];
		}
	}
	/** What somebody typed before this script came. After a reload or Back, it is old text that the browser put there. */
	const early: Partial<Fields> = {};
	const [visit] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
	if (visit?.type === "navigate")
		for (const name of names)
			if (inputs[name].value !== inputs[name].defaultValue) early[name] = trimmed(name);
	const initial = state.fields;
	/** The early text replaces what the page showed at first, not what a copy from this device has there. */
	const withEarly = (text: Fields) => swap(text, initial, early);
	const withoutEarly = (text: Fields) => swap(text, early, initial);
	function swap(text: Fields, from: Partial<Fields>, to: Partial<Fields>) {
		const next = { ...text };
		for (const name of names)
			if (text[name] === from[name]) next[name] = to[name] ?? text[name];
		return next;
	}
	fill(withEarly(initial));

	/** When the notice came by itself, for example that a picture is missing. Otherwise 0. */
	let late = 0;
	/** Clears or replaces the notice, but not one that came by itself: nobody may have read it yet. */
	function mention(message = "") {
		if (!late) notify(message);
	}
	/** Also fills the line of an open dialog, which hides the notice behind it. */
	function notify(message: string, byItself = false) {
		if (byItself && late) {
			const unread = byId("notice").textContent;
			message = unread.includes(message) ? unread : unread + " " + message;
		}
		late = byItself ? Date.now() : 0;
		for (const node of [
			byId("notice"),
			...answers.querySelectorAll("[role=alert]"),
		])
			if (message || !autosave.away) node.textContent = message;
			else signedOut(node);
	}
	function alertLine() {
		const line = element("p");
		line.setAttribute("role", "alert");
		return line;
	}
	/** Stays until the member of this page is signed in again. */
	function signedOut(node: Element) {
		const text = autosave.detail + " ",
			label = autosave.halted === "other" ? "Switch account" : "Sign in";
		// Written again, it would be read out at every key.
		if (node.textContent === text + label) return;
		const link = element("a", label);
		link.href = "/account";
		link.target = "_blank";
		link.rel = "noopener";
		link.setAttribute("aria-label", label + " (new tab)");
		node.replaceChildren(text, link);
	}
	function show(label: string) {
		byId("prompt").textContent = label;
		answers.replaceChildren();
		// Behind the settings nobody would see the dialog, and nothing there could be used.
		if (root.hidden) leaveSettings();
		if (!dialog.open) dialog.showModal();
	}
	function choice(label: string, run: () => void, primary = false) {
		const b = element("button", label);
		b.type = "button";
		if (primary) b.className = "primary";
		b.onclick = run;
		answers.append(b);
		return b;
	}
	function fields(): Fields {
		return {
			title: trimmed("title"),
			summary: trimmed("summary"),
			topic: trimmed("topic"),
			body: editor.getText(),
		};
	}
	const places = keepPlaces(() => editor, edits);
	const editor: Editor = createEditor({
		parent: byId("mount"),
		text: state.fields.body,
		documentId: post,
		tokenClasses: true,
		onChange: () => {
			places.follow();
			mention();
			changed();
		},
		onSelection: () => queueMicrotask(status),
		onPaste: ({ clipboardData: data }) =>
			!!data && !written(data) && acceptImages(data.files),
		onDrop: (event, offset) =>
			acceptImages(event.dataTransfer?.files, offset),
	});
	function configure() {
		applyPreferences(editor, desk, preferences, "article", {
			label: "Markdown body",
			previousVim: vimOn,
			vimSave: () => void save(),
			vimStatus: (value) => {
				mode = value ?? "";
				status();
			},
		});
		if (vimOn !== preferences.vim) mode = preferences.vim ? "normal" : "";
		vimOn = preferences.vim;
		byId<HTMLSelectElement>("sync-delay").value = String(preferences.delay);
		view.sync();
		status();
	}
	watchDark(() => editor.configure({ dark: isDark() }));
	const view = layout(
		editor,
		() => composing,
		() => preferences.vim,
		(width) => splitLayout(preferences, width),
		() => queueMicrotask(render),
	);

	/** Every request names the member this page was opened for. */
	const send = (query: string, init: RequestInit = {}) =>
		fetch("/?view=write&action=" + query, {
			...init,
			headers: {
				...init.headers,
				"X-Team-Posts-Writer": root.dataset.writer ?? "",
			},
		});
	async function refusal(response: Response): Promise<SyncRefusal> {
		const error = await response.json().catch(() => null);
		if (response.status >= 500 || [408, 429].includes(response.status))
			return "network";
		if (response.status === 401) return "signed-out";
		if (error?.code === "stale" || error?.code === "other") return error.code;
		// A sentence is about an image, a person or a version, not about the post.
		// Without JSON something in front of the site refused, such as a firewall.
		return error && [403, 404].includes(response.status) && error.message === error.code
			? "denied"
			: "invalid";
	}

	// Autosave.
	const autosave = new Autosave(
		{
			read: fields,
			key: () => crypto.randomUUID(),
			delay: () => preferences.delay,
			online: () => navigator.onLine,
			send: async (op) => {
				try {
					const body = JSON.stringify({ action: "sync", ...op });
					const response = await send("sync&id=" + encodeURIComponent(op.id), {
						method: "POST",
						// Goes on when the page is closed. Browsers refuse that from 64 KB on.
						keepalive: new Blob([body]).size < 64_000,
						headers: { "Content-Type": "application/json" },
						body,
					});
					if (!response.ok) {
						const reason = await refusal(response.clone());
						const { code, message } = await response.json().catch(() => ({}));
						return {
							ok: false,
							reason,
							why: code === "invalid" && message !== code ? sentence(message) : "",
						};
					}
					const result = await response.json();
					adoptId(result.id);
					if (op.base !== undefined) state = { ...state, base: op.base };
					return { ok: true, id: result.id, revision: result.revision };
				} catch {
					return { ok: false, reason: "network" };
				}
			},
			present: async () => {
				try {
					const response = await send(
						autosave.halted === "denied" && autosave.id
							? "draft&id=" + encodeURIComponent(autosave.id)
							: "session",
					);
					const reason = response.ok ? "" : await refusal(response);
					return reason === "stale" || reason === "invalid" ? "denied" : reason;
				} catch {
					return "network";
				}
			},
			store: () => {
				const selection = editor.getSelection();
				const ok = store.write({
					post,
					revision: autosave.revision,
					base: autosave.basis,
					drafted: autosave.base,
					acked: autosave.acked,
					current: fields(),
					unsent: autosave.unsent,
					selection,
					scrollTop: scroller()?.scrollTop,
					expanded: view.maximized,
				});
				if (!state.id && !params.has("draft")) {
					params.set("draft", post);
					history.replaceState(history.state, "", "/?view=write&draft=" + post);
				}
				return ok;
			},
			clear: () => store.remove(post),
			stale: async () => {
				// A question that was asked and cancelled meanwhile isn't asked again.
				while (!autosave.halted) {
					if (occupied()) await autosave.after(quiet());
					else if (await refresh(true)) return true;
					else if (busy || !wordOpen()) return false;
				}
				return false;
			},
			state: (value, detail) => showSync(value, detail),
		},
		{ id: state.id, revision: state.revision, fields: state.fields, base: state.base },
	);
	function adoptId(id: string) {
		if (state.id || !id) return;
		state = { ...state, id };
		store.rename(post, id);
		store.forward(post, id);
		post = id;
		params.delete("draft");
		history.replaceState(history.state, "", panel.hidden ? editorHref() : settingsHref());
		render();
	}
	const words: Record<SyncState, string> = {
		synced: "Backed up. Only you can see this text until you save it",
		saving: "Not backed up yet",
		local: "Not backed up yet",
		syncing: "Backing up…",
		offline: "Offline",
		error: "Not backed up",
	};
	let syncDetail = "";
	let away = false;
	/** What waits until the member of this page is signed in again. */
	let back = () => {};
	function showSync(value: SyncState, detail: string) {
		syncDetail = detail;
		const text = value === "synced" && !unsaved() ? "Everything is saved" : words[value];
		for (const node of backups) {
			node.dataset.state = value;
			node.toggleAttribute("data-unsaved", unsaved());
			const label = node.querySelector("span");
			if (label) label.textContent = text;
			node.title = detail ? text + ". " + detail : text;
		}
		if (autosave.away) signedOut(byId("sync-caption"));
		else
			byId("sync-caption").textContent = detail || text + (text.endsWith("…") ? "" : ".");
		if (away || autosave.away) notify("");
		if (away && !autosave.away) {
			toast.close();
			back();
			back = () => {};
		}
		away = autosave.away;
		// Really disabled it would lose the focus, and Escape no longer closed the panel.
		byId("sync-now").setAttribute("aria-disabled", String(value === "synced"));
		if (value === "synced") delete root.dataset.unsynced;
		else root.dataset.unsynced = "";
	}
	/** Closes a message whose "Undo" would drop what is typed now. */
	let endUndo = () => {};
	function changed() {
		endUndo();
		autosave.changed();
		render();
	}

	async function request<T>(
		action: string,
		data?: object,
		query = "",
	): Promise<T> {
		const response = await send(
			action + "&id=" + encodeURIComponent(state.id) + query,
			data instanceof FormData
				? { method: "POST", body: data }
				: data
					? {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify({ action, ...data }),
							// These go on, too. Phones don't ask before a page is closed.
							keepalive: ["checkpoint", "publish", "comment"].includes(action),
						}
					: {},
		);
		if (!response.ok) {
			const reason = await refusal(response.clone());
			if (reason === "signed-out" || reason === "other" || reason === "denied")
				autosave.halt(reason);
			const error = await response.json().catch(() => ({}));
			throw new Failure(
				error.code ?? String(response.status),
				error.message ?? "Request failed",
				reason === "denied",
			);
		}
		return response.json();
	}
	class Failure extends Error {
		constructor(
			readonly code: string,
			message: string,
			readonly lost = false,
		) {
			super(message);
		}
	}
	function report(error: unknown) {
		if (error instanceof PictureError) {
			notify(error.message, true);
			return;
		}
		if (autosave.away) {
			notify("");
			return;
		}
		notify(explain(error));
	}
	const sentence = (text: string) => text + (/[.!?]$/.test(text) ? "" : ".");
	const lost = (error: unknown) => error instanceof Failure && error.lost;
	const interrupted = "Connection interrupted. Retry when ready.";
	function explain(error: unknown) {
		if (lost(error)) return lostAccess;
		if (error instanceof Failure) {
			if (error.code === "codec") return "Choose an 8-bit RGB or RGBA PNG.";
			if (error.code === "413") return "Choose an image up to 5 MiB.";
			if (error.code === "stale" && error.message === "stale")
				return "Somebody else changed this post meanwhile. Check it and try again.";
			if (
				[
					"unavailable",
					"invalid",
					"stale",
					"setup",
					"unsaved",
					"checking",
					"stopped",
					"unread",
				].includes(error.code) &&
				error.message !== "Request failed"
			)
				return sentence(error.message.replace(/^Not saved\. /, ""));
		}
		return interrupted;
	}
	function apply(next: Fields) {
		if (composing) return false;
		const body = editor.getText();
		if (body !== next.body) {
			const changes = edits(body, next.body);
			const result = editor.applyExternalChanges({
				signal: editor.signal,
				base: body,
				changes: changes ?? [{ from: 0, to: body.length, insert: next.body }],
			});
			if (result !== "applied") return false;
			places.follow(changes);
		}
		fill(next);
		return true;
	}

	/**
	 * The text can't change from outside while a word is still being composed. Keyboards of
	 * Android compose every word until the next space, and the page sees no events of theirs.
	 */
	const wordOpen = () =>
		composing ||
		(byId("mount").contains(document.activeElement) &&
			editor.applyExternalChanges({
				signal: editor.signal,
				base: editor.getText(),
				changes: [],
			}) === "composing");
	/**
	 * A backup merges between two words, and its question doesn't replace another dialog. A Save
	 * doesn't wait for a word: who looks at it doesn't type on, so the word would stay open.
	 */
	const occupied = () => dialog.open || (wordOpen() && !busy);
	async function quiet() {
		while (occupied()) await pause(50);
	}

	/**
	 * Load the server draft and fold it into the editor. Non-overlapping edits merge;
	 * overlapping ones pause syncing until the member chooses. Resolves true when a
	 * sync may be retried.
	 */
	async function refresh(reconcileEdits: boolean, asks = true): Promise<boolean> {
		const { revision } = autosave,
			before = state;
		const remote = await request<State>("draft");
		// A backup or a Save was faster, so this draft is older than the text.
		if (autosave.revision !== revision || state !== before) return refresh(reconcileEdits, asks);
		looked = Date.now();
		const known = arrived(autosave.unsent, remote) ? remote.fields : autosave.acked;
		state = { ...remote };
		heard();
		render();
		if (!reconcileEdits && autosave.knows(remote)) {
			autosave.saved(remote.base);
			return true;
		}
		const local = fields();
		const first = reconcile(known, local, remote.fields);
		if (first.conflicts.length) {
			if (asks) review(known, local, remote, first.merged, first.conflicts);
			return false;
		}
		if (!apply(first.merged)) return false;
		autosave.adopt(remote);
		if (autosave.halted === "conflict") autosave.resume();
		if (autosave.basis < remote.head) return rebase(remote, asks);
		changed();
		return true;
	}
	/** The server said what readers see, and so how an Update without an answer went. The next one is a new request. */
	function heard() {
		if (unheard) last.sent = "";
		unheard = false;
	}
	/** The text fell behind a version recorded elsewhere: merge it, then sync with the new base. */
	async function rebase(remote: State, asks = true): Promise<boolean> {
		const from = autosave.basis;
		// A post that was never checkpointed has base 0, which is no stored version.
		const base = from
			? await request<Fields>("version", undefined, "&version=" + from)
			: { title: "", summary: "", topic: "", body: "" };
		// A Save was faster and has merged it.
		if (autosave.basis !== from) return true;
		const head = remote.headFields ?? base;
		const local = fields();
		const result = reconcile(base, local, head);
		if (result.conflicts.length) {
			if (asks)
				review(
					base,
					local,
					{ ...remote, fields: head },
					result.merged,
					result.conflicts,
					remote.head,
				);
			return false;
		}
		if (!apply(result.merged)) return false;
		autosave.rebased(remote.head);
		changed();
		return true;
	}
	/** Whether the open dialog asks which text to keep. */
	const reviewing = () => dialog.open && autosave.halted === "conflict";
	/** The Save to go on with once the member has combined the two texts. */
	let afterReview: { name: string; note: string } | null = null;
	dialog.addEventListener("close", () => {
		afterReview = null;
	});
	function review(
		known: Fields,
		local: Fields,
		remote: State,
		merged: Fields,
		conflicts: (keyof Fields)[],
		rebaseTo: number | null = null,
		recovered?: () => void,
	) {
		// What another tab left on this device doesn't stop the backups of this one.
		if (!recovered) autosave.halt("conflict");
		const [why, theirs, use, done, changedMeanwhile] = recovered
			? [
					"The text from this device doesn’t fit the one in the editor.",
					"From this device",
					"Use the one from this device",
					"Recovered.",
					"The text changed meanwhile. Load the page again to compare.",
				]
			: [
					"There is a newer version than the one you started from.",
					"Newer version",
					"Use the newer one",
					"Combined with the newer version.",
					"The text changed meanwhile. Save again to compare.",
				];
		show(
			conflicts.length ? "Both texts changed the same part" : "Review newer version",
		);
		if (later) {
			// The answer goes on with the Save that waits, and "Cancel" drops it.
			afterReview = { ...later, note: later.note + "Combined with a newer version. " };
			later = null;
			render();
		}
		answers.append(
			element(
				"p",
				why + " Choose which text to keep. Your other changes stay as they are.",
			),
		);
		const selected = new Set<string>();
		for (const key of Object.keys(local) as (keyof Fields)[]) {
			if (known[key] === remote.fields[key] && known[key] === local[key])
				continue;
			answers.append(element("h3", key));
			for (const [name, value] of [
				["Before", known[key]],
				[theirs, remote.fields[key]],
				["Yours", local[key]],
			])
				answers.append(element("strong", name), element("pre", value));
			if (conflicts.includes(key)) {
				const select = element("select");
				select.setAttribute("aria-label", "Resolve " + key);
				for (const [value, label] of [
					["", "Choose a text"],
					["mine", "Keep mine"],
					["remote", use],
				])
					select.add(new Option(label, value));
				select.onchange = () => {
					merged[key] =
						select.value === "remote" ? remote.fields[key] : local[key];
					if (select.value) selected.add(key);
					else selected.delete(key);
				};
				answers.append(select);
			} else
				answers.append(
					element("strong", "Combined"),
					element("pre", merged[key]),
				);
		}
		answers.append(alertLine());
		choice(
			"Use this text",
			() => {
				if (selected.size !== conflicts.length) {
					notify("Choose a text for each part.");
					return;
				}
				const next = afterReview;
				dialog.close();
				if (!same(local, fields()) || !apply(merged)) {
					notify(changedMeanwhile);
					autosave.resume();
					return;
				}
				if (recovered) recovered();
				else if (rebaseTo === null) autosave.adopt(remote);
				else autosave.rebased(rebaseTo);
				autosave.resume();
				notify(done);
				if (next) void save(next.name, next.note);
				else catchUp();
			},
			true,
		);
	}

	/** Merge a version recorded elsewhere (REST, MCP, another tab) that the editor lacks. */
	let catching: Promise<unknown> | null = null;
	function catchUp() {
		if (!state.id || autosave.basis >= state.head || dialog.open || catching) return;
		catching = rebase(state)
			.catch(report)
			.finally(() => {
				catching = null;
			});
	}

	/** Push local edits and confirm the server draft is current and reconciled. */
	async function settled(): Promise<boolean> {
		if (composing) return false;
		if (autosave.halted !== "conflict" && !(await autosave.flush())) {
			notify(
				autosave.away
					? ""
					: autosave.halted === "denied"
						? lostAccess
						: autosave.halted === "rejected" || autosave.halted === "stale"
							? "Backing up stopped. Open Autosave and try again."
							: "Reconnect to continue. " + autosave.kept,
			);
			return false;
		}
		if (!state.id) {
			notify("Write something first.");
			return false;
		}
		const remote = await request<State>("draft");
		if (!autosave.knows(remote) || remote.base !== remote.head) {
			await refresh(true);
			notify("The draft changed. Check it and try again.");
			return false;
		}
		looked = Date.now();
		state = remote;
		autosave.saved(remote.base);
		render();
		return true;
	}

	// Save.
	const empty = (text: Fields) => !text.title && !text.summary && !text.topic && !text.body;
	const unsaved = () => {
		const current = fields();
		return state.headFields ? !same(current, state.headFields) : !empty(current);
	};
	/** The team doesn't have the newest version yet. */
	const waiting = () => state.head > 0 && !same(state.headFields, state.publishedFields);
	const readers =
		root.dataset.public === undefined ? ["Your team", "sees"] : ["Your readers", "see"];
	const audience = (adverb = "") => readers[0] + " " + (adverb && adverb + " ") + readers[1];
	const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

	/** The server may have done it all the same. */
	const unclear = (error: unknown) =>
		!(error instanceof Failure) || error.code === "checking" || /^5\d\d$/.test(error.code);
	/** Sends the same request until its outcome is known, a few times. */
	async function confirmed<T>(action: string, data: object): Promise<T> {
		for (let tries = 0; ; tries++)
			try {
				return await request<T>(action, data);
			} catch (error) {
				// Something in front of the site can refuse to repeat what has arrived.
				if (last.unclear && error instanceof Failure && /^4\d\d$/.test(error.code))
					throw new Failure("checking", "Request failed");
				if (!unclear(error)) throw error;
				last.unclear = true;
				if (tries === 3) throw error;
				await pause(1000 * 2 ** tries);
			}
	}
	/** The key of a request stays the same while it asks for the same and its outcome isn't known. */
	const last = { sent: "", key: "", unclear: false };
	function keyFor(...content: unknown[]) {
		const sent = JSON.stringify(content);
		if (sent !== last.sent)
			Object.assign(last, { sent, key: crypto.randomUUID(), unclear: false });
		return last.key;
	}
	function askToSignIn(heading: string, then = back) {
		back = then;
		notify("");
		toast.show(heading, {
			tone: "danger",
			stay: 0,
			text: autosave.detail,
			actions: [
				{
					label: autosave.halted === "other" ? "Switch account" : "Sign in",
					run: () => window.open("/account", "_blank", "noopener"),
				},
			],
		});
	}
	const compare = () =>
		void leaveFor("/?view=history&mode=changes&id=" + encodeURIComponent(state.id), 10_000);
	let exits = 0,
		since = 0;
	/** Goes there after the last backup, because the next page may show this text. */
	async function leaveFor(href: string, patience = 2000) {
		const exit = ++exits;
		since ||= Date.now();
		// A tap can leave the cursor in the text, where a word that is still open would hold up the backup.
		if (wordOpen()) (document.activeElement as HTMLElement).blur();
		await Promise.race([autosave.capture(), pause(since + patience - Date.now())]);
		// The last tap says where to, but it doesn't make the wait longer.
		if (exit !== exits) return;
		since = 0;
		// Whoever is asked which text to keep answers first.
		if (!dialog.open) go(href);
	}

	/** A Save that waits, for the one before it, an image on its way or a word of an input method. */
	let later: { name: string; note: string; image: boolean } | null = null;
	async function saveLater() {
		// What the person opened meanwhile comes first.
		while (later && (busy || uploading || composing || dialog.open || !commentForm.hidden))
			await pause(200);
		if (later) void save();
	}
	/** The next word or a dialog is open already. The Save goes on after it, as if it was pressed now. */
	function postpone(name: string, note: string) {
		const first = !later;
		// It goes on without the image that a second press of Save waits for.
		later = { name: later?.name || name, note: note + (later?.note ?? ""), image: false };
		if (first) void saveLater();
	}
	/** A Save that was asked for with an image ends with it. */
	function withoutImage() {
		if (!later?.image) return;
		const { name, note } = later;
		later = null;
		if (autosave.away) askToSignIn("Couldn’t save");
		else if (unsaved())
			toast.show("Couldn’t save", {
				tone: "danger",
				stay: 0,
				text: "It waited for an image that wasn’t added.",
				actions: [{ label: "Save without it", run: () => void save(name, note) }],
			});
	}
	/** The comment of a Save that didn't happen. The next one takes it. */
	let unused = "";
	/**
	 * After a Save or an Update, whichever way it went. The comment of a Save that failed isn't lost.
	 * When its outcome isn't known, there may be a version that has the comment already.
	 */
	function finished(comment = "", unsure = false) {
		busy = updating = false;
		saving = null;
		if (later) later.name ||= comment;
		else if (!unsure) unused ||= comment;
		render();
	}
	async function save(name = "", note = "") {
		// Pressing Save once more doesn't take the comment of the first one away.
		name ||= later?.name ?? "";
		note = (later?.note ?? "") + note;
		if (busy || uploading || composing) {
			// The second press of a double click has nothing new to save.
			if (!uploading && same(fields(), saving ?? state.headFields)) return;
			const first = !later;
			later = { name, note, image: uploading > 0 };
			render();
			if (first) void saveLater();
			return;
		}
		if (dialog.open) return;
		const waited = !!later;
		later = null;
		if (waited) render();
		name ||= unused;
		unused = "";
		if (!unsaved()) return;
		if (!title.value.trim()) {
			unused = name;
			// The maximized editor hides the title.
			if (view.maximized) view.maximize(false);
			notify("Give the post a title first.");
			title.focus();
			return;
		}
		busy = true;
		saving = fields();
		// What was said while it waited or a moment ago stays, for example that an image is missing.
		if (!waited && Date.now() - late > 10_000) notify("");
		render();
		const earlier = note;
		const combined = (what = "version " + state.head) => earlier + "Combined with " + what + ". ";
		let unanswered = false,
			unsure = false;
		try {
			for (let tries = 0; ; tries++) {
				if (["rejected", "stale"].includes(autosave.halted)) autosave.resume();
				const { head } = state;
				const kept = await autosave.capture();
				if (kept) saving = kept.fields;
				if (state.head !== head) note = combined();
				if (kept && state.base === state.head) {
					try {
						unanswered = true;
						const { version, published } = await confirmed<{
							version: number;
							published: number | null;
						}>("checkpoint", {
							head: state.head,
							revision: kept.revision,
							name,
							key: keyFor("save", state.head, kept.revision, name),
						});
						const elsewhere = published !== state.published;
						saved(version, published, kept.fields, name, note);
						name = "";
						// The buttons need the text that readers see now, too.
						if (elsewhere) await refresh(false, false).catch(() => {});
						return;
					} catch (error) {
						if (!(error instanceof Failure) || error.code !== "stale" || tries > 3) throw error;
						unanswered = false;
					}
				} else if (autosave.away) {
					askToSignIn("Couldn’t save");
					return;
				} else if (!kept && composing && autosave.status !== "error") {
					return postpone(name, note);
				} else if (!kept && autosave.halted !== "conflict") {
					toast.show("Couldn’t save", {
						tone: "danger",
						stay: 0,
						text:
							autosave.halted === "denied"
								? lostAccess
								: (autosave.why + " " + autosave.kept).trim(),
						actions: [{ label: "Try again", run: () => void save(name, note) }],
					});
					return;
				}
				// Somebody saved a newer version. Both texts are combined, and then it goes on.
				if (dialog.open && !reviewing()) return postpone(name, note);
				const ready = dialog.open || (await refresh(true));
				if (reviewing()) {
					name ||= afterReview?.name ?? "";
					afterReview = { name, note: combined("a newer version") };
					return;
				}
				if (state.head !== head) note = combined();
				if (!ready && composing) return postpone(name, note);
				if (!ready) throw new Failure("stale", "The text changed meanwhile. Save again.");
				if (!unsaved()) {
					toast.show("Now on version " + state.head, { tone: "info", text: "It has all of your text." });
					name = "";
					return;
				}
			}
		} catch (error) {
			if (autosave.away) {
				askToSignIn("Couldn’t save");
				return;
			}
			unsure = unanswered && (!(error instanceof Failure) || error.code === "checking");
			toast.show(unsure ? "Not confirmed yet" : "Couldn’t save", {
				tone: unsure ? "info" : "danger",
				stay: 0,
				text:
					(unsure ? "The answer is late, so it isn’t clear whether this was saved." : explain(error)) +
					(lost(error)
						? ""
						: autosave.pending
							? " " + autosave.kept
							: " Your text is still backed up."),
				actions: [{ label: unsure ? "Check again" : "Try again", run: () => void save(name, note) }],
			});
		} finally {
			finished(name, unsure);
		}
	}
	/** A co-editor can have changed what readers see since the last look, so the server says it again. */
	function saved(version: number, published: number | null, text: Fields, name: string, note: string) {
		state = { ...state, head: version, base: version, headFields: text, published };
		heard();
		autosave.saved(version);
		toast.show("Saved as version " + version, {
			text:
				note +
				(published === null
					? "Only you and your co-editors can see it."
					: audience("still") + " version " + published + " until you update."),
			actions: name ? [] : [{ label: "Add comment", run: () => openComment(version) }],
		});
	}

	// The comment on a version. Without one, saves with a comment.
	const commentForm = byId<HTMLFormElement>("comment-form");
	const commentInput = commentForm.querySelector("input") as HTMLInputElement;
	/** The version that the form comments on. For null, it saves one with that comment. */
	let commentOn: number | null = null;
	function openComment(version: number | null) {
		commentOn = version;
		const part = (selector: string) => commentForm.querySelector(selector) as HTMLElement;
		part("[data-title]").textContent =
			version === null ? "What changed?" : "Comment for version " + version;
		part("small").textContent = version === null ? "Enter saves, also when it’s empty" : "";
		part("button").textContent = version === null ? "Save" : "Add";
		// What was typed before a press beside the form is still there, and typing replaces it.
		if (version === null) commentInput.value ||= unused;
		commentForm.hidden = false;
		placeUnder(commentForm, saveButtons[view.maximized ? 1 : 0]);
		commentInput.focus();
		commentInput.select();
	}
	/** With `press`, for Save in the bar and Ctrl+S, also saves what was typed since that version. */
	function sendComment(press = false) {
		const name = commentInput.value.trim();
		closeComment();
		if (commentOn === null) {
			unused = "";
			void save(name);
		}
		else if (name) void addComment(commentOn, name, press);
		else if (press) void save();
	}
	commentForm.onsubmit = (event) => {
		event.preventDefault();
		sendComment();
	};
	async function addComment(version: number, name: string, press: boolean) {
		const saves = press && unsaved();
		if (saves) void save();
		try {
			await request("comment", { version, name, notes: "" });
			// The Save has a message of its own.
			if (!saves) toast.show("Comment added", { stay: 3000 });
		} catch (error) {
			// Not before, because the message of the Save would replace this one.
			while (busy || later || afterReview) await pause(200);
			const both = saves && unsaved();
			const again = () => void addComment(version, name, both);
			const heading = "Couldn’t add the comment";
			if (autosave.away) askToSignIn(heading, again);
			else
				toast.show(heading, {
					tone: "danger",
					stay: 0,
					text: explain(error) + (both ? " Your text isn’t saved yet, either." : ""),
					actions: [{ label: "Try again", run: again }],
				});
		}
	}
	function closeComment() {
		commentForm.hidden = true;
		commentInput.value = "";
		editor.focus();
	}
	commentForm.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		closeComment();
	});
	document.addEventListener("pointerdown", (event) => {
		if (![commentForm, ...saveButtons].some((part) => part.contains(event.target as Node)))
			commentForm.hidden = true;
	});

	/** Puts another text in the editor at once. There is no question first, but a way back. */
	function replace(text: Fields, heading: string, note: string) {
		const before = { text: fields(), basis: autosave.basis, unsaved: unsaved() };
		const { head } = state;
		if (!apply(text)) return;
		places.clear();
		// Nothing of the newer version is lost, because it isn't combined with this text.
		autosave.rebased(head);
		autosave.resume();
		render();
		endUndo = toast.show(heading, {
			stay: 12_000,
			text: note,
			actions: before.unsaved
				? [
						{
							label: "Undo",
							run: () => {
								if (!apply(before.text)) return;
								places.clear();
								autosave.rebased(before.basis);
								changed();
								catchUp();
							},
						},
					]
				: [],
		});
	}
	/** An open question comes first: "Undo" could bring back only one of its two texts. */
	async function answered() {
		if (autosave.halted !== "conflict") return true;
		busy = true;
		const ready = await refresh(true).catch(report);
		busy = false;
		return !!ready;
	}
	async function discard() {
		if (state.headFields && !(await answered())) return;
		if (state.headFields)
			return replace(
				state.headFields,
				"Autosaved changes discarded",
				"You are back on version " + state.head + ", the last one that was saved.",
			);
		show("Delete this draft?");
		answers.append(element("p", "It was never saved, so nothing is left of it."));
		choice(
			"Delete draft",
			async () => {
				dialog.close();
				await drop("discard").catch(report);
			},
			true,
		).focus();
	}
	/** Deletes the post and leaves the editor. */
	async function drop(action: "discard" | "delete") {
		autosave.dispose();
		try {
			// The first backup makes the post, also when its answer is late or got lost.
			const unknown = () => !state.id && autosave.unsent && !autosave.away;
			if (unknown()) await autosave.flush();
			if (unknown()) throw new Error("no answer");
			if (state.id) await request(action, {});
		} catch (error) {
			// Only its owner can open a draft that was never saved, so it is gone already.
			if (action === "delete" || !(error instanceof Failure) || error.code !== "unavailable") {
				autosave.changed();
				if (error instanceof Failure && error.code === "stale") await refresh(true).catch(() => {});
				throw error;
			}
		}
		autosave.end();
		location.assign("/?view=drafts");
	}
	/** Asks before a saved post goes. The menu offers it to the author only. */
	function openDelete() {
		const kind = state.published === null ? "draft" : "post";
		show(`Delete this ${kind}?`);
		const peek = element("div");
		peek.className = "peek";
		peek.append(element("strong", state.headFields?.title ?? ""));
		answers.append(
			peek,
			element(
				"p",
				kind === "post"
					? "It goes for everybody, with its comments and versions. This can’t be undone."
					: "It goes for good, with its comments and versions." +
							(state.coEditors.length ? " Your co-editors lose it too." : ""),
			),
		);
		if (editor.getText().includes("](asset:"))
			answers.append(
				element("p", "Images you added stay under “Images and AI companions”."),
			);
		if (kind === "post")
			answers.append(
				element("p", "To only take it off the feed, set its status to Draft."),
			);
		answers.append(alertLine());
		const confirm = choice(`Delete the ${kind}`, async () => {
			if (busy) return;
			busy = true;
			confirm.disabled = true;
			notify("");
			try {
				await drop("delete");
			} catch (failure) {
				report(failure);
				busy = false;
				confirm.disabled = false;
			}
		});
		confirm.className = "danger-fill";
	}

	// Publication.
	/**
	 * What the button said counts, also for "Try again" and "Check again": an update never publishes
	 * for the first time, and `version` is the one that the message was about. Nobody here has looked
	 * at one that came since.
	 */
	async function publish(live = state.published !== null, version = 0, checks = false) {
		if (busy || dialog.open) return;
		if (!version && publishButton.getAttribute("aria-disabled") === "true") return;
		const head = version || state.head;
		busy = updating = true;
		notify("");
		render();
		const heading = () =>
			unheard ? "Not confirmed yet" : live ? "Couldn’t update" : "Couldn’t publish";
		/** Somebody changed the post, and the look at it failed. */
		let unseen = false;
		/** `again` is the version that the button of the message is about. Without one, there is none. */
		const failed = (text: string, again = head) => {
			const open = unheard;
			// The message of a Save that waits replaces this one, so it says the same.
			if (later) later.note += heading() + ". " + text + " ";
			toast.show(heading(), {
				tone: open ? "info" : "danger",
				stay: 0,
				text:
					text +
					(open || unseen || state.published === null
						? ""
						: " " + audience("still") + " version " + state.published + "."),
				actions: again
					? [
							{
								label: open ? "Check again" : "Try again",
								// After more typing the button is off, and its title says what comes first.
								run: () =>
									!open && publishButton.getAttribute("aria-disabled") === "true"
										? notify(publishButton.title + ".")
										: void publish(live, again, open),
							},
						]
					: [],
			});
		};
		const done = () =>
			toast.show(live ? "Post updated" : "Post published", {
				text: audience("now") + " version " + state.published + ".",
				actions: [
					{
						label: "View post",
						run: () => void leaveFor("/?view=post&id=" + encodeURIComponent(state.id)),
					},
				],
			});
		/** Whether the post as it is now is the answer. The question which text to keep comes first. */
		const decided = () => {
			// Somebody else, another tab or a try without an answer was faster.
			if ((state.published ?? 0) >= head) done();
			else if (reviewing()) return true;
			// Whoever moved it to draft had a reason, so only a new press of the button undoes that.
			else if (live && state.published === null)
				failed("This post was moved to draft meanwhile. Publish it if your readers should see it again.", 0);
			else if (state.head !== head) failed("There is a newer version. Look at it first.", state.head);
			else return false;
			return true;
		};
		try {
			// Something else can have looked at the post since, but not for this question.
			unheard ||= checks;
			if (unheard) {
				await refresh(true);
				if (decided()) return;
				// Somebody can have moved it to draft again after a first publication that arrived.
				if (checks && !live) return failed(interrupted);
			}
			if (!(await autosave.capture())) {
				if (autosave.away) askToSignIn(heading());
				else failed(autosave.halted === "denied" ? lostAccess : "Your text couldn’t be backed up.");
				return;
			}
			if (decided()) return;
			const { headFields, published } = state;
			await confirmed("publish", { head, key: keyFor("publish", head), published });
			last.sent = "";
			state = { ...state, published: head, publishedFields: headFields };
			done();
		} catch (error) {
			// An earlier try without an answer can have arrived, whatever the last one was told.
			unheard ||= last.unclear;
			const moved = error instanceof Failure && ["stale", "unsaved"].includes(error.code);
			const looks = unheard || moved;
			if (looks)
				await refresh(true).catch(() => {
					unseen = true;
				});
			if (autosave.away) askToSignIn(heading());
			else if (unheard)
				failed(
					autosave.halted === "denied"
						? lostAccess
						: `It isn’t clear whether this was ${live ? "updated" : "published"}.`,
				);
			else if (!looks || !decided()) failed(explain(error));
		} finally {
			finished();
		}
	}
	function openWithdraw() {
		if (busy || dialog.open || state.published === null) return;
		show("Move to draft?");
		const peek = element("div");
		peek.className = "peek";
		peek.append(element("strong", state.publishedFields?.title ?? ""));
		answers.append(
			peek,
			element(
				"p",
				"This removes the post from the team feed and makes its reading links unavailable. Only you and co-editors can open the draft.",
			),
			element(
				"p",
				(same(fields(), state.publishedFields)
					? "Your version history will stay intact."
					: "Your unpublished edits and history will stay intact.") +
					" Comments will be visible again when you republish.",
			),
			alertLine(),
		);
		const confirm = choice(
			"Move to draft",
			async () => {
				if (busy) return;
				busy = true;
				confirm.disabled = true;
				notify("");
				try {
					await request("withdraw", { published: state.published }).catch(async (failure) => {
						if (!(failure instanceof Failure) || failure.code !== "stale") throw failure;
						await refresh(false);
						// Somebody else, or a try whose answer got lost, did it already.
						if (state.published !== null) throw failure;
					});
					dialog.close();
					await refresh(false);
					notify("Moved to draft. The post is no longer in the team feed.");
				} catch (failure) {
					report(failure);
				} finally {
					busy = false;
					confirm.disabled = false;
				}
			},
			true,
		);
		confirm.focus();
	}

	// Menus, the autosave panel and in-place editor settings.
	const stateButton = byId<HTMLButtonElement>("state");
	const statusMenu = byId("status-menu");
	menu(stateButton, statusMenu, ({ dataset }) => {
		const live = state.published !== null;
		if (dataset.statusOption === "draft" && live) openWithdraw();
		else if (dataset.statusOption === "published" && !live) {
			if (state.head && !unsaved()) void publish();
			else notify("Save first, then you can publish.");
		}
	});
	const moreMenu = byId("more-menu");
	menu(byId("more"), moreMenu, async ({ dataset }) => {
		if (busy || dialog.open) return;
		if (dataset.command === "comment") openComment(null);
		else if (dataset.command === "see") compare();
		else if (dataset.command === "discard") await discard();
		else if (dataset.command === "delete") openDelete();
		else if ((await answered()) && state.publishedFields)
			replace(
				state.publishedFields,
				"Back to version " + state.published + ", the published one",
				"Nothing changes for your team." +
					(same(state.publishedFields, state.headFields) ? "" : " Save to keep it."),
			);
	});
	const opened = () => backups[view.maximized ? 1 : 0];
	function toggleSync(open = syncPanel.hidden) {
		syncPanel.hidden = !open;
		for (const node of backups)
			node.setAttribute("aria-expanded", String(open && node === opened()));
		if (open) {
			placeUnder(syncPanel, opened());
			byId("sync-delay").focus();
		}
	}
	for (const node of backups) node.addEventListener("click", () => toggleSync());
	syncPanel.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.stopPropagation();
			toggleSync(false);
			opened().focus();
		}
	});
	document.addEventListener("click", (event) => {
		const target = event.target as Node;
		if (
			!syncPanel.hidden &&
			!syncPanel.contains(target) &&
			!backups.some((node) => node.contains(target))
		)
			toggleSync(false);
	});
	byId<HTMLSelectElement>("sync-delay").onchange = (event) => {
		settings.set({
			...preferences,
			delay: Number((event.target as HTMLSelectElement).value) as 1,
		});
	};
	byId("sync-now").onclick = async () => {
		if (autosave.status === "synced") return;
		notify("");
		// Asks once more which text to keep.
		if (autosave.halted === "conflict") await refresh(true).catch(report);
		void autosave.retryNow();
	};
	addEventListener("online", () => void autosave.retryNow());
	addEventListener("offline", () => autosave.changed());

	const settings = editorSettings(panel, viewer, (next) => {
		preferences = next;
		configure();
	});
	let resumeExpanded = false,
		resumeScroll = 0;
	const scroller = () =>
		byId("mount").querySelector<HTMLElement>(".cm-scroller");
	function openSettings(push: boolean) {
		resumeExpanded = view.maximized;
		resumeScroll = scroller()?.scrollTop ?? 0;
		autosave.persist();
		if (resumeExpanded) view.maximize(false);
		dialog.close();
		if (push)
			history.pushState(
				{ editorSettings: true },
				"",
				settingsHref(),
			);
		root.hidden = true;
		panel.hidden = false;
		settings.show();
		byId("personal-title").focus();
		scrollTo(0, 0);
	}
	function closeSettings() {
		panel.hidden = true;
		root.hidden = false;
		if (resumeExpanded) view.maximize(true);
		const node = scroller();
		if (node) node.scrollTop = resumeScroll;
		editor.focus();
	}
	function leaveSettings() {
		closeSettings();
		if (history.state?.editorSettings) history.back();
		else history.replaceState(null, "", editorHref());
	}
	byId("editor-settings").addEventListener("click", (event) => {
		if (
			event.button ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		)
			return;
		event.preventDefault();
		openSettings(true);
	});
	byId("back-to-editor").addEventListener("click", (event) => {
		if (
			event.button ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		)
			return;
		event.preventDefault();
		leaveSettings();
	});
	addEventListener("popstate", (event) => {
		if (event.state?.editorSettings && panel.hidden) openSettings(false);
		else if (!event.state?.editorSettings && !panel.hidden) closeSettings();
		// The first backup can have made the post while the settings were open.
		if (state.id && location.search === "?view=write&draft=" + localId)
			history.replaceState(history.state, "", editorHref());
	});
	const editorHref = () =>
		state.id
			? "/?view=write&id=" + encodeURIComponent(state.id)
			: "/?view=write" + (params.has("draft") ? "&draft=" + post : "");
	const settingsHref = () =>
		"/?view=settings&section=editor" + (state.id ? "&from=" + encodeURIComponent(state.id) : "");
	watch(viewer, (next) => {
		preferences = next;
		configure();
	});

	// Rendering of status, buttons and preview.
	const showPreview = articlePreview(byId("paper"));
	function status() {
		byId("position").textContent =
			(mode ? mode + " · " : "") + position(editor);
	}
	function render() {
		const current = fields();
		const live = state.published !== null;
		const dirty = unsaved();
		const behind = live && waiting();
		stateButton.dataset.status = live ? "published" : "draft";
		const tag = stateButton.querySelector(".status-tag");
		if (tag) tag.textContent = live ? "Published" : "Draft";
		stateButton.setAttribute(
			"aria-label",
			"Post status, " + (live ? "Published" : "Draft"),
		);
		const focusStatus = byId("focus-status");
		focusStatus.textContent = live ? "Published" : "Draft";
		focusStatus.dataset.status = live ? "published" : "draft";
		byId("focus-title").textContent = current.title || "Untitled draft";
		const id = encodeURIComponent(state.id);
		const compared = "/?view=history&id=" + id + (dirty ? "&mode=changes" : "&compare=published");
		for (const name of ["pending-edits", "focus-pending"]) {
			const label = byId(name);
			label.hidden = !dirty && !behind;
			label.dataset.kind = dirty ? "unsaved" : "unpublished";
			label.textContent = dirty ? "Unsaved changes" : "Not updated yet";
			label.title = dirty ? "See what changed since your last save" : "See what your team doesn’t have yet";
		}
		for (const option of statusMenu.querySelectorAll<HTMLElement>(
			"[data-status-option]",
		))
			option.setAttribute(
				"aria-checked",
				String((option.dataset.statusOption === "published") === live),
			);
		for (const [node, target] of [
			["history", "/?view=history&id=" + id],
			["pending-edits", state.head ? compared : ""],
			["compare-menu", "/?view=history&id=" + id + "&compare=published"],
			["view-published", "/?view=post&id=" + id],
			["view-published-menu", "/?view=post&id=" + id],
			[
				"editor-settings",
				"/?view=settings&section=editor" + (id ? "&from=" + id : ""),
			],
			["back-to-editor", editorHref()],
		] as const)
			if (target) byId<HTMLAnchorElement>(node).href = target;
			else byId(node).removeAttribute("href");
		byId("history").hidden = !state.head;
		byId("view-published").hidden = !live;
		byId("view-published-menu").hidden = !live;
		byId("compare-menu").hidden = !behind;
		const working = !!(saving || later);
		for (const button of saveButtons) {
			button.setAttribute("aria-disabled", String(working || !dirty));
			button.setAttribute("aria-busy", String(working));
			button.title = working ? "Saving" : dirty ? "Save a new version (Ctrl+S)" : "Everything is saved";
		}
		const ready = !dirty && !uploading && !saving && !updating && waiting();
		const verb = live ? "update" : "publish";
		const label = publishButton.querySelector("span");
		if (label) label.textContent = live ? "Update" : "Publish";
		publishButton.setAttribute("aria-disabled", String(!ready));
		publishButton.setAttribute("aria-busy", String(updating));
		publishButton.title = updating
			? live
				? "Updating"
				: "Publishing"
			: ready
				? "Show version " + state.head + " to " + readers[0].toLowerCase()
				: dirty || uploading || saving || !state.head
					? "Save first, then you can " + verb
					: audience("already") + " this version";
		const { head, published } = state;
		const inLive = same(current, state.publishedFields);
		for (const [name, off] of [
			["comment", !dirty],
			["see", !dirty || !head],
			["discard", !dirty && head > 0],
			["live", !live || inLive],
		] as const)
			moreMenu
				.querySelector(`[data-command=${name}]`)
				?.setAttribute("aria-disabled", String(off));
		const deletion = moreMenu.querySelector<HTMLElement>("[data-deletion]");
		if (deletion) {
			// Until the first Save the item above deletes the draft.
			deletion.hidden = !head;
			(deletion.querySelector("strong") as HTMLElement).textContent = `Delete this ${live ? "post" : "draft"}…`;
		}
		const discarding = moreMenu.querySelector("[data-command=discard]");
		if (discarding) {
			const [heading, note] = head
				? ["Discard autosaved changes", "Throw away what you typed since version " + head + ", the last save."]
				: ["Delete this draft…", "It was never saved."];
			(discarding.querySelector("strong") as HTMLElement).textContent = heading;
			(discarding.querySelector("small") as HTMLElement).textContent = note;
		}
		byId("hint").textContent = !live
			? head
				? dirty
					? "Only you can see the unsaved changes."
					: state.coEditors.length
						? "Only you and your co-editors can see this draft."
						: "Only you can see this draft until you share or publish it."
				: "Only you can see this draft."
			: dirty
				? "Only you can see the unsaved changes. " + audience() + " version " + published + "."
				: behind
					? audience() + " version " + published + " until you update."
					: audience() + " this version.";
		showSync(autosave.status, syncDetail);
		byId("mount").classList.toggle("empty", !current.body);
		byId("count").textContent = characters(current.body);
		status();
		showPreview(current);
	}

	// Editing events.
	root.addEventListener(
		"compositionstart",
		() => {
			composing = true;
			autosave.setComposing(true);
		},
		true,
	);
	root.addEventListener(
		"compositionend",
		() => {
			composing = false;
			autosave.setComposing(false);
		},
		true,
	);
	for (const field of [title, topic, summary])
		field.oninput = () => {
			mention();
			changed();
		};
	byId("undo").onclick = () => editor.undo();
	byId("redo").onclick = () => editor.redo();
	const selected = () => {
		const { anchor, head } = editor.getSelection();
		return [Math.min(anchor, head), Math.max(anchor, head)] as const;
	};
	/** The words in the selection, without the line break that a triple click selects too. */
	const picked = () => {
		const [from, to] = selected();
		const text = editor.getText().slice(from, to);
		const words = text.trim();
		const start = from + text.indexOf(words);
		return [start, start + words.length] as const;
	};
	byId("heading").onclick = () => {
		const { anchor, head } = editor.getSelection();
		const text = editor.getText();
		const line = text.slice(0, picked()[0]).lastIndexOf("\n") + 1;
		const [, indent, mark = ""] =
			/^([^\S\n]*)(#{1,6}(?:[^\S\n]+|$))?/m.exec(text.slice(line)) ?? [];
		const from = line + (indent ?? "").length;
		const moved = (at: number) => Math.max(from + 3, at + 3 - mark.length);
		editor.replace(from, from + mark.length, "## ", {
			selection: { anchor: moved(anchor), head: moved(head) },
		});
		editor.focus();
	};
	/** What a line has before its words: quote signs, a bullet or number with its check box, then heading signs. */
	const lead =
		/^(?:[^\S\n]|>|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*(?:#{1,6}[^\S\n]+)?/;
	for (const [id, mark] of [
		["bold", "**"],
		["italic", "*"],
	])
		byId(id).onclick = () => {
			const [start, to] = picked();
			const text = editor.getText();
			const line = text.slice(0, start).lastIndexOf("\n") + 1;
			const before = lead.exec(text.slice(line, to))?.[0].length ?? 0;
			const from = Math.max(start, line + before);
			const words = text.slice(from, to);
			editor.replace(from, to, mark + words + mark, {
				selection: {
					anchor: from + mark.length,
					head: from + mark.length + words.length,
				},
			});
			editor.focus();
		};
	byId("list").onclick = () => {
		const [start, to] = picked();
		const text = editor.getText();
		const from = text.slice(0, start).lastIndexOf("\n") + 1;
		const lines = text.slice(from, to);
		const items = lines.trim() ? lines.replace(/^(?=.*\S)/gm, "- ") : "- " + lines;
		editor.replace(from, to, items, {
			selection: { anchor: from + items.length, head: from + items.length },
		});
		editor.focus();
	};
	byId("code").onclick = () => {
		const [from, to] = selected();
		// The first line keeps its indent.
		const text = editor.getText().slice(from, to).trimEnd().replace(/^(?:[^\S\n]*\n)+/, "");
		// Longer than any fence inside, which would close the block.
		const runs = (text.match(/\x60{3,}/g) ?? []).map((run) => run.length + 1);
		const fence = "\x60".repeat(Math.max(3, ...runs));
		const start = from + fence.length + 2;
		editor.replace(from, to, `\n${fence}\n${text}\n${fence}\n`, {
			selection: { anchor: start, head: start + text.length },
		});
		editor.focus();
	};
	for (const button of saveButtons)
		button.onclick = () => {
			// A comment that was typed isn't left behind.
			if (!commentForm.hidden && commentInput.value.trim()) sendComment(true);
			else {
				commentForm.hidden = true;
				void save();
			}
		};
	publishButton.onclick = () => void publish();
	// On the window, after the links that open something on this page.
	addEventListener("click", (event) => {
		const { target, button, metaKey, ctrlKey, shiftKey, altKey, defaultPrevented } = event;
		if (defaultPrevented || button || metaKey || ctrlKey || shiftKey || altKey) return;
		const link = target instanceof Element && target.closest<HTMLAnchorElement>("a[href]");
		if (!link || link.target || link.origin !== location.origin) return;
		// Skips to a place on this page.
		if (link.hash && link.pathname + link.search === location.pathname + location.search) return;
		event.preventDefault();
		// These two pages are about the text itself.
		void leaveFor(link.href, ["pending-edits", "history"].includes(link.id) ? 10_000 : undefined);
	});
	document.addEventListener(
		"keydown",
		(event) => {
			if (
				(event.ctrlKey || event.metaKey) &&
				!event.altKey &&
				event.key.toLowerCase() === "s" &&
				!root.hidden &&
				(event.target === document.body || root.contains(event.target as Node))
			) {
				event.preventDefault();
				if (commentForm.hidden) void save();
				else if (!event.isComposing) sendComment(true);
			}
		},
		true,
	);

	// Lifecycle: keep a local copy and push what we can before the page goes away.
	/** Returns false when leaving would lose edits; decided before the flush changes the status. */
	function leave() {
		if (autosave.ended) return true;
		const { pending, halted } = autosave;
		if (pending) autosave.persist();
		// Nobody can open the backup of a post that is gone, or its copy on the device.
		if (halted === "denied") return !unsaved();
		if (!pending) return true;
		const safe =
			!autosave.unstored &&
			(autosave.status !== "error" || halted !== "");
		if (state.id) void autosave.flush();
		return safe;
	}
	addEventListener("pagehide", () => void leave());
	/** The member may have written more on another device meanwhile, or a co-editor may have saved. */
	function lookAgain(patience: number) {
		if (Date.now() - looked < patience || busy || dialog.open) return;
		if (!state.id || autosave.halted || autosave.pending) return;
		looked = Date.now();
		// A question waits until there is something to back up or to save.
		void refresh(false, false)
			.then((ready) => ready && autosave.basis < state.head && rebase(state, false))
			.catch(() => {});
	}
	/** The member may have signed in again in another tab or window. */
	const returned = () => {
		if (autosave.away) void autosave.retryNow();
		else lookAgain(10_000);
	};
	addEventListener("focus", returned);
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") leave();
		else returned();
	});
	// A window that stays open beside the phone keeps its focus.
	for (const type of ["pointermove", "pointerdown"])
		document.addEventListener(type, () => lookAgain(60_000), { passive: true });
	const risk = () => {
		if (autosave.ended) return "";
		if (!leave()) return "Leave without your changes?";
		if (saving || updating || later)
			return `This isn’t ${updating ? "published" : "saved"} yet. Leave anyway?`;
		return uploading ? "Discard pending image insertions?" : "";
	};
	let asked = false;
	/** Asks itself, because iPhones and iPads have no question before leaving. */
	function go(href: string) {
		const question = risk();
		if (question && !confirm(question)) return;
		asked = true;
		location.assign(href);
	}
	addEventListener("beforeunload", (event) => {
		if (risk() && !asked) {
			event.preventDefault();
			event.returnValue = true;
		}
		asked = false;
	});
	document.addEventListener("zfb:before-preparation", (event) => {
		if (risk()) event.preventDefault();
	});
	byId("fresh").onclick = () => void leaveFor("/?view=write");

	// Co-editors.
	async function sharing() {
		while (busy || composing) await pause(200);
		if (dialog.open) return;
		busy = true;
		try {
			if (!(await settled())) return;
			const owner = state.owner === viewer;
			const members = owner
				? await request<Person[]>("members")
				: state.coEditors;
			show("Co-editors");
			if (!members.length)
				answers.append(element("p", "No other editors available."));
			else if (!state.head)
				answers.append(element("p", "They can open this post after you save it for the first time."));
			for (const person of members) {
				const shared = state.coEditors.some((p) => p.id === person.id);
				if (!owner) {
					answers.append(element("p", person.name));
					continue;
				}
				choice((shared ? "Remove " : "Invite ") + person.name, async () => {
					dialog.close();
					busy = true;
					try {
						await request("share", {
							target: person.id,
							allow: !shared,
							expected: state.sharing,
						});
						await refresh(false);
						notify("Editors updated.");
					} catch (error) {
						if (error instanceof Failure && error.code === "stale")
							notify("Editors changed. Open Co-editors again.");
						else report(error);
					} finally {
						busy = false;
					}
				});
			}
		} catch (error) {
			report(error);
		} finally {
			busy = false;
		}
	}
	byId("share").onclick = () => void sharing();

	// Images.
	function anchor(offset?: number | null) {
		const { anchor, head } = editor.getSelection();
		return places.add(offset ?? Math.min(anchor, head), offset ?? Math.max(anchor, head));
	}
	function insertImage(asset: Asset, place: Place) {
		const text = "\n" + imageNotation(asset.label, asset.id) + "\n";
		const { anchor, head } = editor.getSelection();
		const at = places.take(place, text);
		if (!at) return false;
		const { from, to } = at;
		const below = from + text.length;
		// Whoever didn't move on writes below the image.
		const stayed = Math.min(anchor, head) === from && Math.max(anchor, head) === to;
		const moved = (at: number, other: number) => {
			if (at >= to && at > from) return at + below - to;
			return stayed || at > from || (at === from && other > at) ? below : at;
		};
		// With a selection, "Undo" takes the image back without what was typed around it.
		editor.replace(from, to, text, {
			selection: { anchor: moved(anchor, head), head: moved(head, anchor) },
			scrollIntoView: stayed,
		});
		if (!document.activeElement?.matches("input, textarea")) editor.focus();
		return true;
	}
	async function upload(file: File, place: Place, more = false) {
		const signal = editor.signal;
		uploading++;
		render();
		try {
			notify("Preparing image…");
			const picture = await prepare(file);
			if (signal.aborted) return;
			const form = new FormData();
			// The name becomes the label, in which the server refuses these characters.
			form.set(
				"file",
				picture.file,
				file.name
					.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "")
					.trim() || "Image",
			);
			if (picture.small) form.set("small", picture.small);
			mention("Uploading…");
			const asset = await request<Asset>("upload", form);
			// The word that an input method still converts comes first.
			while (composing && !signal.aborted) await pause(50);
			if (!signal.aborted) {
				mention();
				const added = insertImage(asset, place);
				if (!added) withoutImage();
				const { resized } = picture;
				const notes = [
					!added && "The text was replaced meanwhile, so the image wasn’t added. Choose it with Insert image.",
					resized &&
						"Image resized to " + resized.width + " × " + resized.height + ".",
					more && "Only the first image was added. Add the others one by one.",
				].filter(Boolean);
				// A Save clears the notice, so its own message says this.
				if (later) later.note += [...notes, ""].join(" ");
				// Inserting clears the notice, so this one is shown afterwards.
				else if (notes.length)
					notify(notes.join(" "), !added || more || late > 0);
			}
		} catch (error) {
			withoutImage();
			const damaged = error instanceof Failure && error.code === "invalid";
			if (!signal.aborted)
				report(
					error instanceof PictureError || autosave.away
						? error
						: new PictureError(damaged ? unreadable : "The image wasn’t added. " + explain(error)),
				);
		} finally {
			places.drop(place);
			uploading--;
			render();
		}
	}
	function acceptImages(files?: FileList, offset?: number | null) {
		const [first, ...others] = Array.from(files ?? []).filter(pictured);
		if (!first) return false;
		void upload(first, anchor(offset), others.length > 0);
		return true;
	}
	// A file dropped beside the text would open, in Firefox and Safari instead of this page.
	for (const type of ["dragover", "drop"] as const)
		document.addEventListener(type, (event) => {
			const { dataTransfer: data, target } = event;
			if (
				event.defaultPrevented ||
				!data?.types.includes("Files") ||
				(target instanceof HTMLInputElement && target.type === "file")
			)
				return;
			event.preventDefault();
			const covered =
				root.hidden ||
				root.closest("[inert]") ||
				document.querySelector("dialog[open]");
			// A picture dragged out of a page, such as the preview, comes with HTML.
			if (type === "drop" && !covered && !data.types.includes("text/html"))
				acceptImages(data.files, editor.getSelection().head);
		});
	byId("assets").onclick = async () => {
		const place = anchor();
		let transferred = false;
		show("Insert image");
		dialog.addEventListener(
			"close",
			() => {
				if (!transferred) places.drop(place);
			},
			{ once: true },
		);
		const file = element("input");
		file.type = "file";
		file.accept = formats;
		file.setAttribute("aria-label", "Upload image");
		file.onchange = () => {
			const picked = file.files?.[0];
			if (!picked) return;
			transferred = true;
			dialog.close();
			void upload(picked, place);
		};
		answers.append(
			element("p", "Upload an image, or choose an existing one. " + hint),
			file,
			alertLine(),
		);
		try {
			const assets = await request<Asset[]>("assets");
			if (!file.isConnected || !dialog.open) return;
			for (const asset of assets) {
				const b = choice(asset.label, () => {
					dialog.close();
					notify("");
					insertImage(asset, place);
				});
				const img = element("img");
				img.loading = "lazy";
				// The images page uses the same address, so both share a copy.
				img.src = `/?view=media&id=${encodeURIComponent(asset.id)}&size=small`;
				img.alt = "";
				img.width = 40;
				b.prepend(img);
			}
		} catch (error) {
			report(error);
		}
	};

	// Recovery of unsynchronized edits from this device.
	type Copy = ReturnType<typeof store.list>[number];
	/** The page was closed before an answer, and the draft has changed since, for example on a phone. */
	const unanswered = ({ unsent }: Copy) =>
		!!unsent?.id && unsent.revision < state.revision && !arrived(unsent, state);
	/** Whether that backup arrived: the server repeats the answer to a request that it has seen, and refuses any other. */
	async function ask(copy: Copy) {
		const { unsent } = copy;
		if (!unsent) return;
		const answer = await Promise.race([
			request<{ revision: number }>("sync", unsent).catch(() => null),
			pause(3000).then(() => null),
		]);
		if (!answer) return;
		copy.revision = answer.revision;
		copy.acked = unsent.fields;
		copy.drafted = unsent.base ?? copy.drafted;
		copy.unsent = null;
	}
	function restoreCopy(copy: Copy, asked = false) {
		const waits = !asked && unanswered(copy);
		const local = asked ? fields() : withEarly(copy.current);
		const known = arrived(copy.unsent, state) ? state.fields : copy.acked;
		const result = reconcile(known, local, state.fields);
		const merged = withEarly(result.merged);
		if (!waits && result.conflicts.length) {
			apply(local);
			// Until that is answered the text builds on the older draft, so nothing sends it unasked.
			autosave.restore(copy, state.base);
			review(known, local, state, merged, result.conflicts);
			return true;
		}
		if (!apply(waits ? local : merged)) return false;
		autosave.restore(copy, state.base);
		if (waits) {
			// Nothing else is sent or merged until then.
			autosave.halt("conflict");
			busy = true;
			catching = ask(copy).then(async () => {
				while (dialog.open || wordOpen()) await pause(50);
				busy = false;
				catching = null;
				restoreCopy(copy, true);
				if (!autosave.pending) notify("");
			});
		} else {
			autosave.adopt(state);
			if (autosave.halted === "conflict") autosave.resume();
			if (copy.unsent && copy.unsent.revision === autosave.revision)
				autosave.replay(copy.unsent);
		}
		if (!asked && copy.selection) {
			const length = editor.getText().length;
			editor.setSelection({
				anchor: Math.min(copy.selection.anchor, length),
				head: Math.min(copy.selection.head, length),
			});
		}
		if (!asked && copy.expanded) view.maximize(true);
		changed();
		catchUp();
		return true;
	}
	/** Adds what another tab left on this device to the text in the editor. */
	function combine(copy: Copy) {
		const known = arrived(copy.unsent, state) ? state.fields : copy.acked;
		const local = fields();
		const { merged, conflicts } = reconcile(known, local, copy.current);
		const taken = () => {
			store.removeKey(copy.key);
			// Its text can build on another version than its draft: on an older one after "Undo",
			// or on a newer one when the backup didn't arrive.
			const { base: own, drafted = state.base } = copy;
			if (own === null || own === drafted || same(merged, local)) return;
			if (own < drafted) autosave.rebased(Math.min(autosave.basis, own));
			else if (conflicts.every((key) => merged[key] === copy.current[key]))
				autosave.rebased(Math.min(Math.max(autosave.basis, own), state.head));
		};
		if (conflicts.length || !apply(merged)) {
			const other = { ...state, fields: copy.current };
			return review(known, local, other, merged, conflicts, null, taken);
		}
		taken();
		changed();
		catchUp();
		notify("Recovered.");
	}
	async function recover() {
		const copies = store
			.list(post)
			.filter((copy) => !same(copy.current, state.fields));
		for (const stale of store.list(post))
			if (same(stale.current, state.fields)) store.removeKey(stale.key);
		const mine = copies.find((copy) => copy.tab === store.tab);
		if (mine && restoreCopy(mine)) {
			notify("Recovered your text from this device.");
			if (mine.scrollTop)
				requestAnimationFrame(() => {
					const node = scroller();
					if (node) node.scrollTop = mine.scrollTop ?? 0;
				});
		}
		let others = copies.filter((copy) => copy !== mine);
		const unfinished =
			state.id || requestedDraft
				? []
				: store.list().filter((copy) => isNewDraft(copy.post));
		const asked = others.filter(unanswered);
		if (asked.length) {
			await Promise.all(asked.map(ask));
			others = others.filter((copy) => {
				// Nothing was typed after the backup that arrived.
				const done = asked.includes(copy) && !copy.unsent && same(copy.current, copy.acked);
				if (done) store.removeKey(copy.key);
				return !done;
			});
		}
		const offered = [...others, ...unfinished];
		if (!offered.length || dialog.open) return;
		show(
			unfinished.length && !others.length
				? "Recover unfinished post?"
				: "Recover text from this device?",
		);
		for (const copy of offered) {
			const item = element("div");
			item.className = "recovery";
			item.append(
				element("strong", copy.current.title || "Untitled draft"),
				element("small", new Date(copy.at).toLocaleString()),
				element("pre", copy.current.body.slice(0, 400)),
			);
			answers.append(item);
			const recoverButton = choice("Recover draft", () => {
				if (isNewDraft(copy.post) && copy.post !== post) {
					dialog.close();
					location.assign("/?view=write&draft=" + copy.post);
					return;
				}
				// Afterwards, because it may ask a question of its own.
				dialog.addEventListener("close", () => combine(copy), { once: true });
				dialog.close();
			});
			recoverButton.className = "primary";
			choice("Discard", () => {
				store.removeKey(copy.key);
				item.remove();
				recoverButton.remove();
				if (!answers.querySelector(".recovery")) dialog.close();
			});
		}
	}
	// Restore a copy from this tab under a new-draft id, even if written by another tab.
	if (!state.id && requestedDraft) {
		const copy = store.list(requestedDraft)[0];
		if (copy && copy.tab !== store.tab) {
			store.removeKey(copy.key);
			restoreCopy(copy);
		}
	}

	configure();
	render();
	showSync(autosave.status, "");
	const wanted = Number(params.get("restore"));
	if (params.has("restore")) {
		params.delete("restore");
		history.replaceState(history.state, "", "/?" + params);
	}
	void recover();
	catchUp();
	if (Object.keys(early).length) keepEarly();
	/** "Restore" in History. Questions about text on this device come first. */
	async function bring(version: number) {
		const text = await request<Fields>("version", undefined, "&version=" + version);
		const come = async () => {
			while (busy || dialog.open || wordOpen()) {
				if (dialog.open)
					await new Promise((done) => dialog.addEventListener("close", done, { once: true }));
				// "Recover draft" can ask once more.
				await pause(50);
			}
			if (autosave.halted !== "conflict")
				return replace(text, "Version " + version + " is in the editor", "Save to keep it.");
			toast.show("Version " + version + " isn’t in the editor yet", {
				tone: "info",
				stay: 0,
				text: "Both texts changed the same part. First choose which one to keep.",
				actions: [{ label: "Choose", run: () => void answered().then(come) }],
			});
		};
		await come();
	}
	function keepEarly() {
		if (dialog.open) dialog.addEventListener("close", keepEarly, { once: true });
		else changed();
	}
	const restored = () =>
		void bring(wanted).catch((error) => {
			const heading = "Version " + wanted + " isn’t in the editor yet";
			if (autosave.away) askToSignIn(heading, restored);
			else
				toast.show(heading, {
					tone: "danger",
					stay: 0,
					text: explain(error),
					actions: [{ label: "Try again", run: restored }],
				});
		});
	if (wanted && state.id) restored();
	else if (state.head && !same(withoutEarly(fields()), state.headFields) && !dialog.open)
		toast.show("Your unsaved changes are back", {
			tone: "info",
			stay: 12_000,
			actions: [
				{ label: "See changes", run: compare },
				{ label: "Discard", run: discard },
			],
		});
	if (!dialog.open && !state.id && !root.contains(document.activeElement))
		title.focus({ preventScroll: true });
	if (new URLSearchParams(location.search).get("view") === "settings")
		openSettings(false);
}

import type { Editor } from "@takazudo/zudo-editor";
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
} from "./picture.js";
import { edits, reconcile, type Fields } from "./merge.js";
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
import { Autosave, type SyncRefusal, type SyncState } from "./sync.js";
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
if (standalone) editorSettings(standalone, member).show();
else if (root) writer(root, member);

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
	const headerStatus = document.querySelector<HTMLButtonElement>(
		"header [data-sync-status]",
	);
	const syncPanel = byId("sync-panel");
	const menu = byId("status-menu");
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
	let preferences: EditorPreferences = load(viewer);
	let composing = false,
		mode = "",
		busy = false,
		uploading = 0,
		vimOn: boolean | undefined;
	title.value = state.fields.title;
	summary.value = state.fields.summary;
	topic.value = state.fields.topic;

	/** Also fills the line of an open dialog, which hides the notice behind it. */
	function notify(message: string) {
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
			title: title.value,
			summary: summary.value,
			topic: topic.value,
			body: editor.getText(),
		};
	}
	const editor: Editor = createEditor({
		parent: byId("mount"),
		text: state.fields.body,
		documentId: post,
		tokenClasses: true,
		onChange: () => {
			notify("");
			changed();
		},
		onSelection: () => queueMicrotask(status),
		onPaste: (event) => acceptImage(event.clipboardData?.files[0]),
		onDrop: (event, offset) =>
			acceptImage(event.dataTransfer?.files[0], offset),
	});
	function configure() {
		applyPreferences(editor, desk, preferences, "article", {
			label: "Markdown body",
			previousVim: vimOn,
			vimSave: () => openCheckpoint(),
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
		const error = await response.json().catch(() => ({}));
		if (response.status >= 500 || [408, 429].includes(response.status))
			return "network";
		if (response.status === 401) return "signed-out";
		if (error.code === "stale" || error.code === "other") return error.code;
		return [403, 404].includes(response.status) ? "denied" : "invalid";
	}

	// Working draft synchronization.
	const autosave = new Autosave(
		{
			read: fields,
			key: () => crypto.randomUUID(),
			delay: () => preferences.delay,
			online: () => navigator.onLine,
			send: async (op, keepalive) => {
				try {
					const response = await send("sync&id=" + encodeURIComponent(op.id), {
						method: "POST",
						keepalive,
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ action: "sync", ...op }),
					});
					if (!response.ok)
						return { ok: false, reason: await refusal(response) };
					const result = await response.json();
					adoptId(result.id);
					return { ok: true, id: result.id, revision: result.revision };
				} catch {
					return { ok: false, reason: "network" };
				}
			},
			present: async () => {
				try {
					const response = await send("session");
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
					base: autosave.rebase,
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
			stale: () => refresh(true),
			state: (value, detail) => showSync(value, detail),
		},
		{ id: state.id, revision: state.revision, fields: state.fields },
	);
	function adoptId(id: string) {
		if (state.id || !id) return;
		state = { ...state, id };
		store.rename(post, id);
		store.forward(post, id);
		post = id;
		params.delete("draft");
		history.replaceState(
			history.state,
			"",
			"/?view=write&id=" + encodeURIComponent(id),
		);
		render();
	}
	const words: Record<SyncState, [string, string]> = {
		synced: ["cloud", "Synced"],
		saving: ["pending", "Saving…"],
		local: ["pending", "Saved locally"],
		syncing: ["refresh-cw", "Syncing…"],
		offline: ["cloud-off", "Offline"],
		error: ["cloud-off", "Sync error"],
	};
	let away = false;
	function showSync(value: SyncState, detail: string) {
		const word = words[value][1];
		for (const node of document.querySelectorAll<HTMLElement>(
			"[data-sync-status]",
		)) {
			node.dataset.state = value;
			node.hidden = false;
			const label = node.querySelector("span");
			if (label) label.textContent = word;
			node.title = detail ? word + " · " + detail : word;
			if (node instanceof HTMLButtonElement)
				node.setAttribute("aria-label", "Draft sync · " + word);
		}
		if (autosave.away) signedOut(byId("sync-caption"));
		else
			byId("sync-caption").textContent =
				detail ||
				(value === "synced"
					? "All draft changes are synced."
					: value === "syncing"
						? "Sending your latest edits."
						: "Your latest edits are on this device.");
		if (away || autosave.away) notify("");
		away = autosave.away;
		byId<HTMLButtonElement>("sync-now").disabled = value === "synced";
		if (value === "synced") delete root.dataset.unsynced;
		else root.dataset.unsynced = "";
	}
	function changed() {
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
						}
					: {},
		);
		if (!response.ok) {
			const reason = await refusal(response.clone());
			if (reason === "signed-out" || reason === "other") autosave.halt(reason);
			const error = await response.json().catch(() => ({}));
			throw new Failure(
				error.code ?? String(response.status),
				error.message ?? "Request failed",
			);
		}
		return response.json();
	}
	class Failure extends Error {
		constructor(
			readonly code: string,
			message: string,
		) {
			super(message);
		}
	}
	function report(error: unknown) {
		if (error instanceof PictureError) {
			notify(error.message);
			return;
		}
		if (autosave.away) {
			notify("");
			return;
		}
		notify(
			error instanceof Failure &&
				["403", "unavailable", "404"].includes(error.code)
				? "Access lost. Your changes are still here."
				: error instanceof Failure && error.code === "codec"
					? "Choose an 8-bit RGB or RGBA PNG."
					: error instanceof Failure && error.code === "413"
						? "Choose an image up to 5 MiB."
						: error instanceof Failure &&
								["invalid", "stale"].includes(error.code) &&
								error.message !== "Request failed"
							? error.message
							: "Connection interrupted. Retry when ready.",
		);
	}
	function apply(next: Fields) {
		if (composing) return false;
		const body = editor.getText();
		if (body !== next.body) {
			const changes = edits(body, next.body) ?? [
				{ from: 0, to: body.length, insert: next.body },
			];
			const result = editor.applyExternalChanges({
				signal: editor.signal,
				base: body,
				changes,
			});
			if (result !== "applied") return false;
		}
		title.value = next.title;
		summary.value = next.summary;
		topic.value = next.topic;
		return true;
	}

	/**
	 * Load the server draft and fold it into the editor. Non-overlapping edits merge;
	 * overlapping ones pause syncing until the member chooses. Resolves true when a
	 * sync may be retried.
	 */
	async function refresh(reconcileEdits: boolean): Promise<boolean> {
		const remote = await request<State>("draft");
		const known = autosave.acked;
		state = { ...remote };
		render();
		if (!reconcileEdits && remote.revision === autosave.revision) return true;
		const local = fields();
		const first = reconcile(known, local, remote.fields);
		if (first.conflicts.length) {
			review(known, local, remote, first.merged, first.conflicts);
			return false;
		}
		if (!apply(first.merged)) return false;
		autosave.adopt(remote.revision, remote.fields);
		if (remote.base !== remote.head) return rebase(remote);
		changed();
		return true;
	}
	/**
	 * The draft fell behind a version recorded elsewhere: merge it, then sync with
	 * the new base. `from` is the version the editor content already contains.
	 */
	async function rebase(
		remote: State,
		from = autosave.rebase ?? remote.base,
	): Promise<boolean> {
		// A post that was never checkpointed has base 0, which is no stored version.
		const base = from
			? await request<Fields>("version", undefined, "&version=" + from)
			: { title: "", summary: "", topic: "", body: "" };
		const head = remote.headFields ?? base;
		const local = fields();
		const result = reconcile(base, local, head);
		if (result.conflicts.length) {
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
		autosave.adopt(remote.revision, remote.fields, remote.head);
		changed();
		return true;
	}
	function review(
		known: Fields,
		local: Fields,
		remote: State,
		merged: Fields,
		conflicts: (keyof Fields)[],
		rebaseTo: number | null = null,
	) {
		autosave.halt("conflict");
		show(
			conflicts.length ? "Resolve concurrent edits" : "Review newer version",
		);
		answers.append(
			element(
				"p",
				"Someone else changed this draft while you were editing. Choose a version for each conflict.",
			),
		);
		const selected = new Set<string>();
		for (const key of Object.keys(local) as (keyof Fields)[]) {
			if (known[key] === remote.fields[key] && known[key] === local[key])
				continue;
			answers.append(element("h3", key));
			for (const [name, value] of [
				["Base", known[key]],
				["Latest", remote.fields[key]],
				["Yours", local[key]],
			])
				answers.append(element("strong", name), element("pre", value));
			if (conflicts.includes(key)) {
				const select = element("select");
				select.setAttribute("aria-label", "Resolve " + key);
				for (const [value, label] of [
					["", "Choose a version"],
					["mine", "Keep mine"],
					["remote", "Use latest"],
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
			"Apply to my draft",
			() => {
				if (selected.size !== conflicts.length) {
					notify("Choose a version for each conflict.");
					return;
				}
				dialog.close();
				if (!same(local, fields()) || !apply(merged)) {
					notify("Draft changed. Sync again to compare.");
					autosave.resume();
					return;
				}
				autosave.adopt(state.revision, state.fields, rebaseTo);
				autosave.resume();
				notify("Combined with the latest draft.");
				catchUp();
			},
			true,
		);
	}

	/** Merge a version recorded elsewhere (REST, MCP, another tab) that the editor lacks. */
	let catching: Promise<unknown> | null = null;
	function catchUp() {
		if (!state.id || state.base === state.head || dialog.open) return;
		if (autosave.rebase === state.head || catching) return;
		catching = rebase(state)
			.catch(report)
			.finally(() => {
				catching = null;
			});
	}

	/** Push local edits and confirm the server draft is current and reconciled. */
	async function settled(): Promise<boolean> {
		if (composing) return false;
		if (!(await autosave.flush())) {
			notify(
				autosave.away
					? ""
					: autosave.halted === "denied"
						? "Access lost. Your changes are still here."
						: autosave.halted === "rejected" || autosave.halted === "stale"
							? "Sync stopped. Use Sync now to try again."
							: "Reconnect to continue. Your draft stays on this device.",
			);
			return false;
		}
		if (!state.id) {
			notify("Write something first.");
			return false;
		}
		const remote = await request<State>("draft");
		if (remote.revision !== autosave.revision || remote.base !== remote.head) {
			await refresh(true);
			notify("The draft changed. Check it and try again.");
			return false;
		}
		state = remote;
		render();
		return true;
	}

	// Checkpoints.
	function openCheckpoint() {
		if (composing || busy || dialog.open || uploading) return;
		if (!title.value.trim()) {
			notify("Give the post a title first.");
			title.focus();
			return;
		}
		void autosave.flush();
		show("Save checkpoint");
		const form = element("form");
		form.className = "checkpoint";
		const name = element("input");
		name.id = "checkpoint-name";
		name.maxLength = 100;
		name.required = true;
		name.autocomplete = "off";
		name.placeholder = "What changed?";
		const notes = element("textarea");
		notes.id = "checkpoint-notes";
		notes.maxLength = 1200;
		notes.rows = 3;
		notes.placeholder = "Why did you make this change?";
		const nameLabel = element("label", "Checkpoint name");
		nameLabel.append(name);
		const notesLabel = element("label", "Notes ");
		notesLabel.append(element("span", "(optional)"), notes);
		const submit = element("button", "Save checkpoint");
		submit.type = "submit";
		submit.className = "primary";
		submit.disabled = true;
		form.append(
			element(
				"p",
				"Keep this version in the post history. Only you and your co-editors can see it.",
			),
			nameLabel,
			notesLabel,
			element("p", "This won’t change the published post."),
			alertLine(),
			submit,
		);
		answers.append(form);
		name.oninput = () => {
			submit.disabled = !name.value.trim();
		};
		notes.onkeydown = (event) => {
			if (
				event.key === "Enter" &&
				(event.ctrlKey || event.metaKey) &&
				!event.isComposing
			) {
				event.preventDefault();
				form.requestSubmit();
			}
		};
		let key = crypto.randomUUID(),
			sent = "";
		form.onsubmit = async (event) => {
			event.preventDefault();
			if (busy || !name.value.trim()) return;
			busy = true;
			submit.disabled = true;
			notify("");
			try {
				if (!(await settled())) return;
				const payload = JSON.stringify([
					name.value,
					notes.value,
					state.head,
					state.revision,
				]);
				if (payload !== sent) key = crypto.randomUUID();
				sent = payload;
				const result = await request<{ id: string; version: number }>(
					"checkpoint",
					{
						head: state.head,
						revision: state.revision,
						name: name.value,
						notes: notes.value,
						key,
					},
				);
				dialog.close();
				await refresh(false);
				notify(
					"Checkpoint saved · " + name.value.trim() + " · v" + result.version,
				);
			} catch (failure) {
				report(failure);
			} finally {
				busy = false;
				submit.disabled = !name.value.trim();
			}
		};
		name.focus();
	}

	// Publication.
	function openPublish() {
		if (composing || busy || dialog.open || uploading) return;
		const current = fields();
		const live = state.published !== null;
		if (!current.title.trim()) {
			notify("Give the post a title first.");
			title.focus();
			return;
		}
		if (live && same(current, state.publishedFields)) {
			notify("The team already has this version.");
			return;
		}
		void autosave.flush();
		show(live ? "Update team post?" : "Publish to the team?");
		const peek = element("div");
		peek.className = "peek";
		peek.append(
			element("strong", current.title),
			element("p", current.summary),
		);
		answers.append(
			peek,
			element(
				"p",
				root.dataset.public === undefined
					? live
						? "Team members will see this draft. Existing comments stay with the post."
						: "Team members will be able to read and comment on this post."
					: "Public reading is on, so anyone can read this post and its images without signing in.",
			),
			element(
				"p",
				state.head && same(current, state.headFields)
					? "Uses the latest checkpoint as the published version."
					: "This will also create one checkpoint in the post history.",
			),
			alertLine(),
		);
		let key = crypto.randomUUID(),
			sent = "";
		const confirm = choice(
			live ? "Update post" : "Publish post",
			async () => {
				if (busy) return;
				busy = true;
				confirm.disabled = true;
				notify("");
				try {
					if (!(await settled())) return;
					const payload = JSON.stringify([state.head, state.revision]);
					if (payload !== sent) key = crypto.randomUUID();
					sent = payload;
					await request("publish", {
						head: state.head,
						revision: state.revision,
						key,
					});
					dialog.close();
					await refresh(false);
					notify(live ? "Updated for team" : "Published to team");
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
					await request("withdraw", { published: state.published });
					dialog.close();
					await refresh(false);
					notify("Moved to draft. The post is no longer in the team feed.");
				} catch (failure) {
					report(failure);
					if (failure instanceof Failure && failure.code === "stale")
						await refresh(false).catch(() => {});
				} finally {
					busy = false;
					confirm.disabled = false;
				}
			},
			true,
		);
		confirm.focus();
	}

	// Status menu, sync panel and in-place editor settings.
	const stateButton = byId<HTMLButtonElement>("state");
	function toggleMenu(open = menu.hidden) {
		menu.hidden = !open;
		stateButton.setAttribute("aria-expanded", String(open));
		if (open) {
			const bounds = stateButton.getBoundingClientRect();
			menu.style.top = bounds.bottom + 6 + "px";
			menu.style.left =
				Math.max(8, Math.min(bounds.left, innerWidth - menu.offsetWidth - 8)) +
				"px";
			menu.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
		}
	}
	stateButton.onclick = () => toggleMenu();
	menu.addEventListener("click", (event) => {
		const option = (event.target as Element).closest<HTMLElement>(
			"[data-status-option]",
		);
		if (!option) return;
		toggleMenu(false);
		const live = state.published !== null;
		if (option.dataset.statusOption === "draft" && live) openWithdraw();
		else if (option.dataset.statusOption === "published" && !live)
			openPublish();
		stateButton.focus();
	});
	menu.addEventListener("keydown", (event) => {
		const items = [
			...menu.querySelectorAll<HTMLElement>("button,a:not([hidden])"),
		];
		const at = items.indexOf(document.activeElement as HTMLElement);
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			toggleMenu(false);
			stateButton.focus();
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			items[
				(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length
			]?.focus();
		}
	});
	function toggleSync(open = syncPanel.hidden) {
		syncPanel.hidden = !open;
		headerStatus?.setAttribute("aria-expanded", String(open));
		if (open && headerStatus) {
			const bounds = headerStatus.getBoundingClientRect();
			syncPanel.style.top = bounds.bottom + 8 + "px";
			// On a phone the button is far from the right edge.
			const room = innerWidth - syncPanel.offsetWidth - 8;
			syncPanel.style.right =
				Math.max(8, Math.min(innerWidth - bounds.right, room)) + "px";
			byId("sync-delay").focus();
		}
	}
	headerStatus?.addEventListener("click", () => toggleSync());
	syncPanel.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.stopPropagation();
			toggleSync(false);
			headerStatus?.focus();
		}
	});
	document.addEventListener("click", (event) => {
		const target = event.target as Node;
		if (!menu.hidden && !menu.contains(target) && !stateButton.contains(target))
			toggleMenu(false);
		if (
			!syncPanel.hidden &&
			!syncPanel.contains(target) &&
			!headerStatus?.contains(target)
		)
			toggleSync(false);
	});
	byId<HTMLSelectElement>("sync-delay").onchange = (event) => {
		settings.set({
			...preferences,
			delay: Number((event.target as HTMLSelectElement).value) as 1,
		});
	};
	byId("sync-now").onclick = () => void autosave.retryNow();
	addEventListener("online", () => void autosave.retryNow());
	addEventListener("offline", () => autosave.changed());

	const settings = editorSettings(panel, viewer, (next) => {
		preferences = next;
		configure();
	});
	let resumeExpanded = false,
		resumeSelection = editor.getSelection(),
		resumeScroll = 0;
	const scroller = () =>
		byId("mount").querySelector<HTMLElement>(".cm-scroller");
	function openSettings(push: boolean) {
		resumeExpanded = view.maximized;
		resumeSelection = editor.getSelection();
		resumeScroll = scroller()?.scrollTop ?? 0;
		autosave.persist();
		if (resumeExpanded) view.maximize(false);
		if (push)
			history.pushState(
				{ editorSettings: true },
				"",
				"/?view=settings&section=editor" +
					(state.id ? "&from=" + encodeURIComponent(state.id) : ""),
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
		editor.setSelection(resumeSelection);
		const node = scroller();
		if (node) node.scrollTop = resumeScroll;
		editor.focus();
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
		if (history.state?.editorSettings) history.back();
		else {
			history.replaceState(null, "", editorHref());
			closeSettings();
		}
	});
	addEventListener("popstate", (event) => {
		if (event.state?.editorSettings && panel.hidden) openSettings(false);
		else if (!event.state?.editorSettings && !panel.hidden) closeSettings();
	});
	const editorHref = () =>
		state.id
			? "/?view=write&id=" + encodeURIComponent(state.id)
			: "/?view=write" + (params.has("draft") ? "&draft=" + post : "");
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
		const pending = live && !same(current, state.publishedFields);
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
		byId("pending-edits").hidden = !pending;
		byId("focus-pending").hidden = !pending;
		for (const option of menu.querySelectorAll<HTMLElement>(
			"[data-status-option]",
		))
			option.setAttribute(
				"aria-checked",
				String((option.dataset.statusOption === "published") === live),
			);
		const id = encodeURIComponent(state.id);
		for (const [node, target] of [
			["history", "/?view=history&id=" + id],
			["pending-edits", "/?view=history&id=" + id + "&compare=published"],
			["compare-menu", "/?view=history&id=" + id + "&compare=published"],
			["view-published", "/?view=post&id=" + id],
			["view-published-menu", "/?view=post&id=" + id],
			[
				"editor-settings",
				"/?view=settings&section=editor" + (id ? "&from=" + id : ""),
			],
			["back-to-editor", editorHref()],
		] as const)
			byId<HTMLAnchorElement>(node).href = target;
		byId("history").hidden = !state.head;
		byId("view-published").hidden = !live;
		byId("view-published-menu").hidden = !live;
		byId("compare-menu").hidden = !pending;
		const publish = byId<HTMLButtonElement>("publish");
		publish.textContent = live ? "Update" : "Publish";
		publish.disabled = live && !pending;
		publish.title = live
			? pending
				? "Publish your latest edits"
				: "Already up to date"
			: "Publish this draft to the team";
		byId("hint").textContent = !live
			? state.coEditors.length
				? "Only you and your co-editors can see this draft."
				: "Only you can see this draft until you share or publish it."
			: pending
				? "Your team sees the last published version until you update."
				: "Your team sees this version.";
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
			notify("");
			changed();
		};
	byId("undo").onclick = () => editor.undo();
	byId("redo").onclick = () => editor.redo();
	const picked = () => {
		const { anchor, head } = editor.getSelection();
		return [Math.min(anchor, head), Math.max(anchor, head)] as const;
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
	for (const [id, mark] of [
		["bold", "**"],
		["italic", "*"],
	])
		byId(id).onclick = () => {
			const [from, to] = picked();
			const text = editor.getText().slice(from, to);
			editor.replace(from, to, mark + text + mark, {
				selection: {
					anchor: from + mark.length,
					head: from + mark.length + text.length,
				},
			});
			editor.focus();
		};
	byId("list").onclick = () => {
		const [start, to] = picked();
		const text = editor.getText();
		const from = text.slice(0, start).lastIndexOf("\n") + 1;
		const items = text.slice(from, to).replace(/^/gm, "- ");
		editor.replace(from, to, items, {
			selection: { anchor: from + items.length, head: from + items.length },
		});
		editor.focus();
	};
	byId("code").onclick = () => {
		const [from, to] = picked();
		const text = editor.getText().slice(from, to);
		// Longer than any fence inside, which would close the block.
		const runs = (text.match(/\x60{3,}/g) ?? []).map((run) => run.length + 1);
		const fence = "\x60".repeat(Math.max(3, ...runs));
		const start = from + fence.length + 2;
		editor.replace(from, to, `\n${fence}\n${text}\n${fence}\n`, {
			selection: { anchor: start, head: start + text.length },
		});
		editor.focus();
	};
	for (const id of ["save", "quick"]) byId(id).onclick = () => openCheckpoint();
	byId("publish").onclick = () => openPublish();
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
				if (!event.isComposing) openCheckpoint();
			}
		},
		true,
	);

	// Lifecycle: keep a local copy and push what we can before the page goes away.
	/** Returns false when leaving would lose edits; decided before the keepalive flush changes the status. */
	function leave() {
		if (!autosave.pending) return true;
		autosave.persist();
		const safe =
			!autosave.unstored &&
			(autosave.status !== "error" || autosave.halted !== "");
		if (state.id) void autosave.flush(true);
		return safe;
	}
	addEventListener("pagehide", () => void leave());
	/** The member may have signed in again in another tab or window. */
	const returned = () => {
		if (autosave.away) void autosave.retryNow();
	};
	addEventListener("focus", returned);
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") leave();
		else returned();
	});
	addEventListener("beforeunload", (event) => {
		if ((!leave() && autosave.pending) || uploading) {
			event.preventDefault();
			event.returnValue = true;
		}
	});
	document.addEventListener("zfb:before-preparation", (event) => {
		if (!leave() && autosave.pending) event.preventDefault();
	});
	byId("fresh").onclick = () => {
		if (uploading && !confirm("Discard pending image insertions?")) return;
		leave();
		location.assign("/?view=write");
	};

	// Co-editors.
	async function sharing() {
		if (!state.id) {
			notify("Write something first.");
			return;
		}
		if (busy || composing || uploading) return;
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
		return editor.trackRange({
			from: offset ?? Math.min(anchor, head),
			to: offset ?? Math.max(anchor, head),
		});
	}
	type Anchor = ReturnType<typeof anchor>;
	function insertImage(asset: Asset, range: Anchor) {
		const at = range.get();
		range.dispose();
		if (!at || composing) {
			notify("Location changed. Choose a position and reopen Insert image.");
			return false;
		}
		const label = asset.label.replace(/[\[\]<>{}]/g, "").trim() || "Image";
		editor.replace(
			at.from,
			at.to,
			"\n![" + label + "](asset:" + asset.id + ")\n",
		);
		editor.focus();
		return true;
	}
	async function upload(file: File, range: Anchor) {
		const signal = editor.signal;
		uploading++;
		try {
			notify("Preparing image…");
			const picture = await prepare(file);
			if (signal.aborted) return;
			const form = new FormData();
			// The name becomes the label, which the server refuses with invisible characters.
			form.set(
				"file",
				picture.file,
				file.name.replace(/[\p{Cc}\p{Cf}]/gu, "").trim() || "Image",
			);
			notify("Uploading…");
			const asset = await request<Asset>("upload", form);
			if (!signal.aborted) {
				notify("");
				// Inserting clears the notice, so the new size is shown afterwards.
				if (insertImage(asset, range) && picture.resized)
					notify(
						"Image resized to " +
							picture.resized.width +
							" × " +
							picture.resized.height +
							".",
					);
			}
		} catch (error) {
			if (!signal.aborted)
				report(
					error instanceof Failure && error.code === "invalid"
						? new PictureError(unreadable)
						: error,
				);
		} finally {
			range.dispose();
			uploading--;
		}
	}
	function acceptImage(file?: File, offset?: number | null) {
		if (!file || !pictured(file)) return false;
		void upload(file, anchor(offset));
		return true;
	}
	byId("assets").onclick = async () => {
		const range = anchor();
		let transferred = false;
		show("Insert image");
		dialog.addEventListener(
			"close",
			() => {
				if (!transferred) range.dispose();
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
			void upload(picked, range);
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
					insertImage(asset, range);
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
	function restoreCopy(copy: ReturnType<typeof store.list>[number]) {
		const local = copy.current;
		let known = copy.acked,
			knownRevision = copy.revision;
		if (
			copy.unsent &&
			state.revision === copy.unsent.revision + 1 &&
			same(copy.unsent.fields, state.fields)
		) {
			known = state.fields;
			knownRevision = state.revision;
		}
		if (knownRevision === state.revision && same(known, state.fields)) {
			if (!apply(local)) return false;
			autosave.adopt(state.revision, state.fields, copy.base);
		} else {
			const result = reconcile(known, local, state.fields);
			if (result.conflicts.length) {
				apply(local);
				review(known, local, state, result.merged, result.conflicts);
				return true;
			}
			if (!apply(result.merged)) return false;
			autosave.adopt(state.revision, state.fields);
		}
		if (copy.unsent && copy.unsent.revision === autosave.revision)
			autosave.replay(copy.unsent);
		if (copy.selection) {
			const length = editor.getText().length;
			editor.setSelection({
				anchor: Math.min(copy.selection.anchor, length),
				head: Math.min(copy.selection.head, length),
			});
		}
		if (copy.expanded) view.maximize(true);
		changed();
		catchUp();
		return true;
	}
	function recover() {
		const copies = store
			.list(post)
			.filter((copy) => !same(copy.current, state.fields));
		for (const stale of store.list(post))
			if (same(stale.current, state.fields)) store.removeKey(stale.key);
		const mine = copies.find((copy) => copy.tab === store.tab);
		if (mine && restoreCopy(mine)) {
			notify("Recovered unsynced edits from this device.");
			if (mine.scrollTop)
				requestAnimationFrame(() => {
					const node = scroller();
					if (node) node.scrollTop = mine.scrollTop ?? 0;
				});
		}
		const others = copies.filter((copy) => copy !== mine);
		const unfinished =
			state.id || requestedDraft
				? []
				: store.list().filter((copy) => isNewDraft(copy.post));
		const offered = [...others, ...unfinished];
		if (!offered.length || dialog.open) return;
		show(
			unfinished.length && !others.length
				? "Recover unfinished post?"
				: "Recover unsynced changes?",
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
				dialog.close();
				if (isNewDraft(copy.post) && copy.post !== post) {
					location.assign("/?view=write&draft=" + copy.post);
					return;
				}
				store.removeKey(copy.key);
				if (restoreCopy(copy)) notify("Recovered. Syncing…");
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
	recover();
	catchUp();
	if (!dialog.open && !state.id) title.focus({ preventScroll: true });
	if (new URLSearchParams(location.search).get("view") === "settings")
		openSettings(false);
}

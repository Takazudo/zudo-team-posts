import { createEditor, type Editor } from "@takazudo/zudo-editor";
import { vimMode } from "@takazudo/zudo-editor/vim";
import { byId, layout } from "./layout.js";
import { element, preview } from "./preview.js";
import { edits, reconcile, type Fields } from "./merge.js";

type Person = { id: string; name: string };
type Snapshot = {
	fields: Fields;
	id: string;
	owner: string;
	coEditors: Person[];
	version: number;
	live: boolean;
};
type Save = {
	fields: Fields;
	expected: number;
	publish: boolean;
	key: string;
	action: "save";
};
type Asset = { id: string; label: string };
const root = document.querySelector<HTMLElement>("[data-initial]");
const member = root?.closest<HTMLElement>("[data-reader]")?.dataset.reader;
if (!member || !root?.dataset.initial) throw Error("Missing writing session");
const viewer = member;
const prefix = "team-posts:" + viewer + ":";
const title = byId<HTMLTextAreaElement>("title"),
	summary = byId<HTMLTextAreaElement>("summary"),
	topic = byId<HTMLInputElement>("topic");
topic.setAttribute("list", "topics");
const dialog = byId<HTMLDialogElement>("choices"),
	answers = byId("answers");
const os = matchMedia("(prefers-color-scheme: dark)");
const equal = (a: unknown, b: unknown) =>
	JSON.stringify(a) === JSON.stringify(b);
let base: Snapshot = JSON.parse(root.dataset.initial);
let busy = false,
	composing = false,
	vim = false,
	mode = "",
	dirty = false,
	uploading = 0;
let pending: Save | undefined;
summary.value = base.fields.summary;
title.value = base.fields.title;
const recoveryRoot = () => prefix + "pending:" + base.id;
// Only a write or an explicit Recover claims a slot. Never derive a
// deletion target from the next document's ID.
let ownedKey: string | undefined;
function claimCopy() {
	if (ownedKey) return ownedKey;
	const root = recoveryRoot();
	ownedKey =
		sessionStorage.getItem(root) === null
			? root
			: root + ":" + crypto.randomUUID();
	return ownedKey;
}
function releaseCopy() {
	const key = ownedKey;
	ownedKey = undefined;
	if (key) sessionStorage.removeItem(key);
}
function notify(message: string) {
	byId("notice").textContent = message;
}
function show(label: string) {
	byId("prompt").textContent = label;
	answers.replaceChildren();
	if (!dialog.open) dialog.showModal();
}
function choice(label: string, run: () => void) {
	const b = element("button", label);
	b.type = "button";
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
function position() {
	const before = editor.getText().slice(0, editor.getSelection().head);
	byId("position").textContent =
		(mode ? mode + " · " : "") +
		"Ln " +
		before.split("\n").length +
		", Col " +
		(before.length - before.lastIndexOf("\n"));
}
function hint() {
	byId("hint").textContent = base.live
		? "Draft changes stay private until you update."
		: base.coEditors.length
			? "Shared with co-editors."
			: "Drafts stay private until shared.";
}
function update() {
	hint();
	const current = fields();
	dirty = !equal(current, base.fields) || !!pending;
	try {
		if (dirty)
			sessionStorage.setItem(
				claimCopy(),
				JSON.stringify({ base, current, pending }),
			);
		else releaseCopy();
	} catch {
		byId("hint").textContent = "Tab recovery unavailable. Save before leaving.";
	}
	byId("state").textContent = dirty
		? "Unsaved"
		: base.version
			? "Saved · v" + base.version
			: "New draft";
	byId("publish").textContent = base.live ? "Update" : "Publish";
	byId("mount").classList.toggle("empty", !current.body);

	byId("count").textContent = current.body.length + " characters";
	const history = byId<HTMLAnchorElement>("history");
	history.hidden = !base.id;
	history.href =
		"/?view=post&id=" +
		encodeURIComponent(base.id) +
		"&revision=" +
		base.version;
	position();
	preview(byId("paper"), current);
}
const editor: Editor = createEditor({
	parent: byId("mount"),
	text: base.fields.body,
	documentId: base.id,
	lineNumbers: true,
	tokenClasses: true,
	fontFamily: "ui-monospace, monospace",
	wrap: true,
	dark: os.matches,
	fontSize: "16px",
	lineHeight: "1.76",
	contentAttributes: { "aria-label": "Markdown body" },
	onChange: () => {
		notify("");
		update();
	},
	onSelection: () => queueMicrotask(position),
	onPaste: (event) => acceptImage(event.clipboardData?.files[0]),
	onDrop: (event, offset) => acceptImage(event.dataTransfer?.files[0], offset),
});
os.onchange = () => editor.configure({ dark: os.matches });
function setVim(enabled: boolean) {
	vim = enabled;
	mode = vim ? "normal" : "";
	editor.configure({
		vim: vim
			? vimMode(
					() => void save(false),
					(status) => {
						mode = status ?? "";
						position();
					},
				)
			: null,
	});
	byId("vim").setAttribute("aria-pressed", String(vim));
	position();
}
try {
	setVim(localStorage.getItem(prefix + "vim") === "on");
} catch {
	setVim(false);
}
byId("vim").onclick = () => {
	setVim(!vim);
	try {
		localStorage.setItem(prefix + "vim", vim ? "on" : "off");
	} catch {
		notify("Vim preference applies only in this tab.");
	}
	editor.focus();
};
addEventListener("storage", (event) => {
	if (event.key === prefix + "vim" || event.key === null)
		setVim(event.newValue === "on");
});
layout(
	editor,
	() => composing,
	() => vim,
);
root.addEventListener(
	"compositionstart",
	() => {
		composing = true;
	},
	true,
);
root.addEventListener(
	"compositionend",
	() => {
		composing = false;
	},
	true,
);
for (const field of [title, topic, summary])
	field.oninput = () => {
		notify("");
		update();
	};
byId("undo").onclick = () => editor.undo();
byId("redo").onclick = () => editor.redo();
byId("heading").onclick = () => {
	editor.insert("## ");
	editor.focus();
};
byId("code").onclick = () => {
	editor.insert("\n\x60\x60\x60\n\n\x60\x60\x60\n");
	editor.focus();
};
addEventListener("beforeunload", (event) => {
	if (dirty || busy || uploading) {
		event.preventDefault();
		event.returnValue = true;
	}
});

class Failure extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}
async function request<T>(action: string, data?: object): Promise<T> {
	const response = await fetch(
		"/?view=write&action=" + action + "&id=" + encodeURIComponent(base.id),
		{
			signal: editor.signal,
			...(data instanceof FormData
				? { method: "POST", body: data }
				: data
					? {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(data),
						}
					: {}),
		},
	);
	if (!response.ok) {
		const error = await response.json().catch(() => ({}));
		throw new Failure(
			error.code ?? String(response.status),
			error.message ?? "Request failed",
		);
	}
	return response.json();
}
function report(error: unknown) {
	if (error instanceof DOMException && error.name === "AbortError") return;
	notify(
		error instanceof Failure &&
			["401", "403", "unavailable", "404"].includes(error.code)
			? "Access lost. Your changes are still here."
			: error instanceof Failure && error.code === "codec"
				? "Choose an 8-bit RGB or RGBA PNG."
				: error instanceof Failure && error.code === "413"
					? "Choose an image up to 5 MiB."
					: error instanceof Failure && error.code === "invalid"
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
function review(remote: Snapshot) {
	const local = fields();
	const { merged, conflicts } = reconcile(base.fields, local, remote.fields);
	show(conflicts.length ? "Resolve concurrent edits" : "Review newer version");
	answers.append(
		element(
			"p",
			"Compare v" +
				base.version +
				" with v" +
				remote.version +
				". Review the result before saving again.",
		),
	);
	const selected = new Set<string>();
	for (const key of Object.keys(local) as (keyof Fields)[]) {
		if (
			base.fields[key] === remote.fields[key] &&
			base.fields[key] === local[key]
		)
			continue;
		answers.append(element("h3", key));
		for (const [name, value] of [
			["Base", base.fields[key]],
			["Latest", remote.fields[key]],
			["Yours", local[key]],
		]) {
			answers.append(element("strong", name), element("pre", value));
		}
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
	for (const [label, snapshot] of [
		["Base editors", base],
		["Latest editors", remote],
	] as const)
		answers.append(
			element(
				"p",
				label +
					": " +
					(snapshot.coEditors.map((person) => person.name).join(", ") ||
						"Owner only"),
			),
		);
	choice("Apply to my draft", () => {
		if (selected.size !== conflicts.length) {
			answers.append(element("p", "Choose a version for each conflict."));
			return;
		}
		dialog.close();
		if (!equal(local, fields()) || !apply(merged)) {
			notify("Draft changed. Compare again.");
			return;
		}
		base = remote;
		update();
		notify("Review changes, then save.");
	});
}
// An interrupted POST may already have committed. Never replay a publication
// to find out. A later attempt uses the same unique key until a receipt exists,
// so even an in-flight first save cannot create a second post.
async function reconcilePending(op: Save, publish: boolean) {
	busy = true;
	try {
		const receipt = await request<Pick<
			Snapshot,
			"id" | "version" | "fields" | "live"
		> | null>("receipt", { action: "receipt", key: op.key });
		if (receipt) {
			try {
				releaseCopy();
			} catch {
				notify("Tab recovery unavailable.");
			}
			base = { ...base, ...receipt };
			pending = undefined;
			history.replaceState(
				null,
				"",
				"/?view=write&id=" + encodeURIComponent(receipt.id),
			);
			update();
		}
		show("Review interrupted save");
		answers.append(
			element(
				"p",
				receipt
					? "The earlier request was recorded as v" +
							receipt.version +
							". Current editor text is preserved."
					: "No receipt yet. The earlier request may still finish. Saving a draft will not send a publication request.",
			),
			element(
				"h3",
				op.publish ? "Earlier publication attempt" : "Earlier draft attempt",
			),
			element("pre", Object.values(op.fields).join("\n")),
			element("h3", "Current editor"),
			element("pre", Object.values(fields()).join("\n")),
		);
		if (!equal(fields(), op.fields))
			choice("Restore earlier text for review", () => {
				if (!confirm("Replace the current editor text with the earlier copy?"))
					return;
				if (apply(op.fields)) {
					dialog.close();
					update();
					notify("Restored locally. Review before saving.");
				}
			});
		if (receipt && !dirty) choice("Continue editing", () => dialog.close());
		if (!receipt || dirty) {
			choice("Save current draft", () => {
				dialog.close();
				void save(false, true);
			});
			if (publish)
				choice(
					base.live ? "Update with current text" : "Publish current text",
					() => {
						dialog.close();
						void save(true, true);
					},
				);
		}
	} catch (error) {
		report(error);
	} finally {
		busy = false;
	}
}
async function save(publish: boolean, reviewed = false) {
	if (busy || composing || dialog.open) return;
	if (uploading) {
		notify("Wait for image insertion.");
		return;
	}
	if (publish && byId("desk").classList.contains("maximized")) return;
	const current = fields();
	if (
		pending &&
		!reviewed &&
		(publish || pending.publish || !equal(current, pending.fields))
	) {
		await reconcilePending(pending, publish);
		return;
	}
	if (!current.title.trim()) {
		notify("Add a post title before saving.");
		return;
	}
	busy = true;
	const op: Save = {
		fields: current,
		expected: base.version,
		key: pending?.key ?? crypto.randomUUID(),
		publish,
		action: "save",
	};
	pending = op;
	update();
	notify("Saving…");
	try {
		const result = await request<{ id: string; version: number }>("save", op);
		pending = undefined;
		try {
			releaseCopy();
		} catch {}
		base = {
			...base,
			...result,
			fields: { ...op.fields, title: op.fields.title.trim() },
			live: base.live || publish,
		};
		if (title.value === op.fields.title) title.value = base.fields.title;
		history.replaceState(
			null,
			"",
			"/?view=write&id=" + encodeURIComponent(result.id),
		);
		update();
		notify(
			(publish ? "Published" : "Saved") +
				" v" +
				result.version +
				(dirty ? " · Save newer edits too." : ""),
		);
	} catch (error) {
		if (
			error instanceof Failure &&
			["invalid", "unavailable", "stale", "400", "413"].includes(error.code)
		)
			pending = undefined;
		update();
		if (error instanceof Failure && error.code === "replay") {
			await reconcilePending(op, publish);
		} else if (error instanceof Failure && error.code === "stale") {
			notify("Newer version available.");
			try {
				review(await request<Snapshot>("snapshot"));
			} catch (e) {
				report(e);
			}
		} else report(error);
	} finally {
		busy = false;
	}
}
for (const id of ["save", "quick"]) byId(id).onclick = () => void save(false);
byId("publish").onclick = () => void save(true);
document.addEventListener(
	"keydown",
	(event) => {
		if (
			(event.ctrlKey || event.metaKey) &&
			event.key.toLowerCase() === "s" &&
			!event.isComposing
		) {
			event.preventDefault();
			void save(false);
		}
	},
	true,
);
// Reuse the document switch for an ordinary New post click. Preserve native
// modified clicks so a second tab never discards the first tab's draft.
document
	.querySelector<HTMLAnchorElement>("header .new-post")
	?.addEventListener("click", (event) => {
		if (
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		)
			return;
		event.preventDefault();
		byId("fresh").click();
	});
byId("fresh").onclick = () => {
	if (busy || composing || pending) {
		notify("Finish the current operation first.");
		return;
	}
	if (
		(dirty || uploading) &&
		!confirm("Discard unsaved edits and pending image insertions?")
	)
		return;
	try {
		releaseCopy();
	} catch {}
	base = {
		id: "",
		owner: viewer,
		coEditors: [],
		live: false,
		version: 0,
		fields: { title: "", summary: "", topic: "", body: "" },
	};
	editor.switchDocument(crypto.randomUUID(), "");
	history.replaceState(null, "", "/?view=write");
	title.value = topic.value = summary.value = "";
	update();
	notify("");
	title.focus();
};
async function sharing() {
	if (!base.id || pending) {
		notify("Save a draft first.");
		return;
	}
	if (busy || composing || uploading) return;
	busy = true;
	try {
		const remote = await request<Snapshot>("snapshot");
		if (remote.version !== base.version) {
			review(remote);
			return;
		}
		const owner = remote.owner === viewer;
		const members = owner
			? await request<Person[]>("members")
			: remote.coEditors;
		show("Co-editors");
		if (!members.length)
			answers.append(element("p", "No other editors available."));
		for (const person of members) {
			const shared = remote.coEditors.some((p) => p.id === person.id);
			if (!owner) {
				answers.append(element("p", person.name));
				continue;
			}
			choice((shared ? "Remove " : "Invite ") + person.name, async () => {
				dialog.close();
				busy = true;
				try {
					await request("share", {
						action: "share",
						target: person.id,
						allow: !shared,
						expected: base.version,
					});
					const latest = await request<Snapshot>("snapshot");
					if (latest.version === base.version + 1) {
						base = latest;
						update();
						notify("Editors updated.");
					} else review(latest);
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
		return;
	}
	const label = asset.label.replace(/[\[\]<>{}]/g, "").trim() || "Image";
	editor.replace(
		at.from,
		at.to,
		"\n![" + label + "](asset:" + asset.id + ")\n",
	);
	editor.focus();
}
async function upload(file: File, range: Anchor) {
	const signal = editor.signal;
	uploading++;
	try {
		const form = new FormData();
		form.set("file", file);
		notify("Uploading…");
		const asset = await request<Asset>("upload", form);
		if (!signal.aborted) {
			notify("");
			insertImage(asset, range);
		}
	} catch (error) {
		if (!signal.aborted) report(error);
	} finally {
		range.dispose();
		uploading--;
	}
}
function acceptImage(file?: File, offset?: number | null) {
	if (!file?.type.startsWith("image/")) return false;
	void upload(file, anchor(offset));
	return true;
}
byId("assets").onclick = async () => {
	const range = anchor(),
		signal = editor.signal;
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
	file.accept = "image/png";
	file.setAttribute("aria-label", "Upload PNG");
	file.onchange = () => {
		const picked = file.files?.[0];
		if (!picked) return;
		transferred = true;
		dialog.close();
		void upload(picked, range);
	};
	answers.append(
		element(
			"p",
			"Upload a PNG up to 5 MiB and two megapixels, or choose an existing image.",
		),
		file,
	);
	try {
		const assets = await request<Asset[]>("assets");
		if (signal.aborted || !file.isConnected || !dialog.open) return;
		for (const asset of assets) {
			const b = choice(asset.label, () => {
				dialog.close();
				insertImage(asset, range);
			});
			const img = element("img");
			img.src = "/?view=media&id=" + encodeURIComponent(asset.id);
			img.alt = "";
			img.width = 40;
			b.prepend(img);
		}
	} catch (error) {
		report(error);
	}
};
function recover() {
	try {
		const root = recoveryRoot();
		const keys = Object.keys(sessionStorage)
			.filter((k) => k === root || k.startsWith(root + ":"))
			.sort();
		if (!keys.length) return;
		show("Recover unsaved changes?");
		for (const key of keys) {
			const data = JSON.parse(sessionStorage.getItem(key) ?? "null");
			if (!data || data.base.id !== base.id) continue;
			answers.append(
				element(
					"p",
					"Tab copy from version " +
						data.base.version +
						" · " +
						data.current.title,
				),
				element("pre", data.current.body),
			);
			choice("Recover draft", () => {
				if (!apply(data.current)) return;
				ownedKey = key;
				base = data.base;
				pending = data.pending;
				update();
				notify("Recovered. Save to check for newer edits.");
				dialog.close();
			});
			choice("Discard tab copy", () => {
				sessionStorage.removeItem(key);
				dialog.close();
				if (keys.length > 1) recover();
			});
		}
	} catch {
		notify("Tab recovery unavailable.");
	}
}

hint();
byId("mount").classList.toggle("empty", !editor.getText());
position();
preview(byId("paper"), fields());
byId("count").textContent = editor.getText().length + " characters";
recover();
if (!dialog.open && !base.id) title.focus({ preventScroll: true });

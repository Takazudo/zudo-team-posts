import { isDark, watchDark } from "./scheme.js";
import { createEditor } from "./editor.js";
import { nodes } from "./elements.js";
import { Vim } from "@replit/codemirror-vim";
import { vimMode, type VimStatus } from "@takazudo/zudo-editor/vim";
import {
	commentLimit,
	commentNoun,
	commentProblem,
	commentView,
} from "../../packages/zudo-team-posts/src/commentmarkup.js";
import {
	editorConfig,
	load,
	watch,
	type EditorPreferences,
} from "./settings.js";

type Pending = { body: string; key: string };
type Recovery = { text: string; pending?: Pending };
type Posted = { id: string; count: number; html: string };
type Failure = { error?: string; message?: string };

/** The form on screen, for a comment whose post was left and opened again before the answer. */
let current: { slot: string; posted: (result: Posted, sent: Pending) => void } | undefined;

// scripts/writer.mjs calls this for the next post that opens in place.
Object.assign(window, { tpComposer: start });
start();
function start() {
	// In-place navigation can run this after the composer has already left the page.
	const found = document.querySelector<HTMLFormElement>("[data-comment-form]");
	// Whose comment it is. After it was refused, somebody else can be signed in.
	const author = found?.querySelector<HTMLInputElement>("input[name=as]")?.value;
	// Two posts that open before the first run of this script both run it.
	if (author && found?.dataset.post && !found.querySelector(".cm-editor"))
		enhance(found, author, found.dataset.post);
}
function enhance(form: HTMLFormElement, member: string, post: string) {
	function part<T extends Element = HTMLElement>(
		selector: string,
		scope: ParentNode = form as HTMLFormElement,
	) {
		const node = scope.querySelector<T>(selector);
		if (!node) throw Error("Missing " + selector);
		return node;
	}
	const composer = part(".composer");
	const field = part<HTMLTextAreaElement>("textarea");
	const mount = part(".comment-mount");
	const paper = part(".comment-preview");
	const modes = part(".comment-modes");
	const bar = part(".comment-bar");
	const status = part<HTMLOutputElement>("[data-comment-status]");
	const submit = part<HTMLButtonElement>("button[type=submit]");
	const length = part("[data-comment-length]");
	const modeLabel = part("[data-comment-mode]");
	const thread = part("[data-thread]", document);
	const writeTab = part<HTMLButtonElement>("[data-mode=write]", modes);
	const previewTab = part<HTMLButtonElement>("[data-mode=preview]", modes);
	const target = post,
		root = form;
	// Unsent comments are kept apart from article drafts and other posts.
	const slot =
		"team-posts:" + location.origin + ":" + member + ":comment:" + post;
	const attributes = {
		"aria-label": "Write a comment",
		"aria-describedby": "commentHelp",
		"aria-multiline": "true",
	};

	function parse(stored: string | null): Recovery {
		try {
			const value = JSON.parse(stored ?? "null");
			if (value && typeof value.text === "string")
				return {
					text: value.text,
					pending:
						value.pending &&
						typeof value.pending.body === "string" &&
						typeof value.pending.key === "string"
							? value.pending
							: undefined,
				};
		} catch {
			/* Recovery is optional. */
		}
		return { text: "" };
	}
	function read() {
		try {
			return parse(localStorage.getItem(slot));
		} catch {
			return parse(null);
		}
	}
	const recovery = read();
	/** The comment arrived, but its page was closed before the answer. */
	const arrived =
		!!recovery.pending &&
		!!thread.querySelector(`[data-key="${CSS.escape(recovery.pending.key)}"]`);
	let { pending } = recovery;
	if (arrived) {
		if (recovery.text === pending?.body) recovery.text = "";
		// On the way back to a page, Safari has filled the field by itself.
		if (field.value === pending?.body) field.value = "";
		pending = undefined;
	}
	let sending = false,
		composing = false,
		previewing = false,
		vimState = "",
		scroll = 0,
		timer = 0;
	const ask = (event: BeforeUnloadEvent) => {
		event.preventDefault();
		// Chrome before 119 only asks with this.
		event.returnValue = true;
	};
	/** The last text could be stored. False until one was. */
	let storing = false;
	/** The post is open in another tab too, whose comment is stored in the same place now. */
	let taken = false;
	function store() {
		clearTimeout(timer);
		timer = 0;
		const text = editor.getText();
		try {
			if (text || pending) {
				localStorage.setItem(slot, JSON.stringify({ text, pending }));
				storing = true;
				taken = false;
			} else if (!taken) localStorage.removeItem(slot);
		} catch {
			storing = false;
		}
		guard();
	}
	function guard() {
		// Storage may be full or disabled. The text is only here, so leaving asks first.
		const kept = storing || !editor.getText();
		form.toggleAttribute("data-unsynced", !kept);
		// Another page of the team opens in this one, and the comment is sent meanwhile.
		if (kept && !sending) removeEventListener("beforeunload", ask);
		else addEventListener("beforeunload", ask);
	}
	const elsewhere = ({ key, oldValue, newValue }: StorageEvent) => {
		if (key !== slot) return;
		const text = editor.getText();
		taken = newValue !== null && parse(newValue).text !== text;
		if (taken) {
			storing = false;
			guard();
		}
		// The place is free again. Only a comment that was just posted there has no need of it.
		else if (text && newValue === null && parse(oldValue).pending?.body !== text) store();
	};
	addEventListener("storage", elsewhere);
	function schedule() {
		clearTimeout(timer);
		timer = window.setTimeout(store, storing ? 500 : 0);
	}

	let preferences: EditorPreferences = load(member);
	const vim = () =>
		preferences.vim
			? vimMode(
					() => {},
					(state: VimStatus | null) => {
						vimState = state ?? "";
						counter();
					},
				)
			: null;
	function apply() {
		composer.dataset.spacing = preferences.spacing;
		composer.style.setProperty("--comment-size", preferences.size + "px");
		composer.style.setProperty("--comment-line", String(preferences.height));
		bar.hidden = !preferences.bar;
		if (!preferences.vim) vimState = "";
		counter();
	}

	// Somebody may already write in the plain field. That goes after the comment that was kept,
	// unless one goes on with the other: a browser can have put it into the field again, after
	// a reload the last text and after a restart an earlier one, without the focus.
	const typed = !!field.value && field.value !== field.defaultValue;
	const focused = document.activeElement === field;
	const { selectionStart, selectionEnd } = field;
	const restored =
		!!recovery.text && (typed ? !field.value.startsWith(recovery.text) : !field.value);
	const apart = typed && (focused || !recovery.text.startsWith(field.value));
	const before = restored ? recovery.text + (apart ? "\n\n" : "") : "";
	// This puts the cursor at its end, too.
	if (restored) field.value = before + (apart ? field.value : "");
	if (apart && focused)
		field.setSelectionRange(before.length + selectionStart, before.length + selectionEnd);
	let ready = false;
	const editor = createEditor({
		parent: mount,
		text: field.value,
		documentId: slot,
		markdown: true,
		markdownKeys: "continue-markup",
		tokenClasses: true,
		dark: isDark(),
		...editorConfig(preferences, "comment", attributes),
		vim: vim(),
		commands: [
			{
				key: "Mod-Enter",
				priority: 20,
				run: () => {
					void send();
					return true;
				},
			},
			// Saving belongs to article checkpoints. In a comment it does nothing.
			{ key: "Mod-s", priority: 20, run: () => true },
		],
		onChange: () => {
			field.value = editor.getText();
			changed();
			schedule();
		},
	});
	const unthemed = watchDark(() => editor.configure({ dark: isDark() }));
	const unwatch = watch(member, (next) => {
		preferences = next;
		editor.configure({
			...editorConfig(preferences, "comment", attributes),
			vim: vim(),
		});
		apply();
	});
	ready = true;
	mount.hidden = false;
	// In Vim mode the next keys would be commands.
	if (document.activeElement === field && !preferences.vim) {
		editor.setSelection({
			anchor: field.selectionStart,
			head: field.selectionEnd,
		});
		// Before the field goes, or a phone closes its keyboard.
		editor.focus();
	}
	field.hidden = true;
	field.required = false;
	modes.hidden = false;
	apply();
	field.value = editor.getText();
	if (restored) say("Restored your unsent comment.");

	function counter() {
		if (!ready) return;
		const size = [...editor.getText()].length;
		length.textContent =
			size.toLocaleString("en-US") +
			" / " +
			commentLimit.toLocaleString("en-US");
		length.toggleAttribute("data-over", size > commentLimit);
		modeLabel.textContent = vimState ? vimState.toUpperCase() : "";
	}
	function say(message: string, alert = false, signIn = "") {
		status.textContent = message;
		if (signIn) {
			const link = document.createElement("a");
			link.textContent = signIn;
			link.href = "/account";
			link.target = "_blank";
			link.rel = "noopener";
			link.setAttribute("aria-label", signIn + " (new tab)");
			status.append(" ", link);
		}
		if (alert) status.setAttribute("role", "alert");
		else status.removeAttribute("role");
	}
	function refresh() {
		counter();
		composer.toggleAttribute("data-empty", !editor.getText());
		submit.disabled = sending || !editor.getText().trim();
	}
	function changed() {
		refresh();
		const text = editor.getText();
		if (previewing) render();
		if (status.getAttribute("role") === "alert" && !commentProblem(text))
			say("");
	}
	function render() {
		const text = editor.getText();
		const problem = text.trim() ? commentProblem(text) : null;
		if (!text.trim()) {
			paper.replaceChildren();
			const empty = document.createElement("p");
			empty.className = "comment-empty";
			empty.textContent = "Nothing to preview yet.";
			paper.append(empty);
		} else paper.replaceChildren(...nodes(commentView(text)));
		if (problem) say(problem, true);
	}
	function show(preview: boolean) {
		if (preview === previewing) return;
		const scroller = mount.querySelector<HTMLElement>(".cm-scroller");
		if (preview) {
			scroll = scroller?.scrollTop ?? 0;
			render();
		}
		previewing = preview;
		composer.dataset.preview = String(preview);
		mount.hidden = preview;
		paper.hidden = !preview;
		writeTab.setAttribute("aria-pressed", String(!preview));
		previewTab.setAttribute("aria-pressed", String(preview));
		if (preview) paper.focus();
		else {
			if (scroller) scroller.scrollTop = scroll;
			editor.focus();
		}
	}
	writeTab.onclick = () => show(false);
	previewTab.onclick = () => show(true);
	composer.addEventListener("keydown", (event) => {
		if (
			(event.metaKey || event.ctrlKey) &&
			!event.altKey &&
			event.key.toLowerCase() === "s"
		) {
			event.preventDefault();
			event.stopPropagation();
		}
		if (
			previewing &&
			(event.metaKey || event.ctrlKey) &&
			event.key === "Enter" &&
			!event.isComposing
		) {
			event.preventDefault();
			void send();
		}
	});
	mount.addEventListener("compositionstart", () => {
		composing = true;
	});
	mount.addEventListener("compositionend", () => {
		composing = false;
	});
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		void send();
	});
	const flush = () => {
		if (timer) store();
	};
	addEventListener("pagehide", flush);
	// In-place navigation reruns this script for the next article; release this one.
	document.addEventListener(
		"zfb:before-swap",
		() => {
			flush();
			removeEventListener("pagehide", flush);
			removeEventListener("storage", elsewhere);
			removeEventListener("beforeunload", ask);
			current = undefined;
			unthemed();
			unwatch();
			editor.destroy();
			// Registers, jumps and a macro that is being recorded end with this post.
			Vim.resetVimGlobalState_();
		},
		{ once: true },
	);

	function count(total: number) {
		for (const node of document.querySelectorAll("[data-comment-count]"))
			node.textContent = String(total);
		for (const node of document.querySelectorAll("[data-comment-noun]"))
			node.textContent = commentNoun(total);
	}
	function posted(result: Posted, sent: Pending) {
		if (pending?.key === sent.key) pending = undefined;
		if (!document.getElementById("comment-" + result.id)) {
			const holder = document.createElement("div");
			holder.innerHTML = result.html;
			thread.querySelector(".no-comments")?.remove();
			thread.append(...holder.children);
		}
		count(result.count);
		if (editor.getText() === sent.body) {
			editor.replace(0, sent.body.length, "", {
				selection: { anchor: 0, head: 0 },
			});
			show(false);
		}
		say("Comment posted.");
		store();
	}
	current = { slot, posted };
	async function send() {
		if (sending || composing) return;
		const body = editor.getText();
		if (!body.trim()) return;
		const problem = commentProblem(body);
		if (problem) {
			say(problem, true);
			return;
		}
		// A retry of the same text reuses its key, so a lost acknowledgement
		// cannot create a second comment.
		if (!pending || pending.body !== body)
			pending = { body, key: crypto.randomUUID() };
		const sent = pending;
		sending = true;
		store();
		submit.disabled = true;
		root.setAttribute("aria-busy", "true");
		say("Posting…");
		try {
			// form.action would name the submit button called "action".
			const action = new URL(root.getAttribute("action") ?? "", location.href);
			action.hash = "";
			const response = await fetch(action, {
				method: "POST",
				// Goes on when the page is closed. Phones don't ask before that.
				keepalive: true,
				credentials: "same-origin",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: new URLSearchParams({
					action: "comment",
					id: target,
					as: member,
					body: sent.body,
					key: sent.key,
				}),
			});
			const result = (await response.json().catch(() => ({}))) as Posted &
				Failure;
			if (!response.ok || !result.id) {
				if (result.error === "replay" || result.error === "invalid")
					pending = undefined;
				const other = result.error === "other";
				say(
					response.status === 401
						? "You’re signed out. Your comment is kept here."
						: (result.message ??
								"Could not post the comment. Your text is kept here."),
					true,
					response.status === 401 ? "Sign in" : other ? "Switch account" : "",
				);
				return;
			}
			if (!form.isConnected) {
				// Another page opened in this one. Only the stored text is left to clear.
				if (current?.slot === slot) current.posted(result, sent);
				else if (read().text === sent.body) localStorage.removeItem(slot);
				return;
			}
			posted(result, sent);
			document
				.getElementById("comment-" + result.id)
				?.scrollIntoView({ block: "nearest" });
		} catch {
			say(
				navigator.onLine
					? "Could not reach the server. Your comment is kept. Try again."
					: "You’re offline. Your comment is kept. Post it when you reconnect.",
				true,
			);
		} finally {
			sending = false;
			if (form.isConnected) store();
			root.removeAttribute("aria-busy");
			refresh();
		}
	}
	refresh();
	if (arrived || typed) store();
}

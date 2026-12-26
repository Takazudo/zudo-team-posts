import type { Editor } from "@takazudo/zudo-editor";
import { createEditor } from "./editor.js";
import { vimMode } from "@takazudo/zudo-editor/vim";
import { isDark, watchDark } from "./scheme.js";
import {
	defaults,
	editorConfig,
	load,
	save,
	validate,
	watch,
	type EditorPreferences,
	type Surface,
} from "./settings.js";

export const sampleText =
	"## Friday at the pier\n\nBring the **folded map** and a pencil.\n\n- Walk from the station to the ferry and check that the orange marker stays in view.\n- Note the departure time.\n\n次の船は午前10時発です。";

/** Apply preferences to an editor and the element that frames it. */
export function applyPreferences(
	editor: Editor,
	frame: HTMLElement,
	preferences: EditorPreferences,
	surface: Surface,
	options: {
		label: string;
		vimSave?: () => void;
		vimStatus?: (status: string | null) => void;
		previousVim?: boolean;
	},
) {
	const config = editorConfig(preferences, surface, {
		"aria-label": options.label,
	});
	editor.configure({ ...config, dark: isDark() });
	if (options.previousVim !== preferences.vim)
		editor.configure({
			vim: preferences.vim
				? vimMode(options.vimSave ?? (() => {}), (status) =>
						options.vimStatus?.(status),
					)
				: null,
		});
	frame.dataset.spacing = preferences.spacing;
	frame.dataset.bar = String(preferences.bar);
	frame.dataset.numbers = String(config.lineNumbers);
}

export function position(editor: Editor) {
	const before = editor.getText().slice(0, editor.getSelection().head);
	return (
		"Ln " +
		before.split("\n").length +
		", Col " +
		(before.length - before.lastIndexOf("\n"))
	);
}

export const characters = (text: string) =>
	text.length.toLocaleString("en-US") +
	(text.length === 1 ? " character" : " characters");

/** Your account > Editor: controls, live isolated sample and reversible reset. */
export function editorSettings(
	root: HTMLElement,
	member: string,
	onChange: (preferences: EditorPreferences) => void = () => {},
) {
	let preferences = load(member);
	let previous: EditorPreferences | null = null;
	let sample: Editor | undefined;
	let sampleVim: boolean | undefined;
	let mode = "";
	const controls = [
		...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
			"[data-pref]",
		),
	];
	const saved = root.querySelector<HTMLElement>("[data-pref-saved]");
	const undo = root.querySelector<HTMLElement>("[data-pref-undo]");
	const frame = root.querySelector<HTMLElement>("[data-sample]");
	const fill = () => {
		for (const control of controls) {
			const key = control.dataset.pref as keyof EditorPreferences;
			if (control instanceof HTMLInputElement)
				control.checked = preferences[key] as boolean;
			else control.value = String(preferences[key]);
		}
	};
	const bar = () => {
		if (!sample) return;
		const at = root.querySelector("[data-sample-position]");
		const count = root.querySelector("[data-sample-count]");
		if (at) at.textContent = (mode ? mode + " · " : "") + position(sample);
		if (count) count.textContent = characters(sample.getText());
	};
	const refresh = () => {
		if (!sample || !frame) return;
		applyPreferences(sample, frame, preferences, "article", {
			label: "Markdown sample",
			previousVim: sampleVim,
			vimSave: () => {
				const status = saved?.querySelector("span");
				if (status) status.textContent = "Samples are never saved";
			},
			vimStatus: (status) => {
				mode = status ?? "";
				bar();
			},
		});
		sampleVim = preferences.vim;
		bar();
	};
	/** "Undo" is for the reset alone, so the next change takes it away. */
	const offerUndo = (before: EditorPreferences | null) => {
		previous = before;
		if (undo) undo.hidden = !before;
	};
	const commit = (next: EditorPreferences, message?: string) => {
		offerUndo(null);
		preferences = validate(next);
		const stored = save(member, preferences);
		const status = saved?.querySelector("span");
		if (status)
			status.textContent = stored
				? (message ?? "Saved on this device")
				: "Applies to this tab only";
		fill();
		refresh();
		onChange(preferences);
	};
	for (const control of controls)
		control.addEventListener("change", () => {
			const key = control.dataset.pref as keyof EditorPreferences;
			const value =
				control instanceof HTMLInputElement
					? control.checked
					: ["size", "height", "delay"].includes(key)
						? Number(control.value)
						: control.value;
			commit({ ...preferences, [key]: value });
		});
	root.addEventListener("click", (event) => {
		const action = (event.target as Element).closest<HTMLElement>(
			"[data-pref-action]",
		)?.dataset.prefAction;
		if (action === "sample" && sample) {
			sample.switchDocument(crypto.randomUUID(), sampleText);
			bar();
			sample.focus();
		} else if (action === "reset") {
			if (
				!confirm(
					"Reset editor settings? Your posts, saved versions and theme stay as they are.",
				)
			)
				return;
			const before = preferences;
			commit({ ...defaults }, "Defaults restored on this device");
			offerUndo(before);
			undo?.querySelector("button")?.focus();
		} else if (action === "undo" && previous) commit(previous);
	});
	const stop = watch(member, (next) => {
		offerUndo(null);
		preferences = next;
		fill();
		refresh();
		onChange(preferences);
	});
	watchDark(refresh);
	fill();
	root.querySelector("fieldset")?.removeAttribute("disabled");
	return {
		get preferences() {
			return preferences;
		},
		/** Create the sample once the panel is visible. */
		show() {
			const mount = root.querySelector<HTMLElement>("[data-sample-mount]");
			if (!sample && mount) {
				sample = createEditor({
					parent: mount,
					text: sampleText,
					documentId: "sample",
					tokenClasses: true,
					onChange: bar,
					onSelection: () => queueMicrotask(bar),
				});
				refresh();
			}
		},
		set(next: EditorPreferences) {
			commit(next);
		},
		dispose() {
			stop();
			sample?.destroy();
		},
	};
}

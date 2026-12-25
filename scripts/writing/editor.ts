import {
	createEditor as create,
	type EditorOptions,
} from "@takazudo/zudo-editor";

/**
 * The editable content is a Tab stop by default, but Safari and axe-core only
 * treat a scroll region as keyboard reachable when it holds an explicit one.
 * zudo-editor does not forward tabindex through contentAttributes.
 */
export function createEditor(options: EditorOptions) {
	const editor = create(options);
	const content = options.parent.querySelector<HTMLElement>(".cm-content");
	content?.setAttribute("tabindex", "0");
	// Dictation, text replacements and some keyboards insert several lines at once. Safari does it
	// line by line, and CodeMirror redraws in between: everything after the first line got lost.
	if (/Apple Computer/.test(navigator.vendor))
		content?.addEventListener("textInput", (event) => {
			const { data } = event as Event & { data?: string };
			const text = (data ?? "").replace(/\r\n?/g, "\n");
			const { anchor, head } = editor.getSelection();
			// A line break alone works, and so does text that takes the place of a selection.
			if (text === "\n" || !text.includes("\n")) return;
			if (anchor !== head || !getSelection()?.isCollapsed) return;
			event.preventDefault();
			const end = head + text.length;
			editor.replace(head, head, text, {
				selection: { anchor: end, head: end },
				scrollIntoView: true,
			});
		});
	return editor;
}

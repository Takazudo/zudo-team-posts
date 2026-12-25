import { EditorView } from "@codemirror/view";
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
	// Dictation and some keyboards insert several lines at once. Safari does it line by line, and
	// CodeMirror redraws in between: everything after the first line got lost.
	if (content && /Apple Computer/.test(navigator.vendor))
		content.addEventListener("textInput", (event) => {
			const { data } = event as Event & { data?: string };
			const view = EditorView.findFromDOM(content);
			// A line break alone works, and so does text that takes the place of a selection.
			if (!view || !data?.includes("\n") || data === "\n") return;
			const { from, to, empty } = view.state.selection.main;
			if (!empty || !getSelection()?.isCollapsed) return;
			event.preventDefault();
			const insert = () =>
				view.state.update(view.state.replaceSelection(data), {
					userEvent: "input.type",
					scrollIntoView: true,
				});
			const handlers = view.state.facet(EditorView.inputHandler);
			if (!handlers.some((handler) => handler(view, from, to, data, insert)))
				view.dispatch(insert());
		});
	return editor;
}

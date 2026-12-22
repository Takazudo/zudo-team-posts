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
	options.parent
		.querySelector<HTMLElement>(".cm-content")
		?.setAttribute("tabindex", "0");
	return editor;
}

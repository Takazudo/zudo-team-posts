import type { ContentAttributes, EditorConfig } from "@takazudo/zudo-editor";

// Personal editor preferences. Stored per member in this browser profile only.
export interface EditorPreferences {
	family: "mono" | "sans" | "serif";
	size: number;
	height: number;
	spacing: "compact" | "regular" | "spacious";
	numbers: boolean;
	wrap: boolean;
	hanging: boolean;
	bar: boolean;
	spell: boolean;
	vim: boolean;
	layout: "auto" | "tabs";
	delay: 1 | 3 | 10 | 30;
}
export const defaults: Readonly<EditorPreferences> = Object.freeze({
	family: "mono",
	size: 16,
	height: 1.75,
	spacing: "regular",
	numbers: true,
	wrap: true,
	hanging: true,
	bar: true,
	spell: false,
	vim: false,
	layout: "auto",
	delay: 10,
});
export const delays = [1, 3, 10, 30] as const;
const families = {
	mono: 'ui-monospace,"SFMono-Regular",Menlo,Consolas,"Liberation Mono",monospace',
	sans: 'Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif',
	serif: 'ui-serif,Georgia,"Hiragino Mincho ProN","Noto Serif JP",serif',
} as const;

const storageKey = (member: string) => "team-posts:" + member + ":editor";
const legacyVimKey = (member: string) => "team-posts:" + member + ":vim";

/** Accept only known keys and in-range values; anything else falls back to the default. */
export function validate(input: unknown): EditorPreferences {
	const value = (input && typeof input === "object" ? input : {}) as Record<
		string,
		unknown
	>;
	const pick = <K extends keyof EditorPreferences>(
		key: K,
		ok: (v: unknown) => boolean,
	) => (ok(value[key]) ? value[key] : defaults[key]) as EditorPreferences[K];
	const bool = (v: unknown) => typeof v === "boolean";
	return {
		family: pick(
			"family",
			(v) => v === "mono" || v === "sans" || v === "serif",
		),
		size: pick(
			"size",
			(v) => Number.isInteger(v) && (v as number) >= 10 && (v as number) <= 24,
		),
		height: pick(
			"height",
			(v) =>
				typeof v === "number" &&
				v >= 1.2 &&
				v <= 2.4 &&
				Math.abs(Math.round(v * 20) - v * 20) < 1e-9,
		),
		spacing: pick(
			"spacing",
			(v) => v === "compact" || v === "regular" || v === "spacious",
		),
		numbers: pick("numbers", bool),
		wrap: pick("wrap", bool),
		hanging: pick("hanging", bool),
		bar: pick("bar", bool),
		spell: pick("spell", bool),
		vim: pick("vim", bool),
		layout: pick("layout", (v) => v === "auto" || v === "tabs"),
		delay: pick("delay", (v) => (delays as readonly unknown[]).includes(v)),
	};
}

/** Read preferences, migrating the earlier per-member Vim toggle once. */
export function load(member: string, storage: Storage = localStorage) {
	let raw: string | null = null;
	try {
		raw = storage.getItem(storageKey(member));
		if (raw === null) {
			const legacy = storage.getItem(legacyVimKey(member));
			if (legacy === "on" || legacy === "off") {
				const migrated = { ...defaults, vim: legacy === "on" };
				storage.setItem(storageKey(member), JSON.stringify(migrated));
				storage.removeItem(legacyVimKey(member));
				return migrated;
			}
		}
	} catch {
		return { ...defaults };
	}
	try {
		return validate(raw === null ? {} : JSON.parse(raw));
	} catch {
		return { ...defaults };
	}
}
/** Returns false when site storage is unavailable. */
export function save(
	member: string,
	preferences: EditorPreferences,
	storage: Storage = localStorage,
) {
	try {
		storage.setItem(storageKey(member), JSON.stringify(validate(preferences)));
		return true;
	} catch {
		return false;
	}
}
/** Notify when another tab changes this member's preferences. */
export function watch(
	member: string,
	listener: (preferences: EditorPreferences) => void,
) {
	const handler = (event: StorageEvent) => {
		if (event.key === storageKey(member) || event.key === null)
			listener(load(member));
	};
	addEventListener("storage", handler);
	return () => removeEventListener("storage", handler);
}

export type Surface = "article" | "comment";
/**
 * Editor configuration for a surface. Comments always suppress line numbers,
 * applied after merging so the saved preference never leaks into them.
 */
export function editorConfig(
	preferences: EditorPreferences,
	surface: Surface,
	attributes: ContentAttributes = {},
): EditorConfig {
	const config: EditorConfig = {
		fontFamily: families[preferences.family],
		fontSize: preferences.size + "px",
		lineHeight: String(preferences.height),
		wrap: preferences.wrap,
		hangingIndent: preferences.hanging,
		lineNumbers: preferences.numbers,
		contentAttributes: { ...attributes, spellcheck: String(preferences.spell) },
	};
	if (surface === "comment") config.lineNumbers = false;
	return config;
}
/** Desk width at which the split Markdown/Preview layout becomes available. */
export const splitWidth = 864;
export function splitLayout(preferences: EditorPreferences, width: number) {
	return preferences.layout === "auto" && width >= splitWidth;
}

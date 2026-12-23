const os = matchMedia("(prefers-color-scheme: dark)");
const root = document.documentElement;

/** Dark by the theme picker's color mode, otherwise by the system. */
export function isDark() {
	const mode = root.dataset.colorMode;
	return mode ? mode === "dark" : os.matches;
}
/** Calls back when either changes. Returns the function that stops it. */
export function watchDark(change: () => void) {
	const picked = new MutationObserver(change);
	picked.observe(root, { attributeFilter: ["data-color-mode"] });
	os.addEventListener("change", change);
	return () => {
		picked.disconnect();
		os.removeEventListener("change", change);
	};
}

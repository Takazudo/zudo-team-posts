// Shared look of the static pages in both public sites. They have no .tp
// shell, so the colors repeat its defaults from the package stylesheet.
export const siteStyle = `
	:root {
		color-scheme: light dark;
		--base: light-dark(#f2f3f2, #242629);
		--text: light-dark(#3a4146, #d3d5d9);
		--heading: light-dark(#2e363c, #e0e3e6);
		--sub: light-dark(#566168, #adb2b8);
		--key: light-dark(#9a4919, #e9aa79);
		--soft: light-dark(#e8ebea, #2d3034);
		--rule: light-dark(#d2d8dc, #41464d);
	}
	* { box-sizing: border-box; }
	body { margin: 0; background: var(--base); color: var(--text); font: 1rem / 1.6 Inter, system-ui, sans-serif; overflow-wrap: anywhere; }
	main { max-width: 60rem; margin-inline: auto; padding: clamp(1.5rem, 5vw, 3.5rem) clamp(1rem, 4vw, 2rem); }
	h1, h2, h3 { color: var(--heading); line-height: 1.25; letter-spacing: -.02em; text-wrap: balance; }
	h1 { margin: 0 0 1.5rem; font-size: clamp(1.75rem, 5vw, 2.5rem); }
	h2 { margin: 2.5rem 0 .75rem; font-size: 1.4rem; }
	h3 { margin: 2rem 0 .5rem; font-size: 1.1rem; }
	a { color: var(--key); text-underline-offset: .2em; }
	a:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--card, 12rem)), 1fr)); gap: .5rem; margin: 0; padding: 0; list-style: none; }
	.cards a { display: block; height: 100%; padding: .65rem .9rem; border: 1px solid var(--rule); border-radius: 6px; color: inherit; text-decoration: none; }
	.cards a:hover { border-color: var(--key); color: var(--key); }
`;

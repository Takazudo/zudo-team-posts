// Shared look of the static pages in both public sites. They have no .tp
// shell, so the colors repeat its defaults from the package stylesheet.
export const siteStyle = `
	:root {
		color-scheme: light dark;
		--base: light-dark(oklch(.965 .004 65), oklch(.185 .005 65));
		--text: light-dark(oklch(.185 .005 65), oklch(.965 .004 65));
		--sub: light-dark(oklch(.48 .008 65), oklch(.705 .008 65));
		--key: light-dark(oklch(.47 .12 56), oklch(.7 .158 62));
		--soft: var(--base);
		--rule: color-mix(in srgb, var(--text) 12%, transparent);
	}
	* { box-sizing: border-box; }
	body { margin: 0; background: var(--base); color: var(--text); font: 1rem / 1.6 Inter, system-ui, sans-serif; overflow-wrap: anywhere; }
	main { max-width: 60rem; margin-inline: auto; padding: clamp(1.5rem, 5vw, 3.5rem) clamp(1rem, 4vw, 2rem); }
	h1, h2, h3 { line-height: 1.25; letter-spacing: -.02em; text-wrap: balance; }
	h1 { margin: 0 0 1.5rem; font-size: clamp(1.75rem, 5vw, 2.5rem); }
	h2 { margin: 2.5rem 0 .75rem; font-size: 1.4rem; }
	h3 { margin: 2rem 0 .5rem; font-size: 1.1rem; }
	a { color: var(--key); text-underline-offset: .2em; }
	a:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--card, 12rem)), 1fr)); gap: .5rem; margin: 0; padding: 0; list-style: none; }
	.cards a { display: block; height: 100%; padding: .65rem .9rem; border: 1px solid var(--rule); border-radius: 6px; color: inherit; text-decoration: none; }
	.cards a:hover { border-color: var(--key); color: var(--key); }
`;

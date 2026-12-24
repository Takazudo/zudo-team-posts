# Styleguide stories

The stories show the components of the runtime with synthetic posts and people. `pnpm build && pnpm run catalog` writes them to `dist/catalog`; serve that folder at the root of a local address to look at them. `pnpm run themes` checks them in every theme and color mode.

- Stories change only in memory. The app itself never uses `mountTeam` from `appearance.ts`, so a story that works proves nothing about saving.
- Links in a story point to routes of an installed app and lead nowhere here.
- Themes come from zudo-doc. Its Classic theme is left out because its contrast is too high, and Graphite loads no stylesheet because it is the built-in look.
- Never copy the catalog into the app's Worker assets. The portraits and stories belong only on the [public styleguide](../sites/README.md).

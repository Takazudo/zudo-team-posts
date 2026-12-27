# Visual baselines

- Baselines come only from the pinned Playwright container: `pnpm visual:container --update`, or a CI gallery accepted with `scripts/gallery/accept.mjs`. Captures from another machine differ in fonts.
- Look at every changed image before you commit it. Commit images apart from code.
- Don't raise the tolerance or add to `known-issues.json` to get a run green. An entry there needs a tracking issue.
- Playwright and its image move together, and every baseline has to be made again.

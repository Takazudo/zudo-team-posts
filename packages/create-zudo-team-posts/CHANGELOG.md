# 0.21.3

Generate a private app pinned to runtime 0.21.3. Existing apps can upgrade the runtime and rebuild for the keyboard focus fix.

# 0.21.2

- New projects use ZFB 10.2.0. In an existing app, update the three `@takazudo/zfb*` packages in `package.json` together with the runtime, and build again.

# 0.21.1

Generate a private app pinned to runtime 0.21.1. An existing app only needs a new build.

- On Windows, the initializer says that the project needs WSL. It stopped with "Invalid template".
- The template's `local.mjs` says what to do when others can read `.dev.vars`, as on a Windows drive in WSL, and `dev` asks for `setup:local` when it was forgotten. An existing app doesn't need this change.
- `setup:local` also creates the secret when `.dev.vars` is there without it, for example as a copy of `env.example`. It said that all was ready, and `dev` then asked for `setup:local` again.
- Without Git on the computer, the initializer says so and goes on. It stopped before the dependencies were installed.

# 0.21.0

Generate a private app pinned to runtime 0.21.0, and migration 0020. A new project accepts Node 26.15.0 or later, instead of only 26.15.0. The template is otherwise unchanged. An existing app needs the migration and a new build. To get rid of the warning "Unsupported engine" there, change `engines.node` in `package.json` to `>=26.15.0`.

# 0.20.0

Generate a private app pinned to runtime 0.20.0, and migration 0019. The template's code is unchanged. Its README now asks for Git 2.32 or newer, and tells you to compare `local.mjs` and `cloudflare.config.ts` with those of a newly generated project when you upgrade. An existing app needs the migration and a new build.

# 0.19.0

Generate a private app pinned to runtime 0.19.0, where Save is one click and makes a commit in Git, and migration 0018. The template is otherwise unchanged. An existing app needs the migration and a new build.

# 0.18.0

Generate a private app pinned to runtime 0.18.0.

**An Artifacts namespace is now needed.** The generated app has the bindings `ARTIFACTS` and `ARTIFACTS_NAMESPACE` and the page `pages/git.tsx`, and copies every saved version to Git. The local preview keeps its repositories in `.local/state`. An existing app needs these changes to `cloudflare.config.ts`, `local.mjs`, `pages/index.tsx` and `pages/git.tsx`, and migration 0017.

# 0.17.0

Generate a private app pinned to runtime 0.17.0, where members can delete their account and administrators the team, and migrations 0015 and 0016. The template is otherwise unchanged. An existing app needs a new build, and the two entries if its `local.mjs` still has its own list of migrations.

# 0.16.0

Generate a private app pinned to runtime 0.16.0, whose administrators choose Google, passwords and email codes for signing in, and migration 0014. The template is otherwise unchanged. An existing app needs a new build, and the 0014 entry if its `local.mjs` still has its own list of migrations.

# 0.15.0

Generate a private app pinned to runtime 0.15.0.

`--help` explains each option with an example. Every refusal says which value was wrong, why, and what to do instead. The initializer stops before it writes anything when Node is too old, and says how to install pnpm when it is missing.

`local.mjs` applies the migration list of the runtime package. To get this in an existing app, copy the `migrations` import and the `migrate` function of the new `local.mjs`; later upgrades then need no edit there.

# 0.14.0

Generate a private app pinned to runtime 0.14.0, with invitation emails in English or Japanese, their exact preview and migration 0013. An existing app needs the 0013 entry and the mail handler of the new `local.mjs`, a mail Worker that accepts the new fields, and a new build.

# 0.13.0

Generate a private app pinned to runtime 0.13.0, whose lists of posts grow to 1800px and five cards in a row. The template is otherwise unchanged.

# 0.12.0

Generate a private app pinned to runtime 0.12.0, whose themes bring their backgrounds and fonts. `local.mjs` copies the fonts to `public/team-fonts/` when it compiles the stylesheet, and Git ignores that folder. An existing app needs both changes, as described under Themes in the setup guide, and a new build.

# 0.11.0

Generate a private app pinned to runtime 0.11.0, with the search panel and the name shown as "zudo-team-posts". An existing app needs no migration or template change: update the runtime and build again.

# 0.10.0

Generate a private app pinned to runtime 0.10.0, with migration 0012 for AI connections that renew themselves. An existing app needs the 0012 entry in its `local.mjs`, as described in its README, and a new build.

# 0.9.0

Generate a private app pinned to runtime 0.9.0, with the Graphite look, the theme picker and migration 0011. An existing app needs the 0011 entry in its `local.mjs`, as described in its README, and a new build.

# 0.8.0

Generate a private app pinned to runtime 0.8.0, whose editor accepts JPEG and WebP and shrinks large images. An existing app needs no template change: update the runtime and build again.

# 0.7.0

Generate a private app pinned to runtime 0.7.0, with full Markdown, components and code colors in articles, and zudo-doc's default colors. An existing app needs no template change: update the runtime and build again, so its compiled stylesheet includes the new rules.

# 0.6.3

Generate a private app pinned to runtime 0.6.3, the ZFB family 10.1.0, `cf` 1.3.0 and Miniflare 5.20261217.1. In an existing app, update those versions in `package.json` and build again. No other template file changed.

# 0.6.2

Generate a private app pinned to runtime 0.6.2. An existing app needs no template change: update the runtime and build again.

# 0.6.1

Generate a private app pinned to runtime 0.6.1. An existing app needs no template change: update the runtime and build again.

# 0.6.0

Generate a private app pinned to runtime 0.6.0, whose pages change in place with a transition and a loading cover. An existing app needs no template change: update the runtime and build again, so its compiled stylesheet includes the new rules.

# 0.5.0

Generate a private app pinned to runtime 0.5.0.

New apps open the team feed at `/` and register migration 0010 for the team-wide public reading setting. An existing app adds `"0010"` to the migration ids in `local.mjs`.

# 0.4.2

Generate a private app pinned to runtime 0.4.2.

Generated apps now include `public/favicon.svg` and `public/img/social-card.png`. The published 0.4.0 and 0.4.1 left both files out, so their apps had no browser tab icon and no link preview image. To fix an existing app, copy the two files from the template into its `public/` folder.

# 0.4.1

Generate a private app pinned to runtime 0.4.1.

Generated apps include `pnpm-workspace.yaml`. `pnpm install` no longer stops at the ignored `workerd` build script on pnpm 11 and later, and `npm run build` no longer lets pnpm replace the `node_modules` that npm installed. To fix an existing app, copy that file from the template.

`npm run build` stops with a clear message when pnpm is missing. ZFB runs it even in npm projects.

# 0.4.0

Generate a private app pinned to runtime 0.4.0. A generated host with the password gate on accepts MCP clients through OAuth without the site password. The OAuth flow itself needs no template file change. When upgrading a host from 0.3.1 or earlier, copy the two public files below into it, because 0.4.0 pages link to them.

The generated host pins TypeScript 7.1.2 and `@cloudflare/workers-types` 5.20261217.1.

Generated hosts include `public/favicon.svg` and `public/img/social-card.png`. The initializer copies those binary and SVG files unchanged.

# 0.3.1

Generate a private app pinned to runtime 0.3.1. `npm run routes:check` accepts the Git history home route and checks an optional `pages/git.tsx`.

# 0.3.0

Generate a private app pinned to runtime 0.3.0.

# 0.2.0

Generate a private app pinned to runtime 0.2.0. Supersedes the unpublished 0.1.0 candidate.

Generated `cloudflare.config.ts` declares `siteGate.type` (`off` by default) and `local.mjs` previews a gated build with a local `SITE_PASSWORD`.

The generated host pins the ZFB family at 10.0.1.

# 0.1.0 (never published)

Generate a private app pinned to runtime 0.1.0 with local setup, route checks and reversible migrations.

License original package code under MIT and include a template-only attribution file in generated projects.

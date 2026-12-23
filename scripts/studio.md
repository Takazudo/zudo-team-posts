# zudo-team-posts presentation integration

Run `pnpm build`, `pnpm run catalog` and `node tests/studio.mjs` from the workspace root. The last command uses Playwright Chromium. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` for a system Chromium installation. Serve `dist/catalog` at the root of a local origin for manual review. Story variants are independent documents. Site links target their future app routes.

## Server boundary

Import `TeamShell` and `Byline` from the runtime entry. Construct a typed `Studio` object after the request's authentication and ACL checks. Supply only authorized posts, collections, companion names and team connections. Set `viewer` from the session. Use same-origin paths for authorized portrait images. The article expects ordered heading records from the same parser as the content. Each section receives an index-based anchor, including repeated labels. The current story renderer handles plain text paragraphs. A Markdown renderer belongs with the article integration.

Pass registry metadata as `packs`. The build adapter in `scripts/studio.mjs` projects 33 of the 34 zudo-doc entries, leaves out Classic, keeps Graphite as the host default (it is the built-in look, so it loads no stylesheet) and leaves route ownership with ZFB. Pack backgrounds show behind the stories as they do in the app. The full documentation chrome would introduce another header. The story build stages the client, pre-paint script, approved theme files and font licenses below `/studio/`. Serve the generated host stylesheet and pre-paint script in the head, and use the existing compiled `team.css`. A production build must allowlist only the presentation resources, excluding stories and sample portraits. Never copy the catalog into the app's Worker assets. The public styleguide is a [separate site](../sites/README.md).

## Client boundary

Call `mountTeam(root, scope)` after rendering, with the shell element and a stable opaque per-viewer preference namespace. Call its returned disposer before replacing the shell. The module in `dist/appearance.js` has no browser imports. Theme and color mode are device-wide. Other preferences use the supplied scope.

- `team-preference` bubbles with a name and a string value. The host can apply vim, numbers, wrap, size, auto, layout and outline changes without remounting the editor.
- `team-change` bubbles with a profile or collection editor result, a share ID and visibility, an icon ID and File, or a post ID, reaction and active flag. Stories update in memory. The host must validate on the server, persist and reconcile failures before treating any change as saved. A local preview URL never grants upload access.

The integration owner should wire authenticated routes, browser assets and the public asset boundary together. The existing foundation preview and its session panel are unchanged.

# create-zudo-team-posts

Private development candidate for Linux x64 and Node 26.15.0. Version 0.3.1 generates a single-team preview pinned to @takazudo/zudo-team-posts 0.3.1. Neither artifact is released by this workflow. The original initializer and bundled template are MIT licensed. Retain LICENSE with the package and TEMPLATE-LICENSE.txt with copied template code. Generated projects remain private and choose their own license for user contributions. Dependencies and third-party assets retain their own terms.

With the candidate pair available in an isolated registry, run one of these commands.

```sh
npm create zudo-team-posts@latest my-team
npm create zudo-team-posts@latest sub/team-ci -- --yes --no-install --no-git
pnpm create zudo-team-posts team-pnpm --yes --no-install --no-git
npx --yes create-zudo-team-posts@0.3.1 team-exact --yes --no-install --no-git
```

Choose a new relative directory beneath a trusted working directory. Parent names may contain spaces. The final name starts with an ASCII letter or digit, may contain dots, underscores and hyphens, and becomes lowercase in package.json. Existing destinations (even empty ones), traversal and symbolic links are rejected. Use a dedicated directory without competing writers or an enclosing package workspace.

The interactive prompt asks before creation. With piped input supply the destination. Use `--yes` to skip confirmation, `--package-manager npm` or `--package-manager pnpm` to override automatic detection, `--no-git` to skip git init and `--no-install` to generate offline after fetching this executable. Use `--help` or `--version` for inspection. Git setup creates no remote or commit. On install failure enter the generated directory and retry the printed command. The initializer stages the missing directory tree before moving it into place. Ctrl+C during installation retains the project and prints a retry command.

The synchronous ESM API accepts the same destination and a configuration object. It defaults to npm, Git and installation enabled. Abort before generation with an AbortSignal. The package ships runnable JavaScript without a compilation step.

```js
import { scaffold } from "create-zudo-team-posts";
const { target, manager, runtime } = scaffold("my-team", {
  manager: "pnpm", git: false, install: false
});
```

## Verification

After the root locked install, run `pnpm exec tsc -p packages/zudo-team-posts` at the root. From this directory run `node --test test/scaffold.test.js` and `node test/consumer.js`. Use pnpm 12.29.0 and npm 11.9.0. The latter test packs both candidates and serves them read-only over loopback to fresh external projects. Third-party dependencies download from npm. The test uses separate caches and discards its temporary projects. Repeat against the integrated runtime before release.

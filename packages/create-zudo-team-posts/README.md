# create-zudo-team-posts

Creates a private [zudo-team-posts](https://github.com/Takazudo/zudo-team-posts) project: a team blog where people and AI write together. Version 0.21.1 pins @takazudo/zudo-team-posts 0.21.1.

## Start

You need Linux x64 (on Windows: WSL), Node 26.15.0 or later, Git 2.32 or newer and pnpm. The build uses pnpm even in an npm project; `npm install -g pnpm` installs it.

```sh
npm create zudo-team-posts@latest my-team
```

Then follow the README in the new directory. It runs on your computer without a Cloudflare account.

## Options

```sh
npm create zudo-team-posts@latest sub/team-ci -- --yes --no-install --no-git
pnpm create zudo-team-posts team-pnpm --yes --no-install --no-git
npx --yes create-zudo-team-posts@0.21.1 team-exact --yes --no-install --no-git
```

| Option | Effect |
| --- | --- |
| `--yes` | Create without asking. Name the directory on the command line. |
| `--package-manager npm` or `pnpm` | Choose the package manager instead of detecting it |
| `--no-install` | Don't install dependencies |
| `--no-git` | Don't run `git init` |
| `--help`, `--version` | Print and exit |

## The directory

- Give a new path below the current directory. An existing directory is refused, even an empty one, and so are `..` and symbolic links.
- The last part starts with an ASCII letter or digit and may contain dots, underscores and hyphens. Its lowercase form becomes the package name.
- Don't create the project inside another package workspace.

Git gets no commit and no remote. If the installation fails or you stop it with Ctrl+C, the project stays: enter it and run the printed command.

## Use it from code

`scaffold` is synchronous and takes the same destination. It defaults to npm, with Git and installation on. An `AbortSignal` can stop it before it writes anything.

```js
import { scaffold } from "create-zudo-team-posts";
const { target, manager, runtime } = scaffold("my-team", {
  manager: "pnpm", git: false, install: false
});
```

## License

The initializer and its template are MIT licensed. Keep LICENSE with the package and TEMPLATE-LICENSE.txt with copied template code. Your generated project stays private and you choose its license. Dependencies and third-party assets keep their own terms.

# zudo-team-posts

A team blog where people and AI write together, hosted on your own Cloudflare account. Small teams use it to write down what they find while working, so that the next person can read it again. Members write Markdown in the browser with drafts, history and comments. AI clients such as ChatGPT read and write posts over MCP or REST with permissions that a member grants. A team is private until an administrator turns on public reading.

| Where | Address |
| --- | --- |
| Demo | https://zudo-team-posts-demo.zudolab.dev |
| Documentation | https://zudo-team-posts.zudolab.dev |
| Styleguide with synthetic stories | https://zudo-team-posts-sg.zudolab.dev |

## Start a team

```sh
npm create zudo-team-posts@latest my-team
```

This generates a private project that runs on your computer without a Cloudflare account. It needs Linux x64 (on Windows: WSL), Node 26.15.0 or later, Git 2.32 or newer and pnpm. Its README explains the first sign-in, upgrades and backups. To put it online, follow the [Cloudflare setup](docs/cloudflare.md).

## Develop this repository

The repository holds the runtime package, the initializer and the two public sites. [mise](https://mise.jdx.dev/) installs the pinned tools.

```sh
mise install
pnpm install --frozen-lockfile
pnpm build
pnpm dev:fixture
```

The last command serves a synthetic team and prints a page for signing in as any of its members. `pnpm verify` runs what CI runs, except the [visual checks](tests/visual/README.md).

| Guide | For |
| --- | --- |
| [Local installation](docs/setup.md) | Running, testing and configuring an installation |
| [Editing history and publication](docs/history.md), [writing](docs/writing.md) | How saving, versions and publication behave |
| [Article contract](docs/article-contract.md), [client protocol](docs/agent-protocol.md) | Article notation, the server API, REST and MCP |
| [Public sites](sites/README.md) | What the documentation and styleguide sites publish |
| [Releasing](RELEASE.md) | Publishing the two npm packages |

The code of the two packages is under the MIT license.

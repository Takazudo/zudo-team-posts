# @takazudo/zudo-team-posts

The runtime of zudo-team-posts, a private team blog where people and AI write together. It runs as a Cloudflare Worker with D1, R2 and Artifacts.

- [Demo](https://zudo-team-posts-demo.zudolab.dev)
- [Documentation](https://zudo-team-posts.zudolab.dev)
- [Source code](https://github.com/Takazudo/zudo-team-posts)

## Start

Don't install this package by hand. The initializer creates a project that uses it:

```sh
npm create zudo-team-posts@latest my-team
```

Version 0.21.3 pairs with create-zudo-team-posts 0.21.3. It needs Node 26.15.0 or later and ZFB 10.2.0 on Linux x64.

## Upgrade

Read the [changelog](https://github.com/Takazudo/zudo-team-posts/blob/main/packages/zudo-team-posts/CHANGELOG.md), then follow the upgrade steps in your project's README. Back up the database and the images first.

## Entry points

| Import | Use |
| --- | --- |
| `@takazudo/zudo-team-posts` | UI components |
| `/server` | Request handling in the Worker |
| `/routes` | Source of the host's route files |
| `/delivery` | [Saved versions in Git](https://zudo-team-posts.zudolab.dev/setup#saved-versions-in-git) |
| `/panel.css` | Styles |
| `/migrations/*` | SQL for the database |

Keep server code and secrets out of static assets. Serve pages without shared caches and keep the image bucket private, because public reading can be turned off at any time.

## License

The original code is MIT licensed. When you redistribute it, keep these notices:

- LICENSE and NOTICE.txt, which covers Lucide (ISC), Feather (MIT) and Inter (SIL OFL 1.1).
- OFL.txt beside the theme fonts in team-fonts/, which are under the SIL OFL 1.1 too.
- The editor licenses inside dist/writerbundle.js, including the BSD terms for diff.

Other dependencies and assets keep their own terms. No trademark rights are granted.

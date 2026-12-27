---
name: l-release-audit
description: Inspect release scope and documentation coverage without writes.
---

Read RELEASE.md. Read only. Compare `git diff <last-delivered-sha> <candidate>` and history separately for the runtime, initializer and public sites. Compare published file lists and public behavior, including defaults, API exports, migrations and exact template pins. Map each change to evidence (path and lines), gaps, impact and proposed correction across both READMEs and changelogs, relevant language guides, examples, templates and skills. Explain irrelevant pages and skipped targets. Flag missing baselines, unexpected commits, incompatible changes and mismatched paired versions. Return a compatibility recommendation and blockers before and after edits. Never edit, dispatch or merge.

---
name: l-zudo-bump
description: Plan first-party dependency updates with exact package filters, all, --dry-run or --json.
disable-model-invocation: true
---

Run `node scripts/agent-workflows/resolve-bumps.mjs [all|@takazudo/name ...] --json`. Default is plan only. Dry-run forbids all writes including installation, copies, generated pins, locks and commits. Review every separate exception and manual reference including workspace catalogs, overrides, peer ranges, template pins, co-versioned platform packages, ZUDO_DEPS_PINS.md and generated or vendored assets even for an empty plan. Compare published release notes and package diffs. Check peer compatibility against the resulting graph. Stop on uncertain tags or graduation and seek a decision.

Apply only an explicitly approved plan with matching inputs and `--apply --reviewed <review>` using the digest from that plan. Adapt affected consumers and reviewed pins together. Use the pinned manager at each affected lock root, inspect lock changes, repeat a frozen install and run that project's checks (here `pnpm verify` and RELEASE.md local rehearsal). Report old/new versions, user impact, reasons, tests and unresolved items. No release.

---
name: l-deps-bump
description: Plan a combined first-party and third-party update with manager-native advisory reports.
disable-model-invocation: true
---

Run `node scripts/agent-workflows/resolve-bumps.mjs --composite --json` once. This takes one inventory, native audit per lock root and one l-zudo-bump plan. Do not invoke that resolver again. Dry-run ends at reporting with no writes, install, copies or commits. Stop on failed or unsupported reports. Read l-zudo-bump for impact and peer review. Inspect native outdated reports per root and reconcile third-party patch/minor candidates with published advisory remediation versions and the embedded plan. Record unresolved majors or unavailable fixes. Preserve scoped age exceptions and trust policy. No forced fixes, suppressed advisories or blanket overrides.

After explicit approval apply the combined manifest edits together manually per root, then install once with its pinned manager. Never run npm install in a pnpm workspace. Check diffs, frozen installs and affected project tests. Repeat the same native audits (`pnpm audit --json` here, `npm audit --json` for npm) and compare IDs, affected paths and severity, separating residual findings from transport or authentication errors. Report as in l-zudo-bump. No release.

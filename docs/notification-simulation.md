# First-publication notification simulation

This implementation has no Slack client, token, webhook, scheduler or external destination. Use only a disposable local installation with synthetic content. The two channel choices are fixture keys. A missing policy is off. The consumer and settings writes are restricted to the loopback test host.

## Check the settings and event

1. Build with `pnpm build`. Run `node --test tests/notifications.test.mjs` against fresh local bindings. Run `node tests/notifications-browser.mjs` with Playwright Chromium available to exercise the packaged admin UI. Test screenshots stay in `dist/evidence`.
2. As a synthetic administrator, open Account → Team settings → Slack notifications. A member must have no navigation entry and must receive a denial from both the team and notification views. Verify that the disclosure appears before enablement. Refresh the sample after changing the author filter, destination or length.
3. Enable the simulation and publish a synthetic first revision. The article transaction records at most one event. Saving a draft, updating, changing a profile or replaying the request must add none. No transport runs on save. History shows the most recent 20 events.
4. In a test harness, call `simulateNext(env, sink)` with a `FakeNotifications` instance and a scripted outcome list. Use a synthetic timestamp for an accepted result. Inspect the in-memory messages and confirm the first revision, immutable origin, approved destination, sign-in link and no mention expansion, markup, unfurls or media. Discard the messages with the fixture.

## Interpret history

P1 migration 0003 already supplies the policy version, frozen event and unique post key. This simulation requires no new migration. A conditional update claims one due row. While sending, retry_at is the lease deadline in Unix seconds. The attempt number fences completion. Before formatting, the consumer checks current publication, author membership, origin, channel, excerpt and policy version. Settings changes invalidate earlier pending events when consumed.

| Status | Action |
| --- | --- |
| pending | Wait for the due time. Only a definite rate limit permits retry, at most three attempts and at most one hour of requested delay each. |
| sending | Leave the active lease alone. After 60 seconds a subsequent consumer marks it unknown. |
| unknown | Stop. Never enqueue another copy. Only with a matching synthetic receipt, use the server helper `reconcileSimulation(env, post, attempt, timestamp)`. A stale attempt or repeated reconciliation fails. |
| simulated plus timestamp | Compare with the scripted receipt. This records no real delivery. |
| rejected, exhausted or suppressed | Keep terminal. Review the fixture policy, membership and scripted response before starting a separate scenario. |

To disable the simulation, turn off Notify Slack and save. History retains the original synthetic channel label. Pending retries display their scheduled time in UTC. Removed destinations display a generic label. Share only redacted status counts and synthetic test evidence. Live configuration, operator approval and any delivery verification are separate work.

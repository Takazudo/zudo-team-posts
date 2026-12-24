# Simulate Slack notifications

zudo-team-posts can record one notification for the first publication of a post, but nothing sends it to Slack yet. There is no Slack client, token or webhook. This simulation shows what a message would contain and how failures are handled. It works only on the loopback address `127.0.0.1` and with synthetic content.

## Try it

1. Run `pnpm build`, then `pnpm dev:fixture`. The fixture turns notifications on, delivers due events to a fake sink and shows each message on the quick sign-in page.
2. Sign in as the administrator and open Team settings → Slack notifications to change the author filter, channel or excerpt length. Members can't open this page.
3. Publish a new post. It records one event. Drafts, updates and publishing again record none.

The page lists the latest 20 events. To stop, turn off Notify Slack and save. Events that were waiting are then suppressed, and so are events recorded under earlier settings.

`node --test tests/notifications.test.mjs` checks the rules and `node tests/notifications-browser.mjs` checks the page. In your own test, call `simulateNext(env, sink)` with a `FakeNotifications` instance that holds the results you want to try.

## What a message contains

The first published version of the post, its author, an excerpt and a link that asks for sign-in. Mentions, markup, link previews and images are left out, because the channel may have readers who can't open the post.

## What a status means

| Status | Meaning |
| --- | --- |
| pending | Waiting. After a rate limit it is tried again, at most three times in all and never after a requested wait of more than an hour. |
| sending | Being sent. After 60 seconds without a result it becomes unknown. |
| unknown | The message may have arrived, so it is never sent again. `reconcileSimulation(env, post, attempt, timestamp)` marks it as sent when a receipt proves it. |
| simulated | Accepted by the fake sink. Nothing was really delivered. |
| rejected, exhausted, suppressed | Final. The sink refused it, the tries ran out, or the post, author or settings no longer allow it. |

A real delivery would need the same rules, a private channel and its own approval.

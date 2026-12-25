-- Without these, pages and autosaves read whole tables to find a few rows.
CREATE INDEX tp_star_posts ON tp_stars(post)
-- next
CREATE INDEX tp_bookmark_posts ON tp_bookmarks(post)
-- next
CREATE INDEX tp_companion_posts ON tp_posts(companion) WHERE companion IS NOT NULL
-- next
CREATE INDEX tp_inbox_unread ON tp_inbox(member) WHERE seen IS NULL
-- next
CREATE INDEX tp_draft_request_age ON tp_draft_requests(member,recorded)
-- next
CREATE INDEX tp_repository_started ON tp_repositories(post) WHERE switched=0

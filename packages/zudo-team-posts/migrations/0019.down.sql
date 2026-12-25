-- The earlier app needs every text in the database, so this fails while one is only in Git. Bring them back first.
CREATE TABLE tp_text_check (missing INTEGER NOT NULL CHECK(missing=0))
-- next
INSERT INTO tp_text_check SELECT count(*) FROM tp_versions WHERE in_git=1
-- next
DROP TABLE tp_text_check
-- next
DROP TRIGGER tp_commit_text
-- next
DROP TRIGGER tp_version_fixed
-- next
DROP VIEW tp_old_autosaves
-- next
DROP VIEW tp_old_texts
-- next
DROP TABLE tp_text_return
-- next
ALTER TABLE tp_versions DROP COLUMN in_git
-- next
CREATE TRIGGER tp_version_fixed BEFORE UPDATE OF post,version,actor,title,summary,topic,body,assets,live ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TABLE tp_git_intents (
 operation_id TEXT PRIMARY KEY, post TEXT NOT NULL REFERENCES tp_posts(id), version INTEGER NOT NULL,
 repository_key TEXT NOT NULL, generation INTEGER NOT NULL, sequence INTEGER NOT NULL,
 ownership_scope TEXT NOT NULL, aggregate_id TEXT NOT NULL, source_revision TEXT NOT NULL,
 snapshot_ref TEXT NOT NULL, snapshot_digest TEXT NOT NULL CHECK(length(snapshot_digest)=64),
 manifest TEXT NOT NULL, author TEXT NOT NULL, committer TEXT NOT NULL, message TEXT NOT NULL,
 trailers TEXT NOT NULL, captured INTEGER NOT NULL DEFAULT(unixepoch()),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','dispatched','unknown','delivered',
   'retry-wait','conflict','repository-capacity','account-capacity','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, lease_token TEXT, lease_expires INTEGER, retry_at INTEGER,
 error_class TEXT, commit_oid TEXT, tree_oid TEXT, parent_oid TEXT, recovered INTEGER,
 UNIQUE(post,version), UNIQUE(repository_key,generation,sequence)
)
-- next
CREATE INDEX tp_git_due ON tp_git_intents(state,repository_key,generation,sequence)
-- next
CREATE TRIGGER tp_intent_fixed BEFORE UPDATE OF operation_id,post,version,repository_key,generation,sequence,
 ownership_scope,aggregate_id,source_revision,snapshot_ref,snapshot_digest,manifest,author,committer,message,trailers,captured
 ON tp_git_intents
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_intent_kept BEFORE DELETE ON tp_git_intents
WHEN NOT EXISTS(SELECT 1 FROM tp_erasing WHERE post=OLD.post)
BEGIN
 SELECT RAISE(ABORT,'immutable');
END

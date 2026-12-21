CREATE TABLE tp_git_settings (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 salt TEXT NOT NULL CHECK(length(salt)=64)
)
-- next
INSERT INTO tp_git_settings VALUES(1,lower(hex(randomblob(32))))
-- next
CREATE TABLE tp_git_repos (
 post TEXT PRIMARY KEY REFERENCES tp_posts(id), repository_key TEXT NOT NULL UNIQUE,
 generation INTEGER NOT NULL DEFAULT 0 CHECK(generation>=0),
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused')),
 actor_key TEXT NOT NULL DEFAULT(lower(hex(randomblob(32)))) CHECK(length(actor_key)=64),
 opted_by TEXT NOT NULL REFERENCES tp_members(id), opted_at INTEGER NOT NULL DEFAULT(unixepoch()),
 head TEXT, head_sequence INTEGER, lease_token TEXT, lease_expires INTEGER
)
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
CREATE TABLE tp_git_tokens (
 member TEXT NOT NULL REFERENCES tp_members(id) ON DELETE CASCADE,
 repository_key TEXT NOT NULL, minted INTEGER NOT NULL
)
-- next
CREATE INDEX tp_git_token_window ON tp_git_tokens(member,repository_key,minted)
-- next
CREATE TABLE tp_asset_hashes (
 asset TEXT PRIMARY KEY, sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*')
)
-- next
CREATE TRIGGER tp_asset_hash_fixed BEFORE UPDATE ON tp_asset_hashes
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_asset_hash_drop AFTER DELETE ON tp_assets
BEGIN
 DELETE FROM tp_asset_hashes WHERE asset=OLD.id;
END
-- next
CREATE TRIGGER tp_version_fixed BEFORE UPDATE OF post,version,actor,title,summary,topic,body,assets,live ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_version_kept BEFORE DELETE ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_intent_fixed BEFORE UPDATE OF operation_id,post,version,repository_key,generation,sequence,
 ownership_scope,aggregate_id,source_revision,snapshot_ref,snapshot_digest,manifest,author,committer,message,trailers,captured
 ON tp_git_intents
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_intent_kept BEFORE DELETE ON tp_git_intents
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_git_capture AFTER INSERT ON tp_versions
WHEN EXISTS(SELECT 1 FROM tp_git_repos WHERE post=NEW.post AND state='active')
BEGIN
 SELECT RAISE(ABORT,'missing delivery intent') WHERE NOT EXISTS(
   SELECT 1 FROM tp_versions o WHERE o.post=NEW.post AND o.version=NEW.version-1 AND
   o.title=NEW.title AND o.summary=NEW.summary AND o.topic=NEW.topic AND o.body=NEW.body)
 AND NOT EXISTS(SELECT 1 FROM tp_git_intents i JOIN tp_git_repos r ON r.post=i.post AND r.generation=i.generation
   WHERE i.post=NEW.post AND i.version=NEW.version AND i.repository_key=r.repository_key);
END

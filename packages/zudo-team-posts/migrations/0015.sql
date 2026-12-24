-- A deleted member keeps a row without personal data, because posts, versions and comments refer to it.
ALTER TABLE tp_members ADD COLUMN deleted INTEGER
-- next
CREATE TRIGGER tp_deleted_fixed BEFORE UPDATE OF role,deleted ON tp_members WHEN OLD.deleted IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'deleted member');
END
-- next
-- Posts that the running deletion removes (whole=1) or shortens. The deletion fills and empties this
-- table in one transaction, so versions and Git intents stay immutable for every other statement.
CREATE TABLE tp_erasing (
 post TEXT PRIMARY KEY NOT NULL, whole INTEGER NOT NULL CHECK(whole IN (0,1))
)
-- next
-- Pictures and Git repositories to remove once the database no longer refers to them.
CREATE TABLE tp_trash (
 kind TEXT NOT NULL CHECK(kind IN ('picture','repository')), name TEXT NOT NULL,
 queued INTEGER NOT NULL DEFAULT(unixepoch()), tried INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind,name)
)
-- next
DROP TRIGGER tp_version_kept
-- next
CREATE TRIGGER tp_version_kept BEFORE DELETE ON tp_versions
WHEN NOT EXISTS(SELECT 1 FROM tp_erasing WHERE post=OLD.post)
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
DROP TRIGGER tp_intent_kept
-- next
CREATE TRIGGER tp_intent_kept BEFORE DELETE ON tp_git_intents
WHEN NOT EXISTS(SELECT 1 FROM tp_erasing WHERE post=OLD.post)
BEGIN
 SELECT RAISE(ABORT,'immutable');
END

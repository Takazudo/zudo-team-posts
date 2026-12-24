DROP TRIGGER tp_intent_kept
-- next
CREATE TRIGGER tp_intent_kept BEFORE DELETE ON tp_git_intents
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
DROP TRIGGER tp_version_kept
-- next
CREATE TRIGGER tp_version_kept BEFORE DELETE ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
DROP TABLE tp_trash
-- next
DROP TABLE tp_erasing
-- next
DROP TRIGGER tp_deleted_fixed
-- next
ALTER TABLE tp_members DROP COLUMN deleted

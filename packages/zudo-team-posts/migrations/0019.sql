-- The queue of the optional copies to Git. Nothing has read or filled it since 0017.
DROP TRIGGER tp_intent_fixed
-- next
DROP TRIGGER tp_intent_kept
-- next
DROP TABLE tp_git_intents
-- next
-- 1 when the text of a version is only in Git. `body` is empty then.
ALTER TABLE tp_versions ADD COLUMN in_git INTEGER NOT NULL DEFAULT 0 CHECK(in_git=0 OR (in_git=1 AND body=''))
-- next
-- While this has a row, the app copies texts from Git back into the database.
CREATE TABLE tp_text_return (singleton INTEGER PRIMARY KEY CHECK(singleton=1))
-- next
-- Versions whose text an operator may remove from the database: Git has it, it was read back and compared, and
-- nothing needs it here. The newest and the published version and one that Slack is still to quote always stay.
CREATE VIEW tp_old_texts AS SELECT v.seq,v.post,v.version,length(CAST(v.body AS BLOB)) bytes
 FROM tp_versions v JOIN tp_posts p ON p.id=v.post JOIN tp_repositories r ON r.post=v.post
 JOIN tp_commits c ON c.post=v.post AND c.version=v.version
 WHERE v.in_git=0 AND v.body!='' AND v.version<p.head AND v.version IS NOT p.published
 AND r.switched=1 AND r.problem IS NULL AND c.verified=1
 AND NOT EXISTS(SELECT 1 FROM tp_outbox o WHERE o.revision=v.seq AND o.status IN ('pending','sending'))
 AND NOT EXISTS(SELECT 1 FROM tp_text_return)
-- next
-- Autosaves from before 0018 that no longer matter. Those since the last change of the saved text stay while
-- somebody has unsaved text for the post.
CREATE VIEW tp_old_autosaves AS SELECT s.id,s.post,length(CAST(s.body AS BLOB)) bytes FROM tp_saves s
 JOIN tp_posts p ON p.id=s.post LEFT JOIN tp_versions h ON h.post=p.id AND h.version=p.head
 WHERE NOT EXISTS(SELECT 1 FROM tp_drafts d WHERE d.post=s.post AND (h.seq IS NULL OR d.title!=h.title
   OR d.summary!=h.summary OR d.topic!=h.topic OR d.body!=h.body))
 OR s.recorded<(SELECT min(v.recorded) FROM tp_commits c JOIN tp_commits l ON l.post=c.post AND l.commit_oid=c.commit_oid
   JOIN tp_versions v ON v.post=c.post AND v.version=c.version WHERE l.post=p.id AND l.version=p.head)
-- next
DROP TRIGGER tp_version_fixed
-- next
CREATE TRIGGER tp_version_fixed BEFORE UPDATE OF post,version,actor,title,summary,topic,body,assets,live,in_git ON tp_versions
WHEN NOT (NEW.post=OLD.post AND NEW.version=OLD.version AND NEW.actor=OLD.actor AND NEW.title=OLD.title
 AND NEW.summary=OLD.summary AND NEW.topic=OLD.topic AND NEW.assets=OLD.assets AND NEW.live=OLD.live AND (
  (OLD.in_git=0 AND NEW.in_git=1 AND EXISTS(SELECT 1 FROM tp_old_texts WHERE seq=OLD.seq))
  OR (OLD.in_git=1 AND NEW.in_git=0 AND NEW.body!='')))
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
-- A commit is noted as long as it is the only place with the text of a version that stays.
CREATE TRIGGER tp_commit_text BEFORE DELETE ON tp_commits
WHEN EXISTS(SELECT 1 FROM tp_versions v WHERE v.post=OLD.post AND v.version=OLD.version AND v.in_git=1
 AND NOT EXISTS(SELECT 1 FROM tp_erasing e JOIN tp_posts p ON p.id=e.post
  WHERE e.post=v.post AND (e.whole=1 OR v.version>p.published)))
BEGIN
 SELECT RAISE(ABORT,'text only in Git');
END

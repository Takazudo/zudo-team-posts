DROP TRIGGER tp_editor_change
-- next
DROP TABLE tp_editor_changes
-- next
ALTER TABLE tp_posts DROP COLUMN sharing
-- next
DROP INDEX tp_request_versions
-- next
DROP TABLE tp_commits
-- next
DROP TABLE tp_repositories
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

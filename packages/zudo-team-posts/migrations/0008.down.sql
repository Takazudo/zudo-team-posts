DROP TRIGGER tp_comment_post
-- next
DROP TRIGGER tp_publication_notice
-- next
DROP TRIGGER tp_checkpoint_notice
-- next
DROP TRIGGER tp_draft_edit
-- next
DROP TRIGGER tp_draft_open
-- next
DROP TRIGGER tp_publish
-- next
DROP TRIGGER tp_commit_revision
-- next
CREATE TRIGGER tp_commit_revision AFTER INSERT ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.actor AND m.role!='revoked'
   WHERE p.id=NEW.post AND (p.owner=NEW.actor OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.actor)));
 SELECT RAISE(ABORT,'stale revision') WHERE NEW.version!=(SELECT head+1 FROM tp_posts WHERE id=NEW.post);
 SELECT RAISE(ABORT,'invalid asset') WHERE EXISTS(
   SELECT 1 FROM json_each(NEW.assets) a WHERE NOT EXISTS(
     SELECT 1 FROM tp_assets x WHERE x.id=a.value AND x.purpose='article' AND
     (x.owner=NEW.actor OR EXISTS(SELECT 1 FROM tp_references r JOIN tp_versions v ON v.seq=r.revision
       WHERE r.asset=x.id AND v.post=NEW.post))));
 INSERT INTO tp_references SELECT NEW.seq,value FROM json_each(NEW.assets);
 INSERT INTO tp_companions(id,owner,name,last_used)
 SELECT lower(hex(randomblob(16))),owner,agent,NEW.recorded FROM tp_posts
 WHERE id=NEW.post AND NEW.live=1 AND published IS NULL AND agent IS NOT NULL
 ON CONFLICT(owner,name) DO UPDATE SET last_used=excluded.last_used;
 INSERT INTO tp_outbox(post,revision,destination,policy_version,excerpt)
 SELECT p.id,NEW.seq,n.destination,n.version,n.excerpt FROM tp_posts p CROSS JOIN tp_notification_policy n
 WHERE p.id=NEW.post AND NEW.live=1 AND p.published IS NULL AND n.enabled=1
 AND n.authors IN ('all',CASE WHEN p.client='' THEN 'human' ELSE 'agent' END);
 UPDATE tp_posts SET head=NEW.version,
   companion=CASE WHEN NEW.live=1 THEN (SELECT id FROM tp_companions c WHERE c.owner=tp_posts.owner AND c.name=tp_posts.agent) ELSE companion END,
   first_seq=CASE WHEN NEW.live=1 THEN coalesce(first_seq,(SELECT coalesce(max(first_seq),0)+1 FROM tp_posts)) ELSE first_seq END,
   published=CASE WHEN NEW.live=1 THEN NEW.version ELSE published END
 WHERE id=NEW.post;
END
-- next
DROP TABLE tp_inbox
-- next
DROP TABLE tp_comments
-- next
DROP TABLE tp_publications
-- next
DROP TABLE tp_checkpoints
-- next
DROP TABLE tp_draft_requests
-- next
DROP TABLE tp_saves
-- next
DROP TABLE tp_drafts

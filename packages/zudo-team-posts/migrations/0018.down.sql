DROP TRIGGER tp_draft_edit
-- next
DROP TRIGGER tp_draft_open
-- next
DROP TRIGGER tp_commit_revision
-- next
-- A new post of an app whose first Save wasn't finished has nothing else in it.
CREATE TABLE tp_unsaved AS SELECT n.post FROM tp_pending n JOIN tp_posts p ON p.id=n.post
 WHERE p.head=0 AND NOT EXISTS(SELECT 1 FROM tp_drafts WHERE post=p.id)
-- next
-- The text of any other Save that wasn't finished is still in the draft of that member.
DROP TABLE tp_pending
-- next
DELETE FROM tp_repositories WHERE post IN (SELECT post FROM tp_unsaved)
-- next
DELETE FROM tp_editors WHERE post IN (SELECT post FROM tp_unsaved)
-- next
DELETE FROM tp_editor_changes WHERE post IN (SELECT post FROM tp_unsaved)
-- next
DELETE FROM tp_posts WHERE id IN (SELECT post FROM tp_unsaved)
-- next
DROP TABLE tp_unsaved
-- next
ALTER TABLE tp_repositories DROP COLUMN switched
-- next
ALTER TABLE tp_versions DROP COLUMN edits
-- next
CREATE TABLE tp_drafts_next (
 post TEXT PRIMARY KEY REFERENCES tp_posts(id), base INTEGER NOT NULL, revision INTEGER NOT NULL,
 actor TEXT NOT NULL REFERENCES tp_members(id), last_key TEXT NOT NULL,
 title TEXT NOT NULL, summary TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL,
 updated INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
-- The shared one is again the draft that was edited last, of those with unsaved text, by somebody who still
-- has access.
INSERT INTO tp_drafts_next SELECT post,base,revision,member,last_key,title,summary,topic,body,assets,updated FROM (
 SELECT d.*,row_number() OVER (PARTITION BY d.post ORDER BY NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=d.member AND m.role!='revoked' WHERE p.id=d.post
   AND (p.owner=d.member OR EXISTS(SELECT 1 FROM tp_editors e WHERE e.post=d.post AND e.member=d.member))),EXISTS(SELECT 1 FROM tp_versions v WHERE v.post=d.post
   AND v.version=d.base AND v.title=d.title AND v.summary=d.summary AND v.topic=d.topic AND v.body=d.body),
   d.updated DESC,d.rowid) n FROM tp_drafts d) WHERE n=1
-- next
-- The others with unsaved text stay as autosaves.
INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded,sealed)
 SELECT d.post,d.member,d.revision,d.title,d.summary,d.topic,d.body,d.updated,d.updated,1 FROM tp_drafts d
 WHERE NOT EXISTS(SELECT 1 FROM tp_drafts_next x WHERE x.post=d.post AND x.actor=d.member)
 AND NOT EXISTS(SELECT 1 FROM tp_versions v WHERE v.post=d.post AND v.version=d.base
   AND v.title=d.title AND v.summary=d.summary AND v.topic=d.topic AND v.body=d.body) ORDER BY d.updated
-- next
DROP TABLE tp_drafts
-- next
ALTER TABLE tp_drafts_next RENAME TO tp_drafts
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
 UPDATE tp_drafts SET base=NEW.version WHERE post=NEW.post AND
   title=NEW.title AND summary=NEW.summary AND topic=NEW.topic AND body=NEW.body;
 UPDATE tp_drafts SET base=NEW.version WHERE post=NEW.post AND base=NEW.version-1 AND EXISTS(
   SELECT 1 FROM tp_versions o WHERE o.post=NEW.post AND o.version=NEW.version-1 AND
   o.title=NEW.title AND o.summary=NEW.summary AND o.topic=NEW.topic AND o.body=NEW.body);
 UPDATE tp_drafts SET base=NEW.version,revision=revision+1,actor=NEW.actor,last_key='version:'||NEW.seq,
   title=NEW.title,summary=NEW.summary,topic=NEW.topic,body=NEW.body,assets=NEW.assets,updated=NEW.recorded
 WHERE post=NEW.post AND base!=NEW.version AND EXISTS(
   SELECT 1 FROM tp_versions o WHERE o.post=NEW.post AND o.version=tp_drafts.base AND
   o.title=tp_drafts.title AND o.summary=tp_drafts.summary AND o.topic=tp_drafts.topic AND o.body=tp_drafts.body);
 UPDATE tp_saves SET sealed=1 WHERE post=NEW.post AND sealed=0;
 UPDATE tp_posts SET head=NEW.version,
   published=CASE WHEN NEW.live=1 THEN NEW.version ELSE published END
 WHERE id=NEW.post;
END
-- next
CREATE TRIGGER tp_draft_open AFTER INSERT ON tp_drafts
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.actor AND m.role IN ('member','admin')
   WHERE p.id=NEW.post AND (p.owner=NEW.actor OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.actor)));
 INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded)
 SELECT NEW.post,NEW.actor,NEW.revision,NEW.title,NEW.summary,NEW.topic,NEW.body,NEW.updated,NEW.updated
 WHERE NEW.last_key NOT LIKE 'version:%';
END
-- next
CREATE TRIGGER tp_draft_edit AFTER UPDATE OF revision ON tp_drafts
WHEN NEW.last_key NOT LIKE 'version:%' AND NEW.last_key NOT LIKE 'restore:%'
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.actor AND m.role IN ('member','admin')
   WHERE p.id=NEW.post AND (p.owner=NEW.actor OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.actor)));
 UPDATE tp_saves SET revision=NEW.revision,title=NEW.title,summary=NEW.summary,topic=NEW.topic,body=NEW.body,
   recorded=NEW.updated
 WHERE id=(SELECT max(id) FROM tp_saves WHERE post=NEW.post) AND actor=NEW.actor AND sealed=0
   AND kind='edit' AND started>NEW.updated-300;
 INSERT INTO tp_saves(post,actor,revision,title,summary,topic,body,started,recorded)
 SELECT NEW.post,NEW.actor,NEW.revision,NEW.title,NEW.summary,NEW.topic,NEW.body,NEW.updated,NEW.updated
 WHERE NOT EXISTS(SELECT 1 FROM tp_saves WHERE post=NEW.post AND revision=NEW.revision);
END

CREATE TABLE tp_drafts (
 post TEXT PRIMARY KEY REFERENCES tp_posts(id), base INTEGER NOT NULL, revision INTEGER NOT NULL,
 actor TEXT NOT NULL REFERENCES tp_members(id), last_key TEXT NOT NULL,
 title TEXT NOT NULL, summary TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL,
 updated INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE TABLE tp_saves (
 id INTEGER PRIMARY KEY, post TEXT NOT NULL REFERENCES tp_posts(id), actor TEXT NOT NULL REFERENCES tp_members(id),
 revision INTEGER NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL,
 started INTEGER NOT NULL, recorded INTEGER NOT NULL,
 kind TEXT NOT NULL DEFAULT 'edit' CHECK(kind IN ('edit','restore')), source TEXT,
 sealed INTEGER NOT NULL DEFAULT 0 CHECK(sealed IN (0,1))
)
-- next
CREATE INDEX tp_save_order ON tp_saves(post,id DESC)
-- next
CREATE TABLE tp_draft_requests (
 member TEXT NOT NULL, request_key TEXT NOT NULL, digest TEXT NOT NULL, post TEXT NOT NULL,
 revision INTEGER NOT NULL, recorded INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(member,request_key)
)
-- next
CREATE TABLE tp_checkpoints (
 revision INTEGER PRIMARY KEY REFERENCES tp_versions(seq),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
 notes TEXT NOT NULL DEFAULT '' CHECK(length(notes)<=1200),
 kind TEXT NOT NULL CHECK(kind IN ('named','publish'))
)
-- next
CREATE TABLE tp_publications (
 seq INTEGER PRIMARY KEY, post TEXT NOT NULL REFERENCES tp_posts(id), actor TEXT NOT NULL REFERENCES tp_members(id),
 action TEXT NOT NULL CHECK(action IN ('publish','withdraw')), version INTEGER,
 recorded INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE INDEX tp_publication_order ON tp_publications(post,seq DESC)
-- next
CREATE TABLE tp_comments (
 id TEXT PRIMARY KEY, post TEXT NOT NULL REFERENCES tp_posts(id), author TEXT NOT NULL REFERENCES tp_members(id),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 3000), request_key TEXT NOT NULL, digest TEXT NOT NULL,
 recorded INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(author,request_key)
)
-- next
CREATE INDEX tp_comment_order ON tp_comments(post,recorded,id)
-- next
CREATE TABLE tp_inbox (
 id INTEGER PRIMARY KEY, member TEXT NOT NULL REFERENCES tp_members(id),
 kind TEXT NOT NULL CHECK(kind IN ('comment','checkpoint','publish','withdraw')),
 post TEXT NOT NULL REFERENCES tp_posts(id), actor TEXT NOT NULL REFERENCES tp_members(id),
 subject TEXT NOT NULL, recorded INTEGER NOT NULL DEFAULT(unixepoch()), seen INTEGER,
 UNIQUE(member,kind,subject)
)
-- next
CREATE INDEX tp_inbox_order ON tp_inbox(member,id DESC)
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
CREATE TRIGGER tp_publish AFTER UPDATE OF published ON tp_posts
WHEN NEW.published IS NOT NULL AND NEW.published IS NOT OLD.published
BEGIN
 SELECT RAISE(ABORT,'stale revision') WHERE NOT EXISTS(
   SELECT 1 FROM tp_versions WHERE post=NEW.id AND version=NEW.published);
 INSERT INTO tp_companions(id,owner,name,last_used)
 SELECT lower(hex(randomblob(16))),NEW.owner,NEW.agent,unixepoch()
 WHERE NEW.first_seq IS NULL AND NEW.agent IS NOT NULL
 ON CONFLICT(owner,name) DO UPDATE SET last_used=excluded.last_used;
 INSERT INTO tp_outbox(post,revision,destination,policy_version,excerpt)
 SELECT NEW.id,v.seq,n.destination,n.version,n.excerpt FROM tp_versions v CROSS JOIN tp_notification_policy n
 WHERE v.post=NEW.id AND v.version=NEW.published AND NEW.first_seq IS NULL AND n.enabled=1
 AND n.authors IN ('all',CASE WHEN NEW.client='' THEN 'human' ELSE 'agent' END);
 UPDATE tp_posts SET
   companion=(SELECT id FROM tp_companions c WHERE c.owner=tp_posts.owner AND c.name=tp_posts.agent),
   first_seq=coalesce(first_seq,(SELECT coalesce(max(first_seq),0)+1 FROM tp_posts))
 WHERE id=NEW.id;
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
-- next
CREATE TRIGGER tp_checkpoint_notice AFTER INSERT ON tp_checkpoints WHEN NEW.kind='named'
BEGIN
 INSERT OR IGNORE INTO tp_inbox(member,kind,post,actor,subject)
 SELECT x.member,'checkpoint',v.post,v.actor,CAST(NEW.revision AS TEXT)
 FROM tp_versions v JOIN tp_posts p ON p.id=v.post
 JOIN (SELECT post,member FROM tp_editors UNION SELECT id,owner FROM tp_posts) x ON x.post=v.post
 JOIN tp_members m ON m.id=x.member AND m.role IN ('member','admin')
 WHERE v.seq=NEW.revision AND x.member!=v.actor;
END
-- next
CREATE TRIGGER tp_publication_notice AFTER INSERT ON tp_publications
BEGIN
 INSERT OR IGNORE INTO tp_inbox(member,kind,post,actor,subject)
 SELECT x.member,NEW.action,NEW.post,NEW.actor,CAST(NEW.seq AS TEXT)
 FROM (SELECT post,member FROM tp_editors UNION SELECT id,owner FROM tp_posts) x
 JOIN tp_members m ON m.id=x.member AND m.role IN ('member','admin')
 WHERE x.post=NEW.post AND x.member!=NEW.actor;
END
-- next
CREATE TRIGGER tp_comment_post AFTER INSERT ON tp_comments
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.author AND m.role IN ('member','admin')
   WHERE p.id=NEW.post AND p.published IS NOT NULL);
 INSERT OR IGNORE INTO tp_inbox(member,kind,post,actor,subject)
 SELECT x.member,'comment',NEW.post,NEW.author,NEW.id
 FROM (SELECT post,member FROM tp_editors UNION SELECT id,owner FROM tp_posts) x
 JOIN tp_members m ON m.id=x.member AND m.role IN ('member','admin')
 WHERE x.post=NEW.post AND x.member!=NEW.author;
END

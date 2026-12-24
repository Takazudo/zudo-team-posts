DROP TRIGGER tp_draft_open
-- next
DROP TRIGGER tp_draft_edit
-- next
DROP TRIGGER tp_commit_revision
-- next
-- What a member typed since the last Save. Each member has their own. Nobody else can read it.
CREATE TABLE tp_drafts_next (
 post TEXT NOT NULL REFERENCES tp_posts(id), member TEXT NOT NULL REFERENCES tp_members(id),
 base INTEGER NOT NULL, revision INTEGER NOT NULL, last_key TEXT NOT NULL,
 title TEXT NOT NULL, summary TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL,
 updated INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(post,member)
)
-- next
-- A draft that was shared goes to the member who edited it last, or to the owner if that member can't open it.
INSERT INTO tp_drafts_next SELECT d.post,CASE WHEN p.head>0 AND m.role IN ('member','admin') AND EXISTS(
   SELECT 1 FROM tp_editors e WHERE e.post=d.post AND e.member=d.actor) THEN d.actor ELSE p.owner END,
 d.base,d.revision,d.last_key,d.title,d.summary,d.topic,d.body,d.assets,d.updated
 FROM tp_drafts d JOIN tp_posts p ON p.id=d.post JOIN tp_members m ON m.id=d.actor
-- next
DROP TABLE tp_drafts
-- next
ALTER TABLE tp_drafts_next RENAME TO tp_drafts
-- next
-- 1 when Git is where the versions of the post are saved: a version then needs its commit first.
-- 0 while its earlier versions are still being copied.
ALTER TABLE tp_repositories ADD COLUMN switched INTEGER NOT NULL DEFAULT 0 CHECK(switched IN (0,1))
-- next
UPDATE tp_repositories SET switched=1 WHERE problem IS NULL AND target IS NULL AND copied>0 AND checked=copied
 AND copied=(SELECT head FROM tp_posts WHERE id=tp_repositories.post)
 AND NOT EXISTS(SELECT 1 FROM tp_commits c WHERE c.post=tp_repositories.post AND c.verified IS NOT 1)
-- next
-- What a version changed, for the list in History (JSON). It is worked out again when it is missing.
ALTER TABLE tp_versions ADD COLUMN edits TEXT
-- next
-- A Save that was accepted and isn't a version yet. All its inputs are fixed here before the commit is
-- sent, so that sending it again gives the same commit. A post has at most one.
CREATE TABLE tp_pending (
 post TEXT PRIMARY KEY NOT NULL REFERENCES tp_posts(id), operation TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN ('save','agent','import')),
 member TEXT NOT NULL REFERENCES tp_members(id), client TEXT NOT NULL, request_key TEXT NOT NULL, digest TEXT NOT NULL,
 version INTEGER NOT NULL, live INTEGER NOT NULL CHECK(live IN (0,1)), recorded INTEGER NOT NULL,
 title TEXT NOT NULL, summary TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL, edits TEXT,
 name TEXT NOT NULL, notes TEXT NOT NULL,
 -- The revision of the member's draft that was saved. What they typed after it stays unsaved.
 revision INTEGER,
 commit_oid TEXT, file_digest TEXT, message TEXT, trailers TEXT,
 -- When the commit was last sent without a known end, in milliseconds. NULL before the first time.
 sent INTEGER, lease TEXT, leased INTEGER, UNIQUE(member,client,request_key)
)
-- next
-- The rights are checked once, when the Save is accepted. A member who loses access after that gets it finished.
CREATE TRIGGER tp_pending_check AFTER INSERT ON tp_pending WHEN NEW.kind!='import'
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.member AND m.role!='revoked'
   WHERE p.id=NEW.post AND (p.owner=NEW.member OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.member)));
 SELECT RAISE(ABORT,'stale revision') WHERE NEW.version!=(SELECT head+1 FROM tp_posts WHERE id=NEW.post);
 SELECT RAISE(ABORT,'invalid asset') WHERE EXISTS(
   SELECT 1 FROM json_each(NEW.assets) a WHERE NOT EXISTS(
     SELECT 1 FROM tp_assets x WHERE x.id=a.value AND x.purpose='article' AND
     (x.owner=NEW.member OR EXISTS(SELECT 1 FROM tp_references r JOIN tp_versions v ON v.seq=r.revision
       WHERE r.asset=x.id AND v.post=NEW.post))));
END
-- next
CREATE TRIGGER tp_pending_fixed BEFORE UPDATE OF post,operation,kind,member,client,request_key,digest,version,live,
 recorded,title,summary,topic,body,assets,name,notes,revision ON tp_pending
BEGIN
 SELECT RAISE(ABORT,'immutable');
END
-- next
CREATE TRIGGER tp_commit_revision AFTER INSERT ON tp_versions
BEGIN
 SELECT RAISE(ABORT,'not committed') WHERE EXISTS(SELECT 1 FROM tp_repositories WHERE post=NEW.post AND switched=1)
   AND NOT EXISTS(SELECT 1 FROM tp_pending n WHERE n.post=NEW.post AND n.version=NEW.version AND n.commit_oid IS NOT NULL
     AND n.title=NEW.title AND n.summary=NEW.summary AND n.topic=NEW.topic AND n.body=NEW.body);
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_pending n WHERE n.post=NEW.post AND n.version=NEW.version AND n.member=NEW.actor) AND NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.actor AND m.role!='revoked'
   WHERE p.id=NEW.post AND (p.owner=NEW.actor OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.actor)));
 SELECT RAISE(ABORT,'stale revision') WHERE NEW.version!=(SELECT head+1 FROM tp_posts WHERE id=NEW.post);
 SELECT RAISE(ABORT,'invalid asset') WHERE NOT EXISTS(
   SELECT 1 FROM tp_pending n WHERE n.post=NEW.post AND n.version=NEW.version AND n.assets=NEW.assets) AND EXISTS(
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
 UPDATE tp_drafts SET base=NEW.version,revision=revision+1,last_key='version:'||NEW.seq,
   title=NEW.title,summary=NEW.summary,topic=NEW.topic,body=NEW.body,assets=NEW.assets,updated=NEW.recorded
 WHERE post=NEW.post AND base!=NEW.version AND EXISTS(
   SELECT 1 FROM tp_versions o WHERE o.post=NEW.post AND o.version=tp_drafts.base AND
   o.title=tp_drafts.title AND o.summary=tp_drafts.summary AND o.topic=tp_drafts.topic AND o.body=tp_drafts.body);
 UPDATE tp_posts SET head=NEW.version,
   published=CASE WHEN NEW.live=1 THEN NEW.version ELSE published END
 WHERE id=NEW.post;
END
-- next
CREATE TRIGGER tp_draft_open AFTER INSERT ON tp_drafts
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.member AND m.role IN ('member','admin')
   WHERE p.id=NEW.post AND (p.owner=NEW.member OR (p.head>0 AND EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.member))));
END
-- next
CREATE TRIGGER tp_draft_edit AFTER UPDATE OF revision ON tp_drafts WHEN NEW.last_key NOT LIKE 'version:%'
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=NEW.member AND m.role IN ('member','admin')
   WHERE p.id=NEW.post AND (p.owner=NEW.member OR EXISTS(
     SELECT 1 FROM tp_editors WHERE post=p.id AND member=NEW.member)));
END

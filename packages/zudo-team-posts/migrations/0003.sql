CREATE TABLE tp_assets (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES tp_members(id),
 folder TEXT NOT NULL, label TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('article','portrait'))
)
-- next
CREATE TABLE tp_companions (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES tp_members(id), name TEXT NOT NULL,
 image TEXT REFERENCES tp_assets(id), last_used INTEGER NOT NULL, UNIQUE(owner,name)
)
-- next
CREATE TABLE tp_posts (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES tp_members(id), client TEXT NOT NULL,
 agent TEXT, companion TEXT REFERENCES tp_companions(id),
 head INTEGER NOT NULL DEFAULT 0, published INTEGER, first_seq INTEGER UNIQUE
)
-- next
CREATE INDEX tp_author ON tp_posts(owner, first_seq)
-- next
CREATE TABLE tp_editors (
 post TEXT REFERENCES tp_posts(id), member TEXT REFERENCES tp_members(id), PRIMARY KEY(post,member)
)
-- next
CREATE TABLE tp_versions (
 seq INTEGER PRIMARY KEY, post TEXT NOT NULL REFERENCES tp_posts(id), version INTEGER NOT NULL,
 actor TEXT NOT NULL REFERENCES tp_members(id), title TEXT NOT NULL, summary TEXT NOT NULL,
 topic TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL,
 live INTEGER NOT NULL CHECK(live IN (0,1)), recorded INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(post,version)
)
-- next
CREATE TABLE tp_references (
 revision INTEGER REFERENCES tp_versions(seq), asset TEXT REFERENCES tp_assets(id),
 PRIMARY KEY(revision,asset)
)
-- next
CREATE INDEX tp_usage ON tp_references(asset)
-- next
CREATE TABLE tp_requests (
 owner TEXT NOT NULL, client TEXT NOT NULL, request_key TEXT NOT NULL,
 digest TEXT NOT NULL, post TEXT NOT NULL REFERENCES tp_posts(id), version INTEGER NOT NULL,
 PRIMARY KEY(owner,client,request_key)
)
-- next
CREATE TABLE tp_stars (
 member TEXT REFERENCES tp_members(id), post TEXT REFERENCES tp_posts(id), PRIMARY KEY(member,post)
)
-- next
CREATE TABLE tp_collections (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES tp_members(id), name TEXT NOT NULL,
 shared INTEGER NOT NULL DEFAULT 1 CHECK(shared IN (0,1))
)
-- next
CREATE TABLE tp_bookmarks (
 collection TEXT REFERENCES tp_collections(id), post TEXT REFERENCES tp_posts(id), PRIMARY KEY(collection,post)
)
-- next
CREATE TABLE tp_notification_policy (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), destination TEXT NOT NULL, version INTEGER NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), authors TEXT NOT NULL CHECK(authors IN ('all','human','agent')),
 excerpt INTEGER NOT NULL CHECK(excerpt IN (80,180))
)
-- next
CREATE TABLE tp_outbox (
 post TEXT PRIMARY KEY REFERENCES tp_posts(id), revision INTEGER NOT NULL REFERENCES tp_versions(seq),
 destination TEXT NOT NULL, policy_version INTEGER NOT NULL, excerpt INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER
)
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
CREATE TABLE tp_sharing (
 post TEXT REFERENCES tp_posts(id), expected INTEGER NOT NULL, owner TEXT NOT NULL,
 target TEXT NOT NULL REFERENCES tp_members(id), allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),
 PRIMARY KEY(post,expected)
)
-- next
CREATE TRIGGER tp_change_editors AFTER INSERT ON tp_sharing
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=p.owner
   WHERE p.id=NEW.post AND p.owner=NEW.owner AND m.role!='revoked')
   OR NEW.owner=NEW.target OR (NEW.allowed=1 AND NOT EXISTS(
   SELECT 1 FROM tp_members WHERE id=NEW.target AND role!='revoked'));
 SELECT RAISE(ABORT,'stale revision') WHERE NEW.expected!=(SELECT head FROM tp_posts WHERE id=NEW.post);
 DELETE FROM tp_editors WHERE post=NEW.post AND member=NEW.target;
 INSERT INTO tp_editors SELECT NEW.post,NEW.target WHERE NEW.allowed=1;
 INSERT INTO tp_versions(post,version,actor,title,summary,topic,body,assets,live)
 SELECT post,version+1,NEW.owner,title,summary,topic,body,assets,0
 FROM tp_versions WHERE post=NEW.post AND version=NEW.expected;
END

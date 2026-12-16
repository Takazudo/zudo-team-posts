CREATE TABLE tp_public_site (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 generation INTEGER NOT NULL
)
-- next
INSERT INTO tp_public_site VALUES(1,0,0)
-- next
CREATE TABLE tp_public_log (
 generation INTEGER PRIMARY KEY, actor TEXT NOT NULL REFERENCES tp_members(id),
 action TEXT NOT NULL CHECK(action IN ('enable','disable','approve','revoke')),
 revision INTEGER REFERENCES tp_versions(seq), recorded INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE TABLE tp_public_releases (
 revision INTEGER PRIMARY KEY REFERENCES tp_versions(seq),
 slug TEXT NOT NULL UNIQUE DEFAULT(lower(hex(randomblob(16))))
)
-- next
CREATE TRIGGER tp_public_decision AFTER INSERT ON tp_public_log
BEGIN
 UPDATE tp_public_site SET generation=NEW.generation,
 enabled=CASE NEW.action WHEN 'enable' THEN 1 WHEN 'disable' THEN 0 ELSE enabled END;
 DELETE FROM tp_public_releases WHERE NEW.action='disable' OR (NEW.action='revoke' AND revision=NEW.revision);
 INSERT INTO tp_public_releases(revision) SELECT NEW.revision WHERE NEW.action='approve';
END
-- next
CREATE TRIGGER tp_public_expire AFTER UPDATE OF published ON tp_posts
WHEN OLD.published IS NOT NEW.published AND OLD.published IS NOT NULL
BEGIN
 DELETE FROM tp_public_releases WHERE revision=(SELECT seq FROM tp_versions WHERE post=OLD.id AND version=OLD.published);
END

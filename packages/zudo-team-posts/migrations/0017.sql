-- The Git repository of a post, with all its versions. The optional copies from before could have gaps,
-- so a post that had one gets a new repository (a higher generation), and the old one stays as it is.
CREATE TABLE tp_repositories (
 post TEXT PRIMARY KEY NOT NULL REFERENCES tp_posts(id), repository_key TEXT NOT NULL UNIQUE,
 generation INTEGER NOT NULL DEFAULT 1 CHECK(generation>0),
 -- Every version up to `copied` is in Git, and `head` is the commit of that one.
 copied INTEGER NOT NULL DEFAULT 0, head TEXT,
 -- A push whose end isn't known yet: the last version and commit in it.
 sending INTEGER, target TEXT,
 -- Every version up to `checked` was read back. tp_commits has the results.
 checked INTEGER NOT NULL DEFAULT 0,
 lease TEXT, leased INTEGER, problem TEXT, attempts INTEGER NOT NULL DEFAULT 0, retry INTEGER,
 CHECK((copied=0)=(head IS NULL)), CHECK((sending IS NULL)=(target IS NULL)), CHECK(checked<=copied)
)
-- next
INSERT INTO tp_repositories(post,repository_key,generation)
 SELECT post,repository_key,generation+1 FROM tp_git_repos
-- next
-- What the commit of a version is made of, stored before it is sent, so that sending it again gives the
-- same commit. A version with the text of the one before it shares its commit. `verified` is 1 once the
-- text read back from Git is the text of the version, and 0 if it isn't.
CREATE TABLE tp_commits (
 post TEXT NOT NULL REFERENCES tp_posts(id), version INTEGER NOT NULL,
 commit_oid TEXT NOT NULL, digest TEXT NOT NULL CHECK(length(digest)=64),
 message TEXT NOT NULL, trailers TEXT NOT NULL, verified INTEGER CHECK(verified IN (0,1)),
 PRIMARY KEY(post,version)
)
-- next
CREATE INDEX tp_request_versions ON tp_requests(post,version)
-- next
-- The database no longer has to know a commit before it accepts a version.
DROP TRIGGER tp_git_capture
-- next
ALTER TABLE tp_posts ADD COLUMN sharing INTEGER NOT NULL DEFAULT 0
-- next
-- Changing who may edit has its own number and adds no version. tp_sharing keeps the earlier changes,
-- because it says which old versions came from them.
CREATE TABLE tp_editor_changes (
 post TEXT NOT NULL REFERENCES tp_posts(id), expected INTEGER NOT NULL, owner TEXT NOT NULL,
 target TEXT NOT NULL REFERENCES tp_members(id), allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),
 recorded INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(post,expected)
)
-- next
CREATE TRIGGER tp_editor_change AFTER INSERT ON tp_editor_changes
BEGIN
 SELECT RAISE(ABORT,'unavailable') WHERE NOT EXISTS(
   SELECT 1 FROM tp_posts p JOIN tp_members m ON m.id=p.owner
   WHERE p.id=NEW.post AND p.owner=NEW.owner AND m.role!='revoked')
   OR NEW.owner=NEW.target OR (NEW.allowed=1 AND NOT EXISTS(
   SELECT 1 FROM tp_members WHERE id=NEW.target AND role!='revoked'));
 SELECT RAISE(ABORT,'stale revision') WHERE NEW.expected!=(SELECT sharing FROM tp_posts WHERE id=NEW.post);
 DELETE FROM tp_editors WHERE post=NEW.post AND member=NEW.target;
 INSERT INTO tp_editors SELECT NEW.post,NEW.target WHERE NEW.allowed=1;
 UPDATE tp_posts SET sharing=sharing+1 WHERE id=NEW.post;
END

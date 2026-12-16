CREATE TABLE user (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
)
-- next
CREATE TABLE session (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
 token TEXT UNIQUE NOT NULL, expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL,
 ipAddress TEXT, userAgent TEXT
)
-- next
CREATE INDEX session_user ON session(userId)
-- next
CREATE TABLE tp_members (
 id TEXT PRIMARY KEY REFERENCES user(id), role TEXT NOT NULL CHECK(role IN ('admin','member','revoked')),
 introduction TEXT NOT NULL DEFAULT '', avatar TEXT, changed_by TEXT NOT NULL
)
-- next
CREATE TABLE tp_installation (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), founder TEXT NOT NULL REFERENCES user(id)
)
-- next
CREATE TABLE tp_audit (
 id INTEGER PRIMARY KEY, actor TEXT NOT NULL, subject TEXT NOT NULL, event TEXT NOT NULL,
 recorded INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE TABLE tp_codes (
 digest TEXT PRIMARY KEY, email TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('bootstrap','invite','login')),
 issuer TEXT, expires INTEGER NOT NULL, consumed INTEGER
)
-- next
CREATE INDEX code_recipient ON tp_codes(email,expires)
-- next
CREATE TRIGGER tp_enroll AFTER UPDATE OF consumed ON tp_codes
WHEN NEW.kind != 'login'
BEGIN
 INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt)
 VALUES(lower(hex(randomblob(16))),'Team member',NEW.email,1,datetime('now'),datetime('now'));
 INSERT INTO tp_installation SELECT 1,id FROM user WHERE email=NEW.email AND NEW.kind='bootstrap';
 INSERT INTO tp_members(id,role,changed_by)
 SELECT id,CASE NEW.kind WHEN 'bootstrap' THEN 'admin' ELSE 'member' END,coalesce(NEW.issuer,id)
 FROM user WHERE email=NEW.email;
 INSERT INTO tp_audit(actor,subject,event) SELECT coalesce(NEW.issuer,id),id,NEW.kind FROM user WHERE email=NEW.email;
END
-- next
CREATE TRIGGER tp_role AFTER UPDATE OF role ON tp_members
BEGIN
 SELECT RAISE(ABORT,'last admin') WHERE NOT EXISTS(SELECT 1 FROM tp_members WHERE role='admin');
 DELETE FROM session WHERE userId=NEW.id AND NEW.role='revoked';
 INSERT INTO tp_audit(actor,subject,event) VALUES(NEW.changed_by,NEW.id,NEW.role);
END
-- next
CREATE TABLE account (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
 accountId TEXT NOT NULL, providerId TEXT NOT NULL, accessToken TEXT, refreshToken TEXT,
 idToken TEXT, accessTokenExpiresAt DATE, refreshTokenExpiresAt DATE, scope TEXT,
 password TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
)
-- next
CREATE TABLE verification (
 id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
 expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
)

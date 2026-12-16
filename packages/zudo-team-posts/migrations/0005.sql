CREATE TABLE tp_connections (
 id TEXT PRIMARY KEY,
 member TEXT NOT NULL REFERENCES tp_members(id) ON DELETE CASCADE,
 client TEXT NOT NULL,
 redirect TEXT NOT NULL,
 resource TEXT NOT NULL,
 scopes TEXT NOT NULL,
 challenge TEXT NOT NULL,
 code_digest TEXT UNIQUE,
 token_digest TEXT UNIQUE,
 expires INTEGER NOT NULL,
 last_used INTEGER,
 window INTEGER NOT NULL DEFAULT 0,
 requests INTEGER NOT NULL DEFAULT 0,
 CHECK ((code_digest IS NULL) != (token_digest IS NULL))
)
-- next
CREATE INDEX tp_connections_member ON tp_connections(member,expires)
-- next
CREATE TRIGGER tp_disconnect AFTER UPDATE OF role ON tp_members WHEN NEW.role='revoked'
BEGIN
 DELETE FROM tp_connections WHERE member=NEW.id;
END

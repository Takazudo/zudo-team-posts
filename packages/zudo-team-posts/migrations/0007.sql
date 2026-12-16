CREATE TABLE tp_invitations (
 email TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, issuer TEXT,
 issued INTEGER NOT NULL, expires INTEGER NOT NULL, accepted INTEGER, cancelled INTEGER,
 handoff TEXT NOT NULL DEFAULT 'unknown' CHECK(handoff IN ('unknown','failed','accepted')),
 CHECK(accepted IS NULL OR cancelled IS NULL)
)
-- next
CREATE INDEX invitation_age ON tp_invitations(issued DESC,id)
-- next
INSERT INTO tp_invitations(email,id,issuer,issued,expires,accepted)
SELECT email,lower(hex(randomblob(16))),issuer,expires-900,expires,consumed FROM (
 SELECT *,row_number() OVER (PARTITION BY email ORDER BY consumed IS NOT NULL DESC,expires DESC,digest) AS position
 FROM tp_codes WHERE kind='invite' AND expires>unixepoch()-2592000
) WHERE position=1
-- next
CREATE TRIGGER tp_invite_issue AFTER INSERT ON tp_codes WHEN NEW.kind='invite'
BEGIN
 DELETE FROM tp_codes WHERE kind='invite' AND email=NEW.email AND digest<>NEW.digest AND consumed IS NULL;
 DELETE FROM tp_invitations WHERE email=NEW.email OR issued<=unixepoch()-2592000;
 INSERT INTO tp_invitations(email,id,issuer,issued,expires)
 VALUES(NEW.email,lower(hex(randomblob(16))),NEW.issuer,NEW.expires-900,NEW.expires);
END
-- next
CREATE TRIGGER tp_invite_join AFTER UPDATE OF consumed ON tp_codes
WHEN NEW.kind='invite' AND OLD.consumed IS NULL AND NEW.consumed IS NOT NULL
BEGIN
 UPDATE tp_invitations SET accepted=NEW.consumed WHERE email=NEW.email;
 DELETE FROM tp_codes WHERE kind='invite' AND email=NEW.email AND consumed IS NULL;
END
-- next
CREATE TRIGGER tp_invite_cancel AFTER UPDATE OF cancelled ON tp_invitations
WHEN NEW.cancelled IS NOT NULL
BEGIN
 DELETE FROM tp_codes WHERE kind='invite' AND email=NEW.email AND consumed IS NULL;
END

ALTER TABLE tp_invitations ADD COLUMN language TEXT CHECK(language IN ('en','ja'))
-- next
ALTER TABLE tp_invitations ADD COLUMN mail_subject TEXT
-- next
ALTER TABLE tp_invitations ADD COLUMN mail_text TEXT
-- next
ALTER TABLE tp_invitations ADD COLUMN mail_html TEXT
-- next
DROP TRIGGER tp_invite_issue
-- next
CREATE TRIGGER tp_invite_issue AFTER INSERT ON tp_codes WHEN NEW.kind='invite'
BEGIN
 DELETE FROM tp_codes WHERE kind='invite' AND email=NEW.email AND digest<>NEW.digest AND consumed IS NULL;
 DELETE FROM tp_invitations WHERE email=NEW.email OR issued<=unixepoch()-2592000;
 INSERT INTO tp_invitations(email,id,issuer,issued,expires)
 VALUES(NEW.email,lower(hex(randomblob(16))),NEW.issuer,unixepoch(),NEW.expires);
END
-- next
UPDATE tp_invitations SET issued=unixepoch() WHERE issued>unixepoch()

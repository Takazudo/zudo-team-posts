CREATE TABLE tp_sign_in (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 google INTEGER NOT NULL CHECK(google IN (0,1)),
 password INTEGER NOT NULL CHECK(password IN (0,1)),
 code INTEGER NOT NULL CHECK(code IN (0,1)),
 CHECK(google+password+code>0)
)
-- next
INSERT INTO tp_sign_in VALUES(1,1,0,1)
-- next
CREATE TABLE tp_sign_in_attempts (key TEXT NOT NULL, tried INTEGER NOT NULL)
-- next
CREATE INDEX tp_sign_in_attempts_key ON tp_sign_in_attempts(key,tried)
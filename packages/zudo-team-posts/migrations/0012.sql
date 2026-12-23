ALTER TABLE tp_connections ADD COLUMN ends INTEGER
-- next
ALTER TABLE tp_connections ADD COLUMN offline INTEGER NOT NULL DEFAULT 0
-- next
ALTER TABLE tp_connections ADD COLUMN renewals INTEGER NOT NULL DEFAULT 0
-- next
ALTER TABLE tp_connections ADD COLUMN renewed INTEGER
-- next
ALTER TABLE tp_connections ADD COLUMN used INTEGER NOT NULL DEFAULT -1
-- next
ALTER TABLE tp_connections ADD COLUMN previous_digest TEXT
-- next
CREATE INDEX tp_connections_previous ON tp_connections(previous_digest)

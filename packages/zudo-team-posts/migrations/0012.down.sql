DROP INDEX tp_connections_previous
-- next
ALTER TABLE tp_connections DROP COLUMN previous_digest
-- next
ALTER TABLE tp_connections DROP COLUMN used
-- next
ALTER TABLE tp_connections DROP COLUMN renewed
-- next
ALTER TABLE tp_connections DROP COLUMN renewals
-- next
ALTER TABLE tp_connections DROP COLUMN offline
-- next
ALTER TABLE tp_connections DROP COLUMN ends

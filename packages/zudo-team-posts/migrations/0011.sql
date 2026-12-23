ALTER TABLE tp_members ADD COLUMN theme TEXT CHECK(theme IS NULL OR length(theme)<=80)

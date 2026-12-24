-- One row while the team is closed. Until `erases` an administrator can reopen it. `erased` is set
-- once the database is empty and only pictures are left to delete.
CREATE TABLE tp_closure (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), actor TEXT NOT NULL,
 closed INTEGER NOT NULL DEFAULT(unixepoch()), erases INTEGER NOT NULL, erased INTEGER,
 public INTEGER NOT NULL CHECK(public IN (0,1)), apps INTEGER NOT NULL
)

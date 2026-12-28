-- No decision yet means names and portraits are private.
CREATE TABLE tp_ai_identity (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 generation INTEGER NOT NULL CHECK(generation>=0)
) STRICT;

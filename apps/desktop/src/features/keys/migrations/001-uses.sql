-- How many times each command has been run from the command palette, by its id, which lists those run
-- most near its top.
CREATE TABLE keys_uses (
  command TEXT PRIMARY KEY,
  uses INTEGER NOT NULL CHECK (uses > 0)
) STRICT;

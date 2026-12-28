-- How each pull request opened lately stood when GitHub last said, for its row in a list: nothing
-- until it's read. `read_at` is when, in milliseconds since the Unix epoch, and `viewed` of its
-- `files` were viewed then, by the account it was opened with.
ALTER TABLE accounts_recent ADD COLUMN node_id TEXT;
ALTER TABLE accounts_recent ADD COLUMN state TEXT CHECK (state IN ('OPEN', 'CLOSED', 'MERGED'));
ALTER TABLE accounts_recent ADD COLUMN is_draft INTEGER CHECK (is_draft IN (0, 1));
ALTER TABLE accounts_recent ADD COLUMN author TEXT;
ALTER TABLE accounts_recent ADD COLUMN viewed INTEGER;
ALTER TABLE accounts_recent ADD COLUMN files INTEGER;
ALTER TABLE accounts_recent ADD COLUMN read_at INTEGER;

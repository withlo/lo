-- The accounts GitHub gave a repository's kept definitions to, as JSON: what main names each by as
-- it reads. Another account is listed none of them until it's read them itself. None are known for
-- those kept before this.
ALTER TABLE overview_stores ADD COLUMN readers TEXT NOT NULL DEFAULT '[]';

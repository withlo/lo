-- A draft whose comment was pressed to go while a file in it still uploaded has `waits`, from the
-- press until it's sent or taken back. Once its window has gone it can't go, and the next window to
-- open says so, once.

ALTER TABLE comments_drafts ADD COLUMN waits INTEGER NOT NULL DEFAULT 0 CHECK (waits IN (0, 1));

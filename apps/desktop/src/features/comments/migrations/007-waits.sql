-- A draft whose comment was pressed to go while a file in it still uploaded has `waits`, from the
-- press until it's sent or taken back: `review` for one that goes in the pending review, which waits
-- for it too, and `alone` for any other. Once its window has gone it can't go, and the next window to
-- open says so, once.

ALTER TABLE comments_drafts ADD COLUMN waits TEXT CHECK (waits IN ('review', 'alone'));

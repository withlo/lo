-- A draft whose comment, or edit, was pressed to go has `pressed`, what it was to go in, until GitHub
-- has it: `review` for one that goes in the pending review, and `alone` for any other. While it isn't
-- on its way, that's one that wasn't sent, or that nobody can tell of, whatever was typed in it since.

ALTER TABLE comments_drafts ADD COLUMN pressed TEXT CHECK (pressed IN ('review', 'alone'));

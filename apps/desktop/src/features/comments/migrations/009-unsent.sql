-- A draft whose comment, or edit, was pressed to go has `pressed`, what it was to go in, until GitHub
-- has it: `review` for one that goes in the pending review, and `alone` for any other. While it isn't
-- on its way, that's one that wasn't sent, or that nobody can tell of, whatever was typed in it since.

ALTER TABLE comments_drafts ADD COLUMN pressed TEXT CHECK (pressed IN ('review', 'alone'));

-- One sent before then, whose answer was lost, didn't say. One that can go in a review counts as in it,
-- so a review never goes without it unsaid.
UPDATE comments_drafts
SET pressed = CASE json_extract(place, '$.kind')
  WHEN 'thread' THEN 'review'
  WHEN 'reply' THEN 'review'
  WHEN 'conversation' THEN 'alone'
  WHEN 'edit' THEN 'alone'
END
WHERE sent IS NOT NULL AND json_valid(place);

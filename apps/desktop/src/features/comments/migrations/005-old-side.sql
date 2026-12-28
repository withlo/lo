-- A draft of a comment on the diff's old side keeps `old_side`, what its lines were numbered in as
-- it was written, as JSON: where the revision branched off its base branch, `at`, by the local copy,
-- and the base branch's commit GitHub had it on, `base`. Either is null while it isn't known, and
-- other drafts have none.

ALTER TABLE comments_drafts ADD COLUMN old_side TEXT;

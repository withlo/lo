-- Lo finds what a stack's layer sat on by the commits it holds, so the branch it sat on isn't kept.
ALTER TABLE tab_starts DROP COLUMN below;

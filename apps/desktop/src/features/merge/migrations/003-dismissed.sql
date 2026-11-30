-- Why Lo couldn't watch auto-merge any more, as the banner said it when the reader last dismissed it:
-- a Lo started again doesn't say the same once more. NULL where they dismissed nothing, and once it
-- can be watched again.
ALTER TABLE merge_shipped ADD COLUMN dismissed TEXT;

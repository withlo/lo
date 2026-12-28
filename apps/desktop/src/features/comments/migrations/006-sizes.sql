-- How big each image in a post is, in pixels as it's drawn, by its lasting address: what its box is
-- from the first frame the next time it's shown, whoever's account shows it. `at` is when it was
-- measured last, in milliseconds since the Unix epoch: the newest are kept.

CREATE TABLE comments_sizes (
  address TEXT PRIMARY KEY,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  at INTEGER NOT NULL
) STRICT;

CREATE INDEX comments_sizes_at ON comments_sizes (at DESC, address);

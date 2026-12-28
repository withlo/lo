-- How big each image in a post turned out, in pixels as it's drawn, by its lasting address: what its
-- box is from the first frame the next time it's shown, whoever's account shows it. `at` is when it
-- was measured, in milliseconds since the Unix epoch: the newest are kept.

CREATE TABLE comments_sizes (
  address TEXT PRIMARY KEY,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  at INTEGER NOT NULL
) STRICT;

-- Avatars and posts' attachments, as main serves them, each by what `main/images.ts` calls it: who an
-- avatar is of and its size in pixels, or the account that fetched an attachment and its lasting
-- address. Past a cap on their sizes, those used least recently go. `used_at` is in milliseconds
-- since the Unix epoch.

CREATE TABLE comments_pictures (
  name TEXT PRIMARY KEY,
  bytes BLOB NOT NULL,
  size INTEGER NOT NULL,
  used_at INTEGER NOT NULL
) STRICT;

CREATE INDEX comments_pictures_used ON comments_pictures (used_at, name, size);

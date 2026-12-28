-- The merge confirmed on a pull request, a queue entry or a change to auto-merge among them, from the
-- press until Lo knows how it ended and a window has said so. A Lo started again looks at GitHub for
-- one that may have gone, and says how it ended, or that it never went: it sends none again. A pull
-- request has one at a time, whichever account sent it. Names match ignoring case, as on GitHub.
-- Removing an account removes its rows.

CREATE TABLE merge_pressed (
  owner TEXT NOT NULL COLLATE NOCASE,
  repo TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL CHECK (number > 0),
  -- The account it was sent as.
  login TEXT NOT NULL COLLATE NOCASE,
  -- What names it, as its plan does.
  key TEXT NOT NULL,
  -- What was confirmed, as JSON.
  plan TEXT NOT NULL,
  -- Whether Lo knows it never went, which it writes as it quits: until then, it may have.
  unsent INTEGER NOT NULL DEFAULT 0 CHECK (unsent IN (0, 1)),
  -- What GitHub calls it, once it took it, to ask how it went.
  uuid TEXT,
  -- Why it didn't go, as JSON, where that came with no window open: nobody was told.
  refusal TEXT,
  -- How the layers that go with it stand, as JSON: which merged, and which moved.
  together TEXT,
  PRIMARY KEY (owner, repo, number)
) STRICT;

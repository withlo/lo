-- The merge confirmed on a pull request, a queue entry or a change to auto-merge among them, from the
-- press until Lo knows how it ended. A Lo started again looks at GitHub for one that was sent, and
-- says how it ended, or that it never went: it sends none again. A pull request has one at a time,
-- whichever account sent it. Names match ignoring case, as on GitHub. Removing an account removes
-- its rows.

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
  -- Whether the write itself went, or was about to: from then on it may be on GitHub.
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
  -- What GitHub calls it, once it took it, to ask how it went.
  uuid TEXT,
  -- Why it didn't go, as JSON, where that came once the window had gone: nobody was told.
  refusal TEXT,
  PRIMARY KEY (owner, repo, number)
) STRICT;

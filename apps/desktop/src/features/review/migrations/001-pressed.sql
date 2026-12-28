-- The review pressed on a pull request, by the account it's from, from the press until Lo knows how
-- it went. A Lo started again looks for one whose answer was lost as what it was, and says one that
-- never went: which it was, and why. Its summary is kept with the comments feature's drafts, marked
-- once it's sent. Names match ignoring case, as on GitHub. Removing an account removes its rows.

CREATE TABLE review_pressed (
  login TEXT NOT NULL COLLATE NOCASE,
  owner TEXT NOT NULL COLLATE NOCASE,
  repo TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL CHECK (number > 0),
  event TEXT NOT NULL CHECK (event IN ('COMMENT', 'APPROVE', 'REQUEST_CHANGES')),
  -- The revision it's of: the head on screen as it was pressed.
  head TEXT NOT NULL,
  -- The pending review it submits, by its node ID, once Lo knows there's one.
  pending TEXT,
  -- Why it didn't go, as JSON, where that came once the window had gone: nobody was told.
  refusal TEXT,
  PRIMARY KEY (login, owner, repo, number)
) STRICT;

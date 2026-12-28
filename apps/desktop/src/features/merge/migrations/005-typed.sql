-- A squash commit's title and message as the reader typed them in the merge panel, for each account and
-- pull request, until it merges: a tab closed, a merge refused or a restart loses neither. Names match
-- ignoring case, as on GitHub. Removing an account removes its rows. It isn't a saved answer from GitHub,
-- so clearing the cache keeps it.

CREATE TABLE merge_typed (
  login TEXT NOT NULL COLLATE NOCASE,
  owner TEXT NOT NULL COLLATE NOCASE,
  repo TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL CHECK (number > 0),
  -- Either is empty where GitHub's own goes.
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  PRIMARY KEY (login, owner, repo, number)
) STRICT;

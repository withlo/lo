-- Each resolve, unresolve or delete pressed whose end no window has heard: from the press until its
-- answer reaches one. A Lo started again looks for one that may have gone, says one that didn't go,
-- once, and sends none of them again. Names match ignoring case, as on GitHub. Removing an account
-- removes its rows.

CREATE TABLE comments_pressed (
  login TEXT NOT NULL COLLATE NOCASE,
  owner TEXT NOT NULL COLLATE NOCASE,
  repo TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL CHECK (number > 0),
  -- The thread's node ID, or the comment's on the pull request itself.
  node TEXT NOT NULL,
  -- What was asked, how it stands, and why it was refused, if it was, as JSON.
  act TEXT NOT NULL,
  -- When it was sent, in milliseconds since the Unix epoch: nothing until then.
  sent_at INTEGER,
  PRIMARY KEY (login, owner, repo, number, node)
) STRICT;

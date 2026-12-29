-- The last approval, or request for changes, GitHub took of an account's on a pull request: a Lo started
-- again counts it too, whatever a read from before it says, so it never offers it twice. It goes once
-- GitHub says it was dismissed, with a review Lo can't name the verdict of, and as Lo starts a day
-- later, when any read has it. Names match ignoring case, as on GitHub. Removing an account removes its
-- rows.

CREATE TABLE review_taken (
  login TEXT NOT NULL COLLATE NOCASE,
  owner TEXT NOT NULL COLLATE NOCASE,
  repo TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL CHECK (number > 0),
  -- GraphQL's `PullRequestReviewState` of it.
  state TEXT NOT NULL CHECK (state IN ('APPROVED', 'CHANGES_REQUESTED')),
  -- The revision it's of.
  head TEXT NOT NULL,
  -- When it was sent, and when GitHub had taken it, in milliseconds since the Unix epoch.
  sent_at INTEGER NOT NULL,
  taken_at INTEGER NOT NULL,
  -- What the account's reviews of that revision said before it, as JSON.
  was TEXT NOT NULL,
  PRIMARY KEY (login, owner, repo, number)
) STRICT;

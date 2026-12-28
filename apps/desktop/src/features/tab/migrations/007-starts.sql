-- Where a pull request's diff started as an account last had it on screen, so one opened again
-- starts there until GitHub and its stack say otherwise: the head, the base branch and its commit
-- GitHub had that head on, and the commit a stack's layer was compared with, or nothing for its base
-- branch, with the head branch of the layer below, whose changes that leaves out. Only the newest
-- are kept, by `kept_at`. Removing an account removes its rows. Pull requests are named
-- `owner/repo#number`, as the tab was opened on them, and logins as written, both matching ignoring
-- case, as on GitHub.
CREATE TABLE tab_starts (
  login TEXT NOT NULL COLLATE NOCASE,
  pull TEXT NOT NULL COLLATE NOCASE,
  head TEXT NOT NULL,
  branch TEXT NOT NULL,
  base TEXT NOT NULL,
  start TEXT,
  below TEXT,
  -- Milliseconds since the Unix epoch.
  kept_at INTEGER NOT NULL,
  PRIMARY KEY (login, pull)
) STRICT;

CREATE INDEX tab_starts_kept ON tab_starts (kept_at);

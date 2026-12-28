-- Each change to a merge queue pressed whose end no window has heard: from the press until its answer
-- reaches one. A Lo started again says it, once, and sends none of them again. Removing an account
-- removes its rows.

CREATE TABLE queue_pressed (
  -- What names it, as its plan does.
  key TEXT NOT NULL PRIMARY KEY,
  -- The account it was sent as.
  login TEXT NOT NULL COLLATE NOCASE,
  -- What was asked, and what to say of it if nothing more is heard, as JSON.
  unsaid TEXT NOT NULL
) STRICT;

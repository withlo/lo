-- Where the reader is in each open pull request's tab, so it comes back there after Lo restarts: for
-- each view of a layer of its stack the tab has had, by the layer's number, each part of its place,
-- as JSON, which the feature whose part it is reads through its schema, so what won't read is no
-- place. Written as the reader stops somewhere, and gone once the tab is closed for good: until Lo
-- quits, it can be opened again, where they were.
CREATE TABLE tab_places (
  tab TEXT NOT NULL,
  layer INTEGER NOT NULL CHECK (layer > 0),
  part TEXT NOT NULL,
  place TEXT NOT NULL,
  PRIMARY KEY (tab, layer, part)
) STRICT;

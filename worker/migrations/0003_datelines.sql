-- A letter no longer needs a name: without one it is called by its dateline, the writer, the place
-- (sealed with the text) and the day it was written. These two columns fix that day and the
-- ordinal at send, so the dateline, and every quote and link made from it, never changes.
--
-- written_on: the day by the writer's own calendar (YYYY-MM-DD), taken from the page within a day
--   of the Worker's UTC date; NULL for drafts and for letters sent before this migration (those all
--   carry a name, so nothing calls them by date).
-- same_day: 1 for the first unnamed letter one writer sends from one place on one day, 2 for the
--   second, and so on; it is whatever made the dateline's name_key unique in the pair.
ALTER TABLE letters ADD COLUMN written_on TEXT;
ALTER TABLE letters ADD COLUMN same_day INTEGER;

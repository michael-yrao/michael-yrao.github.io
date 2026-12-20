-- A letter's name is optional now: one sent without a name is given a dated name, the writer's
-- date and which letter of that date it is in the pair (2026.01.02-2). That name is sealed with the
-- text like any other, and name_key keeps it unique.
--
-- written_on is the day the letter was written by the writer's own calendar (YYYY-MM-DD): the Worker's
-- clock in the time zone the page sends at sealing, fixed at send. It heads the letter, and the
-- count of a pair's letters of one date gives the next dated name its number. NULL for drafts and for
-- letters sent before this migration (those all carry names, and are headed by their sending time).
ALTER TABLE letters ADD COLUMN written_on TEXT;

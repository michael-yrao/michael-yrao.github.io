-- Letter names, chosen inks and per-pair envelopes.
--
-- A sent letter is referred to by its name (quotes cite `> [name]`, links end in its slug), so a pair
-- can't send two letters with the same name. Names are sealed with the body, so uniqueness is held by
-- `name_key`: an HMAC of the pair id and the name's slug under a key derived from LETTERS_KEY
-- (src/letters/seal.ts). It reveals only that two letters of one pair share a name, never the name.
-- Drafts have no name_key (NULLs never clash in a UNIQUE index); it is set at send, like `number`.
--
-- Ink and envelope values are checked by the Worker against the contract's lists, not by a CHECK
-- here, so adding an ink is a contract change and not a table rebuild.

ALTER TABLE accounts ADD COLUMN ink TEXT;

-- The author's ink when the letter was sent: changing pens later doesn't recolour what was written.
ALTER TABLE letters ADD COLUMN ink TEXT;
ALTER TABLE letters ADD COLUMN name_key TEXT;
CREATE UNIQUE INDEX letters_name ON letters(correspondence_id, name_key);

-- One row per person per pair: the envelope that person keeps the other's letters in.
CREATE TABLE envelopes (
  correspondence_id TEXT NOT NULL REFERENCES correspondences(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  style TEXT NOT NULL,
  PRIMARY KEY (correspondence_id, account_id)
);

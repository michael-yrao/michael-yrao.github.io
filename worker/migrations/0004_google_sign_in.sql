-- Google as a way to open an account's letters, beside its passkeys (and, for the owner, GitHub).
--
-- google_sub is Google's permanent id for the person (the ID token's `sub`), never their email:
-- an address can change hands, the id can't. It is set when someone makes their account with
-- Google from an invite, or adds Google while signed in, so one Google account opens one letters
-- account. NULL for an account that doesn't use Google.
ALTER TABLE accounts ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX accounts_google_sub ON accounts(google_sub);

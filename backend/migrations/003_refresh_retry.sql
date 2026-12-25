-- The refresh token before the current one: valid until the current one is used, in case the answer was lost on the way.
ALTER TABLE auth_sessions ADD COLUMN previous_hash text;

-- DROMEX-owned migration 0023: what the website for the daily work needs
-- besides the business records (DEC-730). Two new tables; earlier migrations
-- and existing rows are unchanged. No secret of a person is stored.

-- ---------------------------------------------------------------------------
-- 1. The website works on a copy of the records in the server's memory. This
--    number goes up with every change that is saved, in the same transaction,
--    so an old copy is noticed before anything is saved from it.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_app_state (
  only_one BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_one),
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1)
);

INSERT INTO dromex_app_state DEFAULT VALUES;

CREATE FUNCTION dromex_app_state_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'dromex_app_state: the revision goes up by one'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER dromex_app_state_guard BEFORE UPDATE ON dromex_app_state
  FOR EACH ROW EXECUTE FUNCTION dromex_app_state_guard();
CREATE TRIGGER dromex_app_state_no_delete BEFORE DELETE ON dromex_app_state
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER dromex_app_state_no_truncate BEFORE TRUNCATE ON dromex_app_state
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();

-- ---------------------------------------------------------------------------
-- 2. What the phone keeps as app settings: the chosen project, unfinished
--    forms, the picture under the logo.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_app_setting (
  id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Whose setting it is. NULL: the whole company's.
  -- RESTRICT, as for every DROMEX reference to a Better Auth identity.
  user_id  TEXT REFERENCES "user" ("id") ON DELETE RESTRICT,
  -- The app's own name for it.
  name     TEXT NOT NULL CHECK (name ~ '^dromex\.[A-Za-z0-9._-]{1,120}$'),
  value    TEXT NOT NULL CHECK (octet_length(value) <= 2000000),
  saved_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_app_setting_once UNIQUE NULLS NOT DISTINCT (user_id, name)
);

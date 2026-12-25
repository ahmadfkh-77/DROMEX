-- DROMEX-owned migration 0019: what the server keeps about the business
-- records, next to the records themselves (DEC-718, DEC-719). The records are
-- in the tables of migration 0020.
--
-- Earlier migrations are unchanged and no existing row is rewritten. No
-- secret is stored.

-- ---------------------------------------------------------------------------
-- 1. Protection rules used below and in migration 0020.
-- ---------------------------------------------------------------------------

CREATE FUNCTION dromex_never_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are never changed or deleted', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END
$$;

-- For tables whose rows may change but never go away.
CREATE FUNCTION dromex_never_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Logos. The picture is a file named by its fingerprint; photos are never
--    here (DEC-719).
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_media (
  -- SHA-256 of the file. The same logo is therefore kept once.
  fingerprint TEXT PRIMARY KEY CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  -- The ending of the file on the phone, which a backup must have again.
  extension   TEXT NOT NULL CHECK (extension ~ '^[a-z0-9]{1,8}$'),
  byte_count  BIGINT NOT NULL CHECK (byte_count > 0),
  received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER dromex_media_no_row_change BEFORE UPDATE OR DELETE ON dromex_media
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_media_no_truncate BEFORE TRUNCATE ON dromex_media
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

-- ---------------------------------------------------------------------------
-- 3. Backups that were brought in. A line exists only when every record was
--    saved and compared: both happen in one transaction.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_import (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- SHA-256 of the encrypted file, so the same file is recognised.
  backup_fingerprint     TEXT NOT NULL UNIQUE CHECK (backup_fingerprint ~ '^[0-9a-f]{64}$'),
  backup_made_at         TIMESTAMPTZ NOT NULL,
  -- The version the phone's database had in the file, before it was brought up to date.
  phone_database_version INTEGER NOT NULL CHECK (phone_database_version >= 1),
  -- How many rows of each table.
  counts_json            TEXT NOT NULL CHECK (counts_json IS JSON OBJECT),
  values_compared        BIGINT NOT NULL CHECK (values_compared > 0),
  photos_left_out        INTEGER NOT NULL CHECK (photos_left_out >= 0),
  brought_in_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER dromex_import_no_row_change BEFORE UPDATE OR DELETE ON dromex_import
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_import_no_truncate BEFORE TRUNCATE ON dromex_import
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

-- ---------------------------------------------------------------------------
-- 4. One line per record: which version the server has, and who made it.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_record (
  -- The business table, and the record's ID in it.
  table_name           TEXT NOT NULL CHECK (table_name ~ '^[a-z][a-z_]*$'),
  record_id            TEXT NOT NULL CHECK (record_id <> ''),
  -- Raised by one on every change, so a change made from an old copy is noticed (DEC-571).
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  received_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Where it came from: a backup, or a person on a device.
  import_id            BIGINT REFERENCES dromex_import (id) ON DELETE RESTRICT,
  -- RESTRICT, as for every DROMEX reference to a Better Auth identity.
  changed_by_user_id   TEXT REFERENCES "user" ("id") ON DELETE RESTRICT,
  changed_on_device_id BIGINT REFERENCES dromex_device (id) ON DELETE RESTRICT,
  removed              BOOLEAN NOT NULL DEFAULT FALSE,

  PRIMARY KEY (table_name, record_id),
  CONSTRAINT dromex_record_origin CHECK (import_id IS NOT NULL OR changed_by_user_id IS NOT NULL),
  CONSTRAINT dromex_record_changed_by CHECK (version = 1 OR changed_by_user_id IS NOT NULL),
  CONSTRAINT dromex_record_device CHECK (changed_on_device_id IS NULL OR changed_by_user_id IS NOT NULL)
);

CREATE INDEX dromex_record_import ON dromex_record (import_id);
CREATE INDEX dromex_record_changed_by_user ON dromex_record (changed_by_user_id);
CREATE INDEX dromex_record_changed_on_device ON dromex_record (changed_on_device_id);

CREATE FUNCTION dromex_record_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.table_name <> OLD.table_name OR NEW.record_id <> OLD.record_id
     OR NEW.import_id IS DISTINCT FROM OLD.import_id OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'dromex_record: a change is the next version of the same record'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER dromex_record_guard BEFORE UPDATE ON dromex_record
  FOR EACH ROW EXECUTE FUNCTION dromex_record_guard();
CREATE TRIGGER dromex_record_no_delete BEFORE DELETE ON dromex_record
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER dromex_record_no_truncate BEFORE TRUNCATE ON dromex_record
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();

-- ---------------------------------------------------------------------------
-- 5. Every change after the start, with what it was before and after. The
--    history inside the records stays as it is (DEC-411).
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_change (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name         TEXT NOT NULL,
  record_id          TEXT NOT NULL,
  -- The version this change made.
  version            INTEGER NOT NULL CHECK (version >= 1),
  kind               TEXT NOT NULL CHECK (kind IN ('added', 'changed', 'removed')),
  -- The record with its parts. Text, because jsonb would write it differently.
  before_json        TEXT CHECK (before_json IS JSON OBJECT),
  after_json         TEXT CHECK (after_json IS JSON OBJECT),
  reason             TEXT CHECK (char_length(reason) BETWEEN 1 AND 1000),
  changed_by_user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  device_id          BIGINT REFERENCES dromex_device (id) ON DELETE RESTRICT,
  -- When the device says it happened, which can be days before the server heard of it.
  made_at            TIMESTAMPTZ NOT NULL,
  received_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_change_record FOREIGN KEY (table_name, record_id)
    REFERENCES dromex_record (table_name, record_id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT dromex_change_once UNIQUE (table_name, record_id, version),
  CONSTRAINT dromex_change_before CHECK ((kind = 'added') = (before_json IS NULL)),
  CONSTRAINT dromex_change_after CHECK ((kind = 'removed') = (after_json IS NULL))
);

CREATE INDEX dromex_change_changed_by_user ON dromex_change (changed_by_user_id);
CREATE INDEX dromex_change_device ON dromex_change (device_id);

CREATE TRIGGER dromex_change_no_row_change BEFORE UPDATE OR DELETE ON dromex_change
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_change_no_truncate BEFORE TRUNCATE ON dromex_change
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

-- ---------------------------------------------------------------------------
-- 6. "2 photos, kept on another device" (DEC-719): how many photos a record
--    has, and where. Never the photo, its name or its path.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_photo_note (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name  TEXT NOT NULL CHECK (table_name IN ('daily_project_reports', 'projects', 'quarry_purchases')),
  record_id   TEXT NOT NULL,
  -- The device that has them: a signed-in one, or the one a backup was made on.
  device_id   BIGINT REFERENCES dromex_device (id) ON DELETE RESTRICT,
  import_id   BIGINT REFERENCES dromex_import (id) ON DELETE RESTRICT,
  photo_count INTEGER NOT NULL CHECK (photo_count >= 0),
  noted_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_photo_note_record FOREIGN KEY (table_name, record_id)
    REFERENCES dromex_record (table_name, record_id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT dromex_photo_note_one_place CHECK (num_nonnulls(device_id, import_id) = 1),
  CONSTRAINT dromex_photo_note_once UNIQUE NULLS NOT DISTINCT (table_name, record_id, device_id, import_id)
);

CREATE INDEX dromex_photo_note_device ON dromex_photo_note (device_id);
CREATE INDEX dromex_photo_note_import ON dromex_photo_note (import_id);

-- ---------------------------------------------------------------------------
-- 7. Numbers. A PostgreSQL sequence leaves holes when a save fails, so the
--    next number is a locked row, taken in the same transaction as the record.
-- ---------------------------------------------------------------------------

CREATE TABLE dromex_number_series (
  kind        TEXT NOT NULL CHECK (kind ~ '^[a-z][a-z_]*$'),
  -- ASP, INV, DSL and so on; for stock the prefix of the item.
  prefix      TEXT NOT NULL CHECK (prefix <> ''),
  -- 0 for a series that never starts again.
  year        INTEGER NOT NULL CHECK (year = 0 OR year BETWEEN 2000 AND 9999),
  next_number BIGINT NOT NULL CHECK (next_number >= 1),
  PRIMARY KEY (kind, prefix, year)
);

CREATE FUNCTION dromex_number_series_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind OR NEW.prefix <> OLD.prefix OR NEW.year <> OLD.year OR NEW.next_number <= OLD.next_number THEN
    RAISE EXCEPTION 'dromex_number_series: the next number only goes up'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER dromex_number_series_guard BEFORE UPDATE ON dromex_number_series
  FOR EACH ROW EXECUTE FUNCTION dromex_number_series_guard();
CREATE TRIGGER dromex_number_series_no_delete BEFORE DELETE ON dromex_number_series
  FOR EACH ROW EXECUTE FUNCTION dromex_never_deleted();
CREATE TRIGGER dromex_number_series_no_truncate BEFORE TRUNCATE ON dromex_number_series
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_deleted();

-- Every number ever given, and the record it was given to.
CREATE TABLE dromex_number_issue (
  kind        TEXT NOT NULL,
  prefix      TEXT NOT NULL,
  year        INTEGER NOT NULL,
  number      BIGINT NOT NULL CHECK (number >= 1),
  -- As it is printed, for example INV-2026-0007.
  full_number TEXT NOT NULL CHECK (full_number <> ''),
  record_id   TEXT NOT NULL CHECK (record_id <> ''),
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (kind, prefix, year, number),
  CONSTRAINT dromex_number_issue_series FOREIGN KEY (kind, prefix, year) REFERENCES dromex_number_series (kind, prefix, year),
  CONSTRAINT dromex_number_issue_printed_once UNIQUE (kind, full_number),
  CONSTRAINT dromex_number_issue_one_per_record UNIQUE (kind, record_id)
);

CREATE TRIGGER dromex_number_issue_no_row_change BEFORE UPDATE OR DELETE ON dromex_number_issue
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_number_issue_no_truncate BEFORE TRUNCATE ON dromex_number_issue
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

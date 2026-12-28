-- DROMEX-owned migration 0024: sharing between the phone, the laptop and the
-- website (DEC-734, step 1 of the plan of 2026-12-28). Three new tables;
-- earlier migrations and existing rows are unchanged. No secret is stored.

-- ---------------------------------------------------------------------------
-- 1. A phone or laptop that shares its records, and the code it puts into the
--    numbers it makes itself. The server gives the code, so two devices that
--    began with the same backup never make the same number.
-- ---------------------------------------------------------------------------
CREATE TABLE dromex_shared_device (
  device_id BIGINT PRIMARY KEY REFERENCES dromex_device (id) ON DELETE RESTRICT,
  -- WEB1 is the website.
  code      TEXT NOT NULL CONSTRAINT dromex_shared_device_code UNIQUE CHECK (code ~ '^[A-Z0-9]{4}$' AND code <> 'WEB1'),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER dromex_shared_device_no_row_change BEFORE UPDATE OR DELETE ON dromex_shared_device
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_shared_device_no_truncate BEFORE TRUNCATE ON dromex_shared_device
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

-- ---------------------------------------------------------------------------
-- 2. Every save, from a device or from the website, as the other devices get
--    it: which rows are different now, and which version each record has. The
--    number is the revision of dromex_app_state that the save made, so a
--    device can see that none is missing. What a record was before is in
--    dromex_change.
-- ---------------------------------------------------------------------------
CREATE TABLE dromex_save (
  revision           BIGINT PRIMARY KEY CHECK (revision >= 2),
  rows_json          TEXT NOT NULL CHECK (rows_json IS JSON ARRAY),
  records_json       TEXT NOT NULL CHECK (records_json IS JSON ARRAY),
  -- RESTRICT, as for every DROMEX reference to a Better Auth identity.
  changed_by_user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  -- NULL: on the website.
  device_id          BIGINT REFERENCES dromex_shared_device (device_id) ON DELETE RESTRICT,
  -- When the device says it happened, which can be days before the server heard of it.
  made_at            TIMESTAMPTZ NOT NULL,
  saved_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX dromex_save_changed_by_user ON dromex_save (changed_by_user_id);
CREATE INDEX dromex_save_device ON dromex_save (device_id);
CREATE TRIGGER dromex_save_no_row_change BEFORE UPDATE OR DELETE ON dromex_save
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_save_no_truncate BEFORE TRUNCATE ON dromex_save
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

-- ---------------------------------------------------------------------------
-- 3. What the devices sent, and what they were told. A packet that comes twice
--    gets the first answer again. One that was refused is kept with everything
--    in it, and so is what the person then chose (DEC-412).
-- ---------------------------------------------------------------------------
CREATE TABLE dromex_packet (
  id           TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  device_id    BIGINT NOT NULL REFERENCES dromex_shared_device (device_id) ON DELETE RESTRICT,
  user_id      TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  -- SHA-256 of the packet, so another one under the same ID is noticed.
  fingerprint  TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  result       TEXT NOT NULL CHECK (result IN ('saved', 'refused')),
  answer_json  TEXT NOT NULL CHECK (answer_json IS JSON OBJECT),
  -- The save it became. NULL also when there was nothing new in it.
  revision     BIGINT CONSTRAINT dromex_packet_one_save UNIQUE REFERENCES dromex_save (revision) ON DELETE RESTRICT,
  -- What was in a refused one. What was in a saved one is in the records.
  content_json TEXT CHECK (content_json IS JSON OBJECT),
  -- The refused packet this one is the answer to, and what the person chose.
  answers      TEXT REFERENCES dromex_packet (id) ON DELETE RESTRICT,
  choice       TEXT CHECK (choice IN ('mine', 'theirs', 'same', 'corrected')),
  made_at      TIMESTAMPTZ NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dromex_packet_content CHECK ((result = 'refused') = (content_json IS NOT NULL)),
  CONSTRAINT dromex_packet_refused CHECK (result = 'saved' OR revision IS NULL),
  CONSTRAINT dromex_packet_choice CHECK ((answers IS NULL) = (choice IS NULL)),
  CONSTRAINT dromex_packet_not_itself CHECK (answers <> id)
);
CREATE INDEX dromex_packet_device ON dromex_packet (device_id);
CREATE INDEX dromex_packet_user ON dromex_packet (user_id);
CREATE INDEX dromex_packet_answers ON dromex_packet (answers);
CREATE TRIGGER dromex_packet_no_row_change BEFORE UPDATE OR DELETE ON dromex_packet
  FOR EACH ROW EXECUTE FUNCTION dromex_never_changes();
CREATE TRIGGER dromex_packet_no_truncate BEFORE TRUNCATE ON dromex_packet
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_never_changes();

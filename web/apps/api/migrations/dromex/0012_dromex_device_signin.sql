-- DROMEX-owned migration 0012: server sign-in (section 26.2 and 26.4 of the
-- authentication document; DEC-580, DEC-582, DEC-593, DEC-600, DEC-601).
--
-- Written to be idempotent, like 0011: every object is created with IF NOT
-- EXISTS or CREATE OR REPLACE, and every replaced constraint or trigger is
-- dropped first. Better Auth's generated migrations and earlier DROMEX
-- migrations are unchanged, and no existing row is rewritten.
--
-- No secret is stored. There is no column for a password, a typed sign-in
-- name, a TOTP secret or code, a recovery code, a session token, a cookie, or
-- a device credential, and there must never be one. Keys and credentials are
-- held only as 32-byte hashes.

-- ---------------------------------------------------------------------------
-- 1. The per-account password attempt limit.
-- ---------------------------------------------------------------------------

-- One row per typed sign-in name that recently failed. The key is an
-- HMAC-SHA-256 of the normalised name under a server key, never the name, so
-- a name with an account and one without are stored alike and the table holds
-- no address. Rows are temporary: a success deletes its row, an expired row
-- behaves exactly like a missing one, and long-expired rows are pruned.
CREATE TABLE IF NOT EXISTS dromex_password_attempt (
  account_key       BYTEA PRIMARY KEY CHECK (octet_length(account_key) = 32),
  failed_count      INTEGER NOT NULL CHECK (failed_count BETWEEN 1 AND 10),
  window_started_ms BIGINT NOT NULL CHECK (window_started_ms >= 0)
);

CREATE INDEX IF NOT EXISTS dromex_password_attempt_window
  ON dromex_password_attempt (window_started_ms);

-- ---------------------------------------------------------------------------
-- 2. The audit vocabulary grows by the sign-in and device events (section
--    26.2 and 26.4). The
--    previous list is carried over unchanged; only this one constraint is
--    replaced. A failed password is recorded with the account it named, if
--    any, never with the typed name.
-- ---------------------------------------------------------------------------

ALTER TABLE dromex_audit_event DROP CONSTRAINT IF EXISTS dromex_audit_event_event_type_check;

ALTER TABLE dromex_audit_event ADD CONSTRAINT dromex_audit_event_event_type_check CHECK (event_type IN (
  'recovery_code_accepted',
  'recovery_code_rejected',
  'recovery_session_created',
  'other_sessions_revoked',
  'replacement_started',
  'old_factor_disabled',
  'new_totp_rejected',
  'new_totp_verified',
  'replacement_completed',
  'replacement_failed',
  'recovery_expired',
  'recovery_abandoned',
  'recovery_sessions_revoked',
  'terminal_recovery_required',
  'terminal_recovery_requested',
  'terminal_identity_verified',
  'terminal_password_rejected',
  'terminal_recovery_concurrent_refused',
  'terminal_stale_recovery_cleared',
  'terminal_recovery_refused',
  'recovery_code_retrieved',
  'owner_emergency_mfa_reset',
  'terminal_replacement_started',
  'terminal_old_factor_removed',
  'terminal_new_totp_rejected',
  'terminal_new_totp_verified',
  'terminal_recovery_codes_issued',
  'terminal_sessions_revoked',
  'terminal_recovery_completed',
  'terminal_recovery_failed',
  'terminal_recovery_abandoned',
  'admin_invitation_created',
  'admin_invitation_resent',
  'admin_invitation_superseded',
  'admin_invitation_cancelled',
  'admin_invitation_expired',
  'admin_invitation_delivery_accepted',
  'admin_invitation_delivery_failed',
  'admin_invitation_refused',
  'admin_invitation_acceptance_refused',
  'admin_invitation_identity_created',
  'admin_invitation_identity_resumed',
  'admin_invitation_password_rejected',
  'admin_invitation_totp_enrolment_started',
  'admin_invitation_totp_rejected',
  'admin_invitation_totp_verified',
  'admin_invitation_recovery_codes_issued',
  'admin_invitation_sessions_revoked',
  'admin_invitation_accepted',
  'password_reset_requested',
  'password_reset_request_suppressed',
  'password_reset_superseded',
  'password_reset_expired',
  'password_reset_delivery_accepted',
  'password_reset_delivery_failed',
  'password_reset_rejected',
  'password_reset_claimed',
  'password_reset_failed',
  'password_reset_sessions_revoked',
  'password_reset_session_revocation_incomplete',
  'password_reset_completed',
  'password_changed_notification_accepted',
  'password_changed_notification_failed',
  'admin_account_disabled',
  'admin_account_enabled',
  'admin_account_sessions_revoked',
  'admin_account_session_revoked',
  'admin_account_session_cleanup_incomplete',
  'admin_account_action_refused',
  'owner_route_refused',
  'sign_in_succeeded',
  'sign_in_failed',
  'sign_in_blocked',
  'signed_out',
  'device_registered',
  'device_registration_refused',
  'device_revoked',
  'device_revocation_refused',
  'device_credential_reused'
));

-- ---------------------------------------------------------------------------
-- 3. The Owner's registered devices (section 26.2, DEC-580, DEC-601): the
--    phone and the Windows program. A device holds one credential, replaced
--    on every use; only SHA-256 hashes of the current and the previous one
--    are stored. Devices are never deleted, so the audit trail always has
--    the device it names.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_device (
  id                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- RESTRICT, as for every DROMEX reference to a Better Auth identity.
  user_id                  TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,

  platform                 TEXT NOT NULL CHECK (platform IN ('android', 'windows')),

  -- One line of 1 to 60 characters, already trimmed, with no control
  -- character and no bidirectional embedding, override, or isolate.
  -- Mirrors readRegistration in devices/device-http.ts.
  name                     TEXT NOT NULL CHECK (
                             char_length(name) BETWEEN 1 AND 60
                             AND name !~ '^\s|\s$'
                             AND name !~ U&'[\0001-\001F\007F-\009F\202A-\202E\2066-\2069]'
                           ),

  credential_generation    BIGINT NOT NULL CHECK (credential_generation >= 1),
  current_credential_hash  BYTEA NOT NULL UNIQUE CHECK (octet_length(current_credential_hash) = 32),
  previous_credential_hash BYTEA UNIQUE CHECK (previous_credential_hash IS NULL OR octet_length(previous_credential_hash) = 32),

  created_at               TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at             TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at               TIMESTAMPTZ,
  revoked_reason           TEXT CHECK (revoked_reason IN ('owner_revoked', 'credential_reuse', 'expired', 'registration_incomplete')),

  CONSTRAINT dromex_device_revocation_complete CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT dromex_device_first_generation CHECK (credential_generation > 1 OR previous_credential_hash IS NULL)
);

CREATE INDEX IF NOT EXISTS dromex_device_user_created
  ON dromex_device (user_id, created_at DESC, id DESC);

-- A device only moves forward: who owns it, what it is, and when it was
-- registered never change; the credential advances one generation at a time;
-- a revoked device never changes again; nothing is deleted. This stops
-- ordinary application defects, not the table owner or an administrator.
CREATE OR REPLACE FUNCTION dromex_device_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'dromex_device rows are never deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked dromex_device never changes'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.platform <> OLD.platform
     OR NEW.name <> OLD.name OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a dromex_device keeps its owner, platform, name, and registration time'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.credential_generation NOT IN (OLD.credential_generation, OLD.credential_generation + 1)
     OR (NEW.credential_generation = OLD.credential_generation
         AND (NEW.current_credential_hash <> OLD.current_credential_hash
              OR NEW.previous_credential_hash IS DISTINCT FROM OLD.previous_credential_hash))
     OR (NEW.credential_generation = OLD.credential_generation + 1
         AND NEW.previous_credential_hash IS DISTINCT FROM OLD.current_credential_hash) THEN
    RAISE EXCEPTION 'a dromex_device credential advances one generation at a time'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.last_used_at < OLD.last_used_at THEN
    RAISE EXCEPTION 'dromex_device last_used_at only moves forward'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS dromex_device_guard ON dromex_device;
CREATE TRIGGER dromex_device_guard
  BEFORE UPDATE OR DELETE ON dromex_device
  FOR EACH ROW EXECUTE FUNCTION dromex_device_guard();

DROP TRIGGER IF EXISTS dromex_device_no_truncate ON dromex_device;
CREATE TRIGGER dromex_device_no_truncate
  BEFORE TRUNCATE ON dromex_device
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_device_guard();

REVOKE DELETE, TRUNCATE ON dromex_device FROM PUBLIC;

-- Audit events gain the device they concern: its number, never a credential.
ALTER TABLE dromex_audit_event
  ADD COLUMN IF NOT EXISTS device_id BIGINT CHECK (device_id IS NULL OR device_id > 0);
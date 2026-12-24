-- DROMEX-owned migration 0015: people whose accounts the Owner creates on the
-- dashboard (DEC-578 (4), DEC-703, DEC-716).
--
-- Idempotent, like 0011 to 0014: objects use IF NOT EXISTS or CREATE OR
-- REPLACE, and every replaced constraint or trigger is dropped first. Earlier
-- migrations are unchanged and no existing row is rewritten.
--
-- No secret is stored. There is no column for a password, a hash, a code, or a
-- token, and there must never be one.

-- ---------------------------------------------------------------------------
-- 1. One row per sign-in name the Owner ever used.
-- ---------------------------------------------------------------------------

-- Better Auth saves an identity in its own transaction, so the name is
-- reserved here first and the row is completed last. A reservation without
-- user_id is a creation that was interrupted; trying the same name finishes
-- it. A name is never changed, freed, or used for a second person.
CREATE TABLE IF NOT EXISTS dromex_person (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- What the person types. Mirrors src/accounts/person-input.ts. The Better
  -- Auth address is this name with a fixed ending that never receives mail.
  sign_in_name       TEXT NOT NULL UNIQUE CHECK (
                       char_length(sign_in_name) BETWEEN 3 AND 32
                       AND sign_in_name ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'
                     ),

  -- RESTRICT, as for every DROMEX reference to a Better Auth identity.
  user_id            TEXT UNIQUE REFERENCES "user" ("id") ON DELETE RESTRICT,
  created_by_user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  reserved_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at       TIMESTAMPTZ,

  CONSTRAINT dromex_person_completion CHECK ((user_id IS NULL) = (completed_at IS NULL)),
  CONSTRAINT dromex_person_not_self CHECK (user_id IS NULL OR user_id <> created_by_user_id)
);

-- The only change a row ever sees is its completion, once.
CREATE OR REPLACE FUNCTION dromex_person_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'dromex_person rows are never deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.completed_at IS NOT NULL
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.sign_in_name IS DISTINCT FROM OLD.sign_in_name
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at THEN
    RAISE EXCEPTION 'dromex_person: only an unfinished row can change, and only by being completed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS dromex_person_guard ON dromex_person;
CREATE TRIGGER dromex_person_guard
  BEFORE UPDATE OR DELETE ON dromex_person
  FOR EACH ROW EXECUTE FUNCTION dromex_person_guard();

DROP TRIGGER IF EXISTS dromex_person_no_truncate ON dromex_person;
CREATE TRIGGER dromex_person_no_truncate
  BEFORE TRUNCATE ON dromex_person
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_person_guard();

REVOKE DELETE, TRUNCATE ON dromex_person FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 2. When the Owner set a person's password, and never what it was.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_person_password_change (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES dromex_person (user_id) ON DELETE RESTRICT,
  kind               TEXT NOT NULL CHECK (kind IN ('created', 'reset', 'reactivated')),
  changed_by_user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  changed_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_person_password_change_not_self CHECK (user_id <> changed_by_user_id)
);

CREATE INDEX IF NOT EXISTS dromex_person_password_change_user
  ON dromex_person_password_change (user_id, changed_at DESC, id DESC);

CREATE OR REPLACE FUNCTION dromex_person_password_change_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dromex_person_password_change rows are never changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END
$$;

DROP TRIGGER IF EXISTS dromex_person_password_change_no_row_change ON dromex_person_password_change;
CREATE TRIGGER dromex_person_password_change_no_row_change
  BEFORE UPDATE OR DELETE ON dromex_person_password_change
  FOR EACH ROW EXECUTE FUNCTION dromex_person_password_change_refuse_change();

DROP TRIGGER IF EXISTS dromex_person_password_change_no_truncate ON dromex_person_password_change;
CREATE TRIGGER dromex_person_password_change_no_truncate
  BEFORE TRUNCATE ON dromex_person_password_change
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_person_password_change_refuse_change();

REVOKE UPDATE, DELETE, TRUNCATE ON dromex_person_password_change FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. The principal lifecycle, for these people only.
-- ---------------------------------------------------------------------------

-- The rules of 0009 stay as they are for everybody else. A person the Owner
-- created may also be deactivated before their first sign-in, and then returns
-- to pending, never to active without MFA. They can never become the Owner.
CREATE OR REPLACE FUNCTION dromex_principal_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  is_person BOOLEAN := EXISTS (SELECT 1 FROM dromex_person WHERE user_id = OLD.user_id);
BEGIN
  IF is_person AND NEW.is_owner THEN
    RAISE EXCEPTION 'principal lifecycle: a person the Owner created never becomes the Owner'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'pending'
       AND NOT (is_person AND OLD.status = 'disabled' AND OLD.mfa_completed_at IS NULL) THEN
      RAISE EXCEPTION 'principal lifecycle: a principal never returns to pending'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF OLD.status = 'pending'
       AND NOT (NEW.status = 'active' AND NEW.mfa_completed_at IS NOT NULL)
       AND NOT (is_person AND NEW.status = 'disabled') THEN
      RAISE EXCEPTION 'principal lifecycle: a pending principal becomes only active, with MFA completion'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF is_person AND NEW.status = 'active' AND NEW.mfa_completed_at IS NULL THEN
      RAISE EXCEPTION 'principal lifecycle: a person becomes active only with MFA completion'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. The audit vocabulary grows by the people events. The previous list is
--    carried over unchanged. No sign-in name, reason text, or password is
--    ever audited.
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
  'device_credential_reused',
  'owner_confirmed',
  'owner_confirmation_failed',
  'lost_recovery_started',
  'lost_recovery_cancelled',
  'lost_recovery_wait_skipped',
  'lost_recovery_apply_started',
  'lost_recovery_applied',
  'lost_recovery_failed',
  'lost_recovery_refused',
  'person_create_started',
  'person_created',
  'person_password_changed',
  'person_deactivated',
  'person_reactivated',
  'person_change_refused',
  'person_change_failed'
));

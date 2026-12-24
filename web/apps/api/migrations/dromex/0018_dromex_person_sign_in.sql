-- DROMEX-owned migration 0018: a person's own sign-in (DEC-717, section 28 of
-- the authentication document): the first use of a password the Owner made,
-- the reset of a lost authenticator, and a password the person chose.
--
-- Idempotent, like 0011 to 0017. Earlier migrations are unchanged and no
-- existing row is rewritten. No password, authenticator key, or code is
-- stored, and there is no column for one.

-- ---------------------------------------------------------------------------
-- 1. A person may choose their own password. Those are the only entries they
--    make themselves; every other password comes from the Owner.
-- ---------------------------------------------------------------------------

ALTER TABLE dromex_person_password_change DROP CONSTRAINT IF EXISTS dromex_person_password_change_kind_check;
ALTER TABLE dromex_person_password_change ADD CONSTRAINT dromex_person_password_change_kind_check
  CHECK (kind IN ('created', 'reset', 'reactivated', 'authenticator_reset', 'own'));

ALTER TABLE dromex_person_password_change DROP CONSTRAINT IF EXISTS dromex_person_password_change_not_self;
ALTER TABLE dromex_person_password_change DROP CONSTRAINT IF EXISTS dromex_person_password_change_who;
ALTER TABLE dromex_person_password_change ADD CONSTRAINT dromex_person_password_change_who
  CHECK ((kind = 'own') = (user_id = changed_by_user_id));

-- ---------------------------------------------------------------------------
-- 2. The first completed sign-in with each password. A password the Owner made
--    stops working when 72 hours pass without one (src/accounts/password-use.ts).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_person_password_use (
  change_id               BIGINT PRIMARY KEY REFERENCES dromex_person_password_change (id) ON DELETE RESTRICT,
  device_id               BIGINT NOT NULL REFERENCES dromex_device (id) ON DELETE RESTRICT,
  -- Whether the person connected an authenticator in that sign-in.
  authenticator_connected BOOLEAN NOT NULL,
  used_at                 TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE OR REPLACE FUNCTION dromex_person_password_use_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dromex_person_password_use rows are never changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END
$$;

DROP TRIGGER IF EXISTS dromex_person_password_use_no_row_change ON dromex_person_password_use;
CREATE TRIGGER dromex_person_password_use_no_row_change
  BEFORE UPDATE OR DELETE ON dromex_person_password_use
  FOR EACH ROW EXECUTE FUNCTION dromex_person_password_use_refuse_change();

DROP TRIGGER IF EXISTS dromex_person_password_use_no_truncate ON dromex_person_password_use;
CREATE TRIGGER dromex_person_password_use_no_truncate
  BEFORE TRUNCATE ON dromex_person_password_use
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_person_password_use_refuse_change();

REVOKE UPDATE, DELETE, TRUNCATE ON dromex_person_password_use FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Every reset of a person's authenticator, with the Owner's reason. The
--    reason follows the rule of dromex_account_status_change (0011).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_person_authenticator_reset (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES dromex_person (user_id) ON DELETE RESTRICT,
  reason             TEXT NOT NULL CHECK (
                       char_length(reason) BETWEEN 3 AND 500
                       AND reason !~ '^\s|\s$'
                       AND reason !~ U&'[\0001-\001F\007F-\009F\202A-\202E\2066-\2069]'
                     ),
  changed_by_user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  changed_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_person_authenticator_reset_not_self CHECK (user_id <> changed_by_user_id)
);

CREATE INDEX IF NOT EXISTS dromex_person_authenticator_reset_user
  ON dromex_person_authenticator_reset (user_id, changed_at DESC, id DESC);

CREATE OR REPLACE FUNCTION dromex_person_authenticator_reset_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dromex_person_authenticator_reset rows are never changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END
$$;

DROP TRIGGER IF EXISTS dromex_person_authenticator_reset_no_row_change ON dromex_person_authenticator_reset;
CREATE TRIGGER dromex_person_authenticator_reset_no_row_change
  BEFORE UPDATE OR DELETE ON dromex_person_authenticator_reset
  FOR EACH ROW EXECUTE FUNCTION dromex_person_authenticator_reset_refuse_change();

DROP TRIGGER IF EXISTS dromex_person_authenticator_reset_no_truncate ON dromex_person_authenticator_reset;
CREATE TRIGGER dromex_person_authenticator_reset_no_truncate
  BEFORE TRUNCATE ON dromex_person_authenticator_reset
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_person_authenticator_reset_refuse_change();

REVOKE UPDATE, DELETE, TRUNCATE ON dromex_person_authenticator_reset FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4. When a person changes their own password, the device they do it on stays
--    signed in, because they gave the password and a code on it just then.
--    The rules of 0012 stay as they are; one is added.
-- ---------------------------------------------------------------------------

ALTER TABLE dromex_device ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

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
  IF NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
     AND (NEW.confirmed_at IS NULL OR NEW.confirmed_at < COALESCE(OLD.confirmed_at, OLD.created_at)) THEN
    RAISE EXCEPTION 'dromex_device confirmed_at only moves forward'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Four more audit events. The previous list is carried over unchanged.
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
  'person_change_failed',
  'person_permissions_changed',
  'device_sign_in_failed',
  'device_sign_in_blocked',
  'person_set_up',
  'person_authenticator_reset',
  'person_own_password_changed',
  'person_own_password_refused'
));

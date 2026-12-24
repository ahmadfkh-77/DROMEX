-- DROMEX-owned migration 0016: what each created person may do (DEC-707,
-- DEC-716 (3), (5)).
--
-- Idempotent, like 0011 to 0015. Earlier migrations are unchanged and no
-- existing row is rewritten. No secret is stored.

-- ---------------------------------------------------------------------------
-- 1. The list as it is now. No row means nothing ticked and no projects.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_person_permission_set (
  user_id      TEXT PRIMARY KEY REFERENCES dromex_person (user_id) ON DELETE RESTRICT,
  -- Raised by one on every save, so a save made from an old page is refused.
  version      INTEGER NOT NULL CHECK (version >= 1),
  all_projects BOOLEAN NOT NULL,
  -- Keys of src/permissions/catalogue.ts. The server refuses unknown ones.
  permissions  TEXT[] NOT NULL CHECK (cardinality(permissions) <= 500 AND array_position(permissions, NULL) IS NULL),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- 2. Every save, with the list before and after and the Owner's reason.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dromex_person_permission_change (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES dromex_person (user_id) ON DELETE RESTRICT,
  version             INTEGER NOT NULL CHECK (version >= 1),
  permissions_before  TEXT[] NOT NULL,
  permissions_after   TEXT[] NOT NULL,
  all_projects_before BOOLEAN NOT NULL,
  all_projects_after  BOOLEAN NOT NULL,
  -- The same limits as a status-change reason (migration 0011).
  reason              TEXT NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  changed_by_user_id  TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  changed_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT dromex_person_permission_change_once UNIQUE (user_id, version),
  CONSTRAINT dromex_person_permission_change_not_self CHECK (user_id <> changed_by_user_id)
);

CREATE OR REPLACE FUNCTION dromex_person_permission_change_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dromex_person_permission_change rows are never changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END
$$;

DROP TRIGGER IF EXISTS dromex_person_permission_change_no_row_change ON dromex_person_permission_change;
CREATE TRIGGER dromex_person_permission_change_no_row_change
  BEFORE UPDATE OR DELETE ON dromex_person_permission_change
  FOR EACH ROW EXECUTE FUNCTION dromex_person_permission_change_refuse_change();

DROP TRIGGER IF EXISTS dromex_person_permission_change_no_truncate ON dromex_person_permission_change;
CREATE TRIGGER dromex_person_permission_change_no_truncate
  BEFORE TRUNCATE ON dromex_person_permission_change
  FOR EACH STATEMENT EXECUTE FUNCTION dromex_person_permission_change_refuse_change();

REVOKE UPDATE, DELETE, TRUNCATE ON dromex_person_permission_change FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. One more audit event. The previous list is carried over unchanged.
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
  'person_permissions_changed'
));

-- DROMEX-owned migration 0014: server-only Owner recovery when the password,
-- the authenticator and the recovery codes are all lost (DEC-583, DEC-709).
--
-- Idempotent, like 0011 to 0013: objects use IF NOT EXISTS and the one
-- replaced constraint is dropped first. Earlier migrations are unchanged. No
-- secret is stored: there is no column for a password, a code, or a token.

-- One row per recovery the server operator starts. Starting only records it;
-- nothing about the account changes until it is applied. The wait is fixed at
-- 24 hours from the start; the operator may skip it with a second typed phrase.
-- 'applying' is open too: the password write has begun and may need a rerun.
CREATE TABLE IF NOT EXISTS dromex_lost_recovery (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  state              TEXT NOT NULL CHECK (state IN ('pending', 'applying', 'applied', 'cancelled')),
  incident_reference TEXT NOT NULL CHECK (incident_reference ~ '^INC-[0-9]{8}-[0-9]{2}$'),
  started_at         TIMESTAMPTZ NOT NULL,
  not_before         TIMESTAMPTZ NOT NULL,
  wait_skipped_at    TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ,
  cancelled_by       TEXT CHECK (cancelled_by IN ('dashboard', 'server')),
  applied_at         TIMESTAMPTZ,
  CONSTRAINT dromex_lost_recovery_wait CHECK (not_before = started_at + interval '24 hours'),
  CONSTRAINT dromex_lost_recovery_cancelled CHECK (
    state <> 'cancelled' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)
  ),
  CONSTRAINT dromex_lost_recovery_applied CHECK ((state = 'applied') = (applied_at IS NOT NULL))
);

-- At most one open recovery per account.
CREATE UNIQUE INDEX IF NOT EXISTS dromex_lost_recovery_one_open
  ON dromex_lost_recovery (user_id) WHERE state IN ('pending', 'applying');

CREATE INDEX IF NOT EXISTS dromex_lost_recovery_user_latest ON dromex_lost_recovery (user_id, id DESC);

-- The audit vocabulary grows by the lost-recovery events. The previous list
-- is carried over unchanged.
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
  'lost_recovery_refused'
));

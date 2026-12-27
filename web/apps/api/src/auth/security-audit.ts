/**
 * The DROMEX security audit writer (DEC-430, DEC-436, DEC-437).
 *
 * The only DROMEX path into `dromex_audit_event`. An event is a fixed,
 * structured shape: an event type from a closed list, an outcome, the acting
 * user and a snapshot of their name, a web recovery reference, a constrained
 * reason code, a revoked-session count, a client address, a terminal recovery
 * run reference, an incident reference, an Admin invitation reference, a password reset reference, the account an Owner
 * acted on, and an account status-change reference. Anything else — an unknown type,
 * an extra property, a reason that is not a short lower-case identifier, an
 * incident reference that is not `INC-YYYYMMDD-NN` — is refused before a
 * statement is sent, so no caller can pass a password, code, secret, cookie,
 * token, or request body into the audit trail.
 *
 * Errors never include a submitted value, because a refused value may itself
 * be the secret that must not be recorded.
 */

export const SECURITY_AUDIT_EVENT_TYPES = [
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
  // Terminal emergency Owner recovery (DEC-437).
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
  // Invitations and emailed password resets, up to `password_reset_completed`,
  // are no longer written (DEC-722). Their names stay for the events already kept.
  // Owner-managed Admin invitation issuance (DEC-440).
  'admin_invitation_created',
  'admin_invitation_resent',
  'admin_invitation_superseded',
  'admin_invitation_cancelled',
  'admin_invitation_expired',
  'admin_invitation_delivery_accepted',
  'admin_invitation_delivery_failed',
  'admin_invitation_refused',
  // Restricted Admin invitation acceptance (DEC-440, DEC-444).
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
  // Password reset (DEC-441, DEC-487).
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
  // Owner account and session management (checkpoint 4E).
  'admin_account_disabled',
  'admin_account_enabled',
  'admin_account_sessions_revoked',
  'admin_account_session_revoked',
  'admin_account_session_cleanup_incomplete',
  'admin_account_action_refused',
  'owner_route_refused',
  // Sign-in logging (section 26.4, migration 0012).
  'sign_in_succeeded',
  'sign_in_failed',
  'sign_in_blocked',
  'signed_out',
  // Device sign-in (section 26.2, migration 0012).
  'device_registered',
  'device_registration_refused',
  'device_revoked',
  'device_revocation_refused',
  'device_credential_reused',
  // The Owner's password-and-code confirmation (DEC-710).
  'owner_confirmed',
  'owner_confirmation_failed',
  // Server-only Owner recovery when everything is lost (DEC-583, migration 0014).
  'lost_recovery_started',
  'lost_recovery_cancelled',
  'lost_recovery_wait_skipped',
  'lost_recovery_apply_started',
  'lost_recovery_applied',
  'lost_recovery_failed',
  'lost_recovery_refused',
  // People whose accounts the Owner creates (DEC-716, migration 0015).
  'person_create_started',
  'person_created',
  'person_password_changed',
  'person_deactivated',
  'person_reactivated',
  'person_change_refused',
  'person_change_failed',
  // What a created person may do (DEC-707, migration 0016).
  'person_permissions_changed',
  // Signing in on the phone and Windows apps (DEC-717, migration 0017).
  'device_sign_in_failed',
  'device_sign_in_blocked',
  // A person's own first sign-in, authenticator, and password (DEC-717, migration 0018).
  'person_set_up',
  'person_authenticator_reset',
  'person_own_password_changed',
  'person_own_password_refused',
  // The Owner signed one person out everywhere (DEC-722, migration 0021).
  'person_signed_out_everywhere',
  // An older backup was put back, so every sign-in ended (DEC-727, migration 0022).
  'backup_put_back',
] as const;

export type SecurityAuditEventType = (typeof SECURITY_AUDIT_EVENT_TYPES)[number];
export type SecurityAuditOutcome = 'success' | 'failure';

export interface SecurityAuditActor {
  userId: string;
  name: string;
}

export interface SecurityAuditEvent {
  type: SecurityAuditEventType;
  outcome: SecurityAuditOutcome;
  actor: SecurityAuditActor | null;
  /** The web recovery's database identifier, as a decimal string. */
  recoveryId: string | null;
  /** A short lower-case identifier such as `invalid_code`, never free text. */
  reason: string | null;
  revokedSessionCount: number | null;
  clientAddress: string | null;
  /** The terminal recovery run's database identifier, as a decimal string. */
  terminalRecoveryId: string | null;
  /** The operator's dated incident reference, `INC-YYYYMMDD-NN`. */
  incidentReference: string | null;
  /** The Admin invitation's database identifier, as a decimal string. Never an address. */
  invitationId: string | null;
  /** The password reset's database identifier, as a decimal string. Never an address or token. */
  passwordResetId: string | null;
  /** The Better Auth user id of the account an Owner acted on. Never an address. */
  targetUserId: string | null;
  /** The account status change's database identifier, as a decimal string. Never the reason text. */
  accountChangeId: string | null;
  /** The registered device's database identifier, as a decimal string. Never a credential. */
  deviceId: string | null;
}

/** Anything that runs a parameterised statement: a pool or a client in a transaction. */
export interface Queryable {
  query(text: string, values: unknown[]): Promise<unknown>;
}

export interface SecurityAudit {
  /** Writes one event, through `db` when given so it joins that transaction. Throws on any refusal or failure. */
  record(event: SecurityAuditEvent, db?: Queryable): Promise<void>;
}

export class SecurityAuditValidationError extends Error {
  constructor(field: string) {
    super(`Security audit event refused: invalid ${field}. The value itself is not shown.`);
    this.name = 'SecurityAuditValidationError';
  }
}

/** Sorted, because the shape check compares sorted keys. */
const EVENT_KEYS = [
  'accountChangeId',
  'actor',
  'clientAddress',
  'deviceId',
  'incidentReference',
  'invitationId',
  'outcome',
  'passwordResetId',
  'reason',
  'recoveryId',
  'revokedSessionCount',
  'targetUserId',
  'terminalRecoveryId',
  'type',
];
const ACTOR_KEYS = ['name', 'userId'];
const EVENT_TYPES = new Set<string>(SECURITY_AUDIT_EVENT_TYPES);
const OUTCOMES = new Set<string>(['success', 'failure']);
const REASON = /^[a-z][a-z_]{0,63}$/;
const DATABASE_ID = /^[1-9][0-9]{0,18}$/;
const CLIENT_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;
const INCIDENT_REFERENCE = /^INC-[0-9]{8}-[0-9]{2}$/;
const MAX_NAME_LENGTH = 200;
const MAX_USER_ID_LENGTH = 255;
/** A Better Auth identifier: never an address, a space, or free text. */
const TARGET_USER_ID = /^[A-Za-z0-9_-]{1,255}$/;

const INSERT = `
  INSERT INTO dromex_audit_event
    (event_type, outcome, actor_user_id, actor_name, recovery_id, reason, revoked_session_count, client_address,
     terminal_recovery_id, incident_reference, invitation_id, password_reset_id, target_user_id, account_change_id, device_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

function nullableMatch(value: unknown, pattern: RegExp): boolean {
  return value === null || (typeof value === 'string' && pattern.test(value));
}

/** The fifteen statement values, in column order, or a thrown refusal. */
function valuesOf(event: unknown): unknown[] {
  if (!isPlainObject(event) || !hasExactly(event, EVENT_KEYS)) throw new SecurityAuditValidationError('event shape');

  const {
    type,
    outcome,
    actor,
    recoveryId,
    reason,
    revokedSessionCount,
    clientAddress,
    terminalRecoveryId,
    incidentReference,
    invitationId,
    passwordResetId,
    targetUserId,
    accountChangeId,
    deviceId,
  } = event;

  if (typeof type !== 'string' || !EVENT_TYPES.has(type)) throw new SecurityAuditValidationError('event type');
  if (typeof outcome !== 'string' || !OUTCOMES.has(outcome)) throw new SecurityAuditValidationError('outcome');

  let actorUserId: string | null = null;
  let actorName: string | null = null;
  if (actor !== null) {
    if (!isPlainObject(actor) || !hasExactly(actor, ACTOR_KEYS)) throw new SecurityAuditValidationError('actor');
    const { userId, name } = actor;
    if (typeof userId !== 'string' || userId.length === 0 || userId.length > MAX_USER_ID_LENGTH) {
      throw new SecurityAuditValidationError('actor');
    }
    if (typeof name !== 'string' || name.length > MAX_NAME_LENGTH) throw new SecurityAuditValidationError('actor');
    actorUserId = userId;
    actorName = name === '' ? null : name;
  }

  if (!nullableMatch(recoveryId, DATABASE_ID)) throw new SecurityAuditValidationError('recovery reference');
  if (!nullableMatch(reason, REASON)) throw new SecurityAuditValidationError('reason');
  if (
    revokedSessionCount !== null &&
    (typeof revokedSessionCount !== 'number' || !Number.isSafeInteger(revokedSessionCount) || revokedSessionCount < 0)
  ) {
    throw new SecurityAuditValidationError('revoked session count');
  }
  if (!nullableMatch(clientAddress, CLIENT_ADDRESS)) throw new SecurityAuditValidationError('client address');
  if (!nullableMatch(terminalRecoveryId, DATABASE_ID)) {
    throw new SecurityAuditValidationError('terminal recovery reference');
  }
  if (!nullableMatch(incidentReference, INCIDENT_REFERENCE)) throw new SecurityAuditValidationError('incident reference');
  if (!nullableMatch(invitationId, DATABASE_ID)) throw new SecurityAuditValidationError('invitation reference');
  if (!nullableMatch(passwordResetId, DATABASE_ID)) throw new SecurityAuditValidationError('password reset reference');
  if (!nullableMatch(targetUserId, TARGET_USER_ID)) throw new SecurityAuditValidationError('target reference');
  if (!nullableMatch(accountChangeId, DATABASE_ID)) throw new SecurityAuditValidationError('status-change reference');
  if (!nullableMatch(deviceId, DATABASE_ID)) throw new SecurityAuditValidationError('device reference');

  return [
    type,
    outcome,
    actorUserId,
    actorName,
    recoveryId,
    reason,
    revokedSessionCount,
    clientAddress,
    terminalRecoveryId,
    incidentReference,
    invitationId,
    passwordResetId,
    targetUserId,
    accountChangeId,
    deviceId,
  ];
}

/** Builds a structured event with every optional field explicitly null. */
export function securityEvent(
  type: SecurityAuditEventType,
  outcome: SecurityAuditOutcome,
  actor: SecurityAuditActor | null,
  recoveryId: string | null,
  clientAddress: string | null,
  extra: {
    reason?: string | null;
    revokedSessionCount?: number | null;
    terminalRecoveryId?: string | null;
    incidentReference?: string | null;
    invitationId?: string | null;
    passwordResetId?: string | null;
    targetUserId?: string | null;
    accountChangeId?: string | null;
    deviceId?: string | null;
  } = {},
): SecurityAuditEvent {
  return {
    type,
    outcome,
    actor: actor === null ? null : { userId: actor.userId, name: actor.name },
    recoveryId,
    reason: extra.reason ?? null,
    revokedSessionCount: extra.revokedSessionCount ?? null,
    clientAddress,
    terminalRecoveryId: extra.terminalRecoveryId ?? null,
    incidentReference: extra.incidentReference ?? null,
    invitationId: extra.invitationId ?? null,
    passwordResetId: extra.passwordResetId ?? null,
    targetUserId: extra.targetUserId ?? null,
    accountChangeId: extra.accountChangeId ?? null,
    deviceId: extra.deviceId ?? null,
  };
}

export function createSecurityAudit(pool: Queryable): SecurityAudit {
  return {
    async record(event, db = pool) {
      const values = valuesOf(event);
      await db.query(INSERT, values);
    },
  };
}

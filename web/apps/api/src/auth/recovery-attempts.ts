import type { PasswordAttemptLimiter, PasswordAttemptReservation } from './password-attempts.ts';

/**
 * Recovery's own password attempt limit (DEC-603), apart from sign-in: per
 * client address and per account. The address is counted first, so a blocked
 * address adds nothing to the account. Only the account is cleared by a
 * correct password.
 */
export interface RecoveryAttemptLimit {
  reserve(userId: string, clientAddress: string): Promise<PasswordAttemptReservation>;
  clear(userId: string): Promise<void>;
}

export function createRecoveryAttemptLimit(
  account: PasswordAttemptLimiter,
  address: PasswordAttemptLimiter,
): RecoveryAttemptLimit {
  return {
    async reserve(userId, clientAddress) {
      const fromAddress = await address.reserve(clientAddress);
      return fromAddress.allowed ? account.reserve(userId) : fromAddress;
    },
    clear: (userId) => account.clear(userId),
  };
}

import type { FastifyInstance } from 'fastify';

import { FORBIDDEN, INTERNAL_ERROR, errorName, type AuthRoutesDependencies } from './http.ts';
import type { LostRecoveryStore } from './lost-recovery.ts';
import type { OwnerConfirmation } from './owner-confirmation.ts';

/**
 * The Owner's two views of a server-started recovery (DEC-583, DEC-709):
 *
 * - `GET /api/owner/recovery/lost` shows whether one is open, so the dashboard
 *   can warn. It reveals nothing but its timing.
 * - `POST /api/owner/recovery/lost/cancel` cancels a pending one. It needs the
 *   password and an authenticator code given again in the last ten minutes
 *   (`POST /api/owner/confirmation`), which this uses up. A recovery that is
 *   already being applied cannot be cancelled: the password has changed.
 *
 * Both are `owner` routes, so a device credential can never reach them and the
 * apps can show the warning (it also rides on the device credential exchange)
 * but cannot cancel.
 */

export interface LostRecoveryRoutesDependencies {
  auth: AuthRoutesDependencies;
  store: Pick<LostRecoveryStore, 'open' | 'cancel' | 'recordRefusal'>;
  confirmation: Pick<OwnerConfirmation, 'consume'>;
}

const PATH = '/api/owner/recovery/lost';
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;
const CONFIRMATION_REQUIRED = { error: 'confirmation_required' } as const;

function isEmptyBody(body: unknown): boolean {
  return body === undefined || body === null || (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
}

export function registerLostRecoveryRoutes(app: FastifyInstance, deps: LostRecoveryRoutesDependencies): void {
  if (typeof deps?.store?.open !== 'function' || typeof deps.store.cancel !== 'function') {
    throw new Error('Lost-recovery routes require the lost-recovery store.');
  }
  if (typeof deps.confirmation?.consume !== 'function') throw new Error('Lost-recovery routes require the Owner confirmation.');

  const noStore = async (_request: unknown, reply: { header(name: string, value: string): unknown }, payload: unknown) => {
    reply.header('cache-control', 'no-store');
    return payload;
  };

  app.get(PATH, { config: { access: 'owner' }, onSend: noStore }, async (request, reply) => {
    const identity = request.dromexIdentity;
    if (identity === null || identity.principal.isOwner !== true) return reply.code(403).send(FORBIDDEN);
    try {
      return reply.send({ recovery: await deps.store.open() });
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'reading the lost-recovery state failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });

  app.post(PATH + '/cancel', { config: { access: 'owner' }, bodyLimit: 1024, onSend: noStore }, async (request, reply) => {
    const identity = request.dromexIdentity;
    if (identity === null || identity.principal.isOwner !== true) return reply.code(403).send(FORBIDDEN);
    if (!isEmptyBody(request.body)) return reply.code(400).send({ error: 'invalid_request' });
    const actor = { userId: identity.user.id, name: identity.user.name };
    const address = AUDITABLE_ADDRESS.test(request.ip) ? request.ip : null;
    try {
      if (!(await deps.confirmation.consume(actor.userId, identity.session.id))) {
        await deps.store.recordRefusal(actor, 'not_confirmed', address);
        return reply.code(403).send(CONFIRMATION_REQUIRED);
      }
      const result = await deps.store.cancel(actor, 'dashboard', address);
      if (result.ok) return reply.send({ cancelled: true });
      return result.error === 'not_eligible' ? reply.code(403).send(FORBIDDEN) : reply.code(409).send({ error: result.error });
    } catch (error) {
      request.log.error({ errorName: errorName(error) }, 'cancelling the lost recovery failed');
      return reply.code(500).send(INTERNAL_ERROR);
    }
  });
}

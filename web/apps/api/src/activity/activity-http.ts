import type { FastifyInstance } from 'fastify';

import { FORBIDDEN, INTERNAL_ERROR, UNAUTHORIZED, errorName } from '../auth/http.ts';
import type { ActivityLog, Question } from './activity.ts';

/**
 * The Owner's activity log over HTTP (DEC-582, DEC-701, DEC-741). One route,
 * which changes nothing.
 *
 * `POST /api/owner/activity` (`owner`): a page of the log. It is a POST so that
 * what somebody looks for, often a customer's name, is never part of an
 * address, which a front door writes into its log. No confirmation is needed:
 * nothing can be changed with it. The answer is never cached.
 */

export const OWNER_ACTIVITY_PATH = '/api/owner/activity';

const BODY_LIMIT = 2048;
const INVALID_REQUEST = { error: 'invalid_request' } as const;
const KEYS = ['before', 'from', 'kind', 'text', 'where', 'who'];
const KINDS = new Set(['all', 'record', 'money', 'sign_in', 'account']);
const MAX_TEXT_LENGTH = 100;
const CONTROL = /[\p{Cc}\p{Cs}]/u;
const WHO = /^[A-Za-z0-9_-]{1,255}$/;
const WHERE = /^(website|owner_website|server|device:[1-9][0-9]{0,17})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
/** Microseconds, which of the three sources, and the number in it. */
const BEFORE = /^[0-9]{1,17}\.[0-2]\.[0-9]{1,18}$/;

const matches = (value: unknown, pattern: RegExp): value is string | null => value === null || (typeof value === 'string' && pattern.test(value));

/** The question, when it has exactly the six fields and each is one we know. */
export function readQuestion(body: unknown): Question | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const actual = Object.keys(body).sort();
  if (actual.length !== KEYS.length || actual.some((key, at) => key !== KEYS[at])) return null;
  const { kind, text, who, where, from, before } = body as Record<string, unknown>;
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null;
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH || CONTROL.test(text)) return null;
  if (!matches(who, WHO) || !matches(where, WHERE) || !matches(before, BEFORE)) return null;
  if (!matches(from, MOMENT) || (from !== null && Number.isNaN(Date.parse(from)))) return null;
  return { kind: kind as Question['kind'], text: text.trim(), who, where, from, before };
}

export function registerActivityRoutes(app: FastifyInstance, { log }: { log: ActivityLog }): void {
  if (typeof log?.page !== 'function') throw new Error('The activity routes require the activity log.');
  app.route({
    method: 'POST',
    url: OWNER_ACTIVITY_PATH,
    config: { access: 'owner' },
    bodyLimit: BODY_LIMIT,
    onSend: async (_request, reply, payload) => {
      reply.header('cache-control', 'no-store');
      return payload;
    },
    handler: async (request, reply) => {
      const identity = request.dromexIdentity;
      if (identity === null) return reply.code(401).send(UNAUTHORIZED);
      const question = readQuestion(request.body);
      if (question === null) return reply.code(400).send(INVALID_REQUEST);
      try {
        const page = await log.page({ userId: identity.user.id }, question);
        if (!page.ok) return reply.code(403).send(FORBIDDEN);
        const { ok: _ok, ...answer } = page;
        return reply.send(answer);
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'the activity log could not be read');
        return reply.code(500).send(INTERNAL_ERROR);
      }
    },
  });
}

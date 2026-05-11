import { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { OpenAIError } from '../../agent/llm/openaiProvider';

export class ValidationFailure extends Error {
  constructor(public readonly issues: Array<{ path: string; message: string }>) {
    super('validation_error');
    this.name = 'ValidationFailure';
  }
}

export class AgentRefusal extends Error {
  constructor(public readonly reason: string) {
    super('agent_refused');
    this.name = 'AgentRefusal';
  }
}

export function errorHandler(
  err: FastifyError,
  req: FastifyRequest,
  reply: FastifyReply,
): void {
  const log = req.log;

  if (err instanceof ValidationFailure) {
    reply.status(400).send({ error: 'validation_error', details: err.issues });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({
      path: i.path.join('.') || '(root)',
      message: i.message,
    }));
    reply.status(400).send({ error: 'validation_error', details });
    return;
  }

  if (err instanceof AgentRefusal) {
    reply.status(422).send({ error: 'agent_refused', reason: err.reason });
    return;
  }

  if (err instanceof OpenAIError) {
    log.error({ status: err.status, msg: err.message }, 'upstream OpenAI failure');
    reply.status(502).send({ error: 'upstream_error', message: 'language model request failed' });
    return;
  }

  // Fastify's own validation errors land here
  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
    reply.status(err.statusCode).send({ error: 'bad_request', message: err.message });
    return;
  }

  log.error({ err: err.message, stack: err.stack }, 'unhandled error');
  reply.status(500).send({ error: 'internal_error', message: 'something went wrong' });
}

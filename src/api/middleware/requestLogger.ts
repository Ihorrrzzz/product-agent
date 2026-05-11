import { FastifyInstance } from 'fastify';

export function registerRequestLogger(app: FastifyInstance): void {
  app.addHook('onRequest', async (req) => {
    req.log.info({ method: req.method, url: req.url }, 'request.start');
  });
  app.addHook('onResponse', async (req, reply) => {
    req.log.info(
      {
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'request.done',
    );
  });
}

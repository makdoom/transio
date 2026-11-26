import cors from '@fastify/cors';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Database } from './db/index.js';

export interface BuildAppOptions {
  db: Database;
  corsOrigin?: string | boolean;
  logger?: boolean;
}

/**
 * Builds the Fastify application instance with CORS and health routes.
 */
export function buildApp({
  db,
  corsOrigin = true,
  logger = false,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger });

  app.register(cors, {
    origin: corsOrigin,
  });

  app.get('/health', async (request, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return reply.status(200).send({
        status: 'ok',
        database: 'connected',
      });
    } catch (error) {
      request.log.error(error, 'Database health check failed');
      return reply.status(503).send({
        status: 'error',
        database: 'disconnected',
      });
    }
  });

  return app;
}

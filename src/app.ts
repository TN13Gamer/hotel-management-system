import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import { AppEnv } from './middleware/auth.js';
import { apiRouter } from './routes/api.routes.js';
import { DomainError } from './domain/booking.state-machine.js';
import { env } from './config/env.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('requestId', crypto.randomUUID());
    await next();
  });

  app.use('/api/*', cors());

  app.get('/health', (c) => {
    return c.json({
      success: true,
      status: 'healthy',
      service: 'AuraStay Hotel Management System',
      timestamp: new Date().toISOString(),
    });
  });

  app.route('/api/v1', apiRouter);

  // Serve static frontend files cleanly from /public
  app.get('*', (c) => {
    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
    let filePath = path.join(env.publicDir, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const htmlFallback = `${filePath}.html`;
      if (fs.existsSync(htmlFallback)) {
        filePath = htmlFallback;
      } else {
        return c.json({ success: false, code: 'NOT_FOUND', message: 'Resource not found' }, 404);
      }
    }
    const ext = path.extname(filePath).toLowerCase();
    const content = fs.readFileSync(filePath);
    return new Response(content, {
      status: 200,
      headers: { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' },
    });
  });

  app.onError((err, c) => {
    const requestId = c.get('requestId');
    if (err instanceof DomainError) {
      return c.json(
        { success: false, code: err.code, message: err.message, details: err.details, requestId },
        err.statusCode as 400 | 401 | 403 | 404 | 409,
      );
    }
    if (err instanceof ZodError) {
      return c.json(
        {
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Invalid request payload',
          details: err.flatten().fieldErrors,
          requestId,
        },
        400,
      );
    }
    console.error('[HMS Error]', requestId, err);
    return c.json(
      { success: false, code: 'INTERNAL_ERROR', message: 'Unexpected server error', requestId },
      500,
    );
  });

  return app;
}

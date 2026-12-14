import { serve } from '@hono/node-server';
import { env } from './config/env.js';
import { initDatabase } from './db/database.js';
import { createApp } from './app.js';

initDatabase(env.dbPath);
const app = createApp();

serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`AuraStay Hotel Management System running at http://localhost:${info.port}`);
  console.log(`  Guest Booking Portal : http://localhost:${info.port}/`);
  console.log(`  Staff PMS Dashboard  : http://localhost:${info.port}/pms.html`);
  console.log(`  API Health Check     : http://localhost:${info.port}/health`);
});

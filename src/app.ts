import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';

import { config } from './config.js';
import { pool } from './db/pool.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { authRouter } from './routes/auth.js';
import { dataRouter } from './routes/data.js';
import { detectRouter } from './routes/detect.js';
import { recipesRouter } from './routes/recipes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  // Native apps send no Origin header and are always allowed; browsers only from CORS_ORIGINS.
  const origins = config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins, maxAge: 600 }));
  app.use(express.json({ limit: '1mb' }));

  // For uptime pingers: keeps the server awake without touching the database.
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, detection: config.DETECTION_PROVIDER });
  });

  // Slows down password guessing: 20 tries per 15 minutes per IP.
  const authLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.NODE_ENV === 'test' ? 1000 : 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'too_many_requests', message: 'Too many attempts, try again later' },
  });
  app.use('/api/auth/login', authLimit);
  app.use('/api/auth/signup', authLimit);

  app.use('/api/auth', authRouter);
  // Recipe photos we host ourselves (ones with no free photo online). Public, cacheable,
  // and loadable from other origins (helmet would otherwise block them on the web app).
  app.use(
    '/api/recipe-photos',
    (_req, res, next) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    },
    express.static(fileURLToPath(new URL('../public/recipe-photos', import.meta.url)), { maxAge: '7d', fallthrough: false }),
  );
  app.use('/api/recipes', recipesRouter);
  app.use('/api/detect', requireAuth, detectRouter);
  app.use('/api', requireAuth, dataRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

import { existsSync } from 'node:fs';
import { z } from 'zod';

// Load .env when present (Node's built-in loader); real env vars win.
if (existsSync('.env') && process.env.NODE_ENV !== 'test') process.loadEnvFile('.env');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1).default('postgresql://localhost:5432/rasoilens'),
  // Neon's direct (non-pooled) connection; used for migrations and seeding when DB_DIRECT=1.
  DATABASE_URL_UNPOOLED: z.string().default(''),
  DB_DIRECT: z.string().default(''),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('30d'),
  CORS_ORIGINS: z.string().default('http://localhost:8081'),
  DETECTION_PROVIDER: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  // Tried once when GEMINI_MODEL stays busy (503/429) after retries. Empty turns it off.
  GEMINI_FALLBACK_MODEL: z.string().default('gemini-3.5-flash'),
  DETECT_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(30),
  AI_RECIPE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(10),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment:\n' + z.prettifyError(parsed.error));
  process.exit(1);
}

export const config = parsed.data;

if (config.DETECTION_PROVIDER === 'gemini' && !config.GEMINI_API_KEY) {
  console.error('DETECTION_PROVIDER=gemini needs GEMINI_API_KEY');
  process.exit(1);
}

import pg from 'pg';

import { config } from '../config.js';

// NUMERIC comes back as a string by default; quantities are small, so a JS number is safe.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

// The app uses the pooled URL. Schema changes (migrate/seed scripts set DB_DIRECT=1) go
// through Neon's direct connection, as Neon recommends.
const connectionString = config.DB_DIRECT && config.DATABASE_URL_UNPOOLED ? config.DATABASE_URL_UNPOOLED : config.DATABASE_URL;

export const pool = new pg.Pool({ connectionString, max: 10 });

export type Db = pg.Pool | pg.PoolClient;

/** Runs fn inside a transaction; rolls back if it throws. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

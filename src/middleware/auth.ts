import type { RequestHandler } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { HttpError } from './errors.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      userId?: string;
    }
  }
}

export function signToken(userId: string): string {
  return jwt.sign({}, config.JWT_SECRET, {
    subject: userId,
    expiresIn: config.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    algorithm: 'HS256',
  });
}

/**
 * Rejects the request with 401 unless it carries a valid "Authorization: Bearer <token>"
 * for a user that still exists (a token can outlive its account, or come from another database).
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'unauthorized', 'Login required');
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub) throw new Error('no subject');
    req.userId = payload.sub;
  } catch {
    throw new HttpError(401, 'unauthorized', 'Session expired, please log in again');
  }
  const found = await pool.query('SELECT 1 FROM users WHERE id::text = $1', [req.userId]);
  if (!found.rowCount) throw new HttpError(401, 'unauthorized', 'Session expired, please log in again');
  next();
};

/** userId for handlers mounted after requireAuth. */
export function uid(req: { userId?: string }): string {
  if (!req.userId) throw new HttpError(401, 'unauthorized');
  return req.userId;
}

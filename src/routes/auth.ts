import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { createUser, findUserByEmail, findUserById, getSettings, publicUser } from '../db/repo.js';
import { requireAuth, signToken, uid } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { Email, Password } from '../schemas.js';

export const authRouter = Router();

const SignupBody = z.object({ name: z.string().trim().min(1).max(60), email: Email, password: Password });
const LoginBody = z.object({ email: Email, password: z.string().min(1).max(128) });

// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

authRouter.post('/signup', async (req, res) => {
  const body = SignupBody.parse(req.body);
  if (await findUserByEmail(pool, body.email)) {
    throw new HttpError(409, 'email_taken', 'An account with this email already exists');
  }
  const hash = await bcrypt.hash(body.password, 10);
  const user = await createUser(pool, body.name, body.email, hash);
  res.status(201).json({ token: signToken(user.id), user: publicUser(user), settings: await getSettings(pool, user.id) });
});

authRouter.post('/login', async (req, res) => {
  const body = LoginBody.parse(req.body);
  const user = await findUserByEmail(pool, body.email);
  const ok = await bcrypt.compare(body.password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'invalid_credentials', 'Email or password is wrong');
  res.json({ token: signToken(user.id), user: publicUser(user), settings: await getSettings(pool, user.id) });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await findUserById(pool, uid(req));
  if (!user) throw new HttpError(401, 'unauthorized', 'Account no longer exists');
  res.json({ user: publicUser(user), settings: await getSettings(pool, user.id) });
});

/** Deletes the account and all its data (pantry, shopping, favourites, scans). */
authRouter.delete('/me', requireAuth, async (req, res) => {
  await pool.query('DELETE FROM users WHERE id = $1', [uid(req)]);
  res.status(204).end();
});

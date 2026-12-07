/**
 * The user's own data: settings, pantry, shopping list, favourites, cooking log.
 * Every route here is mounted behind requireAuth.
 *
 * Each collection has fine-grained routes (add / update / delete one) and a
 * PUT that replaces the whole collection, which the app uses to sync after
 * working offline and to undo.
 */
import { Router } from 'express';
import { z } from 'zod';

import { pool, withTransaction } from '../db/pool.js';
import * as repo from '../db/repo.js';
import { uid } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { AddedVia, FoodLogEntry, NewPantryItem, NewShoppingItem, PantryItem, PantryItemPatch, Settings, ShoppingItem } from '../schemas.js';

export const dataRouter = Router();

const MAX_ITEMS = 1000;
const IdParam = z.object({ id: z.string().min(1).max(64) });

/* ---------- everything at once (app start / after login) ---------- */

dataRouter.get('/sync', async (req, res) => {
  const userId = uid(req);
  const [settings, pantry, shopping, favorites, cooked, foodLog] = await Promise.all([
    repo.getSettings(pool, userId),
    repo.listPantry(pool, userId),
    repo.listShopping(pool, userId),
    repo.listFavorites(pool, userId),
    repo.listCooked(pool, userId),
    repo.listFoodLog(pool, userId),
  ]);
  res.json({ settings, pantry, shopping, favorites, cooked, foodLog });
});

/* ---------- settings ---------- */

dataRouter.get('/settings', async (req, res) => {
  res.json(await repo.getSettings(pool, uid(req)));
});

dataRouter.put('/settings', async (req, res) => {
  const body = Settings.partial().parse(req.body);
  res.json(await repo.putSettings(pool, uid(req), body));
});

/* ---------- pantry ---------- */

dataRouter.get('/pantry', async (req, res) => {
  res.json({ items: await repo.listPantry(pool, uid(req)) });
});

dataRouter.post('/pantry', async (req, res) => {
  const body = z.object({ items: z.array(NewPantryItem).min(1).max(200), via: AddedVia }).parse(req.body);
  const userId = uid(req);
  const touched = await withTransaction((c) => repo.addPantryItems(c, userId, body.items, body.via));
  res.status(201).json({ touched, items: await repo.listPantry(pool, userId) });
});

dataRouter.put('/pantry', async (req, res) => {
  const body = z.object({ items: z.array(PantryItem).max(MAX_ITEMS) }).parse(req.body);
  const userId = uid(req);
  await withTransaction((c) => repo.replacePantry(c, userId, body.items));
  res.json({ items: await repo.listPantry(pool, userId) });
});

dataRouter.patch('/pantry/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  const changes = PantryItemPatch.parse(req.body);
  const item = await repo.updatePantryItem(pool, uid(req), id, changes);
  if (!item) throw new HttpError(404, 'not_found', 'No such pantry item');
  res.json(item);
});

dataRouter.delete('/pantry/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  if (!(await repo.deletePantryItems(pool, uid(req), [id]))) throw new HttpError(404, 'not_found', 'No such pantry item');
  res.status(204).end();
});

/** Body { ids: [...] } removes several at once. */
dataRouter.post('/pantry/delete', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(MAX_ITEMS) }).parse(req.body);
  res.json({ deleted: await repo.deletePantryItems(pool, uid(req), ids) });
});

/* ---------- shopping ---------- */

dataRouter.get('/shopping', async (req, res) => {
  res.json({ items: await repo.listShopping(pool, uid(req)) });
});

dataRouter.post('/shopping', async (req, res) => {
  const body = NewShoppingItem.parse(req.body);
  res.status(201).json(await repo.addShopping(pool, uid(req), body));
});

dataRouter.put('/shopping', async (req, res) => {
  const body = z.object({ items: z.array(ShoppingItem).max(MAX_ITEMS) }).parse(req.body);
  const userId = uid(req);
  await withTransaction((c) => repo.replaceShopping(c, userId, body.items));
  res.json({ items: await repo.listShopping(pool, userId) });
});

dataRouter.patch('/shopping/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  const body = z
    .object({ done: z.boolean(), quantity: z.string().trim().max(40).nullable(), label: z.string().trim().min(1).max(120) })
    .partial()
    .parse(req.body);
  const item = await repo.updateShopping(pool, uid(req), id, body);
  if (!item) throw new HttpError(404, 'not_found', 'No such shopping item');
  res.json(item);
});

dataRouter.delete('/shopping/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  if (!(await repo.deleteShopping(pool, uid(req), { id }))) throw new HttpError(404, 'not_found', 'No such shopping item');
  res.status(204).end();
});

/** ?done=true clears ticked rows; ?name=paneer removes that ingredient. */
dataRouter.delete('/shopping', async (req, res) => {
  const q = z.object({ done: z.literal('true').optional(), name: z.string().min(1).max(80).optional() }).parse(req.query);
  if (!q.done && !q.name) throw new HttpError(400, 'invalid_input', 'Pass ?done=true or ?name=');
  res.json({ deleted: await repo.deleteShopping(pool, uid(req), { done: !!q.done, name: q.name }) });
});

/* ---------- favourites ---------- */

const RecipeIds = z.array(z.string().min(1).max(64)).max(MAX_ITEMS);

dataRouter.get('/favorites', async (req, res) => {
  res.json({ recipeIds: await repo.listFavorites(pool, uid(req)) });
});

dataRouter.put('/favorites', async (req, res) => {
  const { recipeIds } = z.object({ recipeIds: RecipeIds }).parse(req.body);
  const userId = uid(req);
  await withTransaction((c) => repo.replaceFavorites(c, userId, recipeIds));
  res.json({ recipeIds: await repo.listFavorites(pool, userId) });
});

dataRouter.put('/favorites/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  await repo.setFavorite(pool, uid(req), id, true);
  res.status(204).end();
});

dataRouter.delete('/favorites/:id', async (req, res) => {
  const { id } = IdParam.parse(req.params);
  await repo.setFavorite(pool, uid(req), id, false);
  res.status(204).end();
});

/* ---------- cooking log ---------- */

const CookedEntry = z.object({ recipeId: z.string().min(1).max(64), at: z.iso.datetime({ offset: true }) });

dataRouter.get('/cooked', async (req, res) => {
  res.json({ entries: await repo.listCooked(pool, uid(req)) });
});

dataRouter.post('/cooked', async (req, res) => {
  const { recipeId } = z.object({ recipeId: z.string().min(1).max(64) }).parse(req.body);
  res.status(201).json(await repo.addCooked(pool, uid(req), recipeId));
});

dataRouter.put('/cooked', async (req, res) => {
  const { entries } = z.object({ entries: z.array(CookedEntry).max(10_000) }).parse(req.body);
  const userId = uid(req);
  await withTransaction((c) => repo.replaceCooked(c, userId, entries));
  res.json({ entries: await repo.listCooked(pool, userId) });
});

/* ---------- food log (used / wasted) ---------- */

dataRouter.get('/food-log', async (req, res) => {
  res.json({ entries: await repo.listFoodLog(pool, uid(req)) });
});

dataRouter.put('/food-log', async (req, res) => {
  const { entries } = z.object({ entries: z.array(FoodLogEntry).max(20_000) }).parse(req.body);
  const userId = uid(req);
  await withTransaction((c) => repo.replaceFoodLog(c, userId, entries));
  res.json({ entries: await repo.listFoodLog(pool, userId) });
});

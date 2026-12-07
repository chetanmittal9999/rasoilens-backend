import { Router } from 'express';
import { z } from 'zod';

import { config } from '../config.js';
import { pool, withTransaction } from '../db/pool.js';
import {
  aiRunsInLastHour,
  getRecipe,
  getSettings,
  listAiRecipes,
  listPantry,
  listRecipes,
  logAiRun,
  saveAiRecipes,
} from '../db/repo.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { suggestRecipes } from '../lib/recipeMatcher.js';
import { buildInput, cleanDrafts, GenerationFailed, getRecipeGenerator, pantryHash } from '../recipegen/index.js';

export const recipesRouter = Router();

/** Recipes asked of the AI per generate call. */
const AI_BATCH = 3;

/** All recipes. Public: the catalogue is the same for everyone. */
recipesRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ recipes: await listRecipes(pool) });
});

/** Best recipes for the logged-in user's pantry and diet. ?limit=10 */
recipesRouter.get('/matches', requireAuth, async (req, res) => {
  const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }).parse(req.query);
  const userId = uid(req);
  const [recipes, pantry, settings] = await Promise.all([listRecipes(pool), listPantry(pool, userId), getSettings(pool, userId)]);
  res.json({ matches: suggestRecipes(recipes, pantry, settings.preferences?.diet ?? 'veg', limit) });
});

/**
 * The user's saved AI recipes, newest first.
 * `current` is false when the pantry (or diet / language) changed since the latest batch.
 */
recipesRouter.get('/ai', requireAuth, async (req, res) => {
  const userId = uid(req);
  const [saved, pantry, settings] = await Promise.all([listAiRecipes(pool, userId), listPantry(pool, userId), getSettings(pool, userId)]);
  const hash = pantryHash(buildInput(pantry, settings, AI_BATCH));
  res.json({ recipes: saved.recipes, current: saved.latestHash === hash });
});

/**
 * POST /api/recipes/ai/generate { force?: boolean }
 * Writes recipes from only the user's pantry plus basic masale, and saves them.
 * Without force, a pantry that has not changed gets the saved batch back (no AI call).
 */
recipesRouter.post('/ai/generate', requireAuth, async (req, res) => {
  const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
  const userId = uid(req);
  const [saved, pantry, settings] = await Promise.all([listAiRecipes(pool, userId), listPantry(pool, userId), getSettings(pool, userId)]);
  const input = buildInput(pantry, settings, AI_BATCH);
  if (!input.pantry.length) throw new HttpError(422, 'empty_pantry', 'Add items to your pantry first');

  const hash = pantryHash(input);
  if (!force && saved.latestHash === hash) {
    res.json({ recipes: saved.recipes, current: true, generated: false });
    return;
  }

  if ((await aiRunsInLastHour(pool, userId)) >= config.AI_RECIPE_LIMIT_PER_HOUR) {
    throw new HttpError(429, 'limit_reached', 'Recipe limit reached, try again in a while');
  }

  // "Show other recipes" on an unchanged pantry: ask for dishes not in the latest batch.
  if (saved.latestHash === hash) {
    const newest = saved.recipes[0]?.createdAt;
    input.avoidTitles = saved.recipes.filter((x) => x.createdAt === newest).map((x) => x.title);
  }

  const generator = getRecipeGenerator();
  let raw: unknown[];
  try {
    raw = await generator.generate(input);
  } catch (err) {
    await logAiRun(pool, userId, generator.name);
    if (err instanceof GenerationFailed) throw new HttpError(422, 'no_recipes', err.message);
    console.error('recipe generation failed', err);
    throw new HttpError(502, 'generator_unavailable', 'Recipe service failed, try again');
  }
  await logAiRun(pool, userId, generator.name);

  const drafts = cleanDrafts(raw, input);
  if (!drafts.length) throw new HttpError(422, 'no_recipes', 'Could not make a recipe from this pantry, add a few more items');
  // AI recipes never carry a photo: the app shows one placeholder for all of them.
  const recipes = drafts;

  await withTransaction((client) => saveAiRecipes(client, userId, recipes, hash, generator.name));
  const fresh = await listAiRecipes(pool, userId);
  res.json({ recipes: fresh.recipes, current: true, generated: true });
});

recipesRouter.get('/:id', async (req, res) => {
  const recipe = await getRecipe(pool, req.params.id);
  if (!recipe) throw new HttpError(404, 'not_found', 'No such recipe');
  res.json(recipe);
});

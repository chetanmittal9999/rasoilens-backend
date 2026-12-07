/**
 * All SQL lives here. Routes validate input, call these, and send the result.
 * Rows come back in the exact shapes the app uses (camelCase, optional fields left out).
 */
import type { FoodLogEntry, NewPantryItem, PantryItem, Recipe, Settings, ShoppingItem } from '../schemas.js';
import type { Db } from './pool.js';

const iso = (d: Date | null) => (d ? d.toISOString() : undefined);
const opt = <T>(v: T | null) => (v === null ? undefined : v);

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------------- users ---------------- */

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

export const publicUser = (u: UserRow) => ({ id: u.id, name: u.name, email: u.email });

export async function findUserByEmail(db: Db, email: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  return rows[0] ?? null;
}

export async function findUserById(db: Db, id: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function createUser(db: Db, name: string, email: string, passwordHash: string): Promise<UserRow> {
  const { rows } = await db.query<UserRow>(
    'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING *',
    [name, email, passwordHash],
  );
  await db.query('INSERT INTO user_settings (user_id) VALUES ($1)', [rows[0].id]);
  return rows[0];
}

/* ---------------- settings ---------------- */

export async function getSettings(db: Db, userId: string): Promise<Settings> {
  const { rows } = await db.query(
    'SELECT preferences, language, expiry_reminders FROM user_settings WHERE user_id = $1',
    [userId],
  );
  const r = rows[0];
  if (!r) return { preferences: null, language: 'hinglish', expiryReminders: true };
  return { preferences: r.preferences, language: r.language, expiryReminders: r.expiry_reminders };
}

export async function putSettings(db: Db, userId: string, s: Partial<Settings>): Promise<Settings> {
  const current = await getSettings(db, userId);
  const next = { ...current, ...s };
  await db.query(
    `INSERT INTO user_settings (user_id, preferences, language, expiry_reminders, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id) DO UPDATE SET preferences = $2, language = $3, expiry_reminders = $4, updated_at = now()`,
    [userId, next.preferences === null ? null : JSON.stringify(next.preferences), next.language, next.expiryReminders],
  );
  return next;
}

/* ---------------- pantry ---------------- */

const toPantry = (r: any): PantryItem => ({
  id: r.id,
  name: r.name,
  hindiName: opt(r.hindi_name),
  quantity: r.quantity,
  unit: r.unit,
  category: r.category,
  freshness: r.freshness,
  storage: opt(r.storage),
  expiresOn: iso(r.expires_on),
  note: opt(r.note),
  addedVia: r.added_via,
  addedAt: r.added_at.toISOString(),
});

export async function listPantry(db: Db, userId: string): Promise<PantryItem[]> {
  const { rows } = await db.query('SELECT * FROM pantry_items WHERE user_id = $1 ORDER BY added_at, id', [userId]);
  return rows.map(toPantry);
}

async function insertPantry(db: Db, userId: string, it: PantryItem) {
  await db.query(
    `INSERT INTO pantry_items (user_id, id, name, hindi_name, quantity, unit, category, freshness, storage, expires_on, note, added_via, added_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      userId,
      it.id,
      it.name.trim().toLowerCase(),
      it.hindiName ?? null,
      it.quantity,
      it.unit,
      it.category,
      it.freshness,
      it.storage ?? null,
      it.expiresOn ?? null,
      it.note ?? null,
      it.addedVia,
      it.addedAt,
    ],
  );
}

/**
 * Adds items the way the app's pantry store does: an item with the same name and
 * unit as an existing row is merged into it (quantity added, freshness and
 * storage/expiry/note updated). Returns the ids created or merged into.
 */
export async function addPantryItems(
  db: Db,
  userId: string,
  incoming: NewPantryItem[],
  via: PantryItem['addedVia'],
): Promise<string[]> {
  const touched: string[] = [];
  const at = new Date().toISOString();
  for (const d of incoming) {
    const key = d.name.trim().toLowerCase();
    const { rows } = await db.query(
      `UPDATE pantry_items SET
         quantity = quantity + $4, freshness = $5,
         storage = COALESCE($6, storage), expires_on = COALESCE($7, expires_on), note = COALESCE($8, note),
         updated_at = now()
       WHERE user_id = $1 AND lower(name) = $2 AND unit = $3
       RETURNING id`,
      [userId, key, d.unit, d.quantity, d.freshness, d.storage ?? null, d.expiresOn ?? null, d.note ?? null],
    );
    if (rows[0]) {
      if (!touched.includes(rows[0].id)) touched.push(rows[0].id);
      continue;
    }
    const id = makeId();
    await insertPantry(db, userId, {
      id,
      name: key,
      hindiName: d.hindiName,
      quantity: d.quantity,
      unit: d.unit,
      category: d.category,
      freshness: d.freshness,
      storage: d.storage,
      expiresOn: d.expiresOn,
      note: d.note,
      addedVia: via,
      addedAt: at,
    });
    touched.push(id);
  }
  return touched;
}

const PANTRY_COLUMNS: Record<string, string> = {
  name: 'name',
  hindiName: 'hindi_name',
  quantity: 'quantity',
  unit: 'unit',
  category: 'category',
  freshness: 'freshness',
  storage: 'storage',
  expiresOn: 'expires_on',
  note: 'note',
};

export async function updatePantryItem(
  db: Db,
  userId: string,
  id: string,
  changes: Record<string, unknown>,
): Promise<PantryItem | null> {
  const sets: string[] = [];
  const values: unknown[] = [userId, id];
  for (const [key, value] of Object.entries(changes)) {
    const col = PANTRY_COLUMNS[key];
    if (!col || value === undefined) continue;
    values.push(key === 'name' && typeof value === 'string' ? value.trim().toLowerCase() : value);
    sets.push(`${col} = $${values.length}`);
  }
  sets.push('updated_at = now()');
  const { rows } = await db.query(
    `UPDATE pantry_items SET ${sets.join(', ')} WHERE user_id = $1 AND id = $2 RETURNING *`,
    values,
  );
  return rows[0] ? toPantry(rows[0]) : null;
}

export async function deletePantryItems(db: Db, userId: string, ids: string[]): Promise<number> {
  const { rowCount } = await db.query('DELETE FROM pantry_items WHERE user_id = $1 AND id = ANY($2)', [userId, ids]);
  return rowCount ?? 0;
}

/** Makes the server pantry exactly `items` (used by app sync and undo). */
export async function replacePantry(db: Db, userId: string, items: PantryItem[]): Promise<void> {
  await db.query('DELETE FROM pantry_items WHERE user_id = $1', [userId]);
  for (const it of items) await insertPantry(db, userId, it);
}

/* ---------------- shopping ---------------- */

const toShopping = (r: any): ShoppingItem => ({
  id: r.id,
  name: r.name,
  label: r.label,
  quantity: opt(r.quantity),
  category: r.category,
  forRecipe: opt(r.for_recipe),
  amount: r.amount == null ? undefined : Number(r.amount),
  unit: opt(r.unit),
  done: r.done,
  addedAt: r.added_at.toISOString(),
});

export async function listShopping(db: Db, userId: string): Promise<ShoppingItem[]> {
  const { rows } = await db.query('SELECT * FROM shopping_items WHERE user_id = $1 ORDER BY added_at, id', [userId]);
  return rows.map(toShopping);
}

async function insertShopping(db: Db, userId: string, it: ShoppingItem) {
  await db.query(
    `INSERT INTO shopping_items (user_id, id, name, label, quantity, category, for_recipe, done, added_at, amount, unit)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      userId,
      it.id,
      it.name.trim().toLowerCase(),
      it.label,
      it.quantity ?? null,
      it.category,
      it.forRecipe ?? null,
      it.done,
      it.addedAt,
      it.amount ?? null,
      it.unit ?? null,
    ],
  );
}

/** One row per ingredient: adding a name that is already listed just un-ticks it. */
export async function addShopping(
  db: Db,
  userId: string,
  item: Omit<ShoppingItem, 'id' | 'done' | 'addedAt'>,
): Promise<ShoppingItem> {
  const name = item.name.trim().toLowerCase();
  // A ticked row is already bought; only an open row is reused (and takes the new amount).
  const { rows } = await db.query(
    `UPDATE shopping_items SET
       amount = COALESCE($3, amount),
       unit = CASE WHEN $3::numeric IS NULL THEN unit ELSE $4 END,
       quantity = CASE WHEN $3::numeric IS NULL THEN quantity ELSE $5 END
     WHERE user_id = $1 AND name = $2 AND NOT done RETURNING *`,
    [userId, name, item.amount ?? null, item.unit ?? null, item.quantity ?? null],
  );
  if (rows[0]) return toShopping(rows[0]);
  const created: ShoppingItem = { ...item, name, id: `s${makeId()}`, done: false, addedAt: new Date().toISOString() };
  await insertShopping(db, userId, created);
  return created;
}

export async function updateShopping(
  db: Db,
  userId: string,
  id: string,
  changes: { done?: boolean; quantity?: string | null; label?: string },
): Promise<ShoppingItem | null> {
  const { rows } = await db.query(
    `UPDATE shopping_items SET
       done = COALESCE($3, done),
       quantity = CASE WHEN $4::boolean THEN $5 ELSE quantity END,
       label = COALESCE($6, label)
     WHERE user_id = $1 AND id = $2 RETURNING *`,
    [userId, id, changes.done ?? null, changes.quantity !== undefined, changes.quantity ?? null, changes.label ?? null],
  );
  return rows[0] ? toShopping(rows[0]) : null;
}

export async function deleteShopping(db: Db, userId: string, opts: { id?: string; name?: string; done?: boolean }) {
  if (opts.id) return (await db.query('DELETE FROM shopping_items WHERE user_id = $1 AND id = $2', [userId, opts.id])).rowCount ?? 0;
  if (opts.name)
    return (await db.query('DELETE FROM shopping_items WHERE user_id = $1 AND name = $2', [userId, opts.name.toLowerCase()])).rowCount ?? 0;
  if (opts.done) return (await db.query('DELETE FROM shopping_items WHERE user_id = $1 AND done', [userId])).rowCount ?? 0;
  return 0;
}

export async function replaceShopping(db: Db, userId: string, items: ShoppingItem[]): Promise<void> {
  await db.query('DELETE FROM shopping_items WHERE user_id = $1', [userId]);
  for (const it of items) await insertShopping(db, userId, it);
}

/* ---------------- favorites & cooked ---------------- */

export async function listFavorites(db: Db, userId: string): Promise<string[]> {
  const { rows } = await db.query('SELECT recipe_id FROM favorites WHERE user_id = $1 ORDER BY created_at', [userId]);
  return rows.map((r) => r.recipe_id);
}

export async function setFavorite(db: Db, userId: string, recipeId: string, on: boolean): Promise<void> {
  if (on)
    await db.query('INSERT INTO favorites (user_id, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, recipeId]);
  else await db.query('DELETE FROM favorites WHERE user_id = $1 AND recipe_id = $2', [userId, recipeId]);
}

export async function replaceFavorites(db: Db, userId: string, recipeIds: string[]): Promise<void> {
  await db.query('DELETE FROM favorites WHERE user_id = $1', [userId]);
  for (const id of new Set(recipeIds)) await setFavorite(db, userId, id, true);
}

export interface Cooked {
  recipeId: string;
  at: string;
}

export async function listCooked(db: Db, userId: string): Promise<Cooked[]> {
  const { rows } = await db.query('SELECT recipe_id, cooked_at FROM cooked_log WHERE user_id = $1 ORDER BY cooked_at', [userId]);
  return rows.map((r) => ({ recipeId: r.recipe_id, at: r.cooked_at.toISOString() }));
}

export async function addCooked(db: Db, userId: string, recipeId: string, at?: string): Promise<Cooked> {
  const { rows } = await db.query(
    'INSERT INTO cooked_log (user_id, recipe_id, cooked_at) VALUES ($1, $2, COALESCE($3, now())) RETURNING cooked_at',
    [userId, recipeId, at ?? null],
  );
  return { recipeId, at: rows[0].cooked_at.toISOString() };
}

export async function replaceCooked(db: Db, userId: string, entries: Cooked[]): Promise<void> {
  await db.query('DELETE FROM cooked_log WHERE user_id = $1', [userId]);
  for (const e of entries) await addCooked(db, userId, e.recipeId, e.at);
}

/* ---------------- recipes ---------------- */

const toRecipe = (r: any): Recipe => ({
  id: r.id,
  title: r.title,
  hindiTitle: opt(r.hindi_title),
  timeMinutes: r.time_minutes,
  difficulty: r.difficulty,
  serves: r.serves,
  diet: r.diet,
  tags: r.tags,
  imageUrl: opt(r.image_url),
  ingredients: r.ingredients,
  steps: r.steps,
});

export async function listRecipes(db: Db): Promise<Recipe[]> {
  const { rows } = await db.query('SELECT * FROM recipes ORDER BY title');
  return rows.map(toRecipe);
}

export async function getRecipe(db: Db, id: string): Promise<Recipe | null> {
  const { rows } = await db.query('SELECT * FROM recipes WHERE id = $1', [id]);
  return rows[0] ? toRecipe(rows[0]) : null;
}

/* ---------------- scans ---------------- */

export async function scansInLastHour(db: Db, userId: string): Promise<number> {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM scans WHERE user_id = $1 AND created_at > now() - interval '1 hour'",
    [userId],
  );
  return rows[0].n;
}

export async function logScan(db: Db, userId: string, provider: string, itemCount: number): Promise<void> {
  await db.query('INSERT INTO scans (user_id, provider, item_count) VALUES ($1, $2, $3)', [userId, provider, itemCount]);
}

/* ---------------- AI recipes (per user, from their pantry) ---------------- */

/**
 * How many AI recipes to keep per user (the app's AI recipe history); favourites are
 * kept on top of these. One row is a few KB.
 */
export const AI_RECIPES_KEEP = 100;

export type AiRecipe = Recipe & { aiGenerated: true; createdAt: string };

/** AI recipes never carry a photo (old rows may still have one stored). */
const toAiRecipe = (r: any): AiRecipe => {
  const { imageUrl: _drop, ...recipe } = toRecipe(r);
  return { ...recipe, aiGenerated: true, createdAt: r.created_at.toISOString() };
};

/** Newest first. Recipes saved in one generate call share createdAt. */
export async function listAiRecipes(db: Db, userId: string): Promise<{ recipes: AiRecipe[]; latestHash: string | null }> {
  const { rows } = await db.query('SELECT * FROM ai_recipes WHERE user_id = $1 ORDER BY created_at DESC, title', [userId]);
  return { recipes: rows.map(toAiRecipe), latestHash: rows[0]?.pantry_hash ?? null };
}

/** Saves one batch, then drops the oldest beyond AI_RECIPES_KEEP that are not favourites. */
export async function saveAiRecipes(
  db: Db,
  userId: string,
  recipes: Recipe[],
  pantryHash: string,
  provider: string,
): Promise<void> {
  for (const r of recipes) {
    await db.query(
      `INSERT INTO ai_recipes (user_id, id, title, hindi_title, time_minutes, difficulty, serves, diet, tags, ingredients, steps, pantry_hash, provider, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        userId,
        r.id,
        r.title,
        r.hindiTitle ?? null,
        r.timeMinutes,
        r.difficulty,
        r.serves,
        r.diet,
        r.tags,
        JSON.stringify(r.ingredients),
        JSON.stringify(r.steps),
        pantryHash,
        provider,
        r.imageUrl ?? null,
      ],
    );
  }
  await db.query(
    `DELETE FROM ai_recipes a
     WHERE a.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $1 AND f.recipe_id = a.id)
       AND a.id NOT IN (SELECT id FROM ai_recipes WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT $2)`,
    [userId, AI_RECIPES_KEEP],
  );
}

export async function aiRunsInLastHour(db: Db, userId: string): Promise<number> {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM ai_recipe_runs WHERE user_id = $1 AND created_at > now() - interval '1 hour'",
    [userId],
  );
  return rows[0].n;
}

export async function logAiRun(db: Db, userId: string, provider: string): Promise<void> {
  await db.query('INSERT INTO ai_recipe_runs (user_id, provider) VALUES ($1, $2)', [userId, provider]);
}

/* ---------------- food log (used / wasted) ---------------- */

export async function listFoodLog(db: Db, userId: string): Promise<FoodLogEntry[]> {
  const { rows } = await db.query('SELECT * FROM food_log WHERE user_id = $1 ORDER BY logged_at, id', [userId]);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    quantity: Number(r.quantity),
    unit: r.unit,
    outcome: r.outcome,
    value: r.value,
    source: r.source,
    at: r.logged_at.toISOString(),
  }));
}

/** Makes the server log exactly `entries` (app sync). */
export async function replaceFoodLog(db: Db, userId: string, entries: FoodLogEntry[]): Promise<void> {
  await db.query('DELETE FROM food_log WHERE user_id = $1', [userId]);
  for (const e of entries) {
    await db.query(
      `INSERT INTO food_log (user_id, id, name, quantity, unit, outcome, value, source, logged_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [userId, e.id, e.name.trim().toLowerCase(), e.quantity, e.unit, e.outcome, e.value, e.source, e.at],
    );
  }
}

import { readFile } from 'node:fs/promises';
import { z } from 'zod';

import { Recipe } from '../schemas.js';
import { pool, withTransaction } from './pool.js';

const RECIPES_FILE = new URL('./recipes.json', import.meta.url);

/** Makes the recipes table match recipes.json. Safe to run again after editing the file. */
export async function seed(log = console.log): Promise<number> {
  const recipes = z.array(Recipe).parse(JSON.parse(await readFile(RECIPES_FILE, 'utf8')));
  await withTransaction(async (client) => {
    // recipes.json is the source of truth: drop recipes that were removed from it.
    await client.query('DELETE FROM recipes WHERE NOT (id = ANY($1))', [recipes.map((r) => r.id)]);
    for (const r of recipes) {
      await client.query(
        `INSERT INTO recipes (id, title, hindi_title, time_minutes, difficulty, serves, diet, tags, image_url, ingredients, steps)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title, hindi_title = EXCLUDED.hindi_title, time_minutes = EXCLUDED.time_minutes,
           difficulty = EXCLUDED.difficulty, serves = EXCLUDED.serves, diet = EXCLUDED.diet, tags = EXCLUDED.tags,
           image_url = EXCLUDED.image_url, ingredients = EXCLUDED.ingredients, steps = EXCLUDED.steps, updated_at = now()`,
        [
          r.id,
          r.title,
          r.hindiTitle ?? null,
          r.timeMinutes,
          r.difficulty,
          r.serves,
          r.diet,
          r.tags,
          r.imageUrl ?? null,
          JSON.stringify(r.ingredients),
          JSON.stringify(r.steps),
        ],
      );
    }
  });
  log(`seeded ${recipes.length} recipes`);
  return recipes.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .then(() => pool.end())
    .catch(async (err) => {
      console.error(err);
      await pool.end();
      process.exit(1);
    });
}

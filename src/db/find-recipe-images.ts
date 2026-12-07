/**
 * Finds a free photo for each recipe and saves it in src/db/recipe-images.json
 * (recipe id → image URL + the page it came from, for credit).
 *
 *   npm run recipes:images        # then: npm run recipes:import && npm run db:seed
 *
 * Sources, in order (all freely licensed, from the Wikimedia projects):
 *   1. The Wikipedia article named like the recipe (following redirects), 25 recipes per request.
 *   2. Wikipedia search, keeping only an article that is the same dish by name.
 *   3. Wikimedia Commons photo search, keeping only a file whose name has every key word of the recipe.
 *
 * Only recipes without an entry are looked up, so hand-picked or removed entries stay as they are,
 * and the file is saved after each find, so stopping and running again carries on. A non-veg photo
 * (chicken, mutton, egg…) is never used for a recipe that doesn't have that in its name.
 * Recipes with no match keep the placeholder in the app.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { byCommons, bySearch, byTitle, SKIP, type RecipeImage } from '../lib/recipeImages.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const RECIPES = here('./recipes.json');
const OUT = here('./recipe-images.json');
/** Pause between requests: steady and slow is faster overall than bursts that get rate limited. */
const GAP = 1200;

const recipes: { id: string; title: string }[] = JSON.parse(readFileSync(RECIPES, 'utf8'));
const images: Record<string, RecipeImage> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function save() {
  const sorted = Object.fromEntries(Object.entries(images).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(OUT, JSON.stringify(sorted, null, 2) + '\n');
}

/* ---------- Run ---------- */

const todo = recipes.filter((r) => !images[r.id] && !SKIP.has(r.id));
console.log(`${recipes.length} recipes, ${todo.length} without a photo.`);

for (let i = 0; i < todo.length; i += 25) {
  const got = await byTitle(todo.slice(i, i + 25));
  for (const [id, img] of got) images[id] = img;
  save();
  console.log(`Wikipedia titles ${Math.min(i + 25, todo.length)}/${todo.length}: +${got.size}`);
  await sleep(400);
}

const rest = todo.filter((r) => !images[r.id]);
const missing: string[] = [];
for (const [n, r] of rest.entries()) {
  try {
    let img = await bySearch(r.title);
    if (!img) {
      await sleep(GAP);
      img = await byCommons(r.title);
    }
    if (img) {
      images[r.id] = img;
      save();
    } else missing.push(r.title);
    console.log(`[${n + 1}/${rest.length}] ${r.title}: ${img ? 'ok' : '-'}`);
  } catch (e) {
    missing.push(`${r.title} (${(e as Error).message})`);
  }
  await sleep(GAP);
}

save();
console.log(`\nDone: ${Object.keys(images).length}/${recipes.length} recipes have a photo → src/db/recipe-images.json`);
if (missing.length) console.log(`No matching photo (${missing.length}):\n  ${missing.join('\n  ')}`);

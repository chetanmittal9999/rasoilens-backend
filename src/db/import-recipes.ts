/**
 * Converts the hand-written recipes.txt into src/db/recipes.json (what db:seed loads).
 *
 *   npm run recipes:import            # then: npm run db:seed
 *
 * It also copies recipes.json and ingredients.json into mobile/src/data/ (the app's
 * offline recipes and its ingredient catalog).
 *
 * Photos come from src/db/recipe-images.json (see find-recipe-images.ts).
 *
 * Ingredient names may be Hindi, Hinglish or English ("palak", "spinach"); each is
 * looked up in src/db/ingredients.json and stored under its canonical English name
 * so it matches pantry items. Unknown names stop the import with a list to add.
 * Ingredients marked staple there (salt, oil, everyday masalas) are kept but never
 * count as "missing", since every kitchen is assumed to have them.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { Recipe } from '../schemas.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SOURCE = process.argv[2] ?? here('../../recipes.txt');
const OUT = here('./recipes.json');
/** The app bundles the same files: offline recipe fallback and its ingredient catalog. */
const APP_DATA = here('../../../mobile/src/data/');

const Ingredient = z.object({
  name: z.string(),
  label: z.string(),
  devanagari: z.string(),
  category: z.string(),
  staple: z.boolean().optional(),
  aliases: z.array(z.string()),
});
const INGREDIENTS = z.array(Ingredient).parse(JSON.parse(readFileSync(here('./ingredients.json'), 'utf8')));

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const byAlias = new Map<string, z.infer<typeof Ingredient>>();
for (const ing of INGREDIENTS) {
  for (const key of [ing.name, ing.label, ...ing.aliases]) byAlias.set(norm(key), ing);
}

const DIETS: Record<string, { diet: Recipe['diet']; tag?: string }> = {
  veg: { diet: ['veg'] },
  vegetarian: { diet: ['veg'] },
  vegan: { diet: ['vegan'] },
  jain: { diet: ['jain'] },
  egg: { diet: ['eggetarian'] },
  eggetarian: { diet: ['eggetarian'] },
  'non-veg': { diet: ['non_veg'] },
  'non veg': { diet: ['non_veg'] },
  nonveg: { diet: ['non_veg'] },
  // Vrat food is vegetarian; the Vrat filter on the Recipes screen looks for this tag.
  vrat: { diet: ['veg'], tag: 'vrat' },
};

const MEALS: Record<string, string> = {
  nashta: 'breakfast',
  breakfast: 'breakfast',
  lunch: 'lunch',
  dinner: 'dinner',
  snack: 'snack',
  meetha: 'dessert',
  dessert: 'dessert',
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const list = (s: string) =>
  s
    .split(',')
    .map(norm)
    .filter(Boolean);

function minutes(s: string): number | null {
  const m = norm(s).match(/^(\d+(?:\.\d+)?)\s*(minute|minutes|min|mins|ghanta|ghante|hour|hours|hr)?$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Math.round(m[2] && /^(ghant|hour|hr)/.test(m[2]) ? n * 60 : n);
}

const errors: string[] = [];
const warnings: string[] = [];
/** Dairy, honey and egg: not vegan. */
const NOT_VEGAN = new Set([
  ...INGREDIENTS.filter((i) => i.category === 'dairy').map((i) => i.name),
  'ghee',
  'honey',
  'egg',
]);
const unknown = new Map<string, string[]>();

function parseBlock(block: string, label: string): Recipe | null {
  const fields = new Map<string, string>();
  const ingredients: Recipe['ingredients'] = [];
  const steps: string[] = [];
  let section: 'head' | 'saaman' | 'steps' = 'head';

  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^saaman\s*:?$/i.test(line)) {
      section = 'saaman';
      continue;
    }
    if (/^banane ka tareeka\s*:?$/i.test(line)) {
      section = 'steps';
      continue;
    }
    if (section === 'head') {
      const m = line.match(/^([^:]+):\s*(.*)$/);
      if (m) fields.set(norm(m[1]), m[2].trim());
    } else if (section === 'saaman') {
      const m = line.match(/^-\s*(.+?)\s+-\s+(.+)$/) ?? line.match(/^-\s*(.+)$/);
      if (!m) continue;
      let name = norm(m[1]);
      let quantity: string | undefined = m[2]?.trim();
      let optional = false;
      for (const text of [name, quantity ?? '']) if (/\(optional\)/i.test(text)) optional = true;
      name = norm(name.replace(/\(optional\)/i, ''));
      quantity = quantity?.replace(/\(optional\)/i, '').trim() || undefined;
      const ing = byAlias.get(name);
      if (!ing) {
        unknown.set(name, [...(unknown.get(name) ?? []), label]);
        continue;
      }
      // Two names for the same thing in one recipe ("kela", "paka kela"): keep the first.
      if (ingredients.some((i) => i.name === ing.name)) continue;
      ingredients.push({
        name: ing.name,
        ...(quantity ? { quantity } : {}),
        ...(optional ? { optional: true } : {}),
        ...(ing.staple ? { staple: true } : {}),
      });
    } else {
      const m = line.match(/^\d+[.)]\s*(.+)$/);
      if (m) steps.push(m[1].trim());
      else if (steps.length) steps[steps.length - 1] += ` ${line}`;
    }
  }

  const title = fields.get('naam');
  const time = minutes(fields.get('samay') ?? '');
  const serves = parseInt(fields.get('kitne log') ?? '', 10);
  const difficulty = norm(fields.get('mushkil') ?? '');
  const dietKey = norm(fields.get('diet') ?? 'veg');
  const diet = DIETS[dietKey];
  const problems: string[] = [];
  if (!title) problems.push('Naam missing');
  if (!time) problems.push(`Samay "${fields.get('samay') ?? ''}" samajh nahi aaya`);
  if (!serves || serves < 1) problems.push(`Kitne log "${fields.get('kitne log') ?? ''}"`);
  if (!['easy', 'medium', 'hard'].includes(difficulty)) problems.push(`Mushkil "${difficulty}" (easy/medium/hard)`);
  if (!diet) problems.push(`Diet "${dietKey}" (${Object.keys(DIETS).join('/')})`);
  if (!steps.length) problems.push('Banane ka tareeka missing');
  if (!ingredients.some((i) => !i.staple)) problems.push('Saaman mein koi main ingredient nahi');
  if (problems.length) {
    errors.push(`${label} ${title ?? ''}: ${problems.join('; ')}`);
    return null;
  }

  // A "vegan" recipe with dairy, honey or egg would be shown to vegan users: downgrade it to veg.
  let dietList = diet.diet;
  const animal = ingredients.filter((i) => NOT_VEGAN.has(i.name)).map((i) => i.name);
  if (dietList.includes('vegan') && animal.length) {
    warnings.push(`${label} ${title}: Diet vegan likha hai par ${animal.join(', ')} hai, isliye veg kiya`);
    dietList = ['veg'];
  }

  const meals = list(fields.get('kab') ?? '').map((m) => MEALS[m] ?? m);
  const region = norm(fields.get('region') ?? '');
  const tags = [...new Set([...list(fields.get('tags') ?? ''), ...meals, ...(region ? [region] : []), ...(diet.tag ? [diet.tag] : [])])];

  return Recipe.parse({
    id: slug(title!),
    title: title!,
    hindiTitle: fields.get('hindi naam') || undefined,
    timeMinutes: time!,
    difficulty,
    serves,
    diet: dietList,
    tags,
    ingredients,
    steps,
  });
}

const text = readFileSync(SOURCE, 'utf8');
// Recipes are separated by "RECIPE NO. n" banners or by a line of "---".
const blocks = text
  .split(/\n\s*(?:=+\s*\n\s*RECIPE NO\.[^\n]*\n\s*=+|-{3,})\s*\n/i)
  .filter((b) => /^\s*naam\s*:/im.test(b));

const recipes: Recipe[] = [];
blocks.forEach((block, i) => {
  const r = parseBlock(block, `#${i + 1}`);
  if (!r) return;
  const dup = recipes.find((x) => x.id === r.id);
  if (dup) errors.push(`#${i + 1} ${r.title}: same naam pehle bhi aa chuka hai`);
  else recipes.push(r);
});

if (unknown.size) {
  errors.push(
    'Ye ingredients src/db/ingredients.json mein nahi hain (wahan "aliases" mein jodo):\n' +
      [...unknown].map(([n, where]) => `  - ${n}  (${where.join(', ')})`).join('\n'),
  );
}
if (errors.length) {
  console.error(`recipes.txt mein ${errors.length} dikkat:\n` + errors.join('\n'));
  process.exit(1);
}

// Photos found by `npm run recipes:images` (kept separately so re-importing never loses them).
const IMAGES = here('./recipe-images.json');
if (existsSync(IMAGES)) {
  const images: Record<string, { imageUrl: string }> = JSON.parse(readFileSync(IMAGES, 'utf8'));
  for (const r of recipes) {
    if (images[r.id]) r.imageUrl = images[r.id].imageUrl;
  }
}

if (warnings.length) console.warn(`${warnings.length} recipes theek ki gayi:\n` + warnings.join('\n'));
writeFileSync(OUT, JSON.stringify(recipes, null, 2) + '\n');
if (existsSync(APP_DATA)) {
  copyFileSync(OUT, APP_DATA + 'recipes.json');
  copyFileSync(here('./ingredients.json'), APP_DATA + 'ingredients.json');
  console.log('copied recipes.json + ingredients.json → mobile/src/data/');
}
const staples = recipes.reduce((n, r) => n + r.ingredients.filter((i) => i.staple).length, 0);
console.log(`${recipes.length} recipes → src/db/recipes.json (${staples} staple ingredient rows). Ab chalao: npm run db:seed`);

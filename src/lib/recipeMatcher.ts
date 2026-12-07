/**
 * Server copy of mobile/src/services/recipeMatcher.ts; keep the two in step.
 * Staples (salt, oil, masalas) are ignored. Score = % of required ingredients in the pantry, +10 per use-soon item it uses up, capped at 100.
 */
import type { PantryItem, Recipe } from '../schemas.js';

type Diet = Recipe['diet'][number];

const ALLOWED_DIETS: Record<Diet, Diet[]> = {
  jain: ['jain'],
  vegan: ['vegan'],
  veg: ['veg', 'vegan', 'jain'],
  eggetarian: ['eggetarian', 'veg', 'vegan', 'jain'],
  non_veg: ['non_veg', 'eggetarian', 'veg', 'vegan', 'jain'],
};

const DAY = 86_400_000;
const USE_SOON_DAYS = 2;
const SOON_BONUS = 10;

const normalize = (s: string) => s.trim().toLowerCase();

function startOfDay(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** True when the item should be cooked soon (0..2 days left, or detected as use soon / spoiling). */
export function isUseSoon(item: PantryItem, now = Date.now()): boolean {
  if (item.freshness === 'expired') return false;
  if (item.expiresOn) {
    const daysLeft = Math.round((startOfDay(Date.parse(item.expiresOn)) - startOfDay(now)) / DAY);
    return daysLeft >= 0 && daysLeft <= USE_SOON_DAYS;
  }
  return item.freshness === 'spoiling' || item.freshness === 'use_soon';
}

export function isDietAllowed(recipe: Recipe, diet: Diet): boolean {
  return recipe.diet.some((d) => ALLOWED_DIETS[diet].includes(d));
}

export function scoreRecipe(recipe: Recipe, pantry: PantryItem[], now = Date.now()) {
  const byName = new Map(pantry.map((i) => [normalize(i.name), i]));
  const required = recipe.ingredients.filter((i) => !i.optional && !i.staple);
  const have: string[] = [];
  const missing: string[] = [];
  const usesSoonItems: string[] = [];
  for (const ing of recipe.ingredients) {
    if (ing.staple) continue;
    const item = byName.get(normalize(ing.name));
    if (item) {
      have.push(ing.name);
      if (isUseSoon(item, now)) usesSoonItems.push(ing.name);
    } else if (!ing.optional) missing.push(ing.name);
  }
  const requiredHave = required.filter((i) => byName.has(normalize(i.name))).length;
  const base = required.length ? (requiredHave / required.length) * 100 : 0;
  const score = Math.min(100, Math.round(base + usesSoonItems.length * SOON_BONUS));
  return { recipe, score, have, missing, usesSoonItems };
}

export function suggestRecipes(recipes: Recipe[], pantry: PantryItem[], diet: Diet, limit = 10) {
  return recipes
    .filter((r) => isDietAllowed(r, diet))
    .map((r) => scoreRecipe(r, pantry))
    .filter((m) => m.have.length > 0)
    .sort((a, b) => b.score - a.score || a.missing.length - b.missing.length)
    .slice(0, limit);
}

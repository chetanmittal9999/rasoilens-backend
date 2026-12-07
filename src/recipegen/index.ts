import { createHash, randomUUID } from 'node:crypto';

import { config } from '../config.js';
import { isDietAllowed, isUseSoon } from '../lib/recipeMatcher.js';
import type { PantryItem, Recipe, Settings } from '../schemas.js';
import { GeminiRecipeGenerator } from './gemini.js';
import { MockRecipeGenerator } from './mock.js';
import { BASIC_MASALE, DraftRecipe, type GenerateInput, type RecipeGenerator } from './types.js';

export { GenerationFailed, type RecipeGenerator } from './types.js';

let generator: RecipeGenerator | null = null;

/** Same switch as photo detection: Gemini once DETECTION_PROVIDER=gemini, else the mock. */
export function getRecipeGenerator(): RecipeGenerator {
  generator ??=
    config.DETECTION_PROVIDER === 'gemini'
      ? new GeminiRecipeGenerator(config.GEMINI_API_KEY, config.GEMINI_MODEL)
      : new MockRecipeGenerator();
  return generator;
}

const norm = (s: string) => s.trim().toLowerCase();

/** Pantry items a recipe may use: everything not expired. */
export function usablePantry(pantry: PantryItem[]): PantryItem[] {
  return pantry.filter((p) => p.freshness !== 'expired');
}

export function buildInput(pantry: PantryItem[], settings: Settings, count: number): GenerateInput {
  const now = Date.now();
  return {
    pantry: usablePantry(pantry).map((p) => ({
      name: norm(p.name),
      hindiName: p.hindiName,
      quantity: p.quantity,
      unit: p.unit,
      useSoon: isUseSoon(p, now),
    })),
    diet: settings.preferences?.diet ?? 'veg',
    allergies: settings.preferences?.allergies ?? [],
    language: settings.language,
    count,
  };
}

/**
 * Fingerprint of what a batch depends on: which items are in the pantry (not how much),
 * diet, allergies and language. Same fingerprint → the saved batch is still right.
 */
export function pantryHash(input: GenerateInput): string {
  const key = {
    v: 1,
    items: [...new Set(input.pantry.map((p) => p.name))].sort(),
    diet: input.diet,
    allergies: input.allergies.map(norm).sort(),
    language: input.language,
  };
  return createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 32);
}

/**
 * Keeps only the AI recipes that follow the rules: valid shape, fits the diet,
 * avoids allergies, and uses nothing outside the pantry except basic masale.
 */
export function cleanDrafts(raw: unknown[], input: GenerateInput): Recipe[] {
  const pantryNames = new Set(input.pantry.map((p) => p.name));
  const masale = new Set<string>(BASIC_MASALE);
  const allergies = input.allergies.map(norm).filter(Boolean);
  const seenTitles = new Set<string>();

  return raw.flatMap((r) => {
    const parsed = DraftRecipe.safeParse(r);
    if (!parsed.success) return [];
    const d = parsed.data;

    const ingredients = d.ingredients.map((i) => {
      const name = norm(i.name);
      // The server decides what counts as a staple, not the AI.
      return { name, quantity: i.quantity?.trim() || undefined, staple: masale.has(name) && !pantryNames.has(name) ? true : undefined };
    });
    const outside = ingredients.some((i) => !pantryNames.has(i.name) && !masale.has(i.name));
    const usesPantry = ingredients.some((i) => pantryNames.has(i.name));
    const allergic = ingredients.some((i) => allergies.some((a) => i.name.includes(a)));
    const title = norm(d.title);
    if (outside || !usesPantry || allergic || seenTitles.has(title)) return [];

    const recipe = { ...d, id: `ai-${randomUUID()}`, ingredients, tags: [...new Set(d.tags.map(norm))] };
    if (!isDietAllowed(recipe, input.diet)) return [];
    seenTitles.add(title);
    return [recipe];
  });
}

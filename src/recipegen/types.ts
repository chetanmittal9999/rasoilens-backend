import { z } from 'zod';

import { DietType, Language, Recipe, RecipeIngredient } from '../schemas.js';

/**
 * Everyday masale and basics every Indian kitchen is assumed to have.
 * The AI may add only these on top of the pantry; they are marked staple (never "missing").
 */
export const BASIC_MASALE = [
  'salt',
  'oil',
  'ghee',
  'water',
  'sugar',
  'turmeric',
  'red chilli powder',
  'coriander powder',
  'garam masala',
  'cumin',
  'mustard seeds',
  'asafoetida',
] as const;

/** One pantry item as the AI sees it. */
export interface GenPantryItem {
  name: string;
  hindiName?: string;
  quantity: number;
  unit: string;
  /** Close to spoiling: the AI should try to use it. */
  useSoon: boolean;
}

export interface GenerateInput {
  pantry: GenPantryItem[];
  diet: z.infer<typeof DietType>;
  allergies: string[];
  language: z.infer<typeof Language>;
  /** How many recipes to ask for. */
  count: number;
  /** Dishes already shown to the user ("show other recipes"); the AI should pick different ones. */
  avoidTitles?: string[];
}

/** A recipe as the AI writes it: no id or photo yet. */
export const DraftRecipe = Recipe.omit({ id: true, imageUrl: true }).extend({
  title: z.string().trim().min(1).max(80),
  hindiTitle: z.string().trim().max(80).optional(),
  timeMinutes: z.number().int().min(1).max(600),
  serves: z.number().int().min(1).max(20),
  tags: z.array(z.string().trim().max(30)).max(8),
  ingredients: z.array(RecipeIngredient.extend({ name: z.string().trim().min(1).max(60) })).min(1).max(25),
  steps: z.array(z.string().trim().min(1).max(400)).min(1).max(15),
});
export type DraftRecipe = z.infer<typeof DraftRecipe>;

/** Writes recipes from a pantry. Returns raw objects; the caller validates them. */
export interface RecipeGenerator {
  readonly name: string;
  generate(input: GenerateInput): Promise<unknown[]>;
}

/** The AI could not produce a usable recipe. Sent to the app as 422. */
export class GenerationFailed extends Error {}

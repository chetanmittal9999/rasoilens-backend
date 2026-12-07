import { z } from 'zod';

/** Same enums as mobile/src/types; keep the two in step. */
export const Freshness = z.enum(['fresh', 'use_soon', 'spoiling', 'expired']);
export const Unit = z.enum(['g', 'kg', 'ml', 'L', 'pcs', 'packet', 'bunch']);
export const Category = z.enum(['vegetables', 'fruits', 'dairy', 'grains', 'spices', 'other']);
export const StorageSpot = z.enum(['fridge', 'freezer', 'door', 'crisper', 'pantry', 'counter']);
export const DietType = z.enum(['veg', 'non_veg', 'eggetarian', 'vegan', 'jain']);
export const Language = z.enum(['en', 'hi', 'hinglish']);
export const AddedVia = z.enum(['scan', 'manual', 'voice']);

const id = z.string().trim().min(1).max(64);
const name = z.string().trim().min(1).max(80);
const isoDate = z.iso.datetime({ offset: true });

export const DetectedItem = z.object({
  name,
  hindiName: z.string().trim().max(80).optional(),
  quantity: z.number().nonnegative().max(100_000),
  unit: Unit,
  category: Category,
  freshness: Freshness,
  confidence: z.number().min(0).max(1),
  storage: StorageSpot.optional(),
});
export type DetectedItem = z.infer<typeof DetectedItem>;

/** What the app's add flows send (scan, quick add, voice, item form). */
export const NewPantryItem = DetectedItem.extend({
  confidence: z.number().min(0).max(1).optional(),
  expiresOn: isoDate.optional(),
  note: z.string().max(500).optional(),
});
export type NewPantryItem = z.infer<typeof NewPantryItem>;

export const PantryItem = z.object({
  id,
  name,
  hindiName: z.string().trim().max(80).optional(),
  quantity: z.number().nonnegative().max(100_000),
  unit: Unit,
  category: Category,
  freshness: Freshness,
  storage: StorageSpot.optional(),
  expiresOn: isoDate.optional(),
  note: z.string().max(500).optional(),
  addedVia: AddedVia,
  addedAt: isoDate,
});
export type PantryItem = z.infer<typeof PantryItem>;

export const PantryItemPatch = PantryItem.omit({ id: true, addedAt: true, addedVia: true })
  .extend({
    // null clears an optional field
    hindiName: z.string().trim().max(80).nullable().optional(),
    storage: StorageSpot.nullable().optional(),
    expiresOn: isoDate.nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  })
  .partial();

export const ShoppingItem = z.object({
  id,
  name,
  label: z.string().trim().min(1).max(120),
  quantity: z.string().trim().max(40).optional(),
  category: Category,
  forRecipe: z.string().trim().max(120).optional(),
  amount: z.number().positive().max(100_000).optional(),
  unit: Unit.optional(),
  done: z.boolean(),
  addedAt: isoDate,
});
export type ShoppingItem = z.infer<typeof ShoppingItem>;

export const NewShoppingItem = ShoppingItem.pick({ name: true, label: true, quantity: true, amount: true, unit: true, category: true, forRecipe: true });

export const Preferences = z.object({
  diet: DietType,
  allergies: z.array(z.string().trim().max(40)).max(30),
  cuisines: z.array(z.string().trim().max(40)).max(30),
});

export const Settings = z.object({
  preferences: Preferences.nullable(),
  language: Language,
  expiryReminders: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;

export const RecipeIngredient = z.object({
  name: z.string(),
  quantity: z.string().optional(),
  optional: z.boolean().optional(),
  /** Everyday item (salt, oil, masalas) assumed to be in every kitchen: shown, never "missing". */
  staple: z.boolean().optional(),
});

export const Recipe = z.object({
  id: z.string(),
  title: z.string(),
  hindiTitle: z.string().optional(),
  timeMinutes: z.number().int().positive(),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  serves: z.number().int().positive(),
  diet: z.array(DietType).min(1),
  tags: z.array(z.string()),
  imageUrl: z.string().optional(),
  ingredients: z.array(RecipeIngredient).min(1),
  steps: z.array(z.string()).min(1),
});
export type Recipe = z.infer<typeof Recipe>;

export const Email = z.email().trim().toLowerCase().max(254);
export const Password = z.string().min(6).max(128);

export const FoodLogEntry = z.object({
  id,
  name,
  quantity: z.number().positive().max(100_000),
  unit: Unit,
  outcome: z.enum(['used', 'wasted']),
  value: z.number().int().min(0).max(10_000_000),
  source: z.enum(['cook', 'manual']),
  at: isoDate,
});
export type FoodLogEntry = z.infer<typeof FoodLogEntry>;

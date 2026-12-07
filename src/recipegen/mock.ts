import type { GenerateInput, RecipeGenerator } from './types.js';

/**
 * Stands in for Gemini until a key is set: builds one plain tadka sabzi from the
 * user's own pantry items (use-soon first), so the whole flow can be built and tested.
 */
export class MockRecipeGenerator implements RecipeGenerator {
  readonly name = 'mock';

  async generate(input: GenerateInput): Promise<unknown[]> {
    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : 800));
    const picked = [...input.pantry].sort((a, b) => Number(b.useSoon) - Number(a.useSoon)).slice(0, 4);
    if (!picked.length) return [];
    const names = picked.map((p) => p.hindiName ?? p.name).join(', ');
    return [
      {
        title: 'Pantry Tadka Sabzi',
        hindiTitle: 'तड़का सब्ज़ी',
        timeMinutes: 20,
        difficulty: 'easy',
        serves: 2,
        diet: [input.diet],
        tags: ['quick', 'lunch', 'dinner'],
        ingredients: [
          ...picked.map((p) => ({ name: p.name, quantity: `${p.quantity} ${p.unit}`, staple: false })),
          { name: 'oil', quantity: '1 chammach', staple: true },
          { name: 'cumin', quantity: '1/2 chammach', staple: true },
          { name: 'turmeric', quantity: '1/4 chammach', staple: true },
          { name: 'red chilli powder', quantity: '1/2 chammach', staple: true },
          { name: 'salt', quantity: 'swad anusar', staple: true },
        ],
        steps: [
          `${names} ko dho kar chhote tukdon mein kaat lo.`,
          'Kadhai mein tel garam karo aur jeera daalo.',
          'Kati hui cheezein daal kar 2 minute bhuno.',
          'Haldi, laal mirch aur namak daal kar mila lo.',
          'Dhak kar 10 minute dheemi aanch par pakao, beech mein chalate raho.',
        ],
      },
    ];
  }
}

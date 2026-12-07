import { z } from 'zod';

import { DietType } from '../schemas.js';
import { BASIC_MASALE, GenerationFailed, type GenerateInput, type RecipeGenerator } from './types.js';

const LANGUAGE_RULE: Record<GenerateInput['language'], string> = {
  en: 'Write "steps" and ingredient "quantity" in simple English.',
  hi: 'Write "steps" and ingredient "quantity" in simple Hindi (Devanagari script).',
  hinglish:
    'Write "steps" and ingredient "quantity" in everyday Hinglish: Hindi in Latin letters, ' +
    'e.g. "Kadhai mein tel garam karo, jeera daalo." and "1 chammach", "swad anusar".',
};

function buildPrompt(input: GenerateInput): string {
  const pantry = input.pantry
    .map((p) => `- ${p.name}${p.hindiName ? ` (${p.hindiName})` : ''}: ${p.quantity} ${p.unit}${p.useSoon ? ' [use soon]' : ''}`)
    .join('\n');
  return `You are the home-cooking assistant of an Indian kitchen app.
Write ${input.count} different, simple, home-style Indian recipes that can be cooked ONLY with the user's pantry below plus basic masale.

Pantry (exact names):
${pantry}

Basic masale the user always has: ${BASIC_MASALE.join(', ')}.

Strict rules:
- Every ingredient must be either a pantry item or a basic masala. Nothing else: no cream, no paneer, no onion unless it is in the pantry.
- Use the exact lowercase pantry / masala names above in "name".
- Mark basic masale with "staple": true. Pantry items get "staple": false.
- Do not use more of an item than the pantry has.
- Prefer items marked [use soon].
- Diet: ${input.diet}. Set "diet" to the diets the recipe fits (from: ${DietType.options.join(', ')}).
  jain means no onion, garlic, potato, carrot, radish, beetroot or other root vegetables.
${input.allergies.length ? `- The user is allergic to: ${input.allergies.join(', ')}. Never use these.\n` : ''}- Each recipe must be a real dish people cook at home, not a random mix. Fewer good recipes beat odd ones.
- "title": short dish name in English letters (e.g. "Aloo Tamatar Sabzi"). "hindiTitle": the same in Devanagari.
- ${LANGUAGE_RULE[input.language]}
- 3 to 8 short steps. "timeMinutes" is the total time. "tags": up to 4 of breakfast, lunch, dinner, snack, quick, healthy, high protein.
${input.avoidTitles?.length ? `- The user has already seen: ${input.avoidTitles.join(', ')}. Suggest different dishes; repeat one only if nothing else is possible.\n` : ''}- If nothing sensible can be cooked, return an empty list.`;
}

/** JSON schema Gemini must follow (OpenAPI subset). */
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    recipes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          hindiTitle: { type: 'STRING' },
          timeMinutes: { type: 'INTEGER' },
          difficulty: { type: 'STRING', enum: ['easy', 'medium', 'hard'] },
          serves: { type: 'INTEGER' },
          diet: { type: 'ARRAY', items: { type: 'STRING', enum: DietType.options } },
          tags: { type: 'ARRAY', items: { type: 'STRING' } },
          ingredients: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                quantity: { type: 'STRING' },
                staple: { type: 'BOOLEAN' },
              },
              required: ['name', 'quantity', 'staple'],
            },
          },
          steps: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['title', 'timeMinutes', 'difficulty', 'serves', 'diet', 'tags', 'ingredients', 'steps'],
      },
    },
  },
  required: ['recipes'],
};

const GeminiReply = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional() }))
    .optional(),
});

/** Google Gemini text generation over its REST API. The key stays on the server. */
export class GeminiRecipeGenerator implements RecipeGenerator {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async generate(input: GenerateInput): Promise<unknown[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: buildPrompt(input) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0.8 },
    });
    const call = () =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        signal: AbortSignal.timeout(40_000),
        body,
      });
    let res = await call();
    // Gemini answers 503 / 429 at busy times; one retry after a short wait usually gets through.
    if (res.status === 503 || res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500));
      res = await call();
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
    }
    const reply = GeminiReply.parse(await res.json());
    const text = reply.candidates?.[0]?.content?.parts.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new GenerationFailed('Gemini returned no answer');
    try {
      return z.object({ recipes: z.array(z.unknown()) }).parse(JSON.parse(text)).recipes;
    } catch {
      throw new GenerationFailed('Gemini returned invalid JSON');
    }
  }
}

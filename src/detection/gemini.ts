import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { Category, DetectedItem, Freshness, StorageSpot, Unit } from '../schemas.js';
import { DetectionFailed, type Detector } from './types.js';

/** Canonical names the app's pantry and recipes use; the detector should prefer these. */
const KNOWN_NAMES: string[] = JSON.parse(readFileSync(new URL('../db/ingredients.json', import.meta.url), 'utf8')).map(
  (i: { name: string }) => i.name,
);

const PROMPT = `You are the ingredient detector of an Indian kitchen app.
Look at the photo (fridge, pantry shelf, counter, masala box, etc.) and list every distinct food item you can see.

Rules:
- "name": common English name, lowercase, singular (e.g. "tomato", "green chilli", "paneer", "toor dal").
- "hindiName": the everyday Hindi name in Latin letters (e.g. "Tamatar", "Hari Mirch"), if one exists.
- "quantity" + "unit": your best estimate. Use pcs for countable items, g/kg for loose dry goods,
  ml/L for liquids, bunch for leafy greens, packet for sealed packs.
- "category": vegetables, fruits, dairy, grains, spices or other.
- "freshness": fresh, use_soon (slightly wilted / ripe), spoiling (visibly going bad) or expired.
- "confidence": 0..1, how sure you are of the identification. Use < 0.7 when unsure (e.g. methi vs palak).
- Skip non-food objects, utensils and anything you cannot identify.
- If the photo is too dark or blurry to identify anything, return an empty list.
- When an item is one of these, use exactly this name: ${KNOWN_NAMES.join(', ')}.`;

/** JSON schema Gemini must follow (OpenAPI subset). */
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          hindiName: { type: 'STRING' },
          quantity: { type: 'NUMBER' },
          unit: { type: 'STRING', enum: Unit.options },
          category: { type: 'STRING', enum: Category.options },
          freshness: { type: 'STRING', enum: Freshness.options },
          confidence: { type: 'NUMBER' },
          storage: { type: 'STRING', enum: StorageSpot.options },
        },
        required: ['name', 'quantity', 'unit', 'category', 'freshness', 'confidence'],
      },
    },
  },
  required: ['items'],
};

const GeminiReply = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional() }))
    .optional(),
});

/** Google Gemini vision over its REST API. The key stays on the server. */
export class GeminiDetector implements Detector {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async detect(image: Buffer, mimeType: string): Promise<DetectedItem[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: PROMPT }, { inlineData: { mimeType, data: image.toString('base64') } }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0.2 },
    });
    const call = () =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        signal: AbortSignal.timeout(45_000),
        body,
      });
    let res = await call();
    // Gemini answers 503 / 429 at busy times (brief demand spikes); retry twice with a growing wait.
    for (const wait of [1500, 3000]) {
      if (res.status !== 503 && res.status !== 429) break;
      await new Promise((r) => setTimeout(r, wait));
      res = await call();
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
    }
    const reply = GeminiReply.parse(await res.json());
    const text = reply.candidates?.[0]?.content?.parts.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new DetectionFailed('Gemini returned no answer');

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new DetectionFailed('Gemini returned invalid JSON');
    }
    const items = z.object({ items: z.array(z.unknown()) }).parse(raw).items;
    // Keep the items that validate; drop any malformed one rather than failing the whole scan.
    return items.flatMap((it) => {
      const parsed = DetectedItem.safeParse(it);
      if (!parsed.success) return [];
      const d = parsed.data;
      return [{ ...d, name: d.name.toLowerCase(), confidence: Math.min(1, Math.max(0, d.confidence)) }];
    });
  }
}

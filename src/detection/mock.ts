import type { DetectedItem } from '../schemas.js';
import type { Detector } from './types.js';

const SAMPLE_FRIDGE: DetectedItem[] = [
  { name: 'tomato', hindiName: 'Tamatar', quantity: 4, unit: 'pcs', category: 'vegetables', freshness: 'fresh', confidence: 0.94 },
  { name: 'spinach', hindiName: 'Palak', quantity: 1, unit: 'bunch', category: 'vegetables', freshness: 'use_soon', confidence: 0.81 },
  { name: 'paneer', hindiName: 'Paneer', quantity: 200, unit: 'g', category: 'dairy', freshness: 'use_soon', confidence: 0.88 },
  { name: 'milk', hindiName: 'Doodh', quantity: 1, unit: 'L', category: 'dairy', freshness: 'fresh', confidence: 0.92 },
  { name: 'onion', hindiName: 'Pyaaz', quantity: 3, unit: 'pcs', category: 'vegetables', freshness: 'fresh', confidence: 0.9 },
  { name: 'green chilli', hindiName: 'Hari Mirch', quantity: 6, unit: 'pcs', category: 'vegetables', freshness: 'fresh', confidence: 0.58 },
  { name: 'banana', hindiName: 'Kela', quantity: 3, unit: 'pcs', category: 'fruits', freshness: 'spoiling', confidence: 0.86 },
];

/**
 * Returns the same sample items for every photo. Used until a Gemini key is set,
 * so the whole scan flow can be built and tested without spending AI quota.
 */
export class MockDetector implements Detector {
  readonly name = 'mock';

  async detect(): Promise<DetectedItem[]> {
    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : 800));
    return SAMPLE_FRIDGE.map((i) => ({ ...i }));
  }
}

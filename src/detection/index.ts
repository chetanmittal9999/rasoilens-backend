import { config } from '../config.js';
import { GeminiDetector } from './gemini.js';
import { MockDetector } from './mock.js';
import type { Detector } from './types.js';

export { DetectionFailed, type Detector } from './types.js';

let detector: Detector | null = null;

/** Picked from DETECTION_PROVIDER; built once. */
export function getDetector(): Detector {
  detector ??=
    config.DETECTION_PROVIDER === 'gemini'
      ? new GeminiDetector(config.GEMINI_API_KEY, config.GEMINI_MODEL)
      : new MockDetector();
  return detector;
}

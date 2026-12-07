import type { DetectedItem } from '../schemas.js';

/** Every detector takes the photo bytes and returns the items it saw. */
export interface Detector {
  readonly name: string;
  detect(image: Buffer, mimeType: string): Promise<DetectedItem[]>;
}

/** The detector could not read the photo (blurry, dark, not food). Sent to the app as 422. */
export class DetectionFailed extends Error {}

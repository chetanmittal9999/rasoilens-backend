import { Router } from 'express';
import multer from 'multer';

import { config } from '../config.js';
import { DetectionFailed, getDetector } from '../detection/index.js';
import { pool } from '../db/pool.js';
import { logScan, scansInLastHour } from '../db/repo.js';
import { uid } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';

export const detectRouter = Router();

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const UNSUPPORTED = () => new HttpError(415, 'unsupported_image', 'Send a JPEG, PNG, WebP or HEIC photo');

// Some clients (Expo's fetch with a file Blob) send no type or application/octet-stream,
// so the real type is read from the file's first bytes below.
const ACCEPTED_DECLARED = /^(image\/|application\/octet-stream$|$)/;

/** Image type from the file signature, or null if it is not a supported photo. */
function sniffImageType(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(b.toString('ascii', 8, 12)))
    return 'image/heic';
  return null;
}

// Memory storage: the photo is never written to disk and is gone once the request ends.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ACCEPTED_DECLARED.test(file.mimetype ?? '')) cb(null, true);
    else cb(UNSUPPORTED());
  },
});

/**
 * POST /api/detect, multipart form with one file field "photo".
 * Returns { items: DetectedItem[], provider } sorted least-confident first,
 * so the review screen shows the guesses to double-check at the top.
 */
detectRouter.post('/', async (req, res) => {
  const userId = uid(req);
  if ((await scansInLastHour(pool, userId)) >= config.DETECT_LIMIT_PER_HOUR) {
    throw new HttpError(429, 'limit_reached', 'Scan limit reached, try again in a while');
  }

  await new Promise<void>((resolve, reject) =>
    upload.single('photo')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        reject(new HttpError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'bad_upload', err.message));
      } else if (err) reject(err);
      else resolve();
    }),
  );
  if (!req.file) throw new HttpError(400, 'no_photo', 'Attach the photo in the "photo" field');
  const mimeType = sniffImageType(req.file.buffer);
  if (!mimeType) throw UNSUPPORTED();

  const detector = getDetector();
  let items;
  try {
    items = await detector.detect(req.file.buffer, mimeType);
  } catch (err) {
    if (err instanceof DetectionFailed) throw new HttpError(422, 'no_items', err.message);
    console.error('detection failed', err);
    throw new HttpError(502, 'detector_unavailable', 'Detection service failed, try again');
  }

  await logScan(pool, userId, detector.name, items.length);
  if (!items.length) throw new HttpError(422, 'no_items', 'No food items found in this photo');

  items.sort((a, b) => a.confidence - b.confidence);
  res.json({ items, provider: detector.name });
});

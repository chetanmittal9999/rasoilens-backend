/**
 * Free recipe photos from the Wikimedia projects (Wikipedia articles, then Commons),
 * with strict name matching so a dish never gets a look-alike's or a non-veg photo.
 * Used by the bulk script (src/db/find-recipe-images.ts) and for AI recipes as they are made.
 */
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const THUMB = 640;

export interface RecipeImage {
  imageUrl: string;
  /** Page the photo came from (Wikipedia article or Commons file page). */
  source: string;
}

interface Page {
  title: string;
  missing?: boolean;
  thumbnail?: { source: string };
  imageinfo?: { thumburl?: string; descriptionurl?: string; mime?: string }[];
}
interface QueryResult {
  pages: Page[];
  redirects: { from: string; to: string }[];
  normalized: { from: string; to: string }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- Matching ---------- */

export const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.(jpe?g|png|webp)$/i, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Spelling families recipe names and Wikimedia titles use for the same thing. */
const SAME: Record<string, string> = {
  vegetable: 'veg',
  ladoo: 'laddu',
  ladu: 'laddu',
  chaat: 'chat',
  sabzi: 'sabji',
  dal: 'daal',
  momo: 'momos',
};
export const canon = (w: string) => SAME[w] ?? w;

/** Words that don't change which dish it is ("Rajma Masala" is the "Rajma" article). */
const GENERIC = new Set(['veg', 'masala', 'curry', 'sabji', 'fry', 'ki', 'ka', 'ke', 'di', 'recipe', 'style', 'indian']);

/** Never show these on a recipe whose name doesn't include them. */
const NON_VEG = new Set(['chicken', 'mutton', 'fish', 'egg', 'eggs', 'prawn', 'prawns', 'shrimp', 'beef', 'pork', 'meat', 'lamb', 'keema', 'goat', 'bacon', 'ham']);

export const keyWords = (title: string) => words(title).map(canon).filter((w) => !GENERIC.has(w));

function vegSafe(recipeTitle: string, other: string): boolean {
  const r = new Set(words(recipeTitle));
  return words(other).every((w) => !NON_VEG.has(w) || r.has(w));
}

/**
 * Same dish (Wikipedia): every word of the article title is in the recipe name, and every
 * key word of the recipe name is in the article title. So "Malai Kofta" never takes the
 * "Kofta" photo, and "Aloo Paratha" never takes plain "Paratha".
 */
export function articleFits(recipeTitle: string, articleTitle: string): boolean {
  // "Baati (garment)", "Pongal (festival)": a qualifier that isn't about food means another subject.
  const qualifier = /\(([^)]*)\)/.exec(articleTitle)?.[1];
  if (qualifier && !/dish|food|confection|snack|bread|drink|curry|sweet|dessert|beverage/i.test(qualifier)) return false;
  const rs = new Set(words(recipeTitle).map(canon));
  const a = words(articleTitle).map(canon);
  const as = new Set(a);
  return a.length > 0 && a.every((w) => rs.has(w)) && keyWords(recipeTitle).every((w) => as.has(w)) && vegSafe(recipeTitle, articleTitle);
}

/** Commons file names carry extra words ("Kadhi pakora at home.jpg"), so only the recipe's key words must be there. */
export function fileFits(recipeTitle: string, fileTitle: string): boolean {
  const fs = new Set(words(fileTitle.replace(/^File:/, '')).map(canon));
  const keys = keyWords(recipeTitle);
  return keys.length > 0 && keys.every((w) => fs.has(w)) && vegSafe(recipeTitle, fileTitle);
}

/** The photo's own file name, e.g. "Chicken_Manchurian.jpg": an article can lead with a non-veg version of a veg dish. */
const fileName = (url: string) => decodeURIComponent(url.split('?')[0].split('/').pop() ?? '').replace(/^\d+px-/, '').replace(/_/g, ' ');

/** Recipes whose only matches are known to be wrong (e.g. a meat lasagna); they keep the placeholder. */
export const SKIP = new Set([
  'vegetable-lasagna',
  'mango-lassi',
  'mix-veg',
  'mushroom-masala',
  'nimbu-pani',
  'fruit-custard',
  'tomato-rice',
  'besan-ladoo',
  'beetroot-juice',
  'raw-banana-fry',
  'sweet-potato-chaat',
  'pakhala-bhata',
  'baati',
  'jackfruit-curry',
  'pongal',
  'vegetable-quesadilla',
  'dalma',
  'besara',
  'aloo-posto',
  'vegetable-biryani',
]);

/** Photos only: no maps, logos or diagrams. */
const isPhoto = (url: string) => /\.(jpe?g|webp)(\/|\?|$)/i.test(url) || /\.jpe?g\/\d+px-/i.test(url);

/* ---------- API ---------- */

export interface QueryOptions {
  /** Times to wait and retry on a 429. The bulk script retries; a live request does not. */
  retries?: number;
  signal?: AbortSignal;
}

async function query(api: string, params: Record<string, string>, opts: QueryOptions = {}): Promise<QueryResult> {
  const url = `${api}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`;
  const retries = opts.retries ?? 5;
  for (let attempt = 0; ; attempt++) {
    // Wikimedia asks API clients to identify themselves.
    const res = await fetch(url, { headers: { 'User-Agent': 'RasoiLensRecipeImages/1.0 (recipe photo lookup)' }, signal: opts.signal });
    if (res.status === 429 && attempt < retries) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 3000 * 2 ** attempt;
      console.log(`  rate limited, waiting ${Math.round(wait / 1000)}s…`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { query?: Partial<QueryResult> };
    return { pages: body.query?.pages ?? [], redirects: body.query?.redirects ?? [], normalized: body.query?.normalized ?? [] };
  }
}

const PAGE_IMAGE = { prop: 'pageimages', piprop: 'thumbnail', pithumbsize: String(THUMB), redirects: '1' };
const articleUrl = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
const sentenceCase = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();

/** 1. Articles named like the recipes, 25 recipes (50 titles) per request. */
export async function byTitle(batch: { id: string; title: string }[], opts: QueryOptions = {}): Promise<Map<string, RecipeImage>> {
  const asked = [...new Set(batch.flatMap((r) => [r.title, sentenceCase(r.title)]))];
  const { pages, redirects, normalized } = await query(WIKIPEDIA, { titles: asked.join('|'), ...PAGE_IMAGE }, opts);
  const follow = (t: string) => {
    const n = normalized.find((x) => x.from === t)?.to ?? t;
    return redirects.find((x) => x.from === n)?.to ?? n;
  };
  const found = new Map(pages.map((p) => [p.title, p]));
  const out = new Map<string, RecipeImage>();
  for (const r of batch) {
    for (const t of [r.title, sentenceCase(r.title)]) {
      const p = found.get(follow(t));
      if (p && !p.missing && p.thumbnail && isPhoto(p.thumbnail.source) && articleFits(r.title, p.title) && vegSafe(r.title, fileName(p.thumbnail.source))) {
        out.set(r.id, { imageUrl: p.thumbnail.source, source: articleUrl(p.title) });
        break;
      }
    }
  }
  return out;
}

/** 2. Wikipedia search. */
export async function bySearch(title: string, opts: QueryOptions = {}): Promise<RecipeImage | null> {
  const { pages } = await query(WIKIPEDIA, { generator: 'search', gsrsearch: title, gsrlimit: '5', gsrnamespace: '0', ...PAGE_IMAGE }, opts);
  const p = pages.find(
    (x) => x.thumbnail && isPhoto(x.thumbnail.source) && articleFits(title, x.title) && vegSafe(title, fileName(x.thumbnail.source)),
  );
  return p?.thumbnail ? { imageUrl: p.thumbnail.source, source: articleUrl(p.title) } : null;
}

/** 3. Wikimedia Commons photos. */
export async function byCommons(title: string, opts: QueryOptions = {}): Promise<RecipeImage | null> {
  const { pages } = await query(COMMONS, {
    generator: 'search',
    gsrsearch: `${title} filetype:bitmap`,
    gsrlimit: '10',
    gsrnamespace: '6',
    prop: 'imageinfo',
    iiprop: 'url|mime',
    iiurlwidth: String(THUMB),
  }, opts);
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (info?.thumburl && info.mime === 'image/jpeg' && fileFits(title, p.title)) {
      return { imageUrl: info.thumburl, source: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}` };
    }
  }
  return null;
}

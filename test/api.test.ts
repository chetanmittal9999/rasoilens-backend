/**
 * End-to-end API tests against a real Postgres database (rasoilens_test).
 * Run: npm test   (needs: createdb rasoilens_test)
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://localhost:5432/rasoilens_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.DETECTION_PROVIDER = 'mock';
process.env.DETECT_LIMIT_PER_HOUR = '3';

const { createApp } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { migrate } = await import('../src/db/migrate.js');
const { seed } = await import('../src/db/seed.js');
const { cleanDrafts } = await import('../src/recipegen/index.js');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function call(method: string, path: string, opts: { token?: string; body?: unknown; form?: FormData } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const photo = () => {
  const form = new FormData();
  form.append('photo', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'fridge.jpg');
  return form;
};

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(() => {});
  await seed(() => {});
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  server.close();
  await pool.end();
});

describe('RasoiLens API', () => {
  let token = '';

  test('health', async () => {
    const r = await call('GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
  });

  test('signup, duplicate email, login, me', async () => {
    const s = await call('POST', '/auth/signup', { body: { name: 'Asha', email: 'Asha@Example.com', password: 'secret1' } });
    assert.equal(s.status, 201);
    assert.equal(s.body.user.email, 'asha@example.com');
    assert.equal(s.body.settings.preferences, null);
    assert.ok(s.body.token);

    const dup = await call('POST', '/auth/signup', { body: { name: 'X', email: 'asha@example.com', password: 'secret1' } });
    assert.equal(dup.status, 409);

    const bad = await call('POST', '/auth/login', { body: { email: 'asha@example.com', password: 'wrong!!' } });
    assert.equal(bad.status, 401);

    const ok = await call('POST', '/auth/login', { body: { email: 'ASHA@example.com', password: 'secret1' } });
    assert.equal(ok.status, 200);
    token = ok.body.token;

    const me = await call('GET', '/auth/me', { token });
    assert.equal(me.body.user.name, 'Asha');
  });

  test('rejects bad input and missing token', async () => {
    assert.equal((await call('POST', '/auth/signup', { body: { name: '', email: 'nope', password: '1' } })).status, 400);
    assert.equal((await call('GET', '/pantry')).status, 401);
    assert.equal((await call('GET', '/pantry', { token: 'garbage' })).status, 401);
  });

  test('settings', async () => {
    const r = await call('PUT', '/settings', {
      token,
      body: { preferences: { diet: 'veg', allergies: [], cuisines: ['north indian'] }, language: 'en' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.language, 'en');
    assert.equal(r.body.expiryReminders, true);
    assert.equal(r.body.preferences.diet, 'veg');
  });

  test('pantry add merges same name + unit, update, delete, replace', async () => {
    const add = await call('POST', '/pantry', {
      token,
      body: {
        via: 'scan',
        items: [
          { name: 'Spinach', quantity: 1, unit: 'bunch', category: 'vegetables', freshness: 'use_soon', storage: 'fridge' },
          { name: 'paneer', quantity: 200, unit: 'g', category: 'dairy', freshness: 'fresh' },
        ],
      },
    });
    assert.equal(add.status, 201);
    assert.equal(add.body.items.length, 2);

    const again = await call('POST', '/pantry', {
      token,
      body: { via: 'manual', items: [{ name: 'paneer', quantity: 100, unit: 'g', category: 'dairy', freshness: 'use_soon' }] },
    });
    const paneer = again.body.items.find((i: { name: string }) => i.name === 'paneer');
    assert.equal(again.body.items.length, 2);
    assert.equal(paneer.quantity, 300);
    assert.equal(paneer.freshness, 'use_soon');
    assert.deepEqual(again.body.touched, [paneer.id]);

    const patched = await call('PATCH', `/pantry/${paneer.id}`, { token, body: { quantity: 50, note: 'half block' } });
    assert.equal(patched.body.quantity, 50);
    assert.equal(patched.body.note, 'half block');

    const cleared = await call('PATCH', `/pantry/${paneer.id}`, { token, body: { note: null } });
    assert.equal(cleared.body.note, undefined);

    assert.equal((await call('DELETE', `/pantry/${paneer.id}`, { token })).status, 204);
    assert.equal((await call('DELETE', `/pantry/${paneer.id}`, { token })).status, 404);

    const now = new Date().toISOString();
    const replaced = await call('PUT', '/pantry', {
      token,
      body: {
        items: [
          { id: 'local-1', name: 'tomato', quantity: 4, unit: 'pcs', category: 'vegetables', freshness: 'fresh', addedVia: 'manual', addedAt: now },
        ],
      },
    });
    assert.deepEqual(replaced.body.items.map((i: { id: string }) => i.id), ['local-1']);
  });

  test('users cannot see each other’s data', async () => {
    const other = await call('POST', '/auth/signup', { body: { name: 'Ravi', email: 'ravi@example.com', password: 'secret2' } });
    const list = await call('GET', '/pantry', { token: other.body.token });
    assert.deepEqual(list.body.items, []);
    assert.equal((await call('DELETE', '/pantry/local-1', { token: other.body.token })).status, 404);
  });

  test('shopping: dedupe open rows by name, amount, tick, clear done, remove by name', async () => {
    const a = await call('POST', '/shopping', { token, body: { name: 'Cream', label: 'Cream (Malai)', category: 'dairy', forRecipe: 'Palak Paneer' } });
    assert.equal(a.status, 201);
    // Adding an open item again reuses the row and takes the new amount.
    const same = await call('POST', '/shopping', { token, body: { name: 'cream', label: 'Cream', category: 'dairy', amount: 200, unit: 'ml', quantity: '200ml' } });
    assert.equal(same.body.id, a.body.id);
    assert.equal(same.body.amount, 200);
    assert.equal(same.body.unit, 'ml');

    // A ticked row is already bought, so adding again makes a new open row.
    await call('PATCH', `/shopping/${a.body.id}`, { token, body: { done: true } });
    const again = await call('POST', '/shopping', { token, body: { name: 'cream', label: 'Cream', category: 'dairy' } });
    assert.notEqual(again.body.id, a.body.id);
    assert.equal(again.body.done, false);

    await call('POST', '/shopping', { token, body: { name: 'garlic', label: 'Garlic', category: 'vegetables' } });
    await call('PATCH', `/shopping/${again.body.id}`, { token, body: { done: true } });
    assert.equal((await call('DELETE', '/shopping?done=true', { token })).body.deleted, 2);
    assert.equal((await call('DELETE', '/shopping?name=garlic', { token })).body.deleted, 1);
    assert.deepEqual((await call('GET', '/shopping', { token })).body.items, []);
  });

  test('favorites and cooked log', async () => {
    await call('PUT', '/favorites/palak-paneer', { token });
    await call('PUT', '/favorites/palak-paneer', { token });
    assert.deepEqual((await call('GET', '/favorites', { token })).body.recipeIds, ['palak-paneer']);
    await call('DELETE', '/favorites/palak-paneer', { token });
    assert.deepEqual((await call('GET', '/favorites', { token })).body.recipeIds, []);

    const c = await call('POST', '/cooked', { token, body: { recipeId: 'dal-tadka' } });
    assert.equal(c.status, 201);
    const sync = await call('GET', '/sync', { token });
    assert.equal(sync.body.cooked.length, 1);
    assert.equal(sync.body.settings.language, 'en');
  });

  test('recipes list, detail and matches', async () => {
    const list = await call('GET', '/recipes');
    assert.equal(list.body.recipes.length, 7);
    const one = await call('GET', '/recipes/palak-paneer');
    assert.equal(one.body.title, 'Palak Paneer');
    assert.equal((await call('GET', '/recipes/nope')).status, 404);

    const m = await call('GET', '/recipes/matches', { token });
    assert.equal(m.status, 200);
    assert.ok(m.body.matches.every((x: { have: string[] }) => x.have.length > 0));
    assert.ok(m.body.matches.some((x: { have: string[] }) => x.have.includes('tomato')));
  });

  test('AI recipes: generate from pantry, saved, reused until pantry changes', async () => {
    const before = await call('GET', '/recipes/ai', { token });
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.recipes, []);
    assert.equal(before.body.current, false);

    const gen = await call('POST', '/recipes/ai/generate', { token, body: {} });
    assert.equal(gen.status, 200);
    assert.equal(gen.body.generated, true);
    assert.equal(gen.body.recipes.length, 1);
    const r = gen.body.recipes[0];
    assert.ok(r.id.startsWith('ai-'));
    assert.equal(r.aiGenerated, true);
    assert.ok(r.ingredients.some((i: { name: string; staple?: boolean }) => i.name === 'tomato' && !i.staple));
    assert.ok(r.ingredients.some((i: { name: string; staple?: boolean }) => i.name === 'salt' && i.staple));

    // Same pantry: the saved batch comes back, no new AI call.
    const again = await call('POST', '/recipes/ai/generate', { token, body: {} });
    assert.equal(again.body.generated, false);
    assert.deepEqual(again.body.recipes.map((x: { id: string }) => x.id), [r.id]);
    assert.equal((await call('GET', '/recipes/ai', { token })).body.current, true);

    // Pantry changed: the saved batch is marked stale.
    await call('POST', '/pantry', {
      token,
      body: { via: 'manual', items: [{ name: 'potato', quantity: 3, unit: 'pcs', category: 'vegetables', freshness: 'fresh' }] },
    });
    assert.equal((await call('GET', '/recipes/ai', { token })).body.current, false);

    const forced = await call('POST', '/recipes/ai/generate', { token, body: { force: true } });
    assert.equal(forced.body.generated, true);
    assert.equal(forced.body.recipes.length, 2);

    const empty = await call('POST', '/auth/signup', { body: { name: 'Meena', email: 'meena@example.com', password: 'secret3' } });
    const none = await call('POST', '/recipes/ai/generate', { token: empty.body.token, body: {} });
    assert.equal(none.status, 422);
    assert.equal(none.body.error, 'empty_pantry');
    assert.equal((await call('GET', '/recipes/ai')).status, 401);
  });

  test('AI recipes: drafts outside the rules are dropped', () => {
    const input = {
      pantry: [{ name: 'tomato', quantity: 4, unit: 'pcs', useSoon: false }, { name: 'egg', quantity: 6, unit: 'pcs', useSoon: false }],
      diet: 'veg' as const,
      allergies: ['peanut'],
      language: 'en' as const,
      count: 3,
    };
    const base = { timeMinutes: 15, difficulty: 'easy', serves: 2, diet: ['veg'], tags: ['Quick'], steps: ['Cook it.'] };
    const kept = cleanDrafts(
      [
        { ...base, title: 'Tamatar Chutney', ingredients: [{ name: 'Tomato', quantity: '4' }, { name: 'salt', staple: false }] },
        { ...base, title: 'Tamatar Chutney', ingredients: [{ name: 'tomato' }] }, // duplicate title
        { ...base, title: 'Paneer Tomato', ingredients: [{ name: 'tomato' }, { name: 'paneer' }] }, // not in pantry
        { ...base, title: 'Peanut Chutney', ingredients: [{ name: 'tomato' }, { name: 'peanut' }] }, // allergy
        { ...base, title: 'Egg Curry', diet: ['eggetarian'], ingredients: [{ name: 'egg' }, { name: 'salt' }] }, // diet
        { ...base, title: 'Plain Salt', ingredients: [{ name: 'salt' }] }, // uses no pantry item
        { title: 'Broken' },
      ],
      input,
    );
    assert.deepEqual(kept.map((k) => k.title), ['Tamatar Chutney']);
    assert.deepEqual(kept[0].ingredients, [
      { name: 'tomato', quantity: '4', staple: undefined },
      { name: 'salt', quantity: undefined, staple: true },
    ]);
    assert.deepEqual(kept[0].tags, ['quick']);
  });


  test('detect: mock items, no photo, wrong type, rate limit', async () => {
    const r = await call('POST', '/detect', { token, form: photo() });
    assert.equal(r.status, 200);
    assert.equal(r.body.provider, 'mock');
    assert.ok(r.body.items.length > 0);
    assert.ok(r.body.items[0].confidence <= r.body.items.at(-1).confidence);

    assert.equal((await call('POST', '/detect', { token, form: new FormData() })).status, 400);

    const txt = new FormData();
    txt.append('photo', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
    assert.equal((await call('POST', '/detect', { token, form: txt })).status, 415);

    // No declared type (Expo's file Blob): accepted when the bytes are a real JPEG, refused otherwise.
    const untyped = new FormData();
    untyped.append('photo', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])]), 'scan.jpg');
    assert.equal((await call('POST', '/detect', { token, form: untyped })).status, 200);
    const fake = new FormData();
    fake.append('photo', new Blob(['not an image'], { type: 'image/jpeg' }), 'scan.jpg');
    assert.equal((await call('POST', '/detect', { token, form: fake })).status, 415);

    await call('POST', '/detect', { token, form: photo() });
    const limited = await call('POST', '/detect', { token, form: photo() });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error, 'limit_reached');
  });

  test('food log: replace, list, in sync, validation', async () => {
    const entries = [
      { id: 'f1', name: 'Paneer', quantity: 150, unit: 'g', outcome: 'used', value: 60, source: 'cook', at: '2026-12-01T10:00:00.000Z' },
      { id: 'f2', name: 'spinach', quantity: 250, unit: 'g', outcome: 'wasted', value: 15, source: 'manual', at: '2026-12-02T10:00:00.000Z' },
    ];
    const put = await call('PUT', '/food-log', { token, body: { entries } });
    assert.equal(put.status, 200);
    assert.equal(put.body.entries.length, 2);
    assert.equal(put.body.entries[0].name, 'paneer');
    assert.equal(put.body.entries[0].quantity, 150);
    const sync = await call('GET', '/sync', { token });
    assert.deepEqual(sync.body.foodLog.map((e: { outcome: string }) => e.outcome), ['used', 'wasted']);
    const bad = await call('PUT', '/food-log', { token, body: { entries: [{ ...entries[0], outcome: 'eaten' }] } });
    assert.equal(bad.status, 400);
  });

  test('delete account removes all data', async () => {
    assert.equal((await call('DELETE', '/auth/me', { token })).status, 204);
    assert.equal((await call('GET', '/auth/me', { token })).status, 401);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM pantry_items WHERE id = 'local-1'");
    assert.equal(rows[0].n, 0);
    const log = await pool.query("SELECT count(*)::int AS n FROM food_log WHERE id = 'f1'");
    assert.equal(log.rows[0].n, 0);
  });
});

# RasoiLens backend

Node + Express + TypeScript API on PostgreSQL. The Expo app in `../mobile` talks to it.

## Setup (once)

```bash
cd backend
npm install
createdb rasoilens            # Postgres must be running (brew services start postgresql@17)
cp .env.example .env          # then set JWT_SECRET (a long random string)
npm run db:setup              # creates tables + loads recipes
```

## Run

```bash
npm run dev                   # http://localhost:4000, restarts on save
```

Then in another terminal `cd ../mobile && npx expo start`. The app finds the API
on the same Mac at port 4000 automatically (simulator, web, or a phone on the same Wi-Fi).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API with auto-reload |
| `npm run db:migrate` | Applies new files in `migrations/` |
| `npm run db:seed` | Upserts recipes from `src/db/recipes.json` |
| `npm test` | API tests against the `rasoilens_test` database (`createdb rasoilens_test` once) |
| `npm run build` / `npm start` | Compile to `dist/` and run it (production) |

## Real photo detection

Detection is `mock` (same sample items for every photo) until you set in `.env`:

```
DETECTION_PROVIDER=gemini
GEMINI_API_KEY=<key from https://aistudio.google.com>
```

The key stays on the server; the app never sees it. Photos are processed in
memory and never saved.

## API

All routes are under `/api`. Routes marked 🔒 need `Authorization: Bearer <token>`.

| Method & path | |
|---|---|
| `GET /health` | DB check |
| `POST /auth/signup` `{name, email, password}` | → `{token, user, settings}` |
| `POST /auth/login` `{email, password}` | → `{token, user, settings}` |
| `GET /auth/me` 🔒 · `DELETE /auth/me` 🔒 | current user · delete account and all data |
| `GET /sync` 🔒 | settings, pantry, shopping, favorites, cooked in one call |
| `GET/PUT /settings` 🔒 | `{preferences, language, expiryReminders}` |
| `GET /pantry` 🔒 | list |
| `POST /pantry` 🔒 `{items, via}` | add; same name + unit merges |
| `PUT /pantry` 🔒 `{items}` | replace all (app sync / undo) |
| `PATCH /pantry/:id` · `DELETE /pantry/:id` · `POST /pantry/delete {ids}` 🔒 | edit / remove |
| `GET/POST/PUT /shopping` 🔒 | list / add (dedupes by name) / replace all |
| `PATCH /shopping/:id` · `DELETE /shopping/:id` · `DELETE /shopping?done=true` · `?name=` 🔒 | tick, remove, clear |
| `GET/PUT /favorites` · `PUT/DELETE /favorites/:recipeId` 🔒 | hearts |
| `GET/POST/PUT /cooked` 🔒 | cooking log |
| `GET /recipes` · `GET /recipes/:id` | catalogue (public) |
| `GET /recipes/matches?limit=10` 🔒 | best recipes for the user's pantry + diet |
| `POST /detect` 🔒 multipart `photo` | → `{items, provider}`; 422 no items, 429 limit |

## How the app syncs

The app stays offline-first: screens write to local stores, and
`mobile/src/services/sync.ts` uploads a changed collection about a second later
(`PUT` replaces it). On start and when the app returns to the foreground it
pushes pending changes, then pulls `/sync`. Last write wins per collection.

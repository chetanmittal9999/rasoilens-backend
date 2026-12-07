-- RasoiLens initial schema.
-- Client-generated ids (text) are kept for pantry and shopping rows so the app can
-- work offline and sync later; they are unique per user, not globally.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE user_settings (
  user_id          uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- { diet, allergies[], cuisines[] }; NULL until the user finishes the preferences screen.
  preferences      jsonb,
  language         text NOT NULL DEFAULT 'hinglish' CHECK (language IN ('en', 'hi', 'hinglish')),
  expiry_reminders boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recipes (
  id           text PRIMARY KEY,
  title        text NOT NULL,
  hindi_title  text,
  time_minutes integer NOT NULL CHECK (time_minutes > 0),
  difficulty   text NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  serves       integer NOT NULL CHECK (serves > 0),
  diet         text[] NOT NULL,
  tags         text[] NOT NULL DEFAULT '{}',
  image_url    text,
  -- [{ name, quantity?, optional? }]
  ingredients  jsonb NOT NULL,
  -- ["step 1", ...]
  steps        jsonb NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pantry_items (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text NOT NULL,
  hindi_name text,
  quantity   numeric NOT NULL CHECK (quantity >= 0),
  unit       text NOT NULL CHECK (unit IN ('g', 'kg', 'ml', 'L', 'pcs', 'packet', 'bunch')),
  category   text NOT NULL CHECK (category IN ('vegetables', 'fruits', 'dairy', 'grains', 'spices', 'other')),
  freshness  text NOT NULL CHECK (freshness IN ('fresh', 'use_soon', 'spoiling', 'expired')),
  storage    text CHECK (storage IN ('fridge', 'freezer', 'door', 'crisper', 'pantry', 'counter')),
  expires_on timestamptz,
  note       text,
  added_via  text NOT NULL CHECK (added_via IN ('scan', 'manual', 'voice')),
  added_at   timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX pantry_items_expiry_idx ON pantry_items (user_id, expires_on);

CREATE TABLE shopping_items (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text NOT NULL,
  label      text NOT NULL,
  quantity   text,
  category   text NOT NULL CHECK (category IN ('vegetables', 'fruits', 'dairy', 'grains', 'spices', 'other')),
  for_recipe text,
  done       boolean NOT NULL DEFAULT false,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

-- No foreign key to recipes: the app may favourite a bundled recipe the server
-- has not been seeded with yet.
CREATE TABLE favorites (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipe_id  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, recipe_id)
);

CREATE TABLE cooked_log (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipe_id text NOT NULL,
  cooked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cooked_log_user_idx ON cooked_log (user_id, cooked_at DESC);

-- One row per scan request: kept for rate limiting and the "detection edit rate"
-- metric in the spec. The photo itself is never stored.
CREATE TABLE scans (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider    text NOT NULL,
  item_count  integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scans_user_time_idx ON scans (user_id, created_at DESC);

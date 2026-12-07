-- Recipes the AI wrote for one user from that user's pantry (plus basic masale).
-- Kept apart from the shared `recipes` catalogue: they are personal and unreviewed.
-- Saved so favourites / cooked log keep working and reopening one costs no AI call.

CREATE TABLE ai_recipes (
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id           text NOT NULL,
  title        text NOT NULL,
  hindi_title  text,
  time_minutes integer NOT NULL CHECK (time_minutes > 0),
  difficulty   text NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  serves       integer NOT NULL CHECK (serves > 0),
  diet         text[] NOT NULL,
  tags         text[] NOT NULL DEFAULT '{}',
  ingredients  jsonb NOT NULL,
  steps        jsonb NOT NULL,
  -- Fingerprint of the pantry + diet + language the batch was made for; a match means no new AI call.
  pantry_hash  text NOT NULL,
  provider     text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX ai_recipes_user_time_idx ON ai_recipes (user_id, created_at DESC);

-- One row per generate call that reached the AI, for the hourly limit.
CREATE TABLE ai_recipe_runs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_recipe_runs_user_time_idx ON ai_recipe_runs (user_id, created_at DESC);

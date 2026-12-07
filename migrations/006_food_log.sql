-- Food that left the pantry: used (eaten / cooked) or wasted (thrown away), with a rough
-- rupee value from the app at the time. Powers "₹X saved, Y items wasted" on Profile.
-- Client-generated ids, like pantry and shopping rows, so the app can log offline.
CREATE TABLE food_log (
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id        text NOT NULL,
  name      text NOT NULL,
  quantity  numeric NOT NULL CHECK (quantity > 0),
  unit      text NOT NULL CHECK (unit IN ('g', 'kg', 'ml', 'L', 'pcs', 'packet', 'bunch')),
  outcome   text NOT NULL CHECK (outcome IN ('used', 'wasted')),
  value     integer NOT NULL CHECK (value >= 0),
  source    text NOT NULL CHECK (source IN ('cook', 'manual')),
  logged_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX food_log_user_idx ON food_log (user_id, logged_at DESC);

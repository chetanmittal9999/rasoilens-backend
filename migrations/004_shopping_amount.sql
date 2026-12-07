-- How much to buy, in pantry units, so a ticked item can go straight into the pantry.
-- pantry_add records the pantry row it went into ({ id, quantity, unit }) so un-ticking can take it back out.
ALTER TABLE shopping_items
  ADD COLUMN amount numeric CHECK (amount > 0),
  ADD COLUMN unit text CHECK (unit IN ('g', 'kg', 'ml', 'L', 'pcs', 'packet', 'bunch')),
  ADD COLUMN pantry_add jsonb;

-- Ticked items now reach the pantry only through "Add to pantry", which also takes them
-- off the list, so a ticked row no longer needs to remember its pantry row.
ALTER TABLE shopping_items DROP COLUMN pantry_add;

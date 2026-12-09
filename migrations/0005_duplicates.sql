-- Merging duplicates: the item that loses a merge stays as a record and points at the one it was merged into.
-- Items with duplicate_of set are left out of the catalogue. Adding a column needs no table rebuild,
-- so photos are not touched. Deleting the main item clears the link, and the old record shows again.
ALTER TABLE items ADD COLUMN duplicate_of INTEGER REFERENCES items(id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN merged_at TEXT;

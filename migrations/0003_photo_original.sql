-- When a photo gets a white background, the untouched version is kept next to it.
-- NULL for photos uploaded as they are (and for every photo from before this change).
ALTER TABLE photos ADD COLUMN orig_key TEXT;

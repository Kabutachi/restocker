-- Where an item was sold, and what the seller paid for shipping.
-- Channels live in their own table so more can be added later without a code change.
CREATE TABLE channels (
  id       TEXT    PRIMARY KEY,
  label    TEXT    NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

INSERT INTO channels (id, label, position) VALUES
  ('flohmarkt', 'Flohmarkt', 1),
  ('willhaben', 'willhaben', 2),
  ('ebay', 'eBay', 3),
  ('kleinanzeigen', 'Kleinanzeigen', 4),
  ('vinted', 'Vinted', 5);

-- Both optional: sales recorded before this change keep NULL and show as "Unknown".
ALTER TABLE items ADD COLUMN sold_on TEXT REFERENCES channels(id);
ALTER TABLE items ADD COLUMN ship_cost REAL;

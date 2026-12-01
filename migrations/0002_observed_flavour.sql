-- The flavour and pack weight whose price the observation records: the cheapest per gram of protein that day.
ALTER TABLE observations ADD COLUMN flavour TEXT;
ALTER TABLE observations ADD COLUMN weight_grams REAL;

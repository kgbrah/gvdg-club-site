-- Optional per-division scaled entry fees (JSON map: { "MPO": 6000, "MA3": 3500, "MJ18": 0 }).
-- Divisions omitted from the map inherit event_config.entry_fee_cents.
ALTER TABLE event_config ADD COLUMN division_entry_fees TEXT;

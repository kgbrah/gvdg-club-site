-- Optional per-division player caps as a JSON map of division -> max player count (e.g. {"MPO":18,"MA3":36}).
-- NULL means no per-division cap overrides (event-wide player_cap still applies when set).
ALTER TABLE event_config ADD COLUMN division_caps TEXT;

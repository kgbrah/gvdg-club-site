-- Performance indexes for hot menu, Events, Home summary, ratings, and admin queries.
CREATE INDEX IF NOT EXISTS idx_member_threads_high ON member_threads(member_high);
CREATE INDEX IF NOT EXISTS idx_lf_claims_status_confirmed ON lf_claims(status, confirmed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_layout_rating_baselines_event ON layout_rating_baselines(event_id);
CREATE INDEX IF NOT EXISTS idx_event_config_pdga_event ON event_config(pdga_event_id) WHERE pdga_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_type_date ON events(type, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_store_orders_status_id ON store_orders(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_course_map_consensus_pub ON course_map_consensus(published, layout_id);
CREATE INDEX IF NOT EXISTS idx_casual_rounds_layout ON casual_rounds(layout_id);
CREATE INDEX IF NOT EXISTS idx_events_layout ON events(layout_id);
CREATE INDEX IF NOT EXISTS idx_casual_rounds_code_nocase ON casual_rounds(round_code COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_member_notices_unseen ON member_notices(member_id, kind) WHERE seen_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_store_products_active_stock ON store_products(active, stock_qty);

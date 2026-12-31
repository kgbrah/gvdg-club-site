-- Backdated club journalism (permanent club-owned event/league recaps from GVDG D1 records — zero stored PDGA API copies).
CREATE TABLE IF NOT EXISTS club_blog_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                 -- 'event' | 'league' | 'editorial'
  category TEXT NOT NULL,             -- 'tournament' | 'league_round' | 'ryder_cup' | 'league_recap'
  event_id INTEGER,
  league_id INTEGER,
  published_at TEXT NOT NULL,         -- Backdated YYYY-MM-DD matching event.date or league latest date
  headline TEXT NOT NULL,
  dek TEXT NOT NULL,
  dateline TEXT NOT NULL DEFAULT 'GREENVILLE, NC',
  body TEXT NOT NULL,                 -- Plain-text paragraphs separated by \n\n (never raw HTML)
  highlights_json TEXT,               -- JSON array of { label, value } stat callouts
  source_hash TEXT NOT NULL,
  generator TEXT NOT NULL DEFAULT 'ai', -- 'ai' | 'template' | 'admin'
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_club_blog_posts_pub ON club_blog_posts(published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_club_blog_posts_cat ON club_blog_posts(category, published_at DESC);

-- Temporary cache for AI member scouting writeups combining club + live PDGA stats.
-- Rows with uses_pdga = 1 expire after PDGA_PLAYER_CACHE_MAX_MS (6h) and are purged hourly by purgePdgaCaches().
CREATE TABLE IF NOT EXISTS club_member_scouting_cache (
  member_id TEXT PRIMARY KEY,
  member_name TEXT NOT NULL,
  pdga_no TEXT,
  headline TEXT NOT NULL,
  writeup TEXT NOT NULL,
  recommendations_json TEXT NOT NULL, -- JSON array of { title, action, metric }
  metrics_json TEXT NOT NULL,         -- JSON summary of club + live PDGA stat pills
  uses_pdga INTEGER NOT NULL DEFAULT 0,
  source_hash TEXT NOT NULL,
  generator TEXT NOT NULL DEFAULT 'ai',
  model TEXT,
  fetched_at INTEGER NOT NULL         -- epoch ms
);
CREATE INDEX IF NOT EXISTS idx_club_member_scouting_fetched ON club_member_scouting_cache(fetched_at);

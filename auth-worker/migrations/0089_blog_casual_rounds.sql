-- Extend club_blog_posts for completed in-app casual rounds while honoring casual_round_sharing privacy.
ALTER TABLE club_blog_posts ADD COLUMN round_code TEXT;
ALTER TABLE club_blog_posts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public';
CREATE INDEX IF NOT EXISTS idx_club_blog_posts_round_code ON club_blog_posts(round_code);
CREATE INDEX IF NOT EXISTS idx_club_blog_posts_vis_pub ON club_blog_posts(visibility, published_at DESC, id DESC);

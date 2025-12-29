-- Migration: Add Performance Optimizations
-- Description: Adds updated_at triggers and composite indexes for Phase 2
-- This is an additive migration - existing schema already present

-- ============================================
-- TRIGGER FUNCTION (for updated_at)
-- ============================================

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION update_updated_at_column IS 'Trigger function to auto-update updated_at timestamp';

-- ============================================
-- TRIGGERS (for tables with updated_at column)
-- ============================================

-- Podcasts: Auto-update updated_at
CREATE TRIGGER podcasts_updated_at
  BEFORE UPDATE ON podcasts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Transcripts: Auto-update updated_at
CREATE TRIGGER transcripts_updated_at
  BEFORE UPDATE ON transcripts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- User profiles: Auto-update updated_at
CREATE TRIGGER user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Chat sessions: Auto-update updated_at
CREATE TRIGGER chat_sessions_updated_at
  BEFORE UPDATE ON chat_sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================
-- COMPOSITE INDEXES (for performance)
-- ============================================

-- User profiles: Composite index for RLS policy optimization
-- Allows index-only scan when looking up user_id by clerk_user_id
CREATE INDEX IF NOT EXISTS idx_user_profiles_clerk_id_composite
ON user_profiles(clerk_user_id, id);

-- Episodes: Composite index for "episodes by podcast, newest first" queries
-- Optimizes the common pattern: SELECT * FROM episodes WHERE podcast_id = ? ORDER BY published_at DESC
CREATE INDEX IF NOT EXISTS idx_episodes_podcast_published
ON episodes(podcast_id, published_at DESC);

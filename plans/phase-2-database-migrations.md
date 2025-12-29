# Phase 2: Database Migrations

> **Status**: Ready for Implementation
> **Created**: 2025-12-28
> **Revised**: 2025-12-28 (Applied reviewer recommendations)
> **Complexity**: LOW (1 migration file, ~180 lines SQL)
> **Dependencies**: Supabase CLI, Clerk Third-Party Auth configured

## Overview

Create the Supabase database schema required for Phase 2 transcript sync infrastructure. This includes all tables needed for podcast management, episode tracking, transcript storage, and user associations.

### Revisions Applied

Based on DHH, Kieran, and Simplicity reviews:
- ✅ Removed `user_podcasts` table (YAGNI - add with library feature)
- ✅ Removed billing columns from `user_profiles` (add with billing later)
- ✅ Removed redundant indexes on UNIQUE columns
- ✅ Added CHECK constraint on `transcripts.status`
- ✅ Added `updated_at` trigger function
- ✅ Fixed RLS subquery pattern with `LIMIT 1` for performance
- ✅ Added composite index for RLS optimization

---

## Technical Approach

### Table Dependency Order (5 Tables)

```mermaid
erDiagram
    user_profiles ||--o{ user_synced_episodes : "has"
    podcasts ||--o{ episodes : "contains"
    episodes ||--o| transcripts : "has"
    episodes ||--o{ user_synced_episodes : "synced by"

    user_profiles {
        uuid id PK
        text clerk_user_id UK
        timestamptz created_at
    }

    podcasts {
        uuid id PK
        text taddy_uuid UK
        text itunes_id
        text name
        text author
        text description
        text image_url
        text rss_url
        text language
        int total_episodes
        jsonb genres
        timestamptz created_at
        timestamptz updated_at
    }

    episodes {
        uuid id PK
        uuid podcast_id FK
        text taddy_uuid UK
        text guid
        text name
        text description
        text audio_url
        int duration
        timestamptz published_at
        int episode_number
        int season_number
        timestamptz created_at
    }

    transcripts {
        uuid id PK
        uuid episode_id FK_UK
        text chroma_collection_id
        text source
        text status
        text error_message
        text full_text
        int chunk_count
        timestamptz created_at
        timestamptz updated_at
    }

    user_synced_episodes {
        uuid id PK
        uuid user_id FK
        uuid episode_id FK
        timestamptz synced_at
    }
```

### RLS Strategy

| Table | Read Policy | Write Policy |
|-------|-------------|--------------|
| `user_profiles` | Own profile only | Own profile only |
| `podcasts` | Public (all authenticated) | Service role only |
| `episodes` | Public (all authenticated) | Service role only |
| `transcripts` | Public (all authenticated) | Service role only |
| `user_synced_episodes` | Own synced only | Own synced only |

---

## Implementation Tasks

### Task 1: Create Migration Directory

```bash
mkdir -p supabase/migrations
```

### Task 2: Create Migration File

**File**: `supabase/migrations/20251228120000_phase2_initial_schema.sql`

```sql
-- Migration: Phase 2 Initial Schema
-- Description: Creates core tables for podcast chat application (minimal MVP)
-- Tables: user_profiles, podcasts, episodes, transcripts, user_synced_episodes
-- Removed: user_podcasts (YAGNI), billing columns (add with billing later)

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

-- ============================================
-- TABLES (ordered by dependency)
-- ============================================

-- 1. User profiles (minimal - add billing columns later via migration)
CREATE TABLE user_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Global podcast registry (shared across users)
CREATE TABLE podcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  taddy_uuid TEXT UNIQUE NOT NULL,
  itunes_id TEXT,
  name TEXT NOT NULL,
  author TEXT,
  description TEXT,
  image_url TEXT,
  rss_url TEXT,
  language TEXT,
  total_episodes INTEGER,
  genres JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER podcasts_updated_at
  BEFORE UPDATE ON podcasts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 3. Global episode registry (shared across users)
CREATE TABLE episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  podcast_id UUID NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
  taddy_uuid TEXT UNIQUE NOT NULL,
  guid TEXT,
  name TEXT NOT NULL,
  description TEXT,
  audio_url TEXT,
  duration INTEGER, -- seconds
  published_at TIMESTAMPTZ,
  episode_number INTEGER,
  season_number INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Global transcripts (shared across users, deduplicated)
CREATE TABLE transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  chroma_collection_id TEXT,
  source TEXT, -- 'taddy' or 'deepgram'
  status TEXT NOT NULL DEFAULT 'not_synced'
    CHECK (status IN ('not_synced', 'syncing', 'synced', 'failed')),
  error_message TEXT,
  full_text TEXT,
  chunk_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT transcripts_episode_id_unique UNIQUE (episode_id)
);

CREATE TRIGGER transcripts_updated_at
  BEFORE UPDATE ON transcripts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 5. User's synced episodes (tracks which users have synced which episodes)
CREATE TABLE user_synced_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  episode_id UUID NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT user_synced_episodes_unique UNIQUE (user_id, episode_id)
);

-- ============================================
-- INDEXES (only non-redundant, performance-critical)
-- Note: UNIQUE constraints automatically create indexes
-- ============================================

-- user_profiles: Composite index for RLS optimization
CREATE INDEX idx_user_profiles_clerk_id ON user_profiles(clerk_user_id, id);

-- episodes: Foreign key and common query patterns
CREATE INDEX idx_episodes_podcast_id ON episodes(podcast_id);
CREATE INDEX idx_episodes_podcast_published ON episodes(podcast_id, published_at DESC);

-- user_synced_episodes: User lookups for RLS
CREATE INDEX idx_user_synced_episodes_user_id ON user_synced_episodes(user_id);
CREATE INDEX idx_user_synced_episodes_episode_id ON user_synced_episodes(episode_id);

-- ============================================
-- ROW LEVEL SECURITY
-- ============================================

-- Enable RLS on all tables
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE podcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_synced_episodes ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------
-- user_profiles: Users can only access own profile
-- ----------------------------------------

CREATE POLICY "user_profiles_select_own"
ON user_profiles FOR SELECT TO authenticated
USING (clerk_user_id = (select auth.jwt()->>'sub'));

CREATE POLICY "user_profiles_insert_own"
ON user_profiles FOR INSERT TO authenticated
WITH CHECK (clerk_user_id = (select auth.jwt()->>'sub'));

CREATE POLICY "user_profiles_update_own"
ON user_profiles FOR UPDATE TO authenticated
USING (clerk_user_id = (select auth.jwt()->>'sub'))
WITH CHECK (clerk_user_id = (select auth.jwt()->>'sub'));

-- ----------------------------------------
-- podcasts: Public read for authenticated users
-- (writes handled by service role / admin client)
-- ----------------------------------------

CREATE POLICY "podcasts_select_authenticated"
ON podcasts FOR SELECT TO authenticated
USING (true);

-- ----------------------------------------
-- episodes: Public read for authenticated users
-- (writes handled by service role / admin client)
-- ----------------------------------------

CREATE POLICY "episodes_select_authenticated"
ON episodes FOR SELECT TO authenticated
USING (true);

-- ----------------------------------------
-- transcripts: Public read for authenticated users
-- (writes handled by service role / admin client)
-- ----------------------------------------

CREATE POLICY "transcripts_select_authenticated"
ON transcripts FOR SELECT TO authenticated
USING (true);

-- ----------------------------------------
-- user_synced_episodes: Users can only manage own synced episodes
-- Note: Using scalar subquery with LIMIT 1 for performance
-- ----------------------------------------

CREATE POLICY "user_synced_episodes_select_own"
ON user_synced_episodes FOR SELECT TO authenticated
USING (
  user_id = (
    SELECT id FROM user_profiles
    WHERE clerk_user_id = (select auth.jwt()->>'sub')
    LIMIT 1
  )
);

CREATE POLICY "user_synced_episodes_insert_own"
ON user_synced_episodes FOR INSERT TO authenticated
WITH CHECK (
  user_id = (
    SELECT id FROM user_profiles
    WHERE clerk_user_id = (select auth.jwt()->>'sub')
    LIMIT 1
  )
);

CREATE POLICY "user_synced_episodes_delete_own"
ON user_synced_episodes FOR DELETE TO authenticated
USING (
  user_id = (
    SELECT id FROM user_profiles
    WHERE clerk_user_id = (select auth.jwt()->>'sub')
    LIMIT 1
  )
);

-- ============================================
-- COMMENTS (for documentation)
-- ============================================

COMMENT ON TABLE user_profiles IS 'Links Clerk users to Supabase (add billing columns via migration when needed)';
COMMENT ON TABLE podcasts IS 'Global podcast registry shared across all users';
COMMENT ON TABLE episodes IS 'Global episode registry with audio and metadata';
COMMENT ON TABLE transcripts IS 'Transcript storage with sync status and ChromaDB reference';
COMMENT ON TABLE user_synced_episodes IS 'Many-to-many: users to episodes they have synced';
COMMENT ON FUNCTION update_updated_at_column IS 'Trigger function to auto-update updated_at timestamp';
```

### Task 3: Apply Migration Locally

```bash
# Start Supabase local if not running
supabase start

# Apply migrations
supabase migration up

# Verify tables created
supabase db reset  # If needed to test from scratch
```

### Task 4: Verify Schema

```bash
# Check tables
psql "postgresql://postgres:postgres@localhost:54322/postgres" -c "\dt"

# Check indexes
psql "postgresql://postgres:postgres@localhost:54322/postgres" -c "\di"

# Check RLS policies
psql "postgresql://postgres:postgres@localhost:54322/postgres" -c "SELECT tablename, policyname FROM pg_policies;"
```

---

## Acceptance Criteria

### Functional Requirements
- [ ] Migration file created at `supabase/migrations/20251228120000_phase2_initial_schema.sql`
- [ ] All 5 tables created with correct columns and types
- [ ] Foreign key constraints with ON DELETE CASCADE
- [ ] Unique constraints on composite keys
- [ ] CHECK constraint on `transcripts.status`

### RLS Requirements
- [ ] RLS enabled on all 5 tables
- [ ] `user_profiles`: Users can only CRUD their own profile
- [ ] `podcasts`, `episodes`, `transcripts`: Public SELECT for authenticated
- [ ] `user_synced_episodes`: Users can only manage their own synced episodes
- [ ] RLS policies use scalar subquery pattern with LIMIT 1

### Performance Requirements
- [ ] Composite index on `user_profiles(clerk_user_id, id)` for RLS
- [ ] Composite index on `episodes(podcast_id, published_at DESC)` for queries
- [ ] No redundant indexes on UNIQUE columns
- [ ] `updated_at` triggers on podcasts and transcripts tables

### Quality Gates
- [ ] `supabase migration up` succeeds without errors
- [ ] `supabase db lint` shows no issues
- [ ] Can query tables via Supabase client with Clerk auth

---

## Files Summary

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/` | Create directory | Migration storage |
| `supabase/migrations/20251228120000_phase2_initial_schema.sql` | Create | Full Phase 2 schema (5 tables) |

---

## Future Migrations (When Needed)

### Add `user_podcasts` table (Library Feature)
```sql
-- Future: When building "Add to Library" feature
CREATE TABLE user_podcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  podcast_id UUID NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_podcasts_unique UNIQUE (user_id, podcast_id)
);
```

### Add Billing Columns (Subscription Feature)
```sql
-- Future: When building billing/subscription feature
ALTER TABLE user_profiles
ADD COLUMN subscription_tier TEXT DEFAULT 'free',
ADD COLUMN monthly_sync_count INTEGER DEFAULT 0,
ADD COLUMN monthly_chat_count INTEGER DEFAULT 0,
ADD COLUMN billing_cycle_start TIMESTAMPTZ;
```

---

## Commands Reference

```bash
# Create migration directory
mkdir -p supabase/migrations

# Start local Supabase
supabase start

# Apply migrations
supabase migration up

# Check migration status
supabase migration list

# Reset database (reapply all migrations)
supabase db reset

# Push to remote (when ready)
supabase link --project-ref <your-project-ref>
supabase db push --dry-run
supabase db push
```

---

## References

### Internal
- PRD Schema: `documenation/PRD.md:333-466`
- Supabase Config: `supabase/config.toml` (Clerk Third-Party Auth configured)
- Server Client: `src/lib/supabase/server.ts`
- Phase 2 Plan: `plans/phase-2-transcript-sync-infrastructure.md`

### External
- [Supabase Migrations](https://supabase.com/docs/guides/deployment/database-migrations)
- [Supabase + Clerk Integration](https://supabase.com/docs/guides/auth/third-party/clerk)
- [RLS Best Practices](https://supabase.com/docs/guides/auth/row-level-security)

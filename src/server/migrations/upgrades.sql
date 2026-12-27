-- ============================================================================
-- Schema upgrades, run after init.sql on every start (scripts/migrate.sh).
-- ============================================================================
-- init.sql creates the base tables for a new database. On an existing database its
-- CREATE TABLE IF NOT EXISTS statements are skipped, so later changes (new columns,
-- constraints and indexes) live here, in the order they were made. Every statement
-- must be safe to run again: use IF NOT EXISTS / IF EXISTS, guarded DO blocks, and
-- updates that only touch rows still needing them.
--
-- To change the schema, add a new section at the end, and mirror new columns in
-- init.sql's CREATE TABLE so new databases get them directly.
--
-- These sections were migrations 016-032; 001-015 predate init.sql and were retired.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 016_fix_queue_status_enum
-- ----------------------------------------------------------------------------

-- ============================================================================
-- Migration 016: Fix track_status enum (add 'done' and 'removed')
-- ============================================================================
-- The server code uses 'done' (instead of 'finished') and 'removed' (instead
-- of 'cancelled') as terminal queue status values.  Add both values to the
-- existing track_status enum so those updates no longer fail.
-- 'IF NOT EXISTS' makes this safe to run multiple times.
-- ============================================================================

ALTER TYPE track_status ADD VALUE IF NOT EXISTS 'done';
ALTER TYPE track_status ADD VALUE IF NOT EXISTS 'removed';


-- ----------------------------------------------------------------------------
-- 017_add_library_parse_mode
-- ----------------------------------------------------------------------------

ALTER TABLE libraries
  ADD COLUMN IF NOT EXISTS parse_mode TEXT NOT NULL DEFAULT 'discid-artist-title';


-- ----------------------------------------------------------------------------
-- 018_singer_public_uuid
-- ----------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE singers
  ADD COLUMN IF NOT EXISTS public_uuid TEXT;

UPDATE singers
   SET public_uuid = gen_random_uuid()::text
 WHERE public_uuid IS NULL OR public_uuid = '';

ALTER TABLE singers
  ALTER COLUMN public_uuid SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_singers_public_uuid ON singers(public_uuid);


-- ----------------------------------------------------------------------------
-- 019_add_fuzzy_search
-- ----------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm;


-- ----------------------------------------------------------------------------
-- 020_singer_profiles
-- ----------------------------------------------------------------------------

ALTER TABLE singers
  ADD COLUMN IF NOT EXISTS profile_image_source TEXT,
  ADD COLUMN IF NOT EXISTS profile_image_url TEXT,
  ADD COLUMN IF NOT EXISTS profile_image_mime TEXT,
  ADD COLUMN IF NOT EXISTS profile_image_data BYTEA,
  ADD COLUMN IF NOT EXISTS profile_image_focus_x REAL NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS profile_image_focus_y REAL NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS profile_image_updated_at TIMESTAMPTZ;



-- ----------------------------------------------------------------------------
-- 021_singer_identity_and_crop
-- ----------------------------------------------------------------------------

BEGIN;

ALTER TABLE singers
  ADD COLUMN IF NOT EXISTS profile_image_crop JSONB,
  ADD COLUMN IF NOT EXISTS profile_image_admin_override BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS singer_id BIGINT REFERENCES singers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_singer_id ON users(singer_id) WHERE singer_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'singers_profile_image_crop_check') THEN
    ALTER TABLE singers ADD CONSTRAINT singers_profile_image_crop_check CHECK (
      profile_image_crop IS NULL OR CASE WHEN
        jsonb_typeof(profile_image_crop) = 'object'
        AND jsonb_typeof(profile_image_crop->'x') = 'number'
        AND jsonb_typeof(profile_image_crop->'y') = 'number'
        AND jsonb_typeof(profile_image_crop->'width') = 'number'
        AND jsonb_typeof(profile_image_crop->'height') = 'number'
      THEN
        (profile_image_crop->>'x')::numeric >= 0 AND (profile_image_crop->>'x')::numeric < 100
        AND (profile_image_crop->>'y')::numeric >= 0 AND (profile_image_crop->>'y')::numeric < 100
        AND (profile_image_crop->>'width')::numeric > 0 AND (profile_image_crop->>'width')::numeric <= 100
        AND (profile_image_crop->>'height')::numeric > 0 AND (profile_image_crop->>'height')::numeric <= 100
        AND (profile_image_crop->>'x')::numeric + (profile_image_crop->>'width')::numeric <= 100.0001
        AND (profile_image_crop->>'y')::numeric + (profile_image_crop->>'height')::numeric <= 100.0001
      ELSE FALSE END
    );
  END IF;
END $$;

-- Only link unambiguous existing identities; never merge singers or claim another user's singer.
WITH candidates AS (
  SELECT u.id AS user_id, s.id AS singer_id,
         COUNT(*) OVER (PARTITION BY u.id) AS user_matches,
         COUNT(*) OVER (PARTITION BY s.id) AS singer_matches
    FROM users u
    JOIN singers s ON s.normalized_name IN (
      LOWER(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(u.display_name, ''), u.username)), '\s+', ' ', 'g')),
      LOWER(REGEXP_REPLACE(TRIM(u.username), '\s+', ' ', 'g'))
    )
   WHERE u.singer_id IS NULL
     AND to_jsonb(u)->>'social_provider' IS NULL
     AND COALESCE((to_jsonb(s)->>'identity_merged')::boolean, FALSE) = FALSE
     AND NOT EXISTS (SELECT 1 FROM users owner WHERE owner.singer_id = s.id)
)
UPDATE users u SET singer_id = c.singer_id
  FROM candidates c
 WHERE u.id = c.user_id AND c.user_matches = 1 AND c.singer_matches = 1;

UPDATE queue q SET singer_id = u.singer_id
  FROM users u JOIN singers s ON s.id = u.singer_id
 WHERE q.singer_id IS NULL
   AND to_jsonb(u)->>'social_provider' IS NULL
   AND COALESCE((to_jsonb(s)->>'identity_merged')::boolean, FALSE) = FALSE
   AND LOWER(REGEXP_REPLACE(TRIM(q.requested_by), '\s+', ' ', 'g')) = s.normalized_name;

-- Populate queue avatars for users who already logged in before profile support existed.
UPDATE singers s
   SET profile_image_source = CASE WHEN NULLIF(TRIM(u.picture), '') IS NOT NULL THEN 'oidc' ELSE NULL END,
       profile_image_url = NULLIF(TRIM(u.picture), ''),
       profile_image_crop = NULL,
       profile_image_updated_at = NOW()
  FROM users u
 WHERE u.singer_id = s.id AND u.oidc_subject IS NOT NULL
   AND COALESCE((to_jsonb(s)->>'identity_merged')::boolean, FALSE) = FALSE
   AND (s.profile_image_source IS NULL OR s.profile_image_source = 'oidc')
   AND (s.profile_image_url IS DISTINCT FROM NULLIF(TRIM(u.picture), '')
     OR s.profile_image_source IS DISTINCT FROM CASE WHEN NULLIF(TRIM(u.picture), '') IS NOT NULL THEN 'oidc' ELSE NULL END);

COMMIT;


-- ----------------------------------------------------------------------------
-- 022_queue_manual_order
-- ----------------------------------------------------------------------------

ALTER TABLE queue
  ADD COLUMN IF NOT EXISTS fifo_order_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fifo_order_id BIGINT;


-- ----------------------------------------------------------------------------
-- 023_singer_social_login
-- ----------------------------------------------------------------------------

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS social_provider TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS social_subject TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_social_identity_check' AND conrelid = 'users'::regclass) THEN
    ALTER TABLE users ADD CONSTRAINT users_social_identity_check CHECK (
      (social_provider IS NULL AND social_subject IS NULL) OR
      (social_provider IS NOT NULL AND social_provider IN ('google', 'facebook')
        AND social_subject IS NOT NULL AND LENGTH(social_subject) BETWEEN 1 AND 512
        AND oidc_subject IS NULL AND oidc_issuer IS NULL)
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_social_identity
  ON users(social_provider, social_subject) WHERE social_provider IS NOT NULL;

COMMIT;


-- ----------------------------------------------------------------------------
-- 024_shared_singer_identity
-- ----------------------------------------------------------------------------

BEGIN;

DROP INDEX IF EXISTS idx_users_singer_id;
CREATE INDEX IF NOT EXISTS idx_users_singer_id ON users(singer_id) WHERE singer_id IS NOT NULL;
ALTER TABLE singers
  ADD COLUMN IF NOT EXISTS identity_merged BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS profile_image_user_id INT REFERENCES users(id) ON DELETE SET NULL;

COMMIT;


-- ----------------------------------------------------------------------------
-- 025_break_music_path_search
-- ----------------------------------------------------------------------------

-- pg_trgm is installed by init.sql and migration 019.
CREATE INDEX IF NOT EXISTS idx_break_music_tracks_file_path_trgm
  ON break_music_tracks USING gin (file_path gin_trgm_ops);


-- ----------------------------------------------------------------------------
-- 026_account_login_links
-- ----------------------------------------------------------------------------

-- Explicit credential links only: existing shared singers do not imply shared permissions.
BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS canonical_user_id INT REFERENCES users(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_users_canonical_user_id ON users(canonical_user_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'users_social_account_link_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_social_account_link_check CHECK (
      canonical_user_id IS NULL OR (
        canonical_user_id <> id AND social_provider IS NOT NULL AND social_subject IS NOT NULL
        AND password_hash IS NULL AND oidc_subject IS NULL
      )
    );
  END IF;
END $$;

-- Retain the credential used for a canonical session, so disabling that login invalidates it.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS login_user_id INT REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_sessions_login_user_id ON sessions(login_user_id);

COMMIT;


-- ----------------------------------------------------------------------------
-- 027_break_music_library_search
-- ----------------------------------------------------------------------------

-- Fast "contains" search over the break-music library (the manager pages through it as you
-- search). pg_trgm is installed by init.sql and migration 019; file_path is indexed by 025.
CREATE INDEX IF NOT EXISTS idx_break_music_tracks_title_trgm
  ON break_music_tracks USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_break_music_tracks_artist_trgm
  ON break_music_tracks USING gin (artist gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_break_music_tracks_genre_trgm
  ON break_music_tracks USING gin (genre gin_trgm_ops);


-- ----------------------------------------------------------------------------
-- 028_add_karafun
-- ----------------------------------------------------------------------------

-- KaraFun online source settings.
-- Credentials are stored only as the desktop app's password hash (MD5 of the
-- substituted password). The clear password is never stored.
-- The integration is disabled by default until an admin configures it.

INSERT INTO settings (key, value) VALUES
  ('libraries.karafun_enabled', 'false'::jsonb),
  ('karafun.username', '""'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- NOTE: karafun.password_hash is written by the admin API only when a password
-- is supplied. It is intentionally not seeded here.


-- ----------------------------------------------------------------------------
-- 029_bad_tracks
-- ----------------------------------------------------------------------------

-- Tracks a host marked as bad (corrupt, incomplete, wrong video, deleted from YouTube...).
-- A marked track is hidden from search and cannot be requested. An admin then restores it or
-- deletes its file(s); a deleted local track keeps its row while queue history refers to it.
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS bad_marked_at TIMESTAMPTZ;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS bad_reason TEXT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS bad_marked_by TEXT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS files_deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tracks_bad ON tracks (bad_marked_at) WHERE bad_marked_at IS NOT NULL;

-- Set when the duration task marked a track bad because its media could not be read. The task
-- never marks a track bad twice, so a track an admin restored stays restored.
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS duration_failed_at TIMESTAMPTZ;


-- ----------------------------------------------------------------------------
-- 030_queue_archive
-- ----------------------------------------------------------------------------

-- "Clear all" on the Host page ends a show without deleting singer history. Finished queue rows
-- (done, skipped, removed) stay as history and get archived_at set; the live queue, rotation
-- and per-show counts ignore archived rows.
ALTER TABLE queue ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_queue_live ON queue (position) WHERE archived_at IS NULL;


-- ----------------------------------------------------------------------------
-- 031_break_playlist_paths
-- ----------------------------------------------------------------------------

-- Saved break music playlists remember each entry's file path, not just the track row. Removing a
-- break music folder or moving the files (e.g. Docker to Station) deletes the old track rows; the
-- playlist entries now keep their path with track_id cleared, and are relinked to the moved
-- files on the next break music scan or playlist load.
ALTER TABLE break_music_playlist_tracks ADD COLUMN IF NOT EXISTS file_path TEXT;

UPDATE break_music_playlist_tracks pt
   SET file_path = t.file_path
  FROM break_music_tracks t
 WHERE t.id = pt.track_id
   AND pt.file_path IS NULL;

ALTER TABLE break_music_playlist_tracks ALTER COLUMN track_id DROP NOT NULL;
ALTER TABLE break_music_playlist_tracks DROP CONSTRAINT IF EXISTS break_music_playlist_tracks_track_id_fkey;
ALTER TABLE break_music_playlist_tracks
  ADD CONSTRAINT break_music_playlist_tracks_track_id_fkey
  FOREIGN KEY (track_id) REFERENCES break_music_tracks(id) ON DELETE SET NULL;


-- ----------------------------------------------------------------------------
-- 032_karafun_catalog
-- ----------------------------------------------------------------------------

-- A local copy of the KaraFun catalog, downloaded by Station (src/karafun/catalog.ts) so the
-- Remote Requests Gateway can search KaraFun songs without holding KaraFun credentials.
CREATE TABLE IF NOT EXISTS karafun_catalog (
  song_id INT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT,
  year INT,
  duration_sec INT,
  explicit BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ----------------------------------------------------------------------------
-- singers.public_uuid default
-- ----------------------------------------------------------------------------
-- New databases get this default from init.sql; databases created before singer
-- profile ids (018) got the column without it.

ALTER TABLE singers ALTER COLUMN public_uuid SET DEFAULT gen_random_uuid()::text;


-- ----------------------------------------------------------------------------
-- song_wishes
-- ----------------------------------------------------------------------------

-- Songs singers asked for that still have to be found by Lidarr and prepared by Nightingale
-- (src/wishes/).
CREATE TABLE IF NOT EXISTS song_wishes (
  id SERIAL PRIMARY KEY,
  artist TEXT NOT NULL,
  title TEXT NOT NULL,
  song_key TEXT NOT NULL,
  requested_by TEXT,
  singer_id BIGINT REFERENCES singers(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new',
  detail TEXT,
  candidates JSONB NOT NULL DEFAULT '[]',
  album_id INT,
  command_id INT,
  song_path TEXT,
  song_hash TEXT,
  bad_copies INT NOT NULL DEFAULT 0,
  lyrics_timed BOOLEAN NOT NULL DEFAULT FALSE,
  source_file TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  step_started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS song_wishes_open_song ON song_wishes (song_key)
  WHERE status NOT IN ('ready', 'failed');

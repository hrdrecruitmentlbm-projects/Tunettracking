-- Jalankan di Supabase SQL Editor

CREATE TABLE IF NOT EXISTS push_tokens (
  token       TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform    TEXT NOT NULL DEFAULT 'android',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user_id ON push_tokens(user_id);
-- Hanya server (service role) yang boleh akses. RLS aktif tanpa policy.
ALTER TABLE push_tokens ENABLE ROW LEVEL SECURITY;

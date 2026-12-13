ALTER TABLE ai_threads ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_ai_threads_owner_deleted
  ON ai_threads (owner_sub, deleted_at, updated_at DESC);

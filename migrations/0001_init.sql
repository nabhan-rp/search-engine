CREATE TABLE IF NOT EXISTS oidc_authorizations (
  state_hash TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  session_hash TEXT PRIMARY KEY,
  owner_sub TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry
  ON auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS user_preferences (
  owner_sub TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'id',
  safe_search TEXT NOT NULL DEFAULT 'strict',
  theme TEXT NOT NULL DEFAULT 'dark',
  ai_overview_enabled INTEGER NOT NULL DEFAULT 1,
  grounding TEXT NOT NULL DEFAULT 'auto',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_threads (
  id TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  title TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  turns_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (id, owner_sub)
);

CREATE INDEX IF NOT EXISTS idx_ai_threads_owner_updated
  ON ai_threads (owner_sub, pinned DESC, updated_at DESC);
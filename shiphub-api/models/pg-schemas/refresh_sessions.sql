CREATE TABLE IF NOT EXISTS refresh_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  family_id VARCHAR(64) NOT NULL,
  user_id INTEGER  NOT NULL REFERENCES auth_users(user_id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_family
  ON refresh_sessions (family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user
  ON refresh_sessions (user_id);
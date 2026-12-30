-- Apply to a dedicated MySQL 8+ database named canvas. Never mix with nobunaga.
-- mysql -u CANVAS_DB_USER -p canvas < canvas/sql/schema.mysql.sql
CREATE TABLE IF NOT EXISTS canvas_users (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canvas_visitors (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  nickname VARCHAR(40) NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  ip_address VARCHAR(45) NOT NULL,
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  visit_count INT UNSIGNED NOT NULL DEFAULT 1,
  created_at BIGINT UNSIGNED NOT NULL,
  last_seen_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_canvas_visitors_last_seen (last_seen_at),
  INDEX idx_canvas_visitors_nickname (nickname),
  CONSTRAINT fk_canvas_visitor_shadow_user FOREIGN KEY (id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canvas_documents (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(80) NOT NULL,
  content_json LONGTEXT NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  share_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_canvas_documents_owner (owner_id, updated_at),
  CONSTRAINT fk_canvas_document_owner FOREIGN KEY (owner_id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canvas_images (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  document_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content_type VARCHAR(32) NOT NULL,
  image_blob LONGBLOB NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_canvas_images_document (document_id),
  CONSTRAINT fk_canvas_image_document FOREIGN KEY (document_id) REFERENCES canvas_documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canvas_login_attempts (
  key_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  attempts SMALLINT UNSIGNED NOT NULL,
  last_attempt_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_canvas_login_attempts_time (last_attempt_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Empty folders and hierarchy are account-scoped and synchronized between devices.
CREATE TABLE IF NOT EXISTS canvas_note_workspace (
  owner_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  categories_json LONGTEXT NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_canvas_note_workspace_owner FOREIGN KEY (owner_id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- User-supplied AI credentials are encrypted with an account-bound server key.
CREATE TABLE IF NOT EXISTS canvas_ai_credentials (
  owner_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  encrypted_key VARBINARY(4096) NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_canvas_ai_credentials_owner FOREIGN KEY (owner_id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-account optional device pairing, independent of private server mode.
CREATE TABLE IF NOT EXISTS canvas_link_devices (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  revoked_at BIGINT UNSIGNED NULL,
  INDEX idx_canvas_link_devices_owner (owner_id, created_at),
  CONSTRAINT fk_canvas_link_device_owner FOREIGN KEY (owner_id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS canvas_link_invites (
  code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_canvas_link_invites_owner (owner_id, expires_at),
  CONSTRAINT fk_canvas_link_invite_owner FOREIGN KEY (owner_id) REFERENCES canvas_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

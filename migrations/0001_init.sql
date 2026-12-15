-- FlowDesk initial schema (Cloudflare D1 / SQLite)
-- All timestamps are Unix epoch milliseconds (INTEGER). IDs are random text IDs.

PRAGMA foreign_keys = ON;

-- ───────────────────────── Users & auth ─────────────────────────
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  locale        TEXT NOT NULL DEFAULT 'cs',
  timezone      TEXT NOT NULL DEFAULT 'Europe/Prague',
  theme         TEXT NOT NULL DEFAULT 'dark',
  notify_prefs  TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,           -- SHA-256 hash of the cookie token (raw token never stored)
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent  TEXT,
  ip          TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE workspaces (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  settings   TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('owner','admin','agent','viewer')),
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX idx_members_user ON workspace_members(user_id);

CREATE TABLE rate_limits (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  window_end INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT,
  user_id      TEXT,
  action       TEXT NOT NULL,
  target       TEXT,
  ip           TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_audit_ws ON audit_log(workspace_id, created_at);

-- ───────────────────────── Channels ─────────────────────────
CREATE TABLE channel_accounts (
  id                 TEXT PRIMARY KEY,
  workspace_id       TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel            TEXT NOT NULL,                 -- 'instagram' | 'sandbox'
  external_id        TEXT NOT NULL,                 -- IG professional account id (entry.id in webhooks)
  username           TEXT,
  name               TEXT,
  avatar_url         TEXT,
  status             TEXT NOT NULL DEFAULT 'active', -- active | token_expired | error | disconnected
  status_detail      TEXT,
  access_token_enc   TEXT,                          -- AES-GCM encrypted, never sent to frontend
  token_expires_at   INTEGER,
  token_refreshed_at INTEGER,
  permissions        TEXT NOT NULL DEFAULT '[]',
  webhook_subscribed INTEGER NOT NULL DEFAULT 0,
  last_webhook_at    INTEGER,
  settings           TEXT NOT NULL DEFAULT '{}',
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (channel, external_id)
);
CREATE INDEX idx_accounts_ws ON channel_accounts(workspace_id);

CREATE TABLE oauth_states (
  state        TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  expires_at   INTEGER NOT NULL
);

-- ───────────────────────── CRM ─────────────────────────
CREATE TABLE contacts (
  id                 TEXT PRIMARY KEY,
  account_id         TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  external_id        TEXT NOT NULL,                 -- IGSID
  username           TEXT,
  name               TEXT,
  avatar_url         TEXT,
  status             TEXT NOT NULL DEFAULT 'new',   -- new | lead | customer | inactive
  first_seen_at      INTEGER NOT NULL,
  last_interaction_at INTEGER NOT NULL,
  profile_fetched_at INTEGER,
  is_test            INTEGER NOT NULL DEFAULT 0,    -- simulator contacts: never sent to Meta, excluded from stats
  created_at         INTEGER NOT NULL,
  UNIQUE (account_id, external_id)
);
CREATE INDEX idx_contacts_account_last ON contacts(account_id, last_interaction_at DESC);
CREATE INDEX idx_contacts_account_created ON contacts(account_id, created_at);

CREATE TABLE tags (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT '#6366f1',
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, name)
);

CREATE TABLE contact_tags (
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tag_id     TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (contact_id, tag_id)
);
CREATE INDEX idx_contact_tags_tag ON contact_tags(tag_id);

CREATE TABLE custom_fields (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,                         -- used in templates: {{field.key}}
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('text','number','date','boolean','select')),
  options    TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, key)
);

CREATE TABLE contact_field_values (
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  field_id   TEXT NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value      TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (contact_id, field_id)
);

CREATE TABLE contact_notes (
  id         TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  author     TEXT NOT NULL,                         -- user name or 'automation'
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_notes_contact ON contact_notes(contact_id, created_at);

-- ───────────────────────── Inbox ─────────────────────────
CREATE TABLE conversations (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  contact_id       TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'open',    -- open | resolved
  mode             TEXT NOT NULL DEFAULT 'bot',     -- bot | human
  assigned_user_id TEXT,
  human_until      INTEGER,                         -- auto return to bot after this time (optional)
  last_message_at  INTEGER NOT NULL,
  last_inbound_at  INTEGER,                         -- for 24h messaging window
  last_preview     TEXT,
  unread_count     INTEGER NOT NULL DEFAULT 0,
  lock_until       INTEGER NOT NULL DEFAULT 0,      -- processing lease (serializes events per contact)
  active_day       INTEGER,                         -- last UTC day number with inbound activity (stats)
  created_at       INTEGER NOT NULL,
  UNIQUE (account_id, contact_id)
);
CREATE INDEX idx_conv_account_last ON conversations(account_id, last_message_at DESC);

CREATE TABLE messages (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id      TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  direction       TEXT NOT NULL CHECK (direction IN ('in','out')),
  source          TEXT NOT NULL,                    -- user | automation | agent | echo
  kind            TEXT NOT NULL DEFAULT 'text',     -- text | media | template | story_reply | story_mention | comment_reply | postback
  text            TEXT,
  payload         TEXT,                             -- JSON (attachments, quick replies…)
  external_id     TEXT,                             -- Meta message id (mid)
  status          TEXT NOT NULL DEFAULT 'received', -- received | sending | sent | seen | failed | simulated
  error           TEXT,
  automation_id   TEXT,
  run_id          TEXT,
  sent_by_user_id TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at);
CREATE UNIQUE INDEX idx_messages_external ON messages(account_id, external_id) WHERE external_id IS NOT NULL;

-- ───────────────────────── Automations ─────────────────────────
CREATE TABLE automations (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'draft',       -- draft | active | inactive
  flow         TEXT NOT NULL,                       -- published flow JSON
  draft_flow   TEXT,                                -- autosaved draft (NULL = same as published)
  version      INTEGER NOT NULL DEFAULT 1,
  run_count    INTEGER NOT NULL DEFAULT 0,
  last_run_at  INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX idx_automations_account ON automations(account_id);

CREATE TABLE triggers (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,                      -- keyword | dm_any | comment | story_reply | story_mention
  name          TEXT NOT NULL DEFAULT '',
  config        TEXT NOT NULL DEFAULT '{}',
  priority      INTEGER NOT NULL DEFAULT 100,       -- lower number = evaluated first
  active        INTEGER NOT NULL DEFAULT 1,
  match_count   INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_triggers_account ON triggers(account_id, type, active);
CREATE INDEX idx_triggers_automation ON triggers(automation_id);

CREATE TABLE automation_runs (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  automation_id  TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  contact_id     TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  trigger_id     TEXT,
  status         TEXT NOT NULL,                     -- running | waiting | waiting_input | retrying | completed | failed | cancelled
  current_node   TEXT,
  context        TEXT NOT NULL DEFAULT '{}',        -- JSON: trigger context (comment id, message text…)
  steps_executed INTEGER NOT NULL DEFAULT 0,
  attempts       INTEGER NOT NULL DEFAULT 0,
  depth          INTEGER NOT NULL DEFAULT 0,
  resume_at      INTEGER,
  lock_until     INTEGER NOT NULL DEFAULT 0,
  error          TEXT,
  is_test        INTEGER NOT NULL DEFAULT 0,
  started_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX idx_runs_automation ON automation_runs(automation_id, started_at DESC);
CREATE INDEX idx_runs_resume ON automation_runs(status, resume_at);
CREATE INDEX idx_runs_contact ON automation_runs(contact_id, started_at);
CREATE INDEX idx_runs_account_started ON automation_runs(account_id, started_at);

CREATE TABLE run_steps (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES automation_runs(id) ON DELETE CASCADE,
  node_id    TEXT NOT NULL,
  node_type  TEXT NOT NULL,
  status     TEXT NOT NULL,                         -- ok | error | skipped
  detail     TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_steps_run ON run_steps(run_id, created_at);

-- ───────────────────────── Events ─────────────────────────
CREATE TABLE webhook_events (
  id           TEXT PRIMARY KEY,
  dedupe_key   TEXT NOT NULL UNIQUE,                -- e.g. ig:msg:<mid> / ig:comment:<id>
  channel      TEXT NOT NULL,
  account_external_id TEXT NOT NULL,
  event_type   TEXT NOT NULL,
  payload      TEXT NOT NULL,                       -- normalized event JSON (purged by retention)
  status       TEXT NOT NULL DEFAULT 'pending',     -- pending | processing | done | failed | ignored
  attempts     INTEGER NOT NULL DEFAULT 0,
  lock_until   INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  error        TEXT,
  received_at  INTEGER NOT NULL,
  processed_at INTEGER
);
CREATE INDEX idx_events_status ON webhook_events(status, next_attempt_at);
CREATE INDEX idx_events_received ON webhook_events(received_at);

CREATE TABLE comment_events (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  comment_id      TEXT NOT NULL,
  media_id        TEXT,
  contact_id      TEXT,
  username        TEXT,
  text            TEXT,
  trigger_id      TEXT,
  public_reply_status  TEXT,                        -- null | sent | failed | skipped
  private_reply_status TEXT,                        -- null | sent | failed | skipped
  error           TEXT,
  created_at      INTEGER NOT NULL,
  UNIQUE (account_id, comment_id)
);
CREATE INDEX idx_comment_events_account ON comment_events(account_id, created_at DESC);

-- ───────────────────────── Analytics, logs, notifications ─────────────────────────
-- Pre-aggregated hourly counters keep dashboard reads cheap (D1 rows-read limits).
CREATE TABLE stats_hourly (
  account_id    TEXT NOT NULL,
  hour          INTEGER NOT NULL,                   -- epoch ms truncated to the hour (UTC)
  metric        TEXT NOT NULL,
  automation_id TEXT NOT NULL DEFAULT '',
  value         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, metric, automation_id, hour)
);
CREATE INDEX idx_stats_hour ON stats_hourly(account_id, hour);

CREATE TABLE system_logs (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT,
  account_id    TEXT,
  level         TEXT NOT NULL,                      -- info | warn | error
  type          TEXT NOT NULL,                      -- webhook | automation | send | oauth | token | system | auth
  automation_id TEXT,
  contact_id    TEXT,
  run_id        TEXT,
  result        TEXT,
  message       TEXT NOT NULL,
  detail        TEXT,                               -- JSON without message contents
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_logs_ws ON system_logs(workspace_id, created_at DESC);
CREATE INDEX idx_logs_created ON system_logs(created_at);

CREATE TABLE notifications (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id   TEXT,
  kind         TEXT NOT NULL,                       -- account_disconnected | token_invalid | webhook_error | send_failed | automation_error | limit
  severity     TEXT NOT NULL DEFAULT 'error',
  title        TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  dedupe_key   TEXT,
  read_at      INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_notifications_ws ON notifications(workspace_id, created_at DESC);
CREATE UNIQUE INDEX idx_notifications_dedupe ON notifications(workspace_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND read_at IS NULL;

-- Key/value system state (cron heartbeat, etc.)
CREATE TABLE system_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

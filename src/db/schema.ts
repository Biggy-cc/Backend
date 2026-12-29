/** Full Biggy schema — used for fresh D1 databases and SQLite base tables. */
export const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS chat_quality_daily (
  day TEXT NOT NULL,
  intent TEXT NOT NULL,
  reason TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, intent, reason)
);

CREATE TABLE IF NOT EXISTS users (
  telegram_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  photo_url TEXT,
  trial_started_at TEXT NOT NULL DEFAULT (datetime('now')),
  subscribed_until TEXT,
  subscription_tier TEXT NOT NULL DEFAULT 'pro' CHECK (subscription_tier IN ('pro', 'max')),
  early_bird INTEGER NOT NULL DEFAULT 0,
  trial_picks_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_accounts (
  google_sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  picture_url TEXT,
  subscription_tier TEXT NOT NULL DEFAULT 'free' CHECK (subscription_tier IN ('free', 'pro', 'max')),
  subscribed_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_workspace (
  google_sub TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_profiles (
  google_sub TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_avatars (
  google_sub TEXT PRIMARY KEY,
  image_data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_sessions (
  token_hash TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS social_editorial_slates (
  slate_date TEXT PRIMARY KEY,
  fixtures_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS telegram_google_links (
  telegram_id INTEGER PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  username TEXT,
  first_name TEXT,
  linked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS telegram_chat_sessions (
  telegram_id INTEGER PRIMARY KEY,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_pending_payments (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('monthly', 'yearly')),
  tier TEXT NOT NULL CHECK (tier IN ('pro', 'max')),
  amount_usdc REAL NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  fulfilled_at TEXT,
  paid_signature TEXT UNIQUE,
  subscribed_until TEXT
);

CREATE TABLE IF NOT EXISTS chat_usage (
  principal TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  parlays INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (principal, usage_date)
);

CREATE TABLE IF NOT EXISTS pending_payments (
  id TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('monthly', 'yearly')),
  tier TEXT NOT NULL DEFAULT 'pro' CHECK (tier IN ('pro', 'max')),
  amount_usdc REAL NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  fulfilled_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_picks (
  pick_date TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('hit', 'aim', 'go_big')),
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  thesis_json TEXT,
  change_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pick_date, tier)
);

CREATE TABLE IF NOT EXISTS daily_picks_history (
  pick_date TEXT NOT NULL,
  tier TEXT NOT NULL,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  thesis_json TEXT,
  change_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pick_date, tier, version)
);

CREATE TABLE IF NOT EXISTS daily_pick_batches (
  pick_date TEXT NOT NULL,
  version INTEGER NOT NULL,
  thesis_json TEXT NOT NULL,
  picks_json TEXT NOT NULL,
  change_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pick_date, version)
);

CREATE TABLE IF NOT EXISTS social_posts (
  kind TEXT NOT NULL,
  dedup_key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  tweet_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/** Legacy SQLite upgrades for databases created before versioning columns. */
export const SQLITE_ALTER_STATEMENTS = [
  `ALTER TABLE daily_picks ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE daily_picks ADD COLUMN thesis_json TEXT`,
  `ALTER TABLE daily_picks ADD COLUMN change_note TEXT`,
  `ALTER TABLE users ADD COLUMN trial_picks_used INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN first_name TEXT`,
  `ALTER TABLE users ADD COLUMN photo_url TEXT`,
  `ALTER TABLE users ADD COLUMN subscription_tier TEXT NOT NULL DEFAULT 'pro'`,
  `ALTER TABLE pending_payments ADD COLUMN tier TEXT NOT NULL DEFAULT 'pro'`,
  `ALTER TABLE google_pending_payments ADD COLUMN paid_signature TEXT`,
  `ALTER TABLE google_pending_payments ADD COLUMN subscribed_until TEXT`,
];

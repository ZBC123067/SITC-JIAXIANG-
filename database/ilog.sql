CREATE SCHEMA IF NOT EXISTS sitc_private;
REVOKE ALL ON SCHEMA sitc_private FROM PUBLIC;

-- Only a digest of the account, login session and connection scope is used as a key.
-- A new generation invalidates delayed writes when a session is cleared or replaced.
CREATE TABLE IF NOT EXISTS sitc_private.ilog_login_sessions (
  session_key text PRIMARY KEY CHECK (session_key ~ '^[0-9a-f]{64}$'),
  generation uuid NOT NULL,
  ciphertext text,
  expires_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE sitc_private.ilog_login_sessions FROM PUBLIC;
CREATE INDEX IF NOT EXISTS ilog_login_sessions_expiry ON sitc_private.ilog_login_sessions (expires_at);

CREATE TABLE IF NOT EXISTS sitc_private.ilog_connections (
  region text NOT NULL CONSTRAINT ilog_connections_supported_region CHECK (region IN ('HK', 'TH', 'ID', 'MY', 'SH')),
  office_id text NOT NULL CHECK (btrim(office_id) <> ''),
  client_id text NOT NULL CHECK (btrim(client_id) <> ''),
  secret_envelope text NOT NULL CHECK (secret_envelope <> ''),
  operator_code text NOT NULL CHECK (btrim(operator_code) <> ''),
  business_type text NOT NULL CHECK (business_type IN ('OFC', 'OZB', 'IFC', 'OLC', 'ILC', 'SOC', 'COC')),
  sales text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  verification text NOT NULL DEFAULT 'untested' CHECK (verification IN ('untested', 'verified', 'failed')),
  verified_at timestamptz CHECK ((verified_at IS NULL) = (verification = 'untested')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE sitc_private.ilog_connections FROM PUBLIC;

-- Only the account name and its verified operator ID survive the web sign-in.
ALTER TABLE sitc_private.ilog_connections
  ADD COLUMN IF NOT EXISTS account text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT ''
    CHECK (department = '' OR (region = 'TH' AND department ~ '^[0-9A-Fa-f]{20}$')),
  ADD COLUMN IF NOT EXISTS can_write boolean;

CREATE TABLE IF NOT EXISTS sitc_private.ilog_writebacks (
  id uuid PRIMARY KEY,
  region text NOT NULL CONSTRAINT ilog_writebacks_supported_region CHECK (region IN ('HK', 'TH', 'ID', 'MY', 'SH')),
  office_id text NOT NULL CHECK (btrim(office_id) <> ''),
  booking_no text NOT NULL CHECK (btrim(booking_no) <> ''),
  master_bl_no text NOT NULL CHECK (btrim(master_bl_no) <> ''),
  fingerprint text CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'writing' CHECK (state IN ('writing', 'written', 'uncertain', 'failed')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  ilog_id text CHECK (btrim(ilog_id) <> ''),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (office_id, booking_no),
  UNIQUE (office_id, master_bl_no),
  CHECK ((state = 'written') = (ilog_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS ilog_writebacks_updated_idx
  ON sitc_private.ilog_writebacks (updated_at DESC, id DESC);

REVOKE ALL ON TABLE sitc_private.ilog_writebacks FROM PUBLIC;

-- An acknowledged create can still be awaiting verification. ilog_id remains reserved for a verified order.
ALTER TABLE sitc_private.ilog_writebacks
  ADD COLUMN IF NOT EXISTS record_no text,
  ADD COLUMN IF NOT EXISTS job_order_id text,
  ADD COLUMN IF NOT EXISTS expected_ports jsonb,
  ADD COLUMN IF NOT EXISTS si_state text CHECK (si_state IN ('submitting', 'submitted', 'uncertain', 'rejected')),
  ADD COLUMN IF NOT EXISTS si_digest text CHECK (si_digest ~ '^[0-9a-f]{64}$');

-- Upgrade both earlier constraint names once. No stored connections or receipts are replaced.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'sitc_private.ilog_connections'::regclass
             AND (conname = 'ilog_connections_region_check' OR
               (conname = 'ilog_connections_supported_region' AND pg_get_constraintdef(oid) NOT LIKE '%''SH''%'))) THEN
    ALTER TABLE sitc_private.ilog_connections
      DROP CONSTRAINT IF EXISTS ilog_connections_region_check,
      DROP CONSTRAINT IF EXISTS ilog_connections_supported_region,
      ADD CONSTRAINT ilog_connections_supported_region CHECK (region IN ('HK', 'TH', 'ID', 'MY', 'SH'));
  END IF;
  IF EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'sitc_private.ilog_writebacks'::regclass
             AND (conname = 'ilog_writebacks_region_check' OR
               (conname = 'ilog_writebacks_supported_region' AND pg_get_constraintdef(oid) NOT LIKE '%''SH''%'))) THEN
    ALTER TABLE sitc_private.ilog_writebacks
      DROP CONSTRAINT IF EXISTS ilog_writebacks_region_check,
      DROP CONSTRAINT IF EXISTS ilog_writebacks_supported_region,
      ADD CONSTRAINT ilog_writebacks_supported_region CHECK (region IN ('HK', 'TH', 'ID', 'MY', 'SH'));
  END IF;
END $$;

-- e-booking accounts: one row per SITC ebusiness login bound in SITC-JIAXIANG.
-- Passwords are never stored. Each account signs in through its own isolated browser profile.
CREATE TABLE IF NOT EXISTS sitc_private.ebooking_accounts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL CHECK (btrim(owner_id) <> ''),
  sitc_login_id text NOT NULL UNIQUE CHECK (sitc_login_id ~ '^[A-Z0-9][A-Z0-9._@-]{1,63}$'),
  display_name text NOT NULL DEFAULT '' CHECK (length(display_name) <= 40),
  region text CHECK (region IN ('TH', 'ID', 'MY')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  last_signed_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS ebooking_accounts_owner_idx
  ON sitc_private.ebooking_accounts (owner_id, created_at);

-- Registration no longer asks for a booking region: it is chosen after sign-in, so a new account may have none yet.
-- Checked first, so a database that already allows it is left untouched on later startups.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'sitc_private.ebooking_accounts'::regclass
             AND attname = 'region' AND attnotnull) THEN
    ALTER TABLE sitc_private.ebooking_accounts ALTER COLUMN region DROP NOT NULL;
  END IF;
END $$;

REVOKE ALL ON TABLE sitc_private.ebooking_accounts FROM PUBLIC;

-- NULL denotes an existing company configuration. A new account never inherits its operator or settings.
ALTER TABLE sitc_private.ilog_connections
  ADD COLUMN IF NOT EXISTS ebooking_account_id uuid REFERENCES sitc_private.ebooking_accounts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS ilog_connections_company_region_idx
  ON sitc_private.ilog_connections (region) WHERE ebooking_account_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ilog_connections_account_region_idx
  ON sitc_private.ilog_connections (ebooking_account_id, region) WHERE ebooking_account_id IS NOT NULL;
ALTER TABLE sitc_private.ilog_connections DROP CONSTRAINT IF EXISTS ilog_connections_pkey;

-- Account revisions are unique across logins, even when both users just made their first connection.
CREATE SEQUENCE IF NOT EXISTS sitc_private.ilog_account_revision START WITH 1000000000000;
REVOKE ALL ON SEQUENCE sitc_private.ilog_account_revision FROM PUBLIC;

-- Keep the original UUID on receipts after unlinking. The office-wide unique keys must still prevent a
-- second creation, and deleted accounts' receipts must not fall back into the company scope.
ALTER TABLE sitc_private.ilog_writebacks ADD COLUMN IF NOT EXISTS ebooking_account_id uuid;
CREATE INDEX IF NOT EXISTS ilog_writebacks_account_updated_idx
  ON sitc_private.ilog_writebacks (ebooking_account_id, updated_at DESC, id DESC);

-- The signed-in SITC session (carrier cookies and storage) of each account, encrypted with the server key.
ALTER TABLE sitc_private.ebooking_accounts ADD COLUMN IF NOT EXISTS session_envelope text;
ALTER TABLE sitc_private.ebooking_accounts ADD COLUMN IF NOT EXISTS session_saved_at timestamptz;

-- Site sign-in sessions store only the hash of the cookie token.
CREATE TABLE IF NOT EXISTS sitc_private.ebooking_site_sessions (
  login_id text PRIMARY KEY REFERENCES sitc_private.ebooking_accounts (sitc_login_id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL
);

REVOKE ALL ON TABLE sitc_private.ebooking_site_sessions FROM PUBLIC;

-- Only structured data for the current monthly check sheet is kept. Workbooks are never stored.
-- A template library follows the verified Hong Kong operator within the current e-booking account.
CREATE TABLE IF NOT EXISTS sitc_private.ilog_fee_workspaces (
  ebooking_account_id uuid NOT NULL REFERENCES sitc_private.ebooking_accounts(id) ON DELETE CASCADE,
  region text NOT NULL CHECK (region IN ('TH', 'ID', 'MY')),
  library text NOT NULL,
  data jsonb NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (ebooking_account_id, region, library)
);
REVOKE ALL ON TABLE sitc_private.ilog_fee_workspaces FROM PUBLIC;

-- The upstream APPEND endpoint has no idempotency key. A lost response must continue to block writes
-- across accounts and process restarts, until the expected charges are found on that same order.
CREATE TABLE IF NOT EXISTS sitc_private.ilog_fee_attempts (
  id uuid PRIMARY KEY,
  ebooking_account_id uuid NOT NULL,
  region text NOT NULL CHECK (region IN ('TH', 'ID', 'MY')),
  library text NOT NULL,
  office_id text NOT NULL,
  bk_no text NOT NULL,
  job_order_id text NOT NULL,
  reference text NOT NULL,
  etd text NOT NULL,
  items jsonb NOT NULL,
  state text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'uncertain', 'written', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS ilog_fee_inflight_idx ON sitc_private.ilog_fee_attempts (office_id, bk_no)
  WHERE state IN ('sending', 'uncertain');
CREATE INDEX IF NOT EXISTS ilog_fee_attempt_owner_idx ON sitc_private.ilog_fee_attempts
  (ebooking_account_id, region, library, updated_at DESC);
REVOKE ALL ON TABLE sitc_private.ilog_fee_attempts FROM PUBLIC;
ALTER TABLE sitc_private.ilog_fee_attempts ADD COLUMN IF NOT EXISTS freight_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE sitc_private.ilog_fee_attempts ADD COLUMN IF NOT EXISTS source_id text;

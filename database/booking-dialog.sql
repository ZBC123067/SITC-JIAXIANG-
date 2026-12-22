CREATE SCHEMA IF NOT EXISTS sitc_private;

-- Keys are opaque or keyed digests. Business data is encrypted by the service.
CREATE TABLE IF NOT EXISTS sitc_private.dialog_records (
  kind text NOT NULL,
  id text NOT NULL,
  envelope bytea NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (kind, id)
);

CREATE TABLE IF NOT EXISTS sitc_private.dialog_jobs (
  id uuid PRIMARY KEY,
  seq bigserial UNIQUE NOT NULL,
  kind text NOT NULL,
  stream text NOT NULL,
  envelope bytea NOT NULL,
  due bigint NOT NULL,
  lease uuid,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS dialog_jobs_ready ON sitc_private.dialog_jobs (due,seq);
CREATE INDEX IF NOT EXISTS dialog_jobs_order ON sitc_private.dialog_jobs (stream,kind,seq);
REVOKE ALL ON sitc_private.dialog_records, sitc_private.dialog_jobs FROM PUBLIC;

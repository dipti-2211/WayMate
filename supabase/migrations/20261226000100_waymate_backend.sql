-- Server-side storage only. Do not add this schema to the Data API.
CREATE SCHEMA waymate_private;
REVOKE ALL ON SCHEMA waymate_private FROM PUBLIC;

CREATE TABLE waymate_private.state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version = 1),
  key_check text CHECK (key_check LIKE 'wm1:%')
);
INSERT INTO waymate_private.state (singleton) VALUES (true);

CREATE TABLE waymate_private.records (
  kind text NOT NULL,
  id text NOT NULL,
  owner text NOT NULL,
  data text NOT NULL CHECK (data LIKE 'wm1:%'),
  work_at bigint,
  PRIMARY KEY (kind, id)
);
CREATE INDEX records_owner ON waymate_private.records (owner,kind);
CREATE INDEX scheduled_work ON waymate_private.records (work_at,kind) WHERE work_at IS NOT NULL;
CREATE TABLE waymate_private.commands (
  owner text NOT NULL,
  key text NOT NULL,
  body_hash text NOT NULL,
  response text NOT NULL CHECK (response LIKE 'wm1:%'),
  PRIMARY KEY (owner,key)
);

ALTER TABLE waymate_private.state ENABLE ROW LEVEL SECURITY;
ALTER TABLE waymate_private.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE waymate_private.commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA waymate_private FROM PUBLIC;
DO $$
DECLARE principal text;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=principal) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA waymate_private FROM %I',principal);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA waymate_private FROM %I',principal);
    END IF;
  END LOOP;
END $$;

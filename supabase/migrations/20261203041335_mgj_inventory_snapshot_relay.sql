BEGIN;

CREATE SCHEMA mgj_inventory_private;
REVOKE ALL ON SCHEMA mgj_inventory_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA mgj_inventory_private TO service_role;

CREATE TABLE mgj_inventory_private.latest_snapshot (
  store_id uuid PRIMARY KEY CHECK (store_id IN (
    'ea7e281f-a254-4664-bb03-cf1acf48d79d', '8d057980-ff8f-4b2c-9c7f-4dd23a568f35'
  )),
  batch_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object' AND octet_length(envelope::text) <= 3145728),
  CHECK (observed_at >= started_at AND observed_at <= started_at + interval '120 seconds')
);

ALTER TABLE mgj_inventory_private.latest_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mgj_inventory_private.latest_snapshot FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON mgj_inventory_private.latest_snapshot TO service_role;

CREATE FUNCTION public.mgj_inventory_accept_v2(
  p_store_id uuid, p_batch_id uuid, p_started_at timestamptz,
  p_observed_at timestamptz, p_envelope jsonb
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '2s'
AS $$
DECLARE
  prior mgj_inventory_private.latest_snapshot%ROWTYPE;
  store_lock integer;
  checked_at timestamptz;
BEGIN
  -- A dedicated lock per fixed store, including the first insert.
  store_lock := CASE p_store_id
    WHEN 'ea7e281f-a254-4664-bb03-cf1acf48d79d' THEN 1
    WHEN '8d057980-ff8f-4b2c-9c7f-4dd23a568f35' THEN 2
  END;
  IF store_lock IS NULL OR p_batch_id IS NULL OR p_started_at IS NULL OR p_observed_at IS NULL
    OR p_envelope IS NULL OR jsonb_typeof(p_envelope) <> 'object'
    OR octet_length(p_envelope::text) > 3145728
    OR p_observed_at < p_started_at OR p_observed_at > p_started_at + interval '120 seconds'
  THEN
    RETURN 'invalid';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(1329055561, store_lock);
  checked_at := pg_catalog.clock_timestamp();
  IF p_observed_at > checked_at OR p_started_at + interval '300 seconds' <= checked_at THEN
    RETURN 'expired';
  END IF;

  SELECT * INTO prior FROM mgj_inventory_private.latest_snapshot WHERE store_id = p_store_id;
  IF FOUND THEN
    IF prior.batch_id = p_batch_id AND prior.envelope = p_envelope
      AND prior.started_at = p_started_at AND prior.observed_at = p_observed_at
    THEN
      RETURN 'unchanged';
    END IF;
    IF prior.batch_id = p_batch_id OR p_started_at <= prior.observed_at THEN
      RETURN 'conflict';
    END IF;
    UPDATE mgj_inventory_private.latest_snapshot
      SET batch_id = p_batch_id, started_at = p_started_at, observed_at = p_observed_at, envelope = p_envelope
      WHERE store_id = p_store_id;
  ELSE
    INSERT INTO mgj_inventory_private.latest_snapshot (store_id, batch_id, started_at, observed_at, envelope)
      VALUES (p_store_id, p_batch_id, p_started_at, p_observed_at, p_envelope);
  END IF;
  RETURN 'accepted';
END;
$$;

CREATE FUNCTION public.mgj_inventory_latest_v2(p_store_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT envelope FROM mgj_inventory_private.latest_snapshot WHERE store_id = p_store_id;
$$;

REVOKE ALL ON FUNCTION public.mgj_inventory_accept_v2(uuid, uuid, timestamptz, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.mgj_inventory_latest_v2(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mgj_inventory_accept_v2(uuid, uuid, timestamptz, timestamptz, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mgj_inventory_latest_v2(uuid) TO service_role;

COMMIT;

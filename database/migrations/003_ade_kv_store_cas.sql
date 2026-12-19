-- Atomic compare-and-swap batches for ADE's durable key/value store.
-- Each item is { "k": text, "v": jsonb, "expected_version": bigint }.
-- expected_version = 0 means the key must not exist; existing rows start at 1.
BEGIN;

ALTER TABLE public.ade_kv_store
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;

-- Preserve the server-only access boundary. The RPC is the sole write path
-- intended for CAS clients; direct client table access remains revoked.
REVOKE ALL ON TABLE public.ade_kv_store FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ade_kv_cas_batch(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  item jsonb;
  item_key text;
  expected bigint;
  current_version bigint;
  changed_count integer := 0;
  result_items jsonb := '[]'::jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_CAS_BATCH: p_items must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('committed', true, 'items', result_items);
  END IF;

  -- Validate all entries before taking locks or changing rows.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS e(value)
    WHERE jsonb_typeof(e.value) <> 'object'
       OR NULLIF(e.value->>'k', '') IS NULL
       OR NOT (e.value ? 'v')
       OR COALESCE(e.value->>'expected_version', '') !~ '^[0-9]+$'
  ) THEN
    RAISE EXCEPTION 'INVALID_CAS_BATCH: each item requires k, v and non-negative expected_version'
      USING ERRCODE = '22023';
  END IF;

  IF (
    SELECT count(*) <> count(DISTINCT e.value->>'k')
    FROM jsonb_array_elements(p_items) AS e(value)
  ) THEN
    RAISE EXCEPTION 'INVALID_CAS_BATCH: duplicate keys are not allowed'
      USING ERRCODE = '22023';
  END IF;

  -- Advisory transaction locks also cover absent keys. Acquire in stable
  -- key order so overlapping batches cannot deadlock due to input order.
  FOR item_key IN
    SELECT e.value->>'k'
    FROM jsonb_array_elements(p_items) AS e(value)
    ORDER BY e.value->>'k'
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(item_key, 0));
  END LOOP;

  -- Check every expected version before applying any write. The function
  -- returns a conflict result without modifying any key.
  FOR item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    item_key := item->>'k';
    expected := (item->>'expected_version')::bigint;

    SELECT s.version
      INTO current_version
      FROM public.ade_kv_store AS s
      WHERE s.k = item_key
      FOR UPDATE;

    IF NOT FOUND THEN
      current_version := 0;
    END IF;

    IF current_version <> expected THEN
      RETURN jsonb_build_object(
        'committed', false,
        'conflict', jsonb_build_object(
          'key', item_key,
          'expected_version', expected,
          'actual_version', current_version
        )
      );
    END IF;
  END LOOP;

  -- All keys passed CAS; apply the whole batch in this transaction.
  FOR item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.ade_kv_store (k, v, version)
    VALUES (
      item->>'k',
      item->'v',
      (item->>'expected_version')::bigint + 1
    )
    ON CONFLICT (k) DO UPDATE
      SET v = EXCLUDED.v,
          version = EXCLUDED.version;

    changed_count := changed_count + 1;
    result_items := result_items || jsonb_build_array(jsonb_build_object(
      'k', item->>'k',
      'version', (item->>'expected_version')::bigint + 1
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'committed', true,
    'count', changed_count,
    'items', result_items
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.ade_kv_cas_batch(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ade_kv_cas_batch(jsonb) TO service_role;

COMMIT;

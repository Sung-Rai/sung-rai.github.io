BEGIN;

CREATE TABLE public.role_rating_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  threshold_fraction numeric NOT NULL DEFAULT 0.5 CHECK (threshold_fraction BETWEEN 0.5 AND 1),
  penalties numeric[] NOT NULL DEFAULT ARRAY[0, 0.125, 0.25, 0.375, 0.5, 0] CHECK (
    array_ndims(penalties) = 1 AND array_lower(penalties, 1) = 1
    AND cardinality(penalties) = 6 AND array_position(penalties, NULL) IS NULL
    AND 0 <= ALL(penalties) AND 1 >= ALL(penalties)
  ),
  weights numeric[] NOT NULL DEFAULT ARRAY[1, 1, 1, 1, 1] CHECK (
    array_ndims(weights) = 1 AND array_lower(weights, 1) = 1
    AND cardinality(weights) = 5 AND array_position(weights, NULL) IS NULL
    AND weights <@ ARRAY[0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85, 0.90, 0.95,
      1.00, 1.05, 1.10, 1.15, 1.20, 1.25, 1.30, 1.35, 1.40, 1.45,
      1.50, 1.55, 1.60, 1.65, 1.70, 1.75, 1.80, 1.85, 1.90, 1.95, 2.00]
  )
);

CREATE TABLE public.role_rating_overrides (
  model boolean NOT NULL DEFAULT true REFERENCES public.role_rating_settings(singleton) CHECK (model),
  player_id uuid NOT NULL REFERENCES public.players(id),
  role text NOT NULL CHECK (role IN ('Top', 'Jun', 'Mid', 'Adc', 'Sup')),
  penalty numeric NOT NULL CHECK (penalty BETWEEN 0 AND 1),
  PRIMARY KEY (player_id, role)
);

ALTER TABLE public.role_rating_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_rating_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.role_rating_settings, public.role_rating_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.role_rating_settings, public.role_rating_overrides TO authenticated;
CREATE POLICY "admin role model read" ON public.role_rating_settings
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "admin role overrides read" ON public.role_rating_overrides
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE FUNCTION public.get_role_rating_settings()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'revision', s.revision, 'fraction', s.threshold_fraction, 'penalties', s.penalties, 'weights', s.weights,
    'overrides', coalesce((
      SELECT jsonb_agg(jsonb_build_object('player_id', o.player_id, 'role', o.role,
        'penalty', o.penalty) ORDER BY o.player_id, o.role)
      FROM public.role_rating_overrides o
    ), '[]'::jsonb)
  )
  FROM public.role_rating_settings s WHERE s.singleton;
$$;

CREATE FUNCTION keamkxn_profile_private.save_role_rating_settings(
  expected_revision bigint, new_fraction numeric, new_penalties numeric[], new_weights numeric[], new_overrides jsonb
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  current_revision bigint;
BEGIN
  IF keamkxn_profile_private.owner_lock_status()->>'expires_at' IS NULL THEN
    RAISE EXCEPTION 'An active owner session is required.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(new_overrides) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Overrides must be an array.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.role_rating_settings DEFAULT VALUES ON CONFLICT (singleton) DO NOTHING;
  SELECT s.revision INTO current_revision
    FROM public.role_rating_settings s WHERE s.singleton FOR UPDATE;
  IF current_revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'Settings changed in another session. Reload before saving.' USING ERRCODE = '40001';
  END IF;
  UPDATE public.role_rating_settings
    SET revision = current_revision + 1, threshold_fraction = new_fraction,
      penalties = new_penalties, weights = new_weights
    WHERE singleton;
  DELETE FROM public.role_rating_overrides WHERE model;
  INSERT INTO public.role_rating_overrides (player_id, role, penalty)
    SELECT o.player_id, o.role, o.penalty
    FROM jsonb_to_recordset(new_overrides) AS o(player_id uuid, role text, penalty numeric);
  RETURN current_revision + 1;
END;
$$;

CREATE FUNCTION public.save_role_rating_settings(
  expected_revision bigint, new_fraction numeric, new_penalties numeric[], new_weights numeric[], new_overrides jsonb
) RETURNS bigint
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT keamkxn_profile_private.save_role_rating_settings(
    expected_revision, new_fraction, new_penalties, new_weights, new_overrides
  );
$$;

REVOKE ALL ON FUNCTION public.get_role_rating_settings(),
  public.save_role_rating_settings(bigint, numeric, numeric[], numeric[], jsonb),
  keamkxn_profile_private.save_role_rating_settings(bigint, numeric, numeric[], numeric[], jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_role_rating_settings(),
  public.save_role_rating_settings(bigint, numeric, numeric[], numeric[], jsonb),
  keamkxn_profile_private.save_role_rating_settings(bigint, numeric, numeric[], numeric[], jsonb)
  TO authenticated;

COMMIT;

BEGIN;

CREATE TABLE public.player_profiles (
  player_id uuid PRIMARY KEY REFERENCES public.players(id),
  is_active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE public.player_role_profiles (
  player_id uuid NOT NULL REFERENCES public.players(id),
  role text NOT NULL CHECK (role IN ('Top', 'Jun', 'Mid', 'Adc', 'Sup')),
  proficiency text NOT NULL CHECK (proficiency IN (
    'strongest', 'slightly_weaker', 'noticeably_weaker', 'much_weaker', 'cannot_fill'
  )),
  PRIMARY KEY (player_id, role)
);

ALTER TABLE public.player_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_role_profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.player_profiles, public.player_role_profiles
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.player_profiles, public.player_role_profiles TO authenticated;

CREATE POLICY "admin player profiles select" ON public.player_profiles
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "admin player role profiles select" ON public.player_role_profiles
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE FUNCTION public.get_player_directory()
RETURNS TABLE (
  player_id uuid, display_name text, default_rating integer,
  is_active boolean, games_played integer, last_played date, assessed_roles integer
)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH appearances AS (
    SELECT gp.player_id, count(DISTINCT gp.game_id)::integer AS games_played,
      max(g.played_at) AS last_played
    FROM public.game_players gp
    JOIN public.games g ON g.id = gp.game_id
    GROUP BY gp.player_id
  ), assessments AS (
    SELECT pr.player_id, count(*)::integer AS assessed_roles
    FROM public.player_role_profiles pr
    GROUP BY pr.player_id
  )
  SELECT p.id, p.display_name, p.default_rating, coalesce(pp.is_active, true),
    coalesce(a.games_played, 0), a.last_played, coalesce(r.assessed_roles, 0)
  FROM public.players p
  LEFT JOIN public.player_profiles pp ON pp.player_id = p.id
  LEFT JOIN appearances a ON a.player_id = p.id
  LEFT JOIN assessments r ON r.player_id = p.id
  ORDER BY p.id;
END;
$$;

-- Keep the privileged function outside both exposed Data API schemas.
CREATE SCHEMA keamkxn_profile_private;
REVOKE ALL ON SCHEMA keamkxn_profile_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA keamkxn_profile_private TO authenticated;

CREATE FUNCTION keamkxn_profile_private.save_player_profile(
  target_player uuid, expected_revision integer, expected_rating integer,
  new_rating integer, active boolean, role_assessments jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  current_rating integer;
  current_revision integer;
BEGIN
  IF public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
  END IF;

  IF active IS NULL OR (new_rating IS NOT NULL AND new_rating NOT BETWEEN 0 AND 100)
     OR jsonb_typeof(role_assessments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid profile values.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(role_assessments) <> 5 OR (
    SELECT count(DISTINCT r.role)
    FROM jsonb_to_recordset(role_assessments) AS r(role text)
    WHERE r.role IN ('Top', 'Jun', 'Mid', 'Adc', 'Sup')
  ) <> 5 THEN
    RAISE EXCEPTION 'Supply one assessment for each of the five roles.' USING ERRCODE = '22023';
  END IF;

  -- Serialize profile saves with each other and with existing rating writes.
  SELECT p.default_rating INTO current_rating
  FROM public.players p WHERE p.id = target_player FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player no longer exists.' USING ERRCODE = '22023';
  END IF;

  SELECT pp.revision INTO current_revision
  FROM public.player_profiles pp WHERE pp.player_id = target_player;
  current_revision := coalesce(current_revision, 0);
  IF current_revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'This profile changed in another session. Reload it before saving.'
      USING ERRCODE = '40001';
  END IF;
  IF new_rating IS NOT NULL AND current_rating IS DISTINCT FROM expected_rating THEN
    RAISE EXCEPTION 'The base rating changed since you opened this profile. Reload it before saving.'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.player_profiles (player_id, is_active, revision)
  VALUES (target_player, active, current_revision + 1)
  ON CONFLICT (player_id) DO UPDATE
  SET is_active = excluded.is_active, revision = excluded.revision;

  IF new_rating IS NOT NULL THEN
    UPDATE public.players SET default_rating = new_rating WHERE id = target_player;
    current_rating := new_rating;
  END IF;

  DELETE FROM public.player_role_profiles WHERE player_id = target_player;
  INSERT INTO public.player_role_profiles (player_id, role, proficiency)
  SELECT target_player, r.role, r.proficiency
  FROM jsonb_to_recordset(role_assessments) AS r(role text, proficiency text)
  WHERE r.proficiency IS NOT NULL;

  RETURN jsonb_build_object('revision', current_revision + 1, 'default_rating', current_rating);
END;
$$;

CREATE FUNCTION public.save_player_profile(
  target_player uuid, expected_revision integer, expected_rating integer,
  new_rating integer, active boolean, role_assessments jsonb
) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT keamkxn_profile_private.save_player_profile(
    target_player, expected_revision, expected_rating, new_rating, active, role_assessments
  );
$$;

REVOKE ALL ON FUNCTION public.get_player_directory(),
  public.save_player_profile(uuid, integer, integer, integer, boolean, jsonb),
  keamkxn_profile_private.save_player_profile(uuid, integer, integer, integer, boolean, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_player_directory(),
  public.save_player_profile(uuid, integer, integer, integer, boolean, jsonb),
  keamkxn_profile_private.save_player_profile(uuid, integer, integer, integer, boolean, jsonb)
  TO authenticated;

COMMIT;

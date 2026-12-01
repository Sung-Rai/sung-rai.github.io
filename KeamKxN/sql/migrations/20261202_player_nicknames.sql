BEGIN;

CREATE TABLE keamkxn_profile_private.site_owners (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE keamkxn_profile_private.site_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keamkxn_profile_private.site_owners FROM PUBLIC, anon, authenticated;

CREATE TABLE public.player_nicknames (
  player_id uuid PRIMARY KEY REFERENCES public.players(id),
  nickname text NOT NULL CHECK (
    char_length(nickname) BETWEEN 1 AND 32
    AND nickname = btrim(nickname)
    AND nickname !~ '[[:cntrl:]]'
  )
);
ALTER TABLE public.player_nicknames ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.player_nicknames FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.player_nicknames TO authenticated;
CREATE POLICY "admin nickname select" ON public.player_nicknames
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE FUNCTION keamkxn_profile_private.owner_lock_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT jsonb_build_object(
      'registered', true,
      'expires_at', least(s.created_at + interval '15 minutes', s.not_after)
    )
    FROM keamkxn_profile_private.site_owners o
    JOIN auth.sessions s ON s.user_id = o.user_id
    WHERE o.user_id = auth.uid() AND s.id::text = auth.jwt()->>'session_id'
      AND s.created_at IS NOT NULL
      AND statement_timestamp() < least(s.created_at + interval '15 minutes', s.not_after)
  ), jsonb_build_object('registered', false, 'expires_at', null));
$$;

CREATE FUNCTION keamkxn_profile_private.save_player_nickname(target_player uuid, new_nickname text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  cleaned text := nullif(btrim(new_nickname), '');
BEGIN
  IF keamkxn_profile_private.owner_lock_status()->>'expires_at' IS NULL THEN
    RAISE EXCEPTION 'An active owner session is required.' USING ERRCODE = '42501';
  END IF;
  IF cleaned IS NULL THEN
    DELETE FROM public.player_nicknames WHERE player_id = target_player;
  ELSE
    INSERT INTO public.player_nicknames (player_id, nickname) VALUES (target_player, cleaned)
    ON CONFLICT (player_id) DO UPDATE SET nickname = excluded.nickname;
  END IF;
  RETURN cleaned;
END;
$$;

CREATE FUNCTION public.owner_lock_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT keamkxn_profile_private.owner_lock_status(); $$;

CREATE FUNCTION public.save_player_nickname(target_player uuid, new_nickname text) RETURNS text
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT keamkxn_profile_private.save_player_nickname(target_player, new_nickname); $$;

REVOKE ALL ON FUNCTION public.owner_lock_status(), public.save_player_nickname(uuid, text),
  keamkxn_profile_private.owner_lock_status(), keamkxn_profile_private.save_player_nickname(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_lock_status(), public.save_player_nickname(uuid, text),
  keamkxn_profile_private.owner_lock_status(), keamkxn_profile_private.save_player_nickname(uuid, text)
  TO authenticated;

COMMIT;

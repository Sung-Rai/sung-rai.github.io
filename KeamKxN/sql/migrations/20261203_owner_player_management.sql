BEGIN;

-- Shared clients can select registered players and keep the existing rating edit path.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.players FROM PUBLIC, anon, authenticated;
GRANT UPDATE (default_rating) ON public.players TO authenticated;

CREATE FUNCTION keamkxn_profile_private.guard_player_activity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.is_active IS DISTINCT FROM (CASE WHEN TG_OP = 'INSERT' THEN coalesce((
       SELECT p.is_active FROM public.player_profiles p WHERE p.player_id = NEW.player_id
     ), true) ELSE OLD.is_active END)
     AND keamkxn_profile_private.owner_lock_status()->>'expires_at' IS NULL THEN
    RAISE EXCEPTION 'An active owner session is required to change player status.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_player_activity
BEFORE INSERT OR UPDATE OF is_active ON public.player_profiles
FOR EACH ROW EXECUTE FUNCTION keamkxn_profile_private.guard_player_activity();

CREATE FUNCTION keamkxn_profile_private.create_registered_player(
  username text, nickname text, rating integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  original_name text := btrim(username);
  player_key text := btrim(regexp_replace(lower(btrim(username)), '[^a-z0-9]+', '-', 'g'), '-');
  new_id uuid;
BEGIN
  IF keamkxn_profile_private.owner_lock_status()->>'expires_at' IS NULL THEN
    RAISE EXCEPTION 'An active owner session is required.' USING ERRCODE = '42501';
  END IF;
  IF original_name IS NULL OR char_length(original_name) NOT BETWEEN 1 AND 64
     OR original_name ~ '[[:cntrl:]]' OR player_key = ''
     OR rating IS NULL OR rating NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'Enter a valid username and a rating from 0 to 100.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.players (stable_key, display_name, default_rating)
  VALUES (player_key, original_name, rating) RETURNING id INTO new_id;
  IF nullif(btrim(nickname), '') IS NOT NULL THEN
    PERFORM keamkxn_profile_private.save_player_nickname(new_id, nickname);
  END IF;
  RETURN new_id;
END;
$$;

CREATE FUNCTION keamkxn_profile_private.set_player_activity(
  target_player uuid, expected_revision integer, active boolean
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  current_revision integer;
BEGIN
  IF keamkxn_profile_private.owner_lock_status()->>'expires_at' IS NULL THEN
    RAISE EXCEPTION 'An active owner session is required.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.players WHERE id = target_player FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player no longer exists.' USING ERRCODE = '22023';
  END IF;
  SELECT pp.revision INTO current_revision FROM public.player_profiles pp WHERE pp.player_id = target_player;
  current_revision := coalesce(current_revision, 0);
  IF current_revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'Profile changed. Reload before changing activity.' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.player_profiles (player_id, is_active, revision)
  VALUES (target_player, active, current_revision + 1)
  ON CONFLICT (player_id) DO UPDATE SET is_active = excluded.is_active, revision = excluded.revision;
  RETURN current_revision + 1;
END;
$$;

CREATE FUNCTION public.create_registered_player(username text, nickname text, rating integer)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT keamkxn_profile_private.create_registered_player(username, nickname, rating); $$;

CREATE FUNCTION public.set_player_activity(target_player uuid, expected_revision integer, active boolean)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT keamkxn_profile_private.set_player_activity(target_player, expected_revision, active); $$;

REVOKE ALL ON FUNCTION keamkxn_profile_private.guard_player_activity(),
  public.create_registered_player(text,text,integer), public.set_player_activity(uuid,integer,boolean),
  keamkxn_profile_private.create_registered_player(text,text,integer),
  keamkxn_profile_private.set_player_activity(uuid,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.create_registered_player(text,text,integer), public.set_player_activity(uuid,integer,boolean),
  keamkxn_profile_private.create_registered_player(text,text,integer),
  keamkxn_profile_private.set_player_activity(uuid,integer,boolean) TO authenticated;

COMMIT;

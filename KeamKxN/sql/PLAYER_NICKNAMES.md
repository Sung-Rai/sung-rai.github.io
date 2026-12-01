# Player nicknames and Owner Lock

Apply `migrations/20261202_player_nicknames.sql` before deploying the
nickname UI, after approval. It requires the deployed Players migration
and uses its existing private schema. Keep the private schema out of the
Supabase Data API. The nickname migration is independent of the match
migration in PR #18.

## Set up the private owner account

1. In the approved Supabase project, open **Authentication → Users**.
   Use **Add user → Create new user** to create `owner@keamkxn.example`.
   Set a long, unique password and select **Auto Confirm User**. This fixed
   address is a public sign-in identifier without a mailbox. Use the
   Supabase dashboard to manage the password if it needs to be changed.
   The account does not need a row in `public.admin_users`.
2. Open the new user's details and copy its **User UID**. After the
   nickname migration, run this in Supabase **SQL Editor** with the real
   UID substituted privately for the placeholder:

   ```sql
   INSERT INTO keamkxn_profile_private.site_owners (user_id)
   VALUES ('OWNER_AUTH_USER_UID'::uuid);
   ```

3. Sign in to KeamKxN with the usual shared login. Open **Players**, select
   a profile, and choose **Unlock Owner**. Enter the separate owner password.
   Supabase Auth verifies it against the fixed account.
4. Use **Save nickname** to set a label or save an empty input to clear it.
   Use **Lock Owner** to end the owner session and continue using the shared
   account. Shared logout also locks Owner mode.

The owner client stores its session in memory, disables automatic refresh,
and signs out only its own session on lock. The database compares the
signed JWT's session ID with the active Auth session and checks membership
on each write. The deadline is 15 minutes from creation of that Auth
session. A refresh uses the same session and deadline. If server sign-out
cannot be reached, the browser
clears its session and the database deadline still bounds access.
Removing the owner membership through the SQL Editor disables nickname
writes from that account immediately, including previously issued tokens.

## Production rollout

1. After migration approval, pause match, player and profile changes.
   Start Docker Desktop and run the existing backup tool from PowerShell:

   ```powershell
   & (Join-Path $env:LOCALAPPDATA 'KeamKxN/BackupTools/Backup-KeamKxN.ps1')
   ```

   Use the production **Connect → Session pooler** host, the Supabase
   database CA certificate and the hidden password prompts. Keep the
   timestamped backup outside Git. Verify its checksums and confirm the
   archive inventory includes `TABLE DATA public player_profiles` and
   `TABLE DATA public player_role_profiles` in addition to the existing
   app and Auth data. The backup tool's source counts predate the Players
   rollout, so record the two profile counts using the query below.
   Rehearse restoring the fresh archive into a disposable offline target
   before relying on it. See the [Players backup and recovery instructions](PLAYER_PROFILES.md#production-rollout).
2. Check that the project exposes only its expected Data API schemas
   and excludes `keamkxn_profile_private`. In the production SQL Editor,
   run the readiness check below as `postgres`. Every column should be
   true. Save the baseline output privately, then paste and run the
   complete [nickname migration](migrations/20261202_player_nicknames.sql)
   once. It is one transaction. Stop on an error and review it before
   retrying.
3. Run the baseline query again and compare every count and fingerprint.
   Run the post-migration check and expect every column to be true.
   Complete the private owner setup above after verifying the migration.
4. After separate merge approval and a successful Pages deployment,
   sign in with the shared account and check that Players, Generator and
   Game Stats still load. Unlock the owner dialog and lock it again.
   Confirm the shared account remains signed in. Use the disposable
   environment to test nickname writes and unauthorized requests.

### Read-only readiness check

```sql
SELECT
  to_regclass('public.player_profiles') IS NOT NULL AS profiles_present,
  to_regclass('public.player_role_profiles') IS NOT NULL AS assessments_present,
  to_regnamespace('keamkxn_profile_private') IS NOT NULL AS private_schema_present,
  to_regprocedure('public.is_admin()') IS NOT NULL AS admin_check_present,
  to_regclass('public.player_nicknames') IS NULL AS nicknames_absent,
  to_regclass('keamkxn_profile_private.site_owners') IS NULL AS owners_absent,
  to_regprocedure('public.save_player_nickname(uuid,text)') IS NULL AS save_rpc_absent;
```

### Read-only baseline comparison

Run before and after applying the migration, before creating the owner.
The output contains counts and fingerprints only. Keep it outside Git.

```sql
WITH records AS (
  SELECT 'players' AS item, to_jsonb(t) AS data FROM public.players t
  UNION ALL SELECT 'games', to_jsonb(t) FROM public.games t
  UNION ALL SELECT 'participants', to_jsonb(t) FROM public.game_players t
  UNION ALL SELECT 'bans', to_jsonb(t) FROM public.game_bans t
  UNION ALL SELECT 'admin memberships', to_jsonb(t) FROM public.admin_users t
  UNION ALL SELECT 'profiles', to_jsonb(t) FROM public.player_profiles t
  UNION ALL SELECT 'role assessments', to_jsonb(t) FROM public.player_role_profiles t
)
SELECT names.item, count(records.data) AS row_count,
  md5(coalesce(jsonb_agg(records.data ORDER BY records.data::text COLLATE "C")
    FILTER (WHERE records.data IS NOT NULL)::text, '[]')) AS fingerprint
FROM (VALUES ('players'), ('games'), ('participants'), ('bans'),
  ('admin memberships'), ('profiles'), ('role assessments')) AS names(item)
LEFT JOIN records USING (item)
GROUP BY names.item
UNION ALL SELECT 'Auth users', count(*), NULL FROM auth.users
UNION ALL SELECT 'Auth identities', count(*), NULL FROM auth.identities
ORDER BY item;
```

### Read-only post-migration check

```sql
SELECT
  (SELECT count(*) = 0 FROM public.player_nicknames) AS nicknames_empty,
  (SELECT count(*) = 0 FROM keamkxn_profile_private.site_owners) AS owners_empty,
  (SELECT count(*) = 2 AND bool_and(relrowsecurity) FROM pg_class
   WHERE oid IN ('public.player_nicknames'::regclass,
     'keamkxn_profile_private.site_owners'::regclass)) AS both_tables_have_rls,
  has_table_privilege('authenticated', 'public.player_nicknames', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.player_nicknames', 'SELECT')
    AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'player_nicknames' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated'::name] AND qual LIKE '%is_admin()%')
    AS nickname_reads_restricted,
  (SELECT bool_and(
    NOT has_any_column_privilege(client_role, target_table, 'INSERT, UPDATE')
    AND NOT has_table_privilege(client_role, target_table, 'DELETE, TRUNCATE')
    AND (target_table <> 'keamkxn_profile_private.site_owners'
      OR NOT has_table_privilege(client_role, target_table, 'SELECT')))
   FROM unnest(ARRAY['anon', 'authenticated']) AS r(client_role)
   CROSS JOIN unnest(ARRAY['public.player_nicknames',
     'keamkxn_profile_private.site_owners']) AS t(target_table))
    AS direct_writes_and_owner_reads_denied,
  NOT has_function_privilege('anon', 'public.save_player_nickname(uuid,text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.save_player_nickname(uuid,text)', 'EXECUTE')
    AS nickname_rpc_grants_correct;
```

If Pages fails after the migration, restore the previous website revision
through the repository workflow and retain the additive tables. If access
must be disabled, remove the owner membership through the SQL Editor.
Rehearse any data recovery in a separate Supabase target before switching
production.

## Identity and compatibility

Nicknames are stored separately by player UUID. The shared account can
read them under the existing administrator restriction. Existing profile
and match saves have no nickname write path. A foreign key prevents an
ordinary player-key update or deletion from orphaning a nickname. The
legacy schema's broader player permissions can still change canonical
names or stable keys, subject to existing constraints. A rename leaves
the nickname attached to the original UUID. PR #18 narrows direct player
updates to the rating column.

Saved presets retain their original names, identity fields and ratings.
An existing database ID resolves the current nickname for display. Match
history continues to display canonical usernames. Statistics use the
same stable keys as before and show nicknames as display labels.
Temporary Generator name edits stay local for registered players in the
generated-result submission path.

When integrating PR #18, retain its transactional match RPC and retain
the nickname relationship in the registry and statistics read projections
in `js/statsApi.js`. It does not require edits to the PR #18 migration.

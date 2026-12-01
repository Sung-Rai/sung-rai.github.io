# Player management

The Players tab uses the existing Supabase administrator membership check.
`players.default_rating` is the only base rating. Activity is stored in
`player_profiles`, and assessed role proficiency is stored in
`player_role_profiles`. An unassessed role has no row. Both tables use existing player UUIDs. With a
successful activity read, a missing profile row means active and unassessed.
If activity cannot be read, the Generator shows an error and offers **All**
and **Retry**. It does not treat missing results from a failed query as active.

## Ratings and the Generator

- Edit permanent database ratings in the Players profile. Newly selected
  database players start at that rating. Numberline adjustments, Saved Players,
  and presets keep their own values for team generation. Submitting a match
  preserves the permanent ratings of existing database players.
- Saving a profile without editing its rating leaves the current database
  value intact. If a concurrent edit conflicts with the save, the profile
  editor asks the administrator to reload.
- Proficiency levels describe the player relative to their own strongest role.
  Several roles can be strongest. Clearing a proficiency returns that role
  to Unassessed. The Generator does not use assessment
  values to score teams.

## Migration compatibility

Apply only [20261201_player_profiles.sql](migrations/20261201_player_profiles.sql)
to a separately approved target after rehearsal. The migration adds two
tables, functions, grants and policies without changing existing player or
history rows. It uses the audited `is_admin()` signature, rating column and
match history columns. It does not need the transactional match-saving
migration in PR #18. Either migration order is supported. If PR #18 is
deployed, its database migration and matching website revision must still
ship together for match saving.

When integrating PR #18, retain its transactional `save_completed_game` call
and this branch's removal of the Generator's post-save rating write in
`js/script.js` and `js/statsApi.js`. The match RPC already leaves existing
ratings intact. This change requires no rating schema or grant changes.

The directory function runs with caller rights. The profile save transaction
uses a private function, excluded from the Data API's exposed schemas, with
an explicit administrator check and an empty search path. The public wrapper
also runs with caller rights. The two new tables grant authenticated reads
subject to administrator RLS. Direct client writes, including `TRUNCATE`,
are denied. PR #18 separately addresses older table grants.

## Verification before release

Use a fresh local Supabase project with synthetic data. Re-create the audited
baseline, including `players.default_rating`, admin membership and the
admin-only RLS policies. Run the Players migration against that baseline and
verify the Players and Generator workflows. Rehearse the migrations again
in both orders with migration 001 from PR #18 if testing combined schema
compatibility. The legacy `schema.sql` on main is an old snapshot and does
not reproduce all audited permissions.

Use separate anonymous, ordinary signed-in and admin sessions. Check
directory and profile reads, persisted writes, direct grants, rollback of a
partially invalid save, stale profile and rating edits, role clearing,
activity filters, and presets with inactive players. In the browser, check
search, sort, both themes and mobile layout. Save an old preset, edit one
participant's base rating in Players, reload the preset, and submit a
generated match. Verify the saved match has all ten participants and that
all ten permanent ratings retain their pre-submission values.
Verify the Data API exposes `public` and continues to exclude
`keamkxn_profile_private`.

## Production rollout

1. Confirm the approved PR targets Sung's `main` and its required checks
   and reviews have passed. Schedule a short window without match or rating
   writes so backup counts and post-migration counts are comparable.
2. On Windows, start Docker Desktop and run the existing local backup tool
   in PowerShell:

   ```powershell
   & (Join-Path $env:LOCALAPPDATA 'KeamKxN/BackupTools/Backup-KeamKxN.ps1')
   ```

   In the correct Supabase project, open **Connect → Session pooler** and use
   its **Host** field. Supply the path to the downloaded Supabase database
   CA certificate. Enter the database password at each hidden prompt.
   Keep the files in the private `KeamKxN/DatabaseBackups` folder printed by
   the script. Keep a separate secure record of project settings needed to
   rebuild the project, including enabled extensions, exposed Data API
   schemas, Auth providers and redirect URLs, and any custom Auth or Storage
   configuration in use.
3. Check that the script reports a readable archive and completed inventory
   and hashes. In the backup directory, verify the recorded checksums:

   ```powershell
   Import-Csv .\sha256.csv | ForEach-Object {
     if ((Get-FileHash -LiteralPath $_.File -Algorithm SHA256).Hash -ne $_.SHA256) {
       throw "Checksum mismatch for $($_.File)"
     }
   }
   ```

   Before relying on the archive for recovery, rehearse restoration in a
   disposable Supabase instance. Use `pg_restore --list` to review the custom
   archive and prepare a restore list for the target. Supabase already
   provides its own platform roles and managed schemas. Restore required
   custom roles from `roles.sql`, application schema and privileges, then
   data including Auth users and identities, keeping original UUIDs.
   Check the restored counts against `source-counts.csv`, the admin
   membership join, and admin and non-admin authorization. Keep restored
   production data private. Use the
   [Supabase logical restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
   for managed-schema and privilege details.
4. After explicit migration approval, open the correct project's **SQL Editor
   → New query**, paste the complete migration and run it once. It runs in
   one transaction. This release only needs the Players migration. Compare
   these read-only results with the backup counts and confirm the two new
   tables start empty:

   ```sql
   SELECT (SELECT count(*) FROM public.games) AS games,
     (SELECT count(*) FROM public.players) AS players,
     (SELECT count(default_rating) FROM public.players) AS rated_players,
     (SELECT count(*) FROM public.game_players) AS participants,
     (SELECT count(*) FROM public.game_bans) AS bans,
     (SELECT count(*) FROM public.admin_users) AS admin_memberships,
     (SELECT count(*) FROM public.player_profiles) AS profiles,
     (SELECT count(*) FROM public.player_role_profiles) AS assessments;

   SELECT c.relname, c.relrowsecurity AS rls_enabled,
     has_table_privilege('anon', c.oid, 'SELECT') AS anon_can_read,
     has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE')
       AS authenticated_can_write_directly,
     has_table_privilege('authenticated', c.oid, 'DELETE, TRUNCATE')
       AS authenticated_can_delete_or_truncate
   FROM pg_catalog.pg_class c
   WHERE c.oid IN ('public.player_profiles'::regclass,
     'public.player_role_profiles'::regclass);
   ```

   Both tables should report RLS enabled and false for the other three
   checks. Confirm the Data API still excludes `keamkxn_profile_private`.
5. After separate merge approval, merge through GitHub and wait for the
   Pages deployment of the merged revision. Sign in as an administrator
   and open Players, confirm historical counts and ratings, and check the
   Generator's Active and All views and that an existing preset loads. Check
   a signed-out session for the absence of admin controls. Use the disposable
   environment for synthetic matches. After deployment verification,
   synchronize local `main` and clean up the merged feature branch.

## Recovery

- **Migration fails before commit.** Keep the website on its current
  revision and check that the transactional migration left no new objects.
  Diagnose the error in a disposable database before retrying.
- **Website fails after migration.** Revert the website release through the
  repository workflow and verify the replacement Pages deployment. Keep
  the additive tables and any saved profiles. The pre-milestone website
  still writes numberline ratings on generated submission, so pause
  generated-match submission during this fallback.
- **Data restoration is necessary.** Pause writes and take a separate
  backup of the current state. Restore the verified pre-migration backup
  into a fresh Supabase target first. Reconcile changes made since the
  backup before switching the website configuration to the restored
  target. Keep the original project available until the restored data,
  grants and Auth behavior are verified. Dropping the profile tables or
  replacing the production database requires a separate recovery decision.

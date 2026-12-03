# Experimental role ratings

Open **Role Rating Settings** under Generator and unlock Owner mode to view
the diagnostics. Settings and the **Rating matrix** both start collapsed.
Ten valid numberline ratings produce a lobby average, two thresholds and five
role ratings per player. **Inspect a calculation** shows the baseline and intermediate
values. Unassessed roles have a provisional default of zero, displayed
separately from assessed strongest roles. If a registered player's
assessments cannot be loaded, the preview shows them as unavailable.
The matrix defaults to **Both**, with the signed change from the numberline
rating under each final effective rating. Switch to **Ratings** or
**Changes** for a more compact view. Positive and negative changes have
distinct signs and highlights. Displayed ratings and changes use up to two
decimal places. Calculations and model inputs keep their full precision.

Use the existing Owner Lock to edit the threshold fraction, default
penalties, five role weights and player-role overrides. Select a registered player and role in
the inspector. A blank override removes that override. **Save settings**
publishes the whole model. **Reset to defaults** restores the original
factors and removes all overrides in the preview. Save to publish the reset.
Unsaved edits apply to the Owner's preview and generation only and are
discarded on lock, expiry, sign-out or reload. Overrides use persistent
player IDs. Guest players use the global Unassessed factor.

Signed-in shared users load and use the saved model without unlocking Owner
mode. Reload the page to pick up changes in an already-open shared session.
Owners can also use **Reload settings** while unlocked. Signed-out
guest lineups use built-in defaults. An absent settings row also uses the
defaults. If an authenticated read fails, reload the page to retry.
The site blocks Role-aware generation until the saved model loads.

**Role-aware** is the default generation mode. It draws two players per
role, fixes those roles, and picks the smallest adjusted team gap across
the 32 labelled splits. Equivalent optima are chosen at random. The
original five modes still use their numberline-based algorithm and
boards.

After calculating the V1 rating `R`, V2 computes `E = M + w × (R − M)`
using the same lobby mean. Each assigned role's weight defaults to 1
and can be set from 0.5 to 2 in steps of 0.05. A weight of 1 returns
V1 exactly. Larger weights move ratings farther from the mean in
either direction. Smaller ones move them closer. Effective ratings
stay unclamped. Neither V1 nor V2 influences the role draw.

Role-aware boards default to **Adjusted**. **Base** shows the original
numberline ratings. Adjusted totals sum full-precision ratings and are
rounded only for display. Each board keeps the ratings used to generate
it, including when settings or the numberline later change.

## Database rollout

The additive [settings migration](sql/migrations/20261202_role_rating_settings.sql)
requires the deployed Players and nickname migrations. Apply it before
deploying this website revision, after approval and a fresh backup.
It adds a settings table and an override table. A shared administrator
can read both through RLS. The owner RPC reuses the existing database
Owner Lock check on every write. Direct client writes have no grants.
Saves replace the model atomically and use a revision check to prevent
overwriting a newer save.

After migration, confirm both tables have RLS and that client roles
have no insert, update, delete or truncate grants. The settings RPC
should return null for a shared administrator until the first Owner
save. Verify the existing Profiles and Owner Lock workflows before
deploying. A website rollback can leave the additive tables in place
and retain the saved model.

```sql
SELECT c.relname, c.relrowsecurity AS rls_enabled,
  NOT has_any_column_privilege(r.name, c.oid, 'INSERT, UPDATE')
    AND NOT has_table_privilege(r.name, c.oid, 'DELETE, TRUNCATE') AS direct_writes_denied,
  r.name AS client_role
FROM pg_class c CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(name)
WHERE c.oid IN ('public.role_rating_settings'::regclass,
                'public.role_rating_overrides'::regclass);
```

## Historical snapshots and the transaction boundary

The deployed save path writes the game, participants and bans through
separate requests. Adding a fourth request could leave a saved game
without its snapshot or record a snapshot for a partially saved game.
The Role-aware release therefore leaves historical snapshots absent.
There is no snapshot migration or backfill in this release.

After separately approved integration of PR #18, extend its transactional
save RPC to accept an optional versioned model payload. Add an immutable
one-to-one snapshot table keyed by game ID in the same follow-up. Use the
match-history read policy and grant client roles no direct write access.
Insert the snapshot inside the match transaction, after the roster has
been resolved to database player IDs. Retain the recorded winner on the
related match. Existing records, manual entries and imports can omit the
payload.

Capture the payload when generating, before the lineup or settings can
change. Store the model version and generation timestamp, mode, lobby mean,
threshold fraction, and a copy of the factors and weights used. Per player,
store the stable database ID once resolved, team, role, numberline baseline,
assessment including the unassessed state, applied factor and any override,
proficiency-adjusted rating and effective rating. Store both team totals
and their absolute gaps. Validate the payload version, ranges and derived
values in the transaction. Compare the original roster by identity, team
and role with the submitted roster before saving a prediction. For a
mismatch, save the match with its prediction explicitly absent or store
the original as mismatched. For later role edits, compare the immutable
snapshot roster with the current match roster when reading it.

Test the transaction with an intentionally failing snapshot insert and
verify rollback of all match rows. Save a valid snapshot, edit permanent
ratings, names, assessments and settings in a separate session, and
compare the stored snapshot before and after. Correct a saved match role
and verify the UI identifies the original prediction as mismatched.

## Deployment order

1. Verify a fresh production backup and rehearse the settings migration
   against a disposable restore.
2. After approval, apply the additive settings migration. Verify the grants,
   RLS and shared reads, and keep the private schema outside the Data API.
3. If releasing Owner player management in the same rollout, coordinate its
   migration with the website deployment as described in
   [Owner match management](OWNER_MATCH_MANAGEMENT.md).
4. After merge approval, deploy the website and smoke-test Role-aware,
   a Classic mode and Owner settings. Keep the previous website revision
   available for rollback.
5. Treat transactional match saving and snapshots as separate approvals.
   Reconcile the pending PR #18 changes with the deployed website before
   introducing the optional snapshot payload.

## Mathematical checks

Run `node --test KeamKxN/tools/test-role-ratings.mjs KeamKxN/tools/test-role-aware-algorithm.mjs`
from the repository root.

At fixed lobby average, the outside slopes with respect to the baseline
are `1 + p` below and `1 − p` above. On the lower interpolated side the
slope is `1 − p(1 − f)/f`. The upper interpolated side has slope
`1 − p + pM/T` when its threshold distance is positive. All are
nonnegative for `0.5 ≤ f ≤ 1` and `0 ≤ p ≤ 1`. At the boundaries the
interpolated basis joins `M` at the mean and `T = d` at a threshold.
Since the basis is nonnegative, increasing a penalty cannot increase
the role rating. These statements hold with the lobby average fixed.
Below a fraction of 0.5 the lower interpolated slope can turn negative
at a penalty of 1. A penalty above 1 can reverse the upper outside slope.

Some settings produce ties instead of strictly increasing ratings. At
`f = 0.5`, `p = 1` and `M = 50`, baselines from 25 through 50 all
return zero. With the default fraction, a lobby at 50 gives the same
rating of 25 to a player at baseline 50 and penalty 0.5 as to an
unpenalized player at baseline 25. The model permits negative values and
has changes in slope at the thresholds. The basis can also increase
above the mean if the upper threshold distance exceeds the mean. Edited
penalties are independent, so the owner can reverse the ordering of the
defaults. Near a mean of 100, the upper interpolated range can be very
narrow and the rating can rise sharply within it. With a mean of 99,
`f = 0.5` and `p = 0.5`, baselines of 99 and 99.5 return 49.5 and
99.25 respectively. When the lineup changes, its new mean can change
role ratings even for players whose baseline has stayed the same.

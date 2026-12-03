# Owner match management

The Generator no longer submits completed games. Use Add Game to record a match. The legacy Import tab still accepts both formats. If a file references an unregistered player, an Owner must register that player before retrying the import. Match entry uses existing player identities and leaves their permanent ratings alone.

The Players tab uses the existing Owner Lock to authorize registration and changes to player activity. Registration creates the player and optional nickname in a single transaction. Deactivation preserves the player ID, profile, rating, saved presets and historical matches. The site has no player deletion operation.

## Transactional Match History plan

The deployed match save creates the game, participants and bans in separate requests. The open [transactional match-saving PR](https://github.com/Sung-Rai/sung-rai.github.io/pull/18) adds a transactional save and a revision check for role edits. Match History editing and deletion need this foundation or an equivalent. The current branch leaves those operations pending review.

1. Reconcile PR #18 with the current website in a separately approved integration. Require its save function to resolve registered player IDs instead of creating missing players. Keep normal match creation available to the shared account and preserve explicit profile rating edits. Restrict retrospective changes to Owner mode.
2. Use the same match revision and row lock for every retrospective mutation. In one database transaction, check the existing Owner session, lock the game, compare the revision, validate the entire draft, then update the game, participants and bans. Reject stale revisions and leave the full match unchanged when validation fails. An edit must never update player ratings.
3. Reuse Add Game for editing date, title, winner, notes, participants, roles, champions, KDA and bans. Use a deliberate Save action, with Enter in text inputs reserved for autocomplete where appropriate. Confirm a delete from Match History and delete only the identified match and its owned child rows. Verify the foreign keys before relying on cascades. Refresh history and statistics after either mutation succeeds.
4. Keep generation data absent for matches without a recorded snapshot. Future snapshots must be written in the same transaction as the match and tied to the original generation-time lineup. If a later edit changes the lineup or roles, preserve the snapshot as an original prediction and flag the difference.
5. Test shared-user, expired-Owner and revoked-Owner denial through PostgREST, stale edit and delete races, child-write rollback, and unchanged historical player records and ratings on disposable Supabase.

## Player management rollout

The player management migration follows Player Profiles and Owner Lock. It revokes shared player creation and destructive player grants. The older website relied on a direct player upsert when saving matches or importing legacy files. Back up and rehearse the migration first, suspend match writes during the deployment window, then deploy the migration and updated website together. Test Owner registration and shared Add Game after release. Coordinate any website rollback with a reviewed database rollback for the earlier client. Role Rating Settings can be migrated independently.

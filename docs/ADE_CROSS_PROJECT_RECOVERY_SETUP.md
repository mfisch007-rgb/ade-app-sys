# ADE cross-project recovery setup (Supabase Free-compatible)

Create a **second Free Supabase project** for recovery. Do not reuse the production project as the recovery destination.

In the recovery project's SQL Editor, run the contents of `docs/sql/ade_recovery_storage.sql`.

Add these Vercel Production environment variables (server-only; never use NEXT_PUBLIC):
- `ADE_RECOVERY_SUPABASE_URL`: recovery project's Project URL.
- `ADE_RECOVERY_SUPABASE_SECRET_KEY`: recovery project's secret/service-role key.
- `ADE_RECOVERY_STORAGE_TABLE=ade_recovery_kv`.
- `ADE_RECOVERY_RESTORE_TABLE=ade_recovery_restore_kv`.

Configure UptimeRobot to monitor `https://ade-apex-community.vercel.app/api/v1/recovery/health` at a modest interval (5 minutes is adequate). The endpoint returns only `OK`/`UNAVAILABLE` and a snapshot count; it exposes no credentials or records. It also generates legitimate recovery-project activity so the Free project is less likely to pause for inactivity.

The recovery project uses two separate tables: one for encrypted backup manifests/chunks and one empty isolated restore target. The drill restores the exact original keys into the second table, verifies each value, then deletes the temporary restored records. It refuses to run if the restore table is not empty. The manager reuses `ADE_TENANT_SECRET_VAULT_KEY` for AES-256-GCM snapshot encryption. It refuses to run if that key is not configured. Do not replace or rotate the existing key for this task.

The source data is limited to 800 key/value records and 10 MiB per snapshot. The encrypted snapshot is written to the separate recovery project; the restore drill decrypts it and restores the exact original key/value names into the dedicated empty restore table, verifies every record, then deletes the temporary restored records. The production source is never modified by the drill.

After configuring Vercel, redeploy. In Admin → Settings / Founder → External Services, check Recovery status, create a snapshot, then run the isolated restore drill. Retain the returned snapshot ID/checksum and drill result. Delete snapshots only when explicitly approved.

Free-plan constraints: each active Free project has a 500 MB database quota; Free projects may pause after a week of low activity. Keep the recovery project small and send occasional legitimate health/read requests. Free projects do not include Supabase automatic database backups; this application-level encrypted logical snapshot is not a replacement for periodic off-site database exports. Keep the snapshot limit conservative and monitor project usage.

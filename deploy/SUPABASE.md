# Render and Supabase for WayMate

This package targets a private pilot. Android keeps its offline Room database. The server uses PostgreSQL in a private schema. A deployment that selects Supabase will fail startup if it cannot verify its storage key or database. Render cannot silently fall back to a local file.

## Connect once

Use the Supabase connection card in ChatGPT and sign in to the organization that should own WayMate. The repository also contains a [Codex MCP configuration](https://developers.openai.com/codex/mcp/) for a trusted checkout opened at the WayMate root. If using local Codex instead of the card, use the Mac launcher next to this ZIP or run `codex mcp login supabase` with the server configured. Start a new Codex session in the trusted project if necessary. Do not share OAuth links, database passwords or secret keys in chat.

The local MCP configuration is limited to the existing WayMate project and excludes account management. It is separate from the login used by the running API. Use a separate scoped configuration for another project.

## Database and application

1. The existing WayMate project already has schema version 1. Run `supabase/verify_waymate.sql` for a read-only check. Expect three protected tables, five expected indexes and zero exposed roles. Storage initialization stays false until the server first opens the database with its encryption key. The schema was installed in the SQL Editor, so CLI migration history may not contain it. Do not reapply the create statements to this project. For a fresh project only, apply `supabase/migrations/20261226000100_waymate_backend.sql` once before starting the API. Keep this schema outside the exposed Data API schemas.
2. Use the root `render.yaml` Blueprint with a repository containing this package. Render builds the Node 24 Docker image. Public registration, provider SMS, automatic calls and push are off. The phone can send SMS only with the permitted build, consent, permission and carrier service.
3. In Render's secret settings, set `DATABASE_URL` using the [Supabase session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) Postgres URI on port 5432. Use a database login with access to waymate_private, preferably a dedicated server role with the required grants and row policies. Percent-encode special characters in the password. Omit URI query parameters. TLS certificate and hostname verification are enforced. For a private CA set `PG_CA_CERT` to the supplied CA PEM. Publishable and service-role API keys cannot substitute for a database login.
4. Enter `ORS_API_KEY` and `PRIVACY_CONTACT_EMAIL` privately on Render. It provides the HTTPS origin and generates `DATA_KEY` and `ENROLLMENT_CODE` for a new installation. Securely back up the data key before using the service. A replacement key cannot decrypt existing data. Preserve the pilot enrollment code for an existing installation. Do not include any of these secrets in the app.
5. Confirm that /ready returns status ok, storage supabase, routing true, sos_channel device and cloud_sms, live_alerts and public_signup all false. Verify /privacy and /delete-account. Confirm the routing key with a test walk. Test a controlled restart with a pending check-in and verify that replay creates just one incident.

## Existing SQLite data only

If there is no SQLite file to transfer, skip the importer. Otherwise stop writes on the old service, keep a protected backup and prepare an empty destination. The importer requires Node 24 and the locked API dependencies. Supply DATABASE_URL and the target DATA_KEY through a secret manager. Use SQLITE_DATA_KEY for a different encrypted source key. Use the same target DATA_KEY on Render. With the new service stopped, run the following in api.

```sh
npm ci --ignore-scripts
npm run import:sqlite -- /absolute/path/to/old.sqlite
```

The importer opens SQLite read-only and verifies integrity, ownership, each decrypted row and both table counts. It commits the data in a single transaction. It refuses a nonempty destination. Keep the source until the separate cutover and restore checks succeed. For a rollback after new writes, reconcile those writes first.

## Verification

Run `npm run test:postgres` and `npm test` in api after installing dependencies. The PostgreSQL tests use an isolated embedded engine and synthetic records. They make no live calls or messages. A local safety check is not a live deployment test.

An external monitor can request /health. [Render Free](https://render.com/docs/free) can sleep or restart. The worker checks persisted deadlines when it starts again. It cannot alert on time while it is stopped. Review database quotas and backups, and verify an independent restore before using the service with real journeys.

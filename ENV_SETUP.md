# Environment setup

For the current hosted backend, use [Render and Supabase](deploy/SUPABASE.md). The single-host Compose instructions describe the separate SQLite installation.

Use separate domains, databases, keys, service accounts and carrier projects for each environment. The root and API examples are sanitized templates. Keep secrets in a restricted host secret store. Render private files with mode 0600 under directories with mode 0700. Never print resolved Compose configuration, upload private exports, or put credentials in Gradle, APK resources or browser code.

## Development

Use a fresh isolated checkout. Run `python3 scripts/configure_local.py` only on a trusted development workstation. It can copy existing private service values from Android local properties. On a fresh installation without a default database it generates a data key, enrollment and worker secrets. It does not rotate an existing data key. An older unkeyed environment continues to write plaintext until configured. Keep live delivery off, use synthetic contacts, and leave the saved phone connection alone.

## New isolated deployment

Prepare an empty secrets directory. Use the examples in deploy/ for Compose interpolation and backup credentials. For the service, select only the required keys from api/.env.example. Generate new values from a secure secret manager. Store recovery material separately before first use. Avoid shell history and console output. Do not replace keys on an existing database.

| File | Setting | Usage |
|---|---|---|
| secrets/compose.env | DOMAIN, EDGE_SUBNET, EDGE_IP, RELEASE_TAG | DNS hostname without scheme or port, non-overlapping private IPv4 subnet, one unused static gateway container address in that subnet, unique immutable release identifier |
| secrets/api.env | DATA_KEY | Independent random 32 bytes encoded as standard padded base64. Needed to read every encrypted record |
| secrets/api.env | ENROLLMENT_CODE | Random high-entropy secret, at least 32 characters in production. Distribute only to approved pilot installations |
| secrets/api.env | ORS_API_KEY | Server routing, search and address lookup. Scope and quota restrict at provider |
| secrets/api.env | SHARE_TTL_MINUTES, RETENTION_DAYS | 1–120 minutes, default 120. Deletion off at 0. Set 1–3650 only after approval |
| secrets/api.env | AUDIT_RETENTION_DAYS, HSTS_ENABLED | 1–365 days, default 14. Leave HSTS false until valid HTTPS and renewal are verified |
| secrets/api.env | INCIDENT_DATA_PATH, WALKING_DATA_PATH | Use bundled evidence defaults or a reviewed read-only dataset. Disable synthetic previews for production |
| secrets/api.env | SOS_CHANNEL, VOICE_PROVIDER, LIVE_ALERTS_ENABLED, LIVE_SMS_ENABLED | Default device mode requires both switches off. Cloud SMS requires sms, twilio and both switches on. Automated voice is an explicit alternative. |
| secrets/api.env | PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, PLIVO_FROM_NUMBER, PLIVO_APPROVED_CONTACTS | Approved provider identity, registered source and a private JSON object mapping installation UUIDs to arrays of consenting international phone numbers. See [voice delivery](docs/VOICE_DELIVERY.md) |
| secrets/api.env | N8N_WEBHOOK_URL, WORKER_TOKEN, TWILIO_AUTH_TOKEN, TEST_RECIPIENT_ALLOWLIST, APPROVED_CONTACTS | For Twilio SMS via n8n. HTTPS, worker secret of at least 32 characters, verified sender setup in n8n, explicit number list and per-installation map. Trial sync disabled |
| secrets/backup.env | BACKUP_KEY, BACKUP_INTERVAL_HOURS | A different random 32-byte padded base64 key. Default six hours, allowable range 1–24. The API must never receive this key |

Compose supplies NODE_ENV=production, HOST, PORT, PUBLIC_BASE_URL, TRUSTED_PROXY_IP, AUDIT_DIR and DATABASE_PATH. Never reuse a development tunnel for release. In CI set repository variable WAYMATE_PUBLIC_ORIGIN to the public HTTPS origin only. The Android app reads the public origin from api/.env during a release build. The runtime server secrets file stays outside that build.

N8N_API_KEY, Twilio account and sender preparation fields, Pinecone credentials, namespace and incident import metadata belong only in the relevant offline tooling environment. Telegram credentials have no runtime use. No bot, webhook secret or bot environment variable is needed.

## Public accounts and signed builds

PUBLIC_SIGNUP_ENABLED defaults to false. The existing pilot continues using ENROLLMENT_CODE. On a separately approved public host, enable public registration only after setting a monitored PRIVACY_CONTACT_EMAIL, DATA_KEY, stable PUBLIC_BASE_URL and approved positive RETENTION_DAYS. The address is published on /privacy and /delete-account. Never use a private or example address. Public mode rejects new shared-code enrollment. A pilot secret is optional in public mode and must never be distributed as a public login. Keep a separate pilot environment for old installations.

Public users request a 192-bit personal access code in Settings → Service connection and save it privately before activation. Unused codes expire after 30 minutes. The service stores a digest. An activated code is a long-lived sign-in credential. It can re-establish the same identity after logout and authorizes deletion. Repeated requests are rate limited. Never put the code in an issue, URL or screenshot. The service cannot recover lost codes by email.

For release signing use an isolated trusted runner. Inject WAYMATE_UPLOAD_STORE as an absolute path to the protected upload keystore, WAYMATE_UPLOAD_ALIAS, WAYMATE_UPLOAD_STORE_PASSWORD and WAYMATE_UPLOAD_KEY_PASSWORD. Configure WAYMATE_UPLOAD_CERT_SHA256 separately from a trusted upload certificate record. No path or value belongs in source. Partial signing configuration fails. Without upload credentials, an unsigned preview may build but the release script will block it. Do not expose signing secrets to pull requests. Never create a replacement upload key for an existing listing without the owner's recovery process.

## Approved new-host settings

Use deploy/api.env.example, deploy/compose.env.example and deploy/backup.env.example for new deployments. The host bootstrap in [the deployment guide](DEPLOYMENT_GUIDE.md) creates protected copies. The approved new-host values are RETENTION_DAYS=7, AUDIT_RETENTION_DAYS=14 and BACKUP_RETENTION_DAYS=30. Compose supplies the last value to both the public policy and backup scheduler. Existing hosts without an explicit value retain disabled backup cleanup. The root and API development templates keep retention off. No real credentials belong in any example.

## Optional guardian Web Push

Fresh host preparation generates a separate P-256 VAPID signing key in the private API environment file. The feature defaults to off. For an existing host, provision a dedicated P-256 private key as base64 PKCS8 DER in the backend secret manager under `WEB_PUSH_PRIVATE_KEY`. Use a different identity on each origin. Keep the same key across restarts. Never place it in Android, HTML or a public environment. Rotation requires refreshing browser subscriptions.

Enabling `WEB_PUSH_ENABLED=true` requires a stable HTTPS `PUBLIC_BASE_URL`, `DATA_KEY` for encrypted storage and an operational `PRIVACY_CONTACT_EMAIL`. The push service sees this support email. Start with a separate staging deployment. Allow HTTPS egress to fcm.googleapis.com, updates.push.services.mozilla.com and web.push.apple.com as applicable. Keep the worker at /share/guardian-worker.js on the same origin. Test with consenting devices before a release. Disabling the feature and restarting stops new dispatches. Messages already accepted may still arrive.

# Deployment and rollback

**Release is on hold.** Use the following procedure only on a fresh isolated staging host until the [release checklist](PRODUCTION_CHECKLIST.md) is approved. Do not point test builds at existing production data. Keep the prior service, volume and image intact. Never run two delivery workers on copies of the same live jobs.

## Build and stage

1. Use a clean reviewed checkout with a supported Node 24 patch, JDK 17, Android SDK 36, Docker Compose and Gitleaks. Pin reviewed image digests in the deployment environment. Use a dedicated non-root host account, encrypted disk, locked-down SSH, clock synchronization and OS security updates. Limit Docker administration to operators with secret access.
2. Run the checks below with an empty environment for service credentials. Inspect the redacted history findings independently. A known history failure remains open until controlled remediation. The API runs JS directly, so syntax checks, locked installation and tests are its build gates. Android needs the actual Gradle build. Use a clean build workspace containing only the public API origin in api/.env.
3. Prepare [environment files](ENV_SETUP.md) on the host. Use a dedicated staging domain and empty volumes. Give the backup container user, UID 1000 in the current image, private write access to the backups directory. Keep live delivery disabled. Set DNS, allow only 80/443 to the gateway and block external access to 8787. Do not expose the Docker socket or Caddy administration.
4. Validate Compose quietly. Start on the isolated host only. Check health, readiness, certificate chain and renewal. Verify proxy-generated forwarding headers, correct Host and HTTPS enforcement. Caddy terminates TLS 1.2/1.3. The final hop uses a private Docker network on a single trusted host. Keep HSTS disabled until HTTPS reliability is established, then explicitly enable and validate it.
5. Test enrollment, an entirely synthetic walk, link verification, revocation, permission loss, cancellation, arrival, data deletion and recovery. Confirm no external deliveries and no sensitive access logs. A successful readiness response says nothing about carrier delivery.
6. For an approved rollout, use a new immutable image tag. Rehearse the client and server upgrade together. Older links require reissue, old GET searches are disabled in production and old Android builds cannot read protected snapshots. Obtain owner approval before replacing anything. Keep legacy delivery disabled until consent and signature tests pass.

### Clean checkout checks

```sh
python3 scripts/release_audit.py
gitleaks dir --redact=100 --no-banner .
git diff --check
(cd api && npm ci --ignore-scripts --no-audit && npm run check && npm test && npm audit --omit=dev)
(cd android && ./gradlew --no-daemon :app:testDebugUnitTest :app:lintRelease :app:bundleRelease)
python3 scripts/release_audit.py --artifact android/app/build/outputs/bundle/release/app-release.aab
```

### Isolated host commands

```sh
docker compose --env-file secrets/compose.env -f compose.production.yaml config --quiet
docker compose --env-file secrets/compose.env -f compose.production.yaml build --pull api
docker compose --env-file secrets/compose.env -f compose.production.yaml up -d
docker compose --env-file secrets/compose.env -f compose.production.yaml ps
```

## Operations

Run one always-on SQLite writer with WAL, busy timeout, persistent volume, durable jobs, a one-second deadline loop, signal handling and restart on exit. The single embedded connection needs no external pool. Do not autoscale it. Sleeping services can miss deadlines. Restarts do not make unknown delivery safe to retry. Reconcile with the carrier. The local limiter resets on restart. No regional redundancy, external paging or tested capacity guarantee exists.

Monitor /health and /ready independently every 30 seconds. Page on two consecutive failures, stale worker, database errors, unknown deliveries, unusual volume, audit write failures or backups older than two intervals. Restrict readers of /data/security-events and container output. The gateway drops request logs. Only collect status and latency from probes. Never include real route URLs, body text or provider payloads in monitoring. Restart policies alone do not recover a hung but still running process.

## Backup and restore drill

The scheduled sidecar has no networking. It reads SQLite with the online backup API and writes authenticated encrypted snapshots to backups/. Its transient raw snapshot is in private memory-backed storage. Backups are local until copied off-host. Arrange separate encrypted storage, key escrow, storage alarms and approved expiry. A six-hour schedule can lose at least the changes since the last successful run. Measure actual recovery time in staging.

On an isolated recovery host, pre-create a private recovery directory and provide the original backup key through the protected file. Restore to a fresh path only.

```sh
umask 077
node --env-file=secrets/backup.env api/src/backup.js restore "$SNAPSHOT_PATH" "$NEW_DATABASE_PATH"
```

The restore verifies authentication, SQLite integrity and expected tables and refuses to overwrite an existing file. Validate application reads with the original data key on an offline copy. Reconcile deletions, revoked sessions, expired links, timers and pending jobs before allowing traffic. Do not dispatch alerts from a restored snapshot. Test a wrong key and monitor backup age.

## Rollback

Freeze new admissions, preserve the current database and capture the last confirmed delivery state. Isolate outbound workers before switching traffic. Prefer the last known compatible encrypted-reader image and matching client. Rehearse recovery on a fresh volume if the previous version cannot read the data. Reconcile records created after the snapshot. Obtain separate owner approval for data replacement, potential loss and production cutover. Check health, authentication, an isolated rehearsal and delivery reconciliation before reopening. Never remove the original volume or force a downgrade of protected Android data.

## Protected copy of older records

After approval, use an isolated, consistent offline SQLite snapshot. Never use a running production database as input. Keep the source and original key escrowed. Supply SOURCE_DATA_KEY for already encrypted rows and DATA_KEY for the destination in a separate private file. Leave SOURCE_DATA_KEY unset only for a wholly plaintext source. Use an empty private destination directory.

```sh
umask 077
node --env-file=secrets/migration.env api/src/protected_copy.js "$OFFLINE_SNAPSHOT" "$UNUSED_DESTINATION"
```

The utility reads the source in a transaction, checks table columns and ownership, copies logical rows into a fresh keyed database and verifies each decoded result. It refuses to replace an existing path. It does not change legacy access semantics, scrub older backups, migrate Android files or switch any active service. Independently compare counts, restore and exercise a rehearsal before a separately approved cutover. Never start a delivery worker against the copy until stale jobs and any superseded access have been reconciled.

## Fresh-host preparation and isolated checks

Use a new trusted host, Node 24 and the reviewed checkout. Supply DOMAIN, RELEASE_TAG, EDGE_IP, EDGE_SUBNET, PRIVACY_CONTACT_EMAIL and ORS_API_KEY using protected environment injection. The edge address must be a free private address in the selected subnet. Reserve the first host address for the bridge. Choose a unique release tag. Never configure these values in a public workflow.

Run `node scripts/prepare_host.mjs` from the repository root only on that new host. The command requires an unused secrets directory and creates private API, backup and Compose files. It generates independent encryption keys and a pilot enrollment secret. It leaves registration, HSTS and live delivery disabled. Validate secret escrow and revoke access to bootstrap material before going live. Existing secret directories are never replaced.

Run `bash scripts/check_staging.sh` on an isolated Docker runner. It builds an image, creates disposable private volumes and an internal network with no host ports, uses a temporary Caddy CA and synthetic keys, checks HTTPS and policy pages, and restores a local encrypted snapshot to temporary storage. Its teardown is scoped to a random test project. The test neither issues a public certificate nor exercises an actual phone provider. The security workflow includes this test. Use the separate Android device workflow from a reviewed commit. Confirm the actual staging and production domains independently.

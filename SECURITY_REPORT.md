# WayMate security assessment

[Latest function audit and 17 open release risks](FUNCTION_AUDIT.md) · [Function coverage ledger](docs/FUNCTION_COVERAGE.csv)

> **Follow-up** — See [public release review](PUBLIC_RELEASE.md) for updated counts, personal accounts, public privacy pages, signed-build gates and cleanup. The tables below record the initial twelve-phase review.

**23 December 2026 · Release decision — hold.** A credential was committed previously. A clean current working-tree scan cannot establish revocation or prove the absence of secrets. No evidence collected here establishes unauthorized use. This is a defensive source and configuration review with synthetic checks, not a certification or live assessment.

Scope covers the local WayMate checkout including its pre-existing changes, Android client, guardian HTML, Node service, SQLite, scripts, workflows, deployment configuration, reachable Git history and a previously built APK. No production system, phone, shared Git history or live alert recipient was changed. The API has no separate browser frontend build, password database or WebSocket service. See the [inventory and progress](SECURITY_PROGRESS.md) and [authorization matrix](SECURITY.md).

## 1. Fixed and tested locally

Each row describes a bounded change. The residual column states what the evidence cannot establish.

| Concern and initial severity | Cause and implemented control | Files and evidence | Residual risk |
|---|---|---|---|
| Critical · Telegram credential | An unused workflow exported a bot token and personal fields. Removed the obsolete export and excluded reintroduction. No active Telegram bot, webhook or sender was found | SheShield.json removed, n8n/IMPORT_CHECKLIST.md, scripts/prepare_n8n_cloud.mjs, .gitignore. Working scan clean. Legacy cloud import tests passed | Critical until provider retirement is independently confirmed. Telegram delivery tests do not apply |
| Critical · future secret commits | Local configuration and exports could enter Git. Added staged checks, private file exclusions, example environments and CI | .githooks/pre-commit, scripts/staged_secrets.py, scripts/release_audit.py, .github/workflows/security.yml. Three staged cases passed | History, external copies, missing local Gitleaks and remote settings remain open |
| High · account access | Long-lived installation bearers and inconsistent enrollment checks. Required enrollment, progressive throttling, hashed one-hour access, single-use rotating refresh, idle logout and confirmed deletion | api/src/sessions.js, Android ServiceCredentials, NetworkClient, TripRepository and settings. Synthetic rotation, expiry, replay, revocation, deletion and owner isolation passed | Shared enrollment and absence of recoverable identities remain high risk for a public launch |
| High · location and contacts | Plaintext snapshots, command duplicates and exposed query text. Added authenticated encryption on keyed server writes and protected Android payloads. Production app search uses POST. Added ownership guards, consent and permission handling | api/src/sealed.js, store.js, app.js, ProtectedTripDao.kt, TripTrackingService.kt, WaymateApi.kt. Crypto, wrong-key startup, ownership, retention and search tests passed | Legacy plaintext, local metadata, provider disclosures, device key loss and permission withdrawal on offline phones remain open |
| High · forwarded tracking links | Previous bearer-only access allowed viewing and acknowledgement. Added hashed invitations and viewer credentials, separate code, limited verification attempts, active recipient checks, revocation and short expiry | api/src/sharing.js, share.html, ActiveTripFragment.kt, api/test/security.test.js and companion_sms.test.js. Preview, replay, wrong contact, expiry, removal, revocation, cloud OTP and stale response checks passed | Both messages can still be shared. The manual sender chooses where to send the code. Polling and offline limits apply |
| High · API and provider abuse | Unrestricted origins, proxy ambiguity and inconsistent input handling. Added same-origin restrictions, production HTTPS and host checks, CSP, no-store, redaction, caps, typed checks for sensitive paths, provider signatures, installation-specific approvals and duplicate controls | api/src/boundary.js, app.js, delivery.js, plivo.js, server.js. Synthetic origin, size, input, rate, header, callback, consent and deduplication checks passed | Single-process throttling, edge behavior and carrier acceptance need verification. Some routes retain application validators rather than exhaustive schemas |
| High · emergency reliability | A request or unanswered call can be mistaken for receipt. Separate queued, unknown, failed, unavailable and acknowledged states. Direct Plivo synthetic speech can announce the last recorded address or GPS and age to approved contacts | api/src/plivo.js, alert_messages.js, api/test/plivo.test.js, cloud and rehearsal tests. No real notifications | Keypresses cannot prove identity or safety. Last positions can be stale or missing. Calling is disabled locally |
| High · operations | Temporary development host and no tested recovery. Added persistent Compose stack, graceful shutdown, restricted backup process, authenticated backups, fresh-path restore, health and event monitoring | compose.production.yaml, deploy/Caddyfile, api/src/backup.js, monitor.js, api/test/backup.test.js and security.test.js. Local restore, overwrite refusal, retention and event minimization passed | Docker, HTTPS, storage mounts, external alerts, load and off-host recovery unverified |
| Medium · dependency exposure | Incomplete automated checks and outdated Android release configuration. Added Dependabot and audit jobs, removed unused Android dependencies and updated release tooling | .github/dependabot.yml, android/app/build.gradle, API lockfile inspection, workflow parsing | Advisory coverage incomplete. There is no verified release artifact |

### Verification ledger

| Check | Result and limit |
|---|---|
| Current source and main manifest | Zero flagged path/rule pairs with the local scanner. It inspects selected patterns and excludes ignored files, selected binary types and files over 25 MB |
| Reachable history | 489 text blobs. Three historical paths flagged for the same Telegram credential. See [incident response](INCIDENT_RESPONSE.md) |
| Prior APK | Both inspected 64-bit libmapbox-gl.so variants failed the 16 KB ELF alignment check. This APK predates the updated source |
| API regression | 185 passed, 1 failed, 0 skipped. Node 24 offline harness used cached Fastify 5.12.5 and simulated unavailable opening_hours and suncalc. The India opening-hours test failed. Real solar behavior remains unverified. These results do not replace a clean locked run |
| Android | 42 JVM tests passed in an offline compatibility harness using SDK 34 stubs and temporarily adapted cached MapLibre imports. Resource compilation with aapt2 passed. SDK 36 Gradle, release R8, lint, device Keystore and signed AAB were not verified |
| Guardian | Two local jsdom simulations passed for the verification gate, GPS display, deduplication, acknowledgement, late response, closure and opt-in local speech. Playwright was unavailable. Real layout, accessibility and mobile browser behavior remain unverified |
| Static and configuration checks | JS syntax passed for API source, tests and scripts. Compose, Actions, Dependabot and OpenAPI parsed as YAML. Syntax alone does not prove runtime compatibility. No separate JS type-check or lint target was defined |
| Dependencies | All 52 inspected locked package entries had integrity metadata. npm ci, npm audit, npm outdated and Gradle dependency resolution were blocked by unavailable network access. Local Gitleaks and Docker unavailable |

The [Fastify advisory GHSA-4mh8-r7rc-xpvc](https://github.com/fastify/fastify/security/advisories/GHSA-4mh8-r7rc-xpvc) was reviewed against 5.12.5. The remaining advisory count, severities and exploitability are unknown. Re-run registry and Android dependency checks on a networked trusted runner, review each affected runtime path and update the lockfile with regression testing. Do not infer a clean audit from lock integrity.

## 2. Implemented but awaiting deployment

The Android client and server need a coordinated rollout. New manual guardian invitations require a separate code and production search requires the new request format. Older bearer-only links fail closed. The encrypted storage readers, scheduled backup process, Caddy edge, event files, Actions jobs, dependency automation and voice integration all await operational verification. Setup is in [ENV_SETUP.md](ENV_SETUP.md). Follow the [staging, deployment and rollback guide](DEPLOYMENT_GUIDE.md). Use a compatible prior image and a separate tested recovery volume for rollback. Do not downgrade encrypted records into an incompatible reader.

## 3. Verified in production

**None.** No real SMS, calls or alert dispatch, production database edits, GitHub administration, history rewrite, deployment, device replacement or Play upload occurred.

## 4. Requires manual owner action

- Confirm Telegram revocation. Review previously shared exports and authorize any shared-history cleanup. Enable GitHub push protection and branch checks.
- Approve the identity model, private contact consent, location disclosures, retention and any legacy data migration. Approve a verified release separately.
- Provide restricted production infrastructure, escrow and signing custody. Carrier onboarding and recipient approval must be independently established. [Plivo domestic calling in India](https://www.plivo.com/docs/voice/concepts/india-calling) requires an eligible account and approved KYC. No verification bypass or carrier account was created.

## 5. Unresolved issues

Do not publish this build. The main blockers are the historical incident, public identity and recovery, consent, old plaintext and incomplete lifecycle controls, unresolved dependency and signed artifact checks, and unverified emergency reliability. A journey can remain active until ended. Revoking a guardian does not disable the traveller's separate GPS monitoring. The single host has no hot standby and local limits reset on restart. See [privacy and retention](PRIVACY_AND_RETENTION.md) and the [production checklist](PRODUCTION_CHECKLIST.md) for precise acceptance gates.

# WayMate security progress

Local review of the uncommitted WayMate working tree on 23 December 2026. Completion counts completed local phase reviews out of 12. Each phase has a scoped engineering task and separate deployment or verification gates below. Percentages measure phase execution only. They do not measure safety or launch readiness.

Task | Severity | Status | Files Changed | Verification | Pending
---|---|---|---|---|---
0 Inventory | High | Tested | SECURITY_PROGRESS.md | Remote identity, manifest, worker, route and storage inspection | Deployed topology
1 Remove unused Telegram integration | Critical | Tested | SheShield.json removed, .gitignore, scripts/prepare_n8n_cloud.mjs, n8n/IMPORT_CHECKLIST.md | No runtime bot nodes or Telegram API URL. Synthetic provider tests | Owner retirement unconfirmed
2 Secret controls | Critical | Implemented | .githooks/, .github/workflows/security.yml, .gitignore, .env.example, scripts/staged_secrets.py | Hook installed and isolated staged files tested. 489 historical blobs | Gitleaks binary and GitHub access unavailable
3 Installation authentication | High | Tested | api/src/sessions.js, app.js, api/test/, Android network, repository and settings | Expiry, rotation, logout, ownership and reauthenticated synthetic deletion | Device verification and recovery after session loss
4 Private data | High | Tested | api/src/sealed.js, store.js, sessions.js, app.js, Android credentials, repository, tracking service | Encrypted records and command replies, owner guard and opt-in expiry | Phase 10 covers new Room writes. Old plaintext migration remains pending
5 Verified sharing | High | Tested | sharing.js, app.js, share.html, Android Circle sharing and tests | Code-only POST, recipient binding, SMS mock, expiry, replay, revocation | Real SMS and device UX. Polling can display old data until next refresh
6 API boundary | High | Tested | boundary.js, server.js, app.js, delivery, sharing, map links and tests | HTTPS edge, denied origins, schemas, payload limits, redacted errors, throttling | Real TLS, upstream integrations and proxy verification
7 Infrastructure | High | Implemented | compose.production.yaml, deploy/Caddyfile, api/src/backup.js, app.js and server.js | Config validation, live SQLite backup, wrong-key and overwrite checks, YAML parse | Docker, DNS, TLS and off-host recovery drill unavailable
8 Dependencies | Medium | Implemented | .github/dependabot.yml, workflows/security.yml, build.gradle, Dockerfile | Lock integrity metadata, workflow parsing and Fastify advisory review | npm ci, audit, outdated and Gradle blocked by DNS. Dependabot awaits push
9 Monitoring | High | Tested | api/src/monitor.js, app.js, server.js, monitor tests, Compose | 19 focused tests passed including synthetic canary | Verify restricted host access and wire external paging
10 Regression testing | High | Implemented | api/test/, ProtectedTripDao.kt, LocalRecordsTest.kt, TripRepository.kt, WaymateApi.kt, api/src/, api/openapi.yaml, verify scripts | 185/186 API, 42/42 compatibility JVM, 2/2 DOM simulations, XML resources, JS syntax, tree scan clean | Hours library missing. Browser, SDK 36, Gitleaks, full dependency audit and real device blocked. Three historical paths and two old APK libraries flagged
11 Handoff | High | Tested | SECURITY.md, SECURITY_PROGRESS.md, SECURITY_REPORT.md, DEPLOYMENT_GUIDE.md, ENV_SETUP.md, PRIVACY_AND_RETENTION.md, INCIDENT_RESPONSE.md, PRODUCTION_CHECKLIST.md, README.md, docs/RELEASE_SECURITY.md, example environments | 8 documents, 15 local links, 4 YAML files, examples, diff and current scanner passed | Production hold. See SECURITY_REPORT.md sections 4 and 5
Telegram token retirement | Critical | Manual Action Required | — | Historical token detected | Bot owner confirmation
Shared history remediation | Critical | Manual Action Required | — | No history edits | Backup and owner authorization
GitHub controls | High | Blocked | .github/ | No authenticated administrative connection | Enable push protection and required checks
Production deployment | High | Manual Action Required | — | No replacement authorized | Stage and approve separately
Real provider verification | Critical | Blocked | docs/VOICE_DELIVERY.md | No live alerts attempted | Carrier approval and consent
Android release artifact | High | Blocked | android/ | No SDK 36 or signed bundle | Build, inspect, exercise supported devices
Local Room payload protection | High | Implemented | ProtectedTripDao.kt, ServiceCredentials.kt | Two JVM crypto tests | Existing rows unchanged. Verify physical Keystore and upgrade
Security dependency checks | High | Blocked | .github/workflows/security.yml | ENOTFOUND | Complete fresh install, advisory and release checks

## Phase 0 inventory before implementation

- Kotlin Android app, Fragments, Navigation, MapLibre, fused location, foreground journey service, boot reminder, WorkManager queue, Room and private preferences. Android Keystore protects service credentials. Circle and route snapshots have separate storage. The debug phone uses its existing HTTPS tunnel.
- Node 24 Fastify and a single embedded SQLite WAL database. JSON records use kind, ID and owner. Command replies are saved for idempotency. A one-second loop checks watches and dispatches attempts. The guardian page polls over HTTP every ten seconds. No WebSocket layer, browser authentication cookie, account password, email identity, public admin portal or user registration service was found.
- Public health, readiness and installation enrollment. A shared enrollment secret creates a random installation and a 30-day hashed bearer session. Authenticated plans, evidence, search, trips, location, contacts, watches, battery, routing, sharing, SOS and status calls use the installation owner. Internal jobs require a worker credential. Twilio and Plivo callbacks use provider signatures. See api/openapi.yaml for paths.
- A 192-bit bearer link was sufficient to read location and acknowledge watching. It expired after two hours or revocation or journey end. Raw URLs were duplicated in some message and SOS records. The app controls tracking separately from guardian viewing.
- Plivo voice, optional legacy Twilio and n8n delivery, ORS routes and address lookup, Nominatim search fallback, OSM tiles, optional Pinecone import. Telegram appears only in a historical export and supporting references. No active Telegram sender, webhook or runtime variable was found. Plivo approvals are installation-specific. Legacy delivery uses a test list.
- Local Docker Compose maps SQLite to disk and binds loopback. No deployed service credentials or reliable always-on host were established. Environment categories include origin, port, SQLite paths, evidence data, enrollment, routing, worker, voice/SMS approvals and import secrets. Existing protections include no-store, signature verification, request caps, HTTPS clients, location-service notification, backup exclusions and rehearsal isolation.

## Phase evidence

- 0 • 8% • 3 checks passed, 0 failed. Remote identity, API inventory and local Telegram usage were inspected. Production remains unverified.
- 1 • 17% • 23 passed, 0 failed. Owner retirement unconfirmed.
- 2 • 25% • 3 hook cases passed, 0 failed. 3 prior paths flagged. Gitleaks binary and GitHub access unavailable.
- 3 • 33% • 2 new tests passed. Broader run 174 passed, 1 known offline hours failure. Device verification and recovery after session loss.
- 4 • 42% • 175 passed, 1 offline hours failure. No existing data migrated. Phase 10 covers new Room writes. Old plaintext migration remains pending.
- 5 • 50% • 41 passed, 0 failed. Real SMS and device UX. Polling can display old data until next refresh.
- 6 • 58% • 29 passed, 0 failed after updating two stale map URL assertions. Real TLS, upstream integrations and proxy verification.
- 7 • 67% • 2 tests and Compose syntax passed, 0 failed after quoting YAML values. Docker, DNS, TLS and off-host recovery drill unavailable.
- 8 • 75% • 3 local checks passed. Four external build and registry commands failed. npm ci, audit, outdated and Gradle blocked by DNS. Dependabot awaits push.
- 9 • 83% • 19 passed, 0 failed. Verify restricted host access and wire external paging.
- 10 • 92% • 185 API passed, 1 failed. 42 JVM and 2 simulated DOM checks passed. Encrypted new Room payloads and changed production destination search to POST. Hours library missing. Browser, SDK 36, Gitleaks, full dependency audit and real device blocked. Three historical paths and two old APK libraries flagged.
- 11 • 100% • Documentation checks passed, 0 failed. All 12 local phase reviews recorded. Production hold. See SECURITY_REPORT.md sections 4 and 5.

## Public release follow-up

Task | Severity | Status | Files Changed | Verification | Pending
---|---|---|---|---|---
Public release and dead code inventory | High | Tested | Android source and resources, API, n8n, scripts, PUBLIC_RELEASE.md | Checked references, ESLint, resources, tests and configuration | Gradle lint and on-device regression pending
Public accounts and privacy | High | Tested | sessions.js, boundary.js, privacy.js, SettingsFragment.kt, registration.test.js, api/openapi.yaml | Synthetic registration, recovery, owner isolation, active guards, web deletion and rate limits | Disabled by default. Host, support and recovery approval
Protected migration and standalone retention | High | Tested | protected_copy.js, store.js, app.js, backup.test.js and security.test.js | Synthetic new copy, wrong key, no overwrite, active and legacy preservation | No live migration or retention change
Signing and merged manifest | High | Implemented | build.gradle, release_check.sh, release_manifest.py, VerifyUpload.java, test_release.py and CI | Five signature cases and four unsafe manifest fixture changes | Real merged release, private signer and signed AAB verification
Public regression run | High | Blocked | PUBLIC_RELEASE.md | 192 of 193 offline API tests, 43 focused tests and 42 compatibility JVM tests passed | Hours failed. DNS, SDK 36, full dependencies, device and Play Console unavailable

## Release blockers follow-up

Task | Severity | Status | Files Changed | Verification | Pending
---|---|---|---|---|---
Owner and service access | Critical | Blocked | — | Local configuration names and account access checked without disclosing values | BotFather, eligible carrier, deployment host, upload signer, Play Console
Release automation | High | Implemented | .github/workflows/, scripts/check_staging.sh, compose.production.yaml, api/Dockerfile | Parsed five YAML files and isolated test topology. Shell syntax passed | Docker missing. CI, real SDK 36, npm audit and ADB remain unverified
Recovery and retention | High | Tested | sessions.js, SettingsFragment.kt, privacy.js, backup.js, deploy templates and tests | Future policy approved. Rotation, expiry, ownership, deletion and backup retention tested with synthetic records | Device checks, deployment and legacy records remain separate
Plivo voice and consent | Critical | Tested | plivo.js, app.js, scripts/verify_plivo.mjs and tests | Mocked account lookup, authenticated opt-out, suppression and escalation passed | Real provider preflight stopped at missing settings. India eligibility and callback delivery unconfirmed
Fresh host setup | High | Tested | scripts/prepare_host.mjs, deploy templates, host_setup.test.js | Synthetic private files, distinct keys and overwrite refusal | Actual host, stable domain, TLS, routing and privacy support
Release evidence | High | Blocked | RELEASE_STATUS.md, api/openapi.yaml, deployment and privacy documentation | 198 of 199 API tests, 35 of 35 focused tests, 42 compatibility JVM, 5 signer cases, 4 unsafe manifest changes, 2 guardian simulations passed. Zero current pattern findings. 3 historical paths in 489 scanned text blobs | Missing opening-hours dependency, solar behavior, full audit, real signer, production verification and Play testing
Private spoken SOS messages | High | Tested | api/src/share.html, api/test/guardian_voice.test.js, docs/VOICE_DELIVERY.md | 7 synthetic page tests with mocked speech, including access loss, language fallback and replay | Headless Chrome failed to start and the browser host was unavailable. Phone layout, audio, pronunciation and deployment unverified
Guardian Web Push | High | Tested | api/src/guardian_push.js, guardian-worker.js, share.html, app.js, sharing.js, privacy.js, OpenAPI, tests, environment templates and host scripts | Synthetic subscriptions, mock delivery, deduplication, revocation, CSP worker route and consent. HTTP test used cached Fastify in isolation | Disabled by default. Production keys, browser and operating system delivery, HTTPS staging and full API suite unverified
Automatic SIM SOS | High | Implemented | android/app/build.gradle, smsReview manifest, SimSosPolicy, SmsHelper, TripRepository, SettingsFragment, SosFragment, CI and tests | 4 policy JVM tests passed. Sender compatibility compile against SDK 35 with temporary build constants | Gradle 8.11.1 download blocked. SDK 36 bundle, handset validation and Google Play approval outstanding. Standard release remains permission-free for SMS
Function and reliability audit | High | Tested | FUNCTION_AUDIT.md, docs/FUNCTION_COVERAGE.csv, api/src/app.js, api/src/share.html, api/test, android/app/build.gradle | 1,219 entries inventoried. Six reproduced behavior failures corrected and packaging check extended. Offline API 224 of 225, compatibility JVM 46 of 46, focused Node 28 of 28, two DOM checks passed | 17 open items in FUNCTION_AUDIT.md. Missing real opening hours, solar library, dependency audit, supported build, device and production evidence

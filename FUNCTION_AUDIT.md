# WayMate function and release audit

**23 December 2026 · Hold public release.** The highest priority is proving that a real contact can be reached and that private sharing ends when requested. A successful API request, a phone permission and a carrier receipt each tell us something different. None proves a person responded.

This review used the current local working tree, isolated data, simulated time and mocked providers. It includes existing uncommitted work. No production service, real handset, private account or live contact was exercised. No Git history or existing database was changed. It was a defensive code and behavior review.

## What actually ran

[Function-by-function ledger](docs/FUNCTION_COVERAGE.csv) · [Security progress](SECURITY_PROGRESS.md) · [Notification delivery](docs/VOICE_DELIVERY.md)

| Area | Source files with entries | Entries | Executed | Not observed | Not measured |
|---|---:|---:|---:|---:|---:|
| API and shared risk engine | 28 | 668 | 636 | 27 | 5 |
| Guardian page and worker | 2 | 42 | 40 | 2 | 0 |
| Android Kotlin | 46 | 371 | 28 | 284 | 59 |
| Tooling | 33 | 138 | 23 | 1 | 114 |
| **Total** | **109** | **1,219** | **727** | **314** | **178** |

The CSV identifies source file, line, column and function or callback. Filter by area and execution evidence. Executed means a matching function was entered at least once, possibly during a failed test. Not observed means the instrumented code had no recorded hit. Not measured means the run lacked a reliable mapping. These counts are not pass rates, branch coverage or a security score.

JavaScript functions and callbacks were parsed with Acorn and matched to Node 24 V8 coverage ranges. The guardian scripts ran in simulated browser contexts. Android entries are a source scan of named Kotlin functions matched conservatively by source file, method name and nearby declaration line to JaCoCo records. Overloads, generated code, abstract methods, lambdas and coroutine transformations limit the mapping. The Kotlin numbers refer to the compatibility harness. Java signer entry points were exercised in the signer fixture. Tooling includes JavaScript, Python, Java and shell declarations. Top-level statements, generated bindings, scripts without named functions, build DSL, workflow nodes, configuration and third-party code are outside these totals.

| Check | Actual result | Limits |
|---|---|---|
| API and guardian regression suite | 224 passed, 1 failed, 0 skipped across 225 tests | Used cached Fastify and an offline module loader. The unavailable opening_hours constructor threw and SunCalc returned an invalid altitude. The India opening-hours case expected LISTED_OPEN and received UNKNOWN. Real solar behavior remains unverified. |
| Focused Node tests | 28 passed | Guardian voice, Web Push logic, location labels, alert text and host preparation ran without the offline loader. These overlap the 225 tests. |
| Android compatibility | 46 JVM tests passed | JDK 17, SDK 35, cached dependencies, temporary build constants and binding stand-ins, plus a temporary renderer copy adapted to older cached map imports. No changes to the shipped renderer. No proof of SDK 36, packaging, GPS, Room migration or service behavior. |
| Guardian DOM | Two additional simulations passed | Covered GPS display, double tapping, acknowledgement, late responses, speech opt-in, deduplication and closure. No actual browser push or audio device. |
| Signing and packaging | Five synthetic signer cases passed. Manifest fixture rejected four unsafe changes. Five origin cases and eight task-name checks passed in a Groovy harness | Synthetic fixtures only. No signed release AAB or final merged manifest validated. |
| Secret patterns | Zero working-tree findings. Three historical path/rule matches in 489 scanned text blobs | Matches were for the historical Telegram category. Ignored content and other credential patterns remain outside this check. No verification of provider revocation. |
| External tooling | npm audit failed at registry DNS. Offline installation lacked SunCalc. Gradle 8.11.1 download failed and SDK 36 was absent. Docker unavailable | No current advisory verdict, supported Android build, device instrumentation or container smoke result. |

## Seven corrections in this audit

| ID | Severity | Previous behavior and change | Verification |
|---|---|---|---|
| F1 | High | A three-second poll invalidated the previous response even when the connection simply needed more time. In api/src/share.html, regular polls wait for the current refresh, with a ten-second timeout on supporting browsers. | Reproduced a missing SOS before the change. The delayed-response test now passes. |
| F2 | High | The same overlap discarded access-denied responses. A terminal denial now clears the one-time dashboard even if a newer request has started. | Delayed 410 test failed before and passes now. The late-success DOM simulation also passed. |
| F3 | Medium | Missing GPS time became an age measured from 1970 and missing accuracy produced NaN. The view now labels unavailable readings in all three languages. | Reproduced both with synthetic GPS. Unknown readings and normal accuracy passed. |
| F4 | Medium | Prior push delivery status replaced the stop confirmation. The page now keeps the explicit opt-out visible. | Accepted-then-disabled test failed before and passes now. |
| F5 | High | A one-hour-old live SOS could still start legacy workflow delivery after downtime. api/src/app.js now checks the same 15-minute incident window for legacy voice and SOS texts at dispatch and claim. | Before the change the mock saw one voice request and two texts. Afterward it saw zero. |
| F6 | High | A lost legacy voice result could strand the incident indefinitely. Apply the existing three-minute unconfirmed-call policy, then advance to the next eligible contact. | An ambiguous first request previously left only one attempt. The timed test now reaches two distinct contacts, never redials the first and ends unconfirmed. |
| F7 | High | The separate SMS review build did not inherit the release origin task. android/app/build.gradle now attaches the same check to review APK and bundle packaging, signing and assembly. | The task selection and origin predicate passed isolated Groovy tests. Actual Android Gradle Plugin execution is still pending. |

Regression files changed in this pass include api/test/guardian_voice.test.js, guardian_push.test.js, cloud_sms.test.js, app.test.js and search_recovery.test.js. Additional checks distinguish service health from delivery readiness, check SOS ownership and generic landing content, exercise the fallback place filter and verify Hindi and Bengali spoken ages.

## Open red flags

Severity reflects impact on a safety app. Observed means a result or configuration was seen locally. Code review identifies a risk whose frequency on real devices is unknown. Blocked means independent evidence was unavailable.

| ID | Priority | Finding and evidence | What would close it |
|---|---|---|---|
| R01 | Critical | **Historical bot revocation unconfirmed.** The scan still finds the Telegram credential pattern in three historical paths. Removing the current workflow does not revoke an old credential. | Provider-side revocation evidence and review of prior use. Follow INCIDENT_RESPONSE.md. Obtain separate approval before any history rewrite. |
| R02 | Critical | **There is no verified automatic emergency delivery path for a public install.** Local live voice and cloud SMS are off, Web Push is off and the ordinary release omits SEND_SMS. The healthy API test still returned an unavailable SOS. See api/src/app.js, delivery.js and SimSosPolicy.kt. | Demonstrate an authorized staging recipient receiving each supported channel, explicit acknowledgement and failure fallback. Keep the dialer and honest unavailable state. |
| R03 | Critical | **Production origin and availability are unverified.** The checked local environment had no usable PUBLIC_BASE_URL. No permanent TLS endpoint, heartbeat or restart drill was verified. See deploy/Caddyfile and compose.production.yaml. | Prove the permanent HTTPS deployment, external health checks, restart and rollback with synthetic journeys. A saved handset URL was not inspected. |
| R04 | High | **Permission withdrawal may leave the last shared fix accessible.** TripTrackingService.kt lines 78–97 stop locally, but one revocation path has a four-second best-effort call. TripRepository.kt revokeShares has no durable retry. | Persist a pending revocation, block new uploads until resolved, show unconfirmed stop and test offline withdrawal plus reconnect. Existing link expiry is only a backstop. |
| R05 | High | **An older queued update can delay a new SOS.** TripDao.kt orders by creation time. TripRepository.kt sync returns on a recoverable failure at the front. A local SOS command expires after five minutes. | Test a failing unrelated update followed by SOS. Make independent emergency work eligible without violating same-trip ordering, contact changes or cancellation. |
| R06 | High | **A server-first timeout can miss SIM fallback.** mergeRemote stores a server SOS and shows a notification. Device SMS runs in createSos for a newly created local incident. A sleeping phone may learn of the SOS only through mergeRemote. | Specify when a late device send is safe, then test server-first, local-first, cancellation, age and shared deduplication on devices. Do not blindly resend. |
| R07 | High | **Recovery can be stranded by a lost handset.** sessions.js requires idle state for recovery and logout-all. Android also requires no active trip or queued work. An abandoned active trip may have no available handset to end it. | Approve and test an authenticated lost-device process that preserves any active emergency and explicitly handles guardians. |
| R08 | High | **Web Push can be lost after reservation.** guardian_push.js records the incident before the network call. A crash or ambiguous result suppresses another request. Service acceptance also gives no human acknowledgement. | Test interruption at each stage and surface a timed alternate channel without duplicating ambiguous sends. |
| R09 | High | **The notification may focus an unrelated journey.** guardian-worker.js focuses the sole matching open tab even when the alert came from another, now closed journey. The request deliberately has no identifying payload. | Use a neutral landing page when association is unknown or design a verified, non-secret correlation mechanism. Test two travellers and a closed tab. |
| R10 | High | **Delivery throughput has no load evidence.** app.js scans persisted trips, attempts and SMS jobs on the worker cycle and awaits provider requests in sequence. guardian_push.js scans shares. A slow provider can delay unrelated contacts. | Measure peak queue age with synthetic load and slow responses. Add bounded independent dispatch, indexed due work and alerting on age. |
| R11 | High | **A green health result does not prove alert delivery.** healthy checks storage and worker timestamp. The timer can update that timestamp while dispatch remains pending. The readiness flags reflect configuration. | Monitor pending age, unknown outcomes and last completed dispatch independently of scheduler liveness. |
| R12 | High | **Storage protection varies by environment.** The local configuration lacked DATA_KEY. sealed.js permits unkeyed development writes and reads legacy plaintext. Production validation requires a key. Existing records were not opened or migrated. | Verify staging key injection, an encrypted backup restore and a reviewed legacy migration with rollback before any real records are used. |
| R13 | High | **A clean install and dependency verdict are missing.** The offline opening-hours check failed and SunCalc was simulated. npm audit could not reach its registry. | Run npm ci, npm test and npm audit with the lockfile in connected CI. Verify real India opening hours, day, twilight and night. |
| R14 | High | **The actual Play artifact is untested.** No SDK 36 release bundle, final signing proof, device upgrade, on-device location or background tests were obtained. The prior APK alignment finding in SECURITY_REPORT.md does not establish the current AAB result. | Build and inspect the signed release, run Android device tests including both page sizes, and verify notification denial, offline behavior and upgrades. |
| R15 | High | **The SIM review variant has no confirmed Play approval.** Only the debug and smsReview builds support automatic SIM texting. The policy tests do not exercise SmsManager, dual SIM selection or provider receipts. | Verify the merged review manifest and policy approval separately. Test consent, revocation, carrier failures, low balance and duplicate suppression on isolated devices. |
| R16 | Medium | **Closing a one-time guardian tab loses its viewer session.** A background alert can reach a person who needs a fresh invitation to see location. share.html clears the viewer on page exit and after prolonged stale data. | Test recovery with a guardian when the traveller cannot issue another invite. Preserve verification and avoid storing tracking credentials in notifications. |
| R17 | Medium | **Search geography is limited.** providers.js searchPlaces filters both results and fallback queries to Greater Kolkata. A working search within the region does not establish nationwide support. | Confirm the intended release area, disclose coverage before planning and test boundary locations. |

## Release decision and reproducibility

Keep automatic alerts out of public safety claims until R02 and R03 have independent evidence. Treat R01 as unresolved even after a clean current scan. No release was uploaded, service configuration activated or real alert sent.

For an isolated rerun on a connected build host, use Node 24 and synthetic environment values. From api run `npm ci --ignore-scripts`, `npm test` and `npm audit`. Collect function counts with `NODE_V8_COVERAGE=<private-temporary-directory> npm test`. Use the supported Gradle wrapper for `:app:testDebugUnitTest :app:testSmsReviewUnitTest :app:lintDebug` and isolated instrumentation. From the project root run `python3 scripts/test_release.py` and `python3 scripts/release_audit.py --history`. The latter may exit nonzero while historical findings remain. Keep raw coverage, build logs and environment configuration outside source control.

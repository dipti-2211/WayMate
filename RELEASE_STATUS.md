# WayMate release decision · 23 December 2026

[Latest function audit and 17 open release risks](FUNCTION_AUDIT.md) · [Function coverage ledger](docs/FUNCTION_COVERAGE.csv)

**Hold public submission.** This is the current status following the [earlier assessment](PUBLIC_RELEASE.md). Work was performed in the local checkout. No deployment, provider action, real alert, Play submission, Git push or production database change occurred.

| Requirement | Evidence and current status | What still prevents closure |
|---|---|---|
| Telegram | No runtime dependency. Current working-tree pattern scan found zero matches. Historical exposure remains critical | No independent BotFather retirement evidence. Treat the token as compromised. Follow [incident response](INCIDENT_RESPONSE.md) and [Telegram guidance](https://core.telegram.org/bots/features/). Never use the leaked credential to test revocation |
| Automated calls | Plivo voice integration with approval checks, address or GPS readout, separate receipt, verified callbacks and opt-out on 9. Mocked tests passed. The read-only preflight reported missing India configuration before making any requests | No carrier credentials, India organization, confirmed business use, approved number, verified consents or working callback domain. No real call was placed |
| Hosting | Private host bootstrap and TLS, persistent database, scheduled backup and restore smoke test added. Templates parsed and host setup verified with synthetic data | No authorized hosting environment, public domain, routing key or operator contact supplied. Docker unavailable locally. Run isolated staging and verify actual HTTPS, renewal, monitoring and off-site restoration before an approved cutover |
| Signed AAB | Five upload signer cases and four unsafe manifest fixture changes passed. No upload key was created or replaced | No signing credentials, pinned upload certificate, SDK 36 or stable release endpoint available. Gradle wrapper download blocked. No signed bundle |
| Dependencies and devices | Isolated API tests, JVM compatibility tests, resource build and staged checks below. Added manual CI emulator jobs for both 4 KB and 16 KB | npm and Gradle DNS failures, local Gitleaks unavailable and ADB daemon start denied. No full advisory report, Gradle lint, device, release build or remote CI verification |
| Privacy and lost access | Owner approved the future policy below. Implemented recovery and tested expiry, replay, account isolation, revocation, retention and failed backup behavior locally | Publish only after confirming the privacy contact and actual processors. Lost-code handling on devices and restoration of deletion requests still need rehearsal. No legal or production certification |
| Play Console | [Listing draft and declarations](PUBLIC_RELEASE.md) prepared. A developer registration tab was visible. Registration and production access could not be confirmed | No verified Console session, signed artifact, approved listing, tester cohort or eligibility evidence. No testers were contacted |

## Carrier selection

Use Plivo Voice API only if the operator qualifies and Plivo accepts this safety notification use case. Its [India calling rules](https://www.plivo.com/docs/voice/concepts/india-calling) require an India-region organization, approved KYC and business use. For personal use or pending approval, retain the phone dialer and a verified guardian page with optional local spoken SOS alerts. The latter requires an active browser and does not ring a phone number. Neither fallback proves delivery.

## Approved policy for new deployments

- New completed or cancelled journeys and new standalone alerts in final states become eligible for deletion after 7 days. An hourly worker handles cleanup. Active and unresolved records remain. Historic unstamped records are unchanged.
- Security event files use 14 UTC days. Newly stamped encrypted snapshots become eligible after 30 days. Only a successful backup triggers cleanup. Always preserve the two newest stamped generations. Old backups and separate off-site archives require their own controls.
- The user can issue one backup code after authenticating with a personal code. It expires after 365 days or on use or replacement. Never display it again or send it to support. A reset requires the backup code and a second confirmation with the server-generated replacement saved within ten minutes. Confirmation revokes sessions, refresh credentials, links and old access codes. The user must sign in again.
- Recovery is blocked during an active journey or ongoing contact attempt. There is no override based on a phone number or installation ID. Losing both codes can make self-service recovery impossible. Support must never disclose location history to an unverified claimant. There is no automatic restoration of device-local data.
- These defaults apply to new deployment templates. No existing environment, database, device, or retention schedule was changed. Approval of this policy does not authorize a production migration, billing, live calls or a Play submission.

## Test record

The full offline API suite used cached Fastify with unavailable opening-hours and solar dependencies. The India wall-time opening-hours test failed. 198 of 199 tests passed. See [security progress](SECURITY_PROGRESS.md). All 35 targeted identity, carrier, privacy, host, security and backup tests passed. The Android compatibility harness passed 42 JVM tests with cached libraries, resource stubs and temporary MapLibre import changes. Resource compilation and two simulated guardian page checks passed. These runs cannot replace real Gradle, device and browser verification.

The manual [device workflow](.github/workflows/device-validation.yml) intentionally stops if the requested emulator image or page size is missing. It checks an isolated debug APK, without Play uploads or signing keys. Still test the actual signed release and Play-generated splits. For personal developer accounts created after 13 November 2023, [Google requires at least 12 testers continuously opted in for 14 days](https://support.google.com/googleplay/android-developer/answer/14151465) before an application for production access. The account type, test period and Play decision must come from the Console.

## Optional notification channels

[Guardian Web Push and automatic SIM SOS](docs/VOICE_DELIVERY.md) have local implementation and synthetic tests. Browser delivery is disabled in the server template. The standard release omits SEND_SMS. A separate SMS review build requires a complete SDK 36 build and Google Play approval. No real notification, message or carrier call was issued during these checks.

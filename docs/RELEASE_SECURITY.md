# Waymate security and Play release review

> This earlier snapshot is retained for comparison. Use the [current security report](../SECURITY_REPORT.md) for release decisions and updated test counts.

**23 December 2026 • Hold release.** This is a source, configuration and offline artifact review. It does not certify a deployment, carrier, device or Play listing. No real calls, account actions, history rewrites, app installs or publication took place.

## Credential incident

A Telegram bot token was committed in the historical workflow and appears in all 15 reachable local commits. The same value occurred in earlier documentation. Sender and recipient numbers and pinned Telegram content were also present. The working tree has been sanitized. No exact copy of that bot token was detected in the cached base APK or the two event ZIPs. No attempt was made to authenticate with it.

**Treat the token as compromised until the bot owner revokes and replaces it through [BotFather](https://core.telegram.org/bots/features).** No authorized owner connection was available. Review Telegram and n8n activity and remove obsolete integrations. The prior values remain recoverable in Git history and potentially clones, hosted workflows and logs. Rotation comes first. Any [history cleanup](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) requires coordinated treatment of the remote and existing clones. Do not distribute this working directory with its Git metadata or private onboarding files.

No runtime API environment or Android local properties file was present at the start. The new local environment has owner-only permissions and randomly generated enrollment and worker secrets. It contains no active provider or routing credentials, public origin or recipient approvals. Never include it in a release archive. No installed device settings were changed.

## Findings and disposition

| Severity | Location (file:line) | Finding |
| --- | --- | --- |
| Critical | SheShield.json:236 | Historical Telegram credential, pinned payload and phone numbers removed from the working file. Revocation and historical exposure remain unresolved. |
| High | api/src/app.js:219 | Unset enrollment previously admitted clients. The running worker now rejects missing or short enrollment secrets. The shared pilot code and 30-day sessions do not provide public account recovery, per-user identity or revocation management. |
| High | api/src/plivo.js:22 | New voice dispatch is restricted by installation and recipient. The legacy Twilio test path still uses a global list. Keep it disabled for public use. Production consent and carrier validation are pending. |
| High | ServiceCredentials.kt:59 | Changing the service could forward a saved enrollment secret. Origin-bound Android Keystore storage, clearing on change, redirect refusal and fixed release origin now protect the credential. Migration and key loss need device tests. |
| High | api/src/app.js:380 | Finished-trip deletion now removes linked incidents, attempts, shares, reroutes, associated command snapshots and unshared linked plans. Android clears related incident and queue records. Old unlinked plans, standalone SOS history, current cached plan, logs, backups and provider copies need retention controls. |
| High | android/app/build.gradle:25 | The old target was 34. The new target is 36. The release origin guard blocks missing and temporary tunnel origins. No approved production URL or signed AAB was available. |
| High | android/app/build.gradle:82 | The cached APK has two 64-bit map libraries with 4 KB load alignment. AGP, Gradle, Kotlin, KSP, Room and MapLibre were updated in source. The resulting binaries and map behavior remain unverified. |
| Medium | AndroidManifest.xml:18 | Direct SEND_SMS moved to debug. The release uses user-confirmed messaging. Verify merged permissions, including SDK additions, in the final AAB. |
| Medium | api/src/alert_messages.js:15 | Plivo calls now speak coordinates when no address is available. No GPS means no place can be reported. Acknowledgement requires a separate keypad response. |

## Data and protocol review

- The release application blocks cleartext and limits API requests to the configured HTTPS origin. The debug build also rejects cleartext. The app uses platform certificate validation. Verify the actual certificate chain, TLS versions, redirects and proxy headers on the deployed domain. The local API uses HTTP behind a TLS terminator. Compose publishes it on loopback. Direct external port access must stay closed.
- Session tokens are hashed server-side. Android encrypts the session and enrollment credentials with a Keystore key on use and discards the enrollment code after success. Screenshots of the main release window are restricted. Notification visibility is private. Cloud backup and device transfer exclusions are present. Test dialogs, notification actions on a locked phone, screenshots and app switching across OEMs.
- Circle names, numbers, optional priority areas, precise location, destinations, SOS timelines, battery observations and check-ins remain sensitive. Room, other preferences and API SQLite do not have comprehensive application-level encryption. Require protected storage, encrypted backups, controlled administrative access and an auditable erasure policy before public use. Deleting an app installation alone cannot erase server records.
- Routing and reverse geocoding use OpenRouteService. Search may use Nominatim. Map tiles use OpenStreetMap. Telephony receives sender and recipient numbers and spoken information. Anyone holding a companion link can see the journey until revocation, completion or two hours. Cache, referrer, frame, script and indexing controls reduce exposure. URLs still appear in browser history and may reach proxy logs. Redact request paths, query strings, bodies and authorization headers upstream.
- Existing per-IP limits can group users behind a tunnel. Deadline work and dispatch use one process and SQLite. Provider delays can delay the next call. Production needs trusted-proxy configuration, per-user quotas, delivery monitoring, retention limits, outage alerts and measured capacity. Verify restart recovery and device battery restrictions. A temporary tunnel and a developer laptop cannot provide a reliable safety service.
- No production credentials, Play Console or hosted proxy configuration were verified. The alert worker, scripts, historical workflow, Android source, package metadata, test fixtures, 489 historical text blobs, cached APK and selected exports were in scope. Pattern checks are limited to recognized strings. Visual screenshots, speech, encrypted archives and remote logs are not comprehensively inspected. The private Exotel correspondence outside the repo is not an app asset and should remain private.

## Verification record

| Check | Result |
| --- | --- |
| Current source scan | No remaining matches under the configured patterns. History still flags three paths for one bot token. |
| Cached APK | No matching secret patterns. Both arm64-v8a and x86_64 native map libraries failed the ELF alignment check. |
| API | 172 of 173 offline tests passed with cached Fastify and unavailable opening-hours and sun calculations stubbed. The opening-hours test returned unknown instead of open. All nine new provider, enrollment and erasure tests passed. |
| Browser | Simulated DOM checks passed for opt-in local speech, one announcement per incident, link closure, GPS, duplicate taps and stale responses. No physical audio or browser background guarantee. |
| Android | Resource compilation passed. 40 JVM tests passed using cached libraries, generated stand-ins for resources and binding, and a temporary compatibility copy of the old map imports. This did not compile the new MapLibre release. |
| Dependencies and build | Registry DNS was unavailable for npm install, vulnerability checks and the Gradle download. Local SDK platforms stop at 35. Gradle lint, real API dependencies, Android instrumentation, SDK 36 build, R8, upload signature and final bundle checks remain open. |

## Play launch gates

1. Resolve the credential incident. Establish a stable origin, controlled identities, consent, retention, deletion and a public support contact. A reviewer needs a safe, working access path without a shared production secret.
2. Run the locked dependency install, advisory review, release lint, tests and signed bundle verification. The repository includes `scripts/release_check.sh` and `scripts/release_audit.py --history --artifact PATH`. History intentionally reports prior exposures. The release script checks for signature presence and runs jarsigner. It does not verify the expected upload certificate fingerprint or publish anything.
3. Confirm [API 36 targeting](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en), inspect the merged manifest, and check [16 KB ELF and ZIP alignment](https://developer.android.com/guide/practices/page-sizes) in the actual Play-generated APKs. Run install and update tests with a 16 KB emulator, GPS, denied permissions, notification restrictions, offline SOS, session migration, maps, battery saver, lock screen, process restart and TalkBack. Check the new language strings with Hindi and Bengali speakers.
4. Publish an accurate privacy policy in the app and listing. Complete [User Data and Data safety disclosures](https://support.google.com/googleplay/android-developer/answer/10144311) covering the flows above, SDK practices, retention, deletion and sharing. Verify app access, age targeting, content rating and any applicable account deletion requirements. Declare the [location foreground service](https://developer.android.com/develop/background-work/services/fgs/service-types) with evidence of user initiation, ongoing visibility and stop behavior. No background location permission is declared in the source manifest.
5. Complete controlled carrier acceptance and reliability checks in [Voice delivery](VOICE_DELIVERY.md). Keep any unproven emergency protection claims out of store materials. Verify Play App Signing and applicable account testing requirements in the actual developer console before rollout.

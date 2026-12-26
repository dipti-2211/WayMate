# WayMate public release review

[Current release evidence and remaining blockers](RELEASE_STATUS.md)

**23 December 2026 · Hold submission.** This follow-up supersedes earlier counts and the pilot-only description in the security report. The work is local. No production deployment, Play Console change, live alert, secret rotation, history rewrite or database migration was performed.

## What is still missing

| Priority | Gate | Work completed locally | Evidence needed for approval |
|---|---|---|---|
| Critical | Historical Telegram token | Removed the unused export and superseded workflows. Current pattern scan passed | Provider confirmation of revocation, review of external copies, GitHub protection settings and an approved history decision |
| Critical | Emergency reliability | Direct Plivo voice and optional legacy delivery tested with synthetic jobs. Status distinguishes unknown, unavailable and acknowledged | Eligible carrier account, verified consenting contacts, cancellation and failure drills. Do not market automatic calling while disabled |
| High | Access and recovery | Opt-in personal accounts using random codes. Same owner after logout. No shared pilot signup in public mode. Direct deletion in Settings and on the web | Confirm recovery and lost-code handling, cross-device behavior, service abuse limits and incident response. A copied personal code gives account access. No MFA or independent email recovery |
| High | Privacy and old data | Public policy and deletion routes, Android links, optional retention, encrypted copy tool | Validate actual processor list, retention and backup expiry, support mailbox, legacy local data, restore, public HTTPS links and Data safety answers |
| High | Build and supply chain | Target API 36, optional upload signing, pinned signer verification, merged manifest gate and CI | Fresh dependencies, npm audit, lint, Gradle, signed release AAB, correct version code, Play-generated APK checks, 16 KB devices and full Gitleaks |
| High | Hosting | Compose, persistent volume, backups and TLS configuration | Always-on host, DNS, TLS renewal, monitoring, private keys, off-site backup, restoration and rollback exercise. One host remains a single point of failure |
| High | Store review | Draft material below | Developer verification, final listing assets, app access, privacy policy, deletion URL, permissions video, content declarations, testing eligibility and production access |

## Build and rollout

1. Keep the existing phone and pilot in their current environment. Use a separate staging domain with test-only data, a separate database and live delivery disabled. Follow [environment setup](ENV_SETUP.md) and [deployment guide](DEPLOYMENT_GUIDE.md).
2. Confirm the operator's public contact and approve retention before enabling public signup. Verify activation, same-owner login after 30 days, code loss, logout, attempted cross-account deletion, web deletion, and permission loss during an active trip. Exercise lost phone recovery without copying another person's local Circle or queues. Login restores server identity. It does not download local history to a replacement phone.
3. Use a clean trusted signing runner with a stable API origin. Provide the upload key via protected environment injection. Run `bash scripts/release_check.sh`. The script verifies the merged manifest, package contents, native library ELF alignment and expected uploader. The regular CI bundle build may be unsigned and cannot authorize publishing. Verify the generated splits on a 16 KB emulator and real devices under [Android's page size guidance](https://developer.android.com/guide/practices/page-sizes).
4. Review crash handling, native map rendering, route search and hours, notification permissions, monitoring with the screen off, offline queue retries, cancellations and upgrades from earlier clients. Check English, Hindi and Bengali on small screens. Some newly added UI text is English only.
5. Confirm review eligibility and controlled testing in Play Console. Keep the current release available for rollback until rollout gates are met. Never restore live job queues directly from a rehearsal or old backup.

## Play Console working copy

**Store title** — WayMate

**Short description** — Plan Kolkata walks, set check-ins and share your journey with trusted contacts.

**Description**

Compare walking routes in Kolkata, review the information available for each route and choose where to go. Set a check-in while you walk. You can invite a trusted contact to follow your journey using a private link and a separate code.

A live journey uses your location while the screen is off or you use another app. End the journey to stop monitoring. Stop sharing to close private invitations. Practice mode lets you rehearse alerts without contacting anyone.

Location and route information can be incomplete or out of date. Alert delivery depends on connectivity, service availability and recipient eligibility. WayMate cannot guarantee a safe route or a response from a contact. Use a direct call when help is urgent.

**Review access** — Provide the reviewer with an authorized, isolated, non-expiring test identity through Play Console's private app-access field. Use the recorded rehearsal. Verify the backend cannot send real calls or SMS for this identity. Never include the code in store copy, screenshots or source control. If public signup is enabled, Settings → Service connection → Create personal access is also available.

**Foreground service declaration** — The traveller starts a live journey in the app. Location monitoring keeps route progress and check-ins current when the screen is off. The ongoing notification indicates active monitoring. Delaying updates could leave a guardian viewing an old position. Demonstrate the disclosure, permission request, user-initiated start, ongoing notification, minimizing the app, stopping sharing and ending the journey in an isolated test. Submit the requested evidence under [foreground service requirements](https://support.google.com/googleplay/android-developer/answer/13392821). The main manifest does not declare background location, direct SMS or call-log permissions. Verify the final merged artifact.

**Privacy and deletion** — Verify the final origin's /privacy and /delete-account pages from a clean external browser. The links must remain functional without installation. Review [Google Play user data policy](https://support.google.com/googleplay/android-developer/answer/10144311) and [account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111). Never put a credential in either URL.

| Data safety review | Observed use | Confirm before submitting |
|---|---|---|
| Precise and approximate location | Walks, routes, last position, alerts and guardian view | Foreground collection, opt-in features, maps, search, routing and provider retention |
| Names, phone numbers and contacts | Manually entered Circle and optional areas | Contact consent, service-provider contracts and recipient sharing |
| Identifiers and credentials | Installation ID, personal code digest, session and invitation proofs | Account management, revocation, abuse prevention and deletion |
| Searches, activity and messages | Destinations, journey history, acknowledgements, incident timeline and alert content | Geocoding, carrier and workflow copies, retention and any applicable disclosures |
| Diagnostics and device information | Event time, fixed event names, battery level and network processing | Final SDK inventory, gateway configuration, IP processing, restricted logs and backups |

Do not select blanket declarations such as no collection without reviewing the actual build and providers. Complete [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469), content rating, target audience, ads declaration, support details, assets and app access. Check the final [target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878) and [Play App Signing](https://developer.android.com/studio/publish/app-signing). For personal developer accounts created after 13 November 2023, [Google's closed-test requirements](https://support.google.com/googleplay/android-developer/answer/14151465) include at least 12 testers continuously opted in for 14 days before applying for production access. The account type and testing history are unknown.

## Local evidence and cleanup

- 192 of 193 Node tests passed in the offline compatibility harness. The India opening-hours test failed because opening_hours was unavailable. Solar behavior with suncalc remains unverified. All 43 focused identity, security, migration, backup and delivery tests passed. No real alerts were sent.
- 42 Kotlin/JVM tests passed using cached compatibility dependencies and temporary Android stubs. Android resource compilation passed. These checks do not validate the production build.
- Five synthetic upload-signature cases passed. The manifest fixture accepted the source baseline and rejected all four injected unsafe changes. No real upload key or signed WayMate AAB was used.
- Local release scan and static syntax checks passed. Fresh npm install, audit and Gradle wrapper download failed with DNS resolution errors. SDK 36, Docker, local Gitleaks and production access remain unavailable. The older APK failed two native library checks.
- Removed three unused Android declarations, three unused drawable files, five redundant colors in both themes, three unused styles, nine unused navigation actions, unused imports and a JS binding. Removed inactive, incompatible n8n workflows 01–03. The current worker template 04 and shared scoring engine remain. Direct navigation and server-side ownership checks are preserved.
- A local ESLint pass checked unused variables, unreachable statements, redundant returns, constant binary expressions and duplicate keys in JavaScript sources, tests and scripts. Kotlin and resource references were checked across source, tests and XML. Framework callbacks, data converters, generated view binding, serialized fields and externally invoked scripts are intentionally retained. These checks cannot prove every runtime path is reachable.

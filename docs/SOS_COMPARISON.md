# WayMate SOS comparison

26 December 2026 · Android and backend · Local verification only

**Keep public release on hold.** The current default uses the phone for SOS texts. Call controls remain visible and manual. No server deployment, phone installation or live delivery took place. The cloud comparison below used an explicitly enabled mock provider.

## Committed and local versions

The baseline was a clean export of commit `ee5281d`, the audited commit and the locally recorded `origin/main`. The local checkout contained substantial changes before this pass. The comparison did not fetch new GitHub commits.

| Check | Commit ee5281d | Local working tree |
|---|---|---|
| Android target and compile API | 34 | 36. This Mac has SDK platforms through 35. A signed release and device testing remain outstanding. |
| Automatic SOS with one eligible contact | The mocked workflow received one voice job and one SMS job. | The same test received one SMS job and zero voice jobs. Both versions received a replay of the same command. |
| Trip deletion after SOS | HTTP 200 with one linked SMS record still present. | HTTP 200 with zero linked SMS records. The cleanup was already in the local checkout. A new test also checks that an unrelated trip's record survives. |
| Deletion from the phone | A failed server request could be ignored before local deletion. | The client waits for the server before removing a live trip locally. An offline deletion queue and restore rehearsal still need verification. |
| Device SMS | Main manifest requests SEND_SMS. | Standard release uses the composer. Debug and smsReview can send with permission and opt-in. A live trip has one assigned delivery channel. |
| API endpoint | Emulator fallback | HTTPS validation and release checks for a stable host. Actual production hosting, monitoring and restore readiness remain unverified. |

Google's [target API policy](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) requires API 36 for new Android phone apps. The local Gradle setting alone cannot demonstrate release readiness.

## What triggers an alert

- In the default [device profile](VOICE_DELIVERY.md#automatic-device-sms), the server records the incident as `DEVICE_ONLY`. That status does not mean a text was sent. The standard release requires the user to press Send in their messaging app.
- With cloud SMS explicitly enabled, the server creates one SMS attempt per eligible contact and no voice attempt. It uses the same incident for a phone timeout and a server deadline on the same trip. Request fields cannot select the channel.
- If SMS is disabled or the contact is ineligible, the record shows unavailability. A failed or uncertain message never starts an automated call. Already claimed sends cannot be recalled. Delivery receipts do not prove human acknowledgement.
- The Call row remains visible and says “manual only” on device and SMS incidents.
- Rehearsal calls stay simulated. A separate deployment can explicitly select `SOS_CHANNEL=voice` for automated calls instead of SOS texts. The emergency dialer is user-controlled. Changing the configuration does not recall jobs already accepted by a carrier.
- Both live switches are off locally. Optional cloud SMS requires an approved sender and authenticated workers. See [environment setup](../ENV_SETUP.md) and the [worker checklist](../n8n/IMPORT_CHECKLIST.md).

## Test evidence

| Source | Offline API suite |
|---|---|
| Commit ee5281d | 137 of 138 passed |
| Local checkout before the channel change | 224 of 225 passed |
| Local checkout after the channel change | 233 of 234 passed |
| Current device profile and cloud regression suite | 236 of 237 passed |
| Focused local run covering alerts, timers, messaging, provider callbacks and configuration | 118 of 118 passed |

These runs used Node 24, isolated copies, synthetic contacts, temporary databases and mock providers. The npm registry could not be resolved. The repository's offline harness used cached Fastify 5.12.5 and substituted unavailable implementations for opening_hours and suncalc. Each complete run failed the same India opening-hours case, which returned UNKNOWN. Repeat the suite with the actual locked dependencies before release. The external audit's 138 of 138 result came from a separate environment.

The comparison does not establish real carrier delivery, credential rotation, privacy-policy publication, dependency advisory clearance, production consent, Play Console eligibility or device reliability. See [release status](../RELEASE_STATUS.md) for those remaining checks.

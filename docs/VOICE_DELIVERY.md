# Waymate automated voice alerts

**Integration status • offline tests only.** The API can initiate outbound calls through Plivo without Exotel, Twilio or n8n. No provider account, approved number, consent records or active public callback service was present in this checkout. Live delivery is off.

New hosts use the phone for SOS texts. Only a deployment configured with `SOS_CHANNEL=voice` can initiate automated calls. A failed SMS cannot switch the selected channel. The Android dialer and practice simulation are independent.

## What a contact hears

A manual live SOS or expired server watch starts a sequence through eligible Circle contacts. For a route departure, a nearby approved contact can come first. Practice stays simulated. The operator must have approval to call each number for that installation.

1. The first prompt identifies an automated Waymate alert and asks for 1 to hear private details. Unanswered voicemail gets no location in the initial prompt. Anyone able to answer and press 1 can hear the details. This is a privacy precaution, not identity verification.
2. The contact hears what happened, the last recorded place and the age of the reading. Waymate uses a nearby OpenRouteService label only when available. Map matches may be up to 200 m away. When lookup fails or is still pending, the voice reads latitude and longitude digit by digit. It reports GPS accuracy when available. Without GPS the call still asks for help. No destination or invented address substitutes for a location fix.
3. A second 1 acknowledges receipt. Ringing, answering, listening, voicemail and SMS do not acknowledge safety. A hangup without acknowledgement advances to the next eligible contact. An uncertain request is never retried for that attempt. After three minutes without a final response, the worker can advance to a different contact. An incident over 15 minutes old cannot initiate a new Plivo call.
4. Cancellation suppresses future attempts and further private prompts. It cannot recall information already delivered. Calls use Indian English speech synthesis and keypad responses. There is no open-ended conversation, audio recording or generative location inference in the application.

## Service configuration

Only the API reads provider secrets. The local environment file is excluded from Git and Docker build context. The production deployment needs a secret manager and a stable public HTTPS origin. The phone debug launcher continues to use the saved HTTPS tunnel.

| Setting | Meaning |
| --- | --- |
| VOICE_PROVIDER | Set to `plivo` for direct voice. This path does not send cloud SMS, including arrival or low-battery texts. |
| PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN | India-region account credentials. Neither belongs on the phone or in workflow JSON. |
| PLIVO_FROM_NUMBER | Approved, rented service caller ID in international format. |
| PLIVO_APPROVED_CONTACTS | Server-only JSON object mapping installation UUIDs to arrays of up to ten consenting international phone numbers. Default is empty. The installation ID appears in Settings after enrollment. Pilot re-enrollment creates a different ID. |
| PUBLIC_BASE_URL | HTTPS origin matching the callback address exactly. No credentials, path, query or fragment. Forward the original callback path and body. |
| ENROLLMENT_CODE | High-entropy private pilot secret. Never embed this shared secret in a public build. |
| ORS_API_KEY | Route and nearby address lookup. Coordinates are sent to the provider for reverse geocoding. |
| LIVE_ALERTS_ENABLED | Defaults to false. Only enable after provider approval, recipient consent and operational checks. |

The configured list represents pre-approved contacts. Adding a phone number in Circle cannot grant approval. A public launch still needs verified enrollment, consent capture and withdrawal, phone ownership checks, and a recovery path for expired installations. Static approvals are suitable only for a controlled pilot.

## Transport and validation

The API sends one authenticated HTTPS POST to the [Plivo Call API](https://www.plivo.com/docs/voice/api/calls). Callback URLs contain an opaque attempt ID and a step. The phone number goes in the provider request body. Speech text goes to Plivo during the call. The form POST endpoints use [V3 signatures](https://docs.plivo.com/docs/voice/concepts/signature-validation), nonce replay checks, expected phone numbers, call ID and current incident state. The terminal response is independent of the original HTTP request. No call credentials are returned to Android. Logs at the proxy, telephony provider and application host need separate redaction controls.

Plivo requires [India-region onboarding, approved KYC and a permitted business use](https://www.plivo.com/docs/voice/concepts/india-calling) for domestic service. A different vendor does not remove those conditions. Provider confirmation for this safety use case is outstanding. Do not rely on this integration as an emergency dispatch service.

## Fallback without a carrier account

After verifying a live invitation, a guardian can tap **Play SOS message** during an active SOS. Each playback requests fresh authorized journey data. The guardian can stop or repeat the message. The page speaks the last recorded place or coordinates and the age of the fix when available. Without a fix it reports that the location is unavailable. Playback never acknowledges a journey or an SOS.

The dashboard uses [browser-reported local voices](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService) for English, Hindi or Bengali. It falls back to local English and hides audio controls if no supported local voice is available. No cloud speech provider is configured for this feature. People nearby may hear private details. Use headphones when appropriate.

Optional automatic alerts require the verified page to remain visible, connected and audible. The page polls every three seconds and attempts playback once per incident. Hiding the page cancels playback. Revocation takes effect on the next authorization check. Use manual playback if audio is interrupted. This feature does not ring a phone, wake a suspended browser or send a notification. Rehearse with synthetic data on supported devices before release.

## Acceptance checks

The automated suite uses synthetic numbers and mocked provider responses. A controlled carrier test still needs signed real callbacks, correct pronunciation and GPS fallback, a missed check-in with the phone offline, busy and unanswered calls, voicemail, cancellation while ringing, delayed events and verified stop after acknowledgement. Test with consenting contacts only. Never use an emergency number as a test destination.

## Carrier confirmation and consent withdrawal

On an authorized trusted host run `node --env-file=secrets/api.env scripts/verify_plivo.mjs`. It issues only authenticated GET requests to [Account](https://docs.plivo.com/docs/account/api/account) and [Account Phone Numbers](https://www.plivo.com/docs/numbers/account-phone-numbers). It checks the account identity and type, matching India caller number, voice capability and configured approvals. It never dials a number. A positive result cannot verify geographic permissions, KYC, recipient identity or successful delivery.

Pressing 9 while entering the private voice menu declines further automated calls from that traveller. A signed callback records the opt-out before advancing to another eligible recipient. The opt-out overrides the configured voice allowlist for that installation, including already queued jobs. It does not block manual calls, other installations or unrelated messaging providers. Rehearse cancellation, consent withdrawal, voicemail, missed calls and unknown acceptance with synthetic recipients before authorizing any live acceptance test.

## Background notifications

A verified guardian can choose **Enable background SOS notifications** on the dashboard of a live journey. Grant notification permission on a supported browser. The API sends a payload-free Web Push request on a live SOS, including a server-detected missed check-in. A running API worker and an unexpired subscription are required. The worker sends nothing in practice. The alert can appear after the tab closes. Browser and operating system settings can delay or suppress it.

Opening the notification focuses a single existing journey tab when available. Otherwise it opens generic safety instructions. A closed one-time session needs a fresh invitation to view private details. This design keeps viewer credentials out of browser storage. It cannot speak a private location in the background.

The API attempts delivery once per browser endpoint and incident. A reservation before dispatch reduces duplicates but a crash can lose an alert. The sender skips incidents older than two minutes and limits push service retention to at most 60 seconds or the remaining window, whichever is shorter. A push accepted by the service remains unconfirmed. Never infer that anyone saw an alert. Stop on the dashboard, revoke the invitation or end the journey to prevent new requests. Stop affects only the current invitation. Use browser notification settings to block the entire site. See [environment setup](../ENV_SETUP.md).

## Automatic device SMS

New hosts use these settings. They require no SMS provider account.

```dotenv
SOS_CHANNEL=device
LIVE_ALERTS_ENABLED=false
LIVE_SMS_ENABLED=false
```

The standard Play build opens the messaging app for the user to press Send. **A missed timer alone cannot send a text in that build.** The Call controls still open the dialer. Live routing, sharing and server timers still need a reachable HTTPS backend. Hosting and routing quotas are separate from SMS costs.

The separate Android `smsReview` build requires explicit opt-in under Settings → Automatic device SMS and the Android SEND_SMS permission. A live SOS attempts one short generic SIM text per matching Circle contact. It asks the recipient to call back and contains no coordinates or private link. Use the composer to review a location link before sharing it. Rehearsals never send a text.

The server records the channel when a live trip starts. A device trip queues no provider SMS or call. When the server detects a missed check-in first, the phone can act on the matching unanswered deadline for up to five minutes. Older trips without a confirmed device channel do not trigger automatic SIM messages. End existing trips before changing delivery modes. A standalone live SOS with SIM opt-in stays on the phone.

The phone must be on, running WayMate and have a working default SMS SIM and carrier signal. Charges may apply. A server timer cannot make a powered-off phone send an SMS. A send result cannot confirm receipt. Disabling the toggle stops future requests.

For isolated validation run `./gradlew :app:testSmsReviewUnitTest :app:bundleSmsReview` in android with a stable test origin, followed by `python3 scripts/release_manifest.py --sms-review` from the repository root. Verify a missed check-in, a safe response, a duplicate tap, a missing SIM, denied permission, a locked phone and a lost connection. Use only consenting test contacts and check the receiving device. Compare against the standard release with `python3 scripts/release_manifest.py`. That build must reject SEND_SMS.

Complete [Google Play’s SMS declaration and review](https://support.google.com/googleplay/android-developer/answer/10208820) before distributing the restricted-permission version. Neither build should be used as a substitute for emergency services.

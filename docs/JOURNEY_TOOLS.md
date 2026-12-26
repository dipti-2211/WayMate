# Journey tools

## Where to find them

| Control | Behaviour |
| --- | --- |
| Settings → Journey alerts → Safe arrival texts | Off initially. On Finish journey choose **I’ve arrived** to notify the Circle automatically or **End without texting** to stop quietly. A location estimate alone never claims arrival. The notification's End journey action stops tracking without texting. |
| Settings → Journey alerts → Shake to SOS | Off initially. During a monitored walk, three distinct firm shakes within 1.5 seconds request SOS immediately. A 30-second cooldown filters repeats. Sensor availability, screen-off behaviour and false positives need testing on each device. |
| Home or journey → Silent SOS | Confirm a quiet request. No Waymate SOS notification, vibration or automatic jump to the SOS page. Use **Silent SOS → Contact updates** to inspect delivery or cancel. The usual contact calls and messages may still occur. Android, the mobile network and incoming replies may be visible or audible. |
| Home or journey → Fake incoming call | Set a caller name and choose whether to play a ringtone. Answer starts an elapsed timer. Decline, hang up or leave Waymate to stop. Ringing ends after 30 seconds. No real call, recording or microphone use. |
| Home, journey or SOS → Find nearby help | [Directory, source links and access limits](HELP_DIRECTORY.md). This action uses actual phone GPS, including when invoked in Practice. |
| Settings → Language | English, हिन्दी and বাংলা. The guardian page has its own language menu. Some detailed reports, setup text, provider errors and turn directions remain in English. |
| Live journey → Guardian dashboard | Send a link by configured cloud SMS to a selected contact or use Android sharing. The link grants access to anyone who has it. Share only with people you trust. Select **Stop sharing links** to revoke every link for this journey. |

The dashboard shows journey time, sharing expiry, route outline, last position, GPS freshness and precision, check-in countdown and SOS acknowledgement. A guardian can acknowledge watching a pending check-in. Only the traveller can confirm safety. The page refreshes every ten seconds when connected. A revoked or ended link clears the view on the next response. A disconnected viewer might retain previously received information. Links expire after two hours.

## Arrival delivery

With arrival texts enabled, the app uses the SIM if automatic device SMS is enabled. Otherwise it requests cloud SMS using the existing worker and approved recipients. It chooses one channel and does not retry through another. The separate SOS flow retains its original delivery settings. Check the journey in **Activity → Arrival text status**. A request or a sent message is not confirmation of receipt.

Practice does not send arrival texts. The API accepts a fresh confirmation on a live completion only, suppresses cancellation and active SOS, and expires unsent cloud arrival updates five minutes after confirmation. Message content omits coordinates, routes and links. Provider availability and real delivery require separate verification. No Exotel integration is enabled by these changes.

## Verification on 19 December 2026

- AAPT2 compiled and linked Android resources with the installed Android 34 SDK and cached libraries. All 280 journey strings in each of the three languages matched by key and format arguments.
- 38 JVM tests passed using cached Kotlin dependencies and the linked resource IDs. Activity binding and BuildConfig used stand-ins. Gradle could not open its daemon socket, so APK assembly, lint, Room generation and device tests remain open.
- 163 of 164 API tests passed with the existing offline dependency substitutes. The npm registry was unreachable. The opening-hours test fails when the substitute returns unknown. Real daylight and opening-hours calculations need a run with installed dependencies.
- In-memory API and jsdom checks covered dashboard language switching, countdown, acknowledgement, stale or missing location, SOS, expiry and revocation. Chrome exited at startup. Browser layout needs visual verification.
- No live recipient was contacted. Test on a physical phone in Practice first. Check normal walking, screen lock, deliberate shaking, disabled sensors, the quiet alert, fake call cleanup and link closure. Only test live channels with consenting contacts and independently confirm actual receipt.

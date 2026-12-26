# Waymate · Street evidence and Walk with me

For the current hosted backend, use [Render and Supabase](deploy/SUPABASE.md). The single-host Compose instructions describe the separate SQLite installation.

A native Android journey companion focused on Kolkata: compare real walking routes, understand available incident evidence, monitor a journey, and request help from a trusted circle.

**Start here** by opening `android/` in Android Studio. Build a fresh debug APK to include the updated assets.

[Current release evidence and remaining blockers](RELEASE_STATUS.md)

**Release hold.** See the [public release review](PUBLIC_RELEASE.md), [security assessment](SECURITY_REPORT.md), [production checklist](PRODUCTION_CHECKLIST.md), [deployment and rollback guide](DEPLOYMENT_GUIDE.md) and [automated voice delivery](docs/VOICE_DELIVERY.md). New configurations use direct Plivo voice with live calls disabled. The recorded journey runs without credentials.

Custom routes use OpenRouteService in both practice and live modes. The explicit recorded Kolkata demo works without the API; map tiles still need internet unless already cached.

## Journey tools

[See the seven new controls, use instructions and test limits](docs/JOURNEY_TOOLS.md). Settings includes language, opt-in shake detection and arrival texts. Home and journey screens offer Silent SOS, a simulated incoming call and nearby help. Live journeys can invite a guardian with a private link.

## Practicality update

- **Street evidence & gaps:** Salt Lake routes use sections up to 10 m and distinguish reviewed street matches, wider-area reports, historical events, source links and reporting gaps. Names and reviewed geometry must agree; nearby roads do not inherit reports. Live safety remains unknown.
- **Reviewed data admission:** dated source and reuse registry, event/publisher IDs, date intervals, public-space setting, uncertainty and two real location reviews are required for street admission. Immutable hashed snapshots and an independent-reference evaluator expose actual counts and unmeasured accuracy.
- **Walk with me** lets you choose a repeating interval of 2, 5 or 10 minutes during a journey. The first question appears after that interval. You have two minutes to reply in Live. Tap **I'm safe** to start the next interval from your reply. **Stop repeating check-ins** keeps the journey active. Tap **Finish journey** when you arrive. The expected-arrival option remains a one-time timer.
- **Find another way:** during a live journey, preview alternatives from fresh GPS, optionally avoiding an area 100 m or 250 m ahead. Accept a replacement while keeping the destination, contacts and pending check-in deadline. Earlier avoidances remain for this journey. If no distinct path exists, the current route stays active.
- **SOS texts** use the phone by default. The standard Play build opens the messaging app for you to press Send. An opt-in SMS review build can text from the SIM. Calls remain manual. [Compare the delivery modes](docs/SOS_COMPARISON.md).
- **Companion acknowledgement:** a private browser link plus a separate one-time code lets the selected guardian acknowledge the current watch without installing the app. They cannot cancel the traveller's check-in. Links can be revoked and stop sharing when the journey ends.

**The Salt Lake pilot contains five real published references and zero independently validated street incidents or current observations.** They appear as wider-area context, with two historical reports. Complete street reporting remains unavailable. Read [the data rules](docs/INCIDENT_DATA.md), [source decisions](evidence/saltlake/SOURCE_RESEARCH.md), [prepared partner requests](docs/PARTNER_REQUESTS.md) and [the product rationale](docs/PRACTICALITY.md). Calculation resolution does not establish location accuracy. No personal field survey is required from the user.

## Visual design

The app now uses a shared light/dark design across journey planning, route cards, safety check-ins, contact updates, settings, dialogs and the companion page. See [design notes and previews](docs/DESIGN.md).

## What changed

- Light and dark native screens with rounded cards, spacious typography, three-tab navigation, route selection, journey monitoring, a circle editor, history, settings, onboarding, and SOS updates.
- Real ORS `foot-walking/geojson` geometry, alternatives, distances and turn instructions. Route failures are visible; the app never substitutes a straight line or invents a successful trip.
- Search and select both endpoints, use GPS for the start, or long-press the map to place pins. Changing either endpoint invalidates the previous plan. Requested pins remain visible when the provider snaps to nearby walking paths; access distances over 30 m are explained, and snapping over 200 m is rejected.
- Landmark search is bounded to Greater Kolkata. ORS results must match the requested place terms; missing landmarks use bounded Nominatim search rather than unrelated museums or other cities. [Pelias search boundaries](https://github.com/pelias/documentation/blob/master/search.md), [Nominatim bounded search](https://nominatim.org/release-docs/latest/api/Search/).
- Immutable selected endpoints and geometry stored locally. The map draws persistent layers, distinguishes alternatives/elevated segments, follows only when requested, and allows recentering.
- A location foreground service supports personal watch deadlines with server registration. Live departure checks default on unless previously disabled. A confirmed departure starts three prompts over two or five minutes. Elevated-segment triggers are confined to the explicitly fictional recorded rehearsal; live unknown streets never trigger an inferred crime-risk alert.
- Local SQLite/Room persistence, stable command IDs, an offline outbox, background sync, standalone SOS, ordered contacts, signed provider callbacks and explicit delivery states.
- A recorded Kolkata walking rehearsal using production scoring and clearly fictional incident evidence. It never sends real calls or messages.

## Run the local API

Use Node **24.21.0 or newer in the Node 24 line** for built-in SQLite.

```bash
python3 scripts/configure_local.py
cd api
npm ci
npm start
```

After installing dependencies, you can also run `scripts/run_api.sh` from the project root. The API listens on port **8787**. The default database is `api/data/sheshield.sqlite`; keep it to preserve sessions and pending alerts. Service keys belong in ignored `api/.env`. The configuration helper can copy an ORS key from ignored `android/local.properties`; the Android build does not read that key.

`GET /health` checks the process. `GET /ready` reports configuration presence; it does **not** certify a provider credential or deployed workflow. `node --env-file=api/.env scripts/verify_live.mjs` from the repository root checks actual Kolkata place search and walking routes without requesting alerts.

Docker is also supported:

```bash
docker compose up --build api
```

This runs the API only. n8n remains in the Cloud. The data volume maps `api/data` to `/data`; the container overrides `DATABASE_PATH` to `/data/sheshield.sqlite`.

## Connect Android

### Update an existing Waymate installation from this Mac

With the original debug signing key, a working API tunnel and one authorized USB phone, run [Waymate Phone.command](Waymate%20Phone.command) from Finder. You can first run `./Waymate\ Phone.command --check` from the repository root to inspect the connection without building or installing. This needs a debuggable Waymate installation, Android SDK 36, Java 17 and Python 3. Leave the phone connected and wait until any journey is complete.

The launcher reads the app’s saved service address or its APK default and checks the public HTTPS tunnel. It stops on a conflicting project URL, unavailable routing or a running tracking service. It writes only the verified public URL to `api/.env` if missing. The server and its database must already be running. The launcher runs Android unit tests, installs the update in place and opens Waymate. If Android rejects a signing key mismatch, use the original key to rebuild and keep the installed app.

In **Settings → Service connection**, tap **Test live walking route**. This checks the saved session or enrolls if no session exists, searches for Indian Museum and requests walking directions from Esplanade. It leaves the phone’s current plan and journey mode unchanged. The server stores a test plan. This check does not use GPS, start a journey or test alert delivery.

### Manual setup

Open `android/` in Android Studio (`C:\Program Files\Android\Android Studio`). Let Studio manage `sdk.dir` in `local.properties`.

- Use the running HTTPS trycloudflare URL from `PUBLIC_BASE_URL` in `api/.env` for the phone and `BACKEND_BASE_URL` in `android/local.properties`.
- Enter the API URL and the `ENROLLMENT_CODE` from `api/.env` under Settings → Service connection. Read the code locally; do not paste it into chat or commit it.
- End a journey before changing its API connection or mode.
- Location access is required to run the location foreground service. Rehearsal uses simulated positions. Notifications make background check-ins visible. Android force-stop stops local monitoring until you reopen the app; the server can still expire an already registered live deadline.
- Automatic SIM texting is restricted to debug and SMS review builds. [Review the setup and limitations](docs/VOICE_DELIVERY.md#automatic-device-sms).

If both place search and route planning say **Connection unavailable**, check the API connection even if the phone has internet. `10.0.2.2` is an emulator address. A physical phone needs the current public HTTPS URL, and both the API and tunnel must stay running. Open `YOUR-API-URL/health` in the phone browser; it should return `status: ok`. After replacing a temporary tunnel URL, enter the enrollment code again before tapping **Save connection**. **Check readiness** checks configuration; the command below also verifies enrollment, actual place search and a short walking route without starting a journey or requesting alerts:

```bash
.tools/runtime/node/bin/node --env-file=api/.env scripts/verify_connection.mjs
```

The launcher scripts use the persistent Node installation in `.tools/runtime/node` and tunnel executable in `.tools/cloudflared` when system installations are absent.

For the isolated WSL build already configured here:

```bash
scripts/build_android.sh :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

The helper builds in ignored `.tools/android/build` so it does not rewrite Studio's Windows SDK path, then copies the APK to `artifacts/`. Portable SDK, JDK and Gradle cache also live under `.tools/android`. With a regular Linux SDK/JDK, set `SHESHIELD_SDK` and `JAVA_HOME` to your installations. On Windows use Studio or `android\gradlew.bat`.

## SOS text delivery with n8n and Twilio

This test-only integration requires explicit `VOICE_PROVIDER=twilio`. It is unnecessary for direct Plivo calls.

Follow **[n8n/IMPORT_CHECKLIST.md](n8n/IMPORT_CHECKLIST.md)**. Import workflow **04 only**. Workflows 01–03 are superseded. The API owns journey and delivery state; n8n acts as a delivery worker.

Start a public HTTPS tunnel while the API is running:

```bash
scripts/run_tunnel.sh
python3 scripts/configure_local.py --public-url https://YOUR-TUNNEL.trycloudflare.com
```

Restart the API after changing `.env`. Set the same URL in the workflow Configuration node. Quick tunnels are temporary and their URL changes on restart; use a stable named tunnel/deployment for a lasting installation. [Cloudflare Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

For an optional paid cloud SMS deployment, choose `SOS_CHANNEL=sms` and `VOICE_PROVIDER=twilio`. Configure the SMS branch of workflow 04, a registered sender, Header Auth, the matching Twilio callback token, the recipient allowlist and production installation approvals. Enable `LIVE_ALERTS_ENABLED` and `LIVE_SMS_ENABLED` together only for approved delivery. Rehearsal sends no carrier requests.

A carrier receipt confirms delivery to a device. It cannot establish that a person read the text or is safe. A cancelled alert can still receive a receipt for a text already sent. The [separate voice configuration](docs/VOICE_DELIVERY.md) is opt-in and never acts as an automatic fallback.

## Incident data and exposure

The API uses the bundled Kolkata version 4 snapshot unless `INCIDENT_DATA_PATH` overrides it. Ten news references, including five from Salt Lake, provide area context. No street records, current conditions or complete reporting feeds have been acquired, so live safety remains **UNKNOWN** and the tested pilot routes still sort by walking time.

The October 2026 OSM walking snapshot adds named-area outlines, lighting/walkway facts and nearby mapped places. BG Block has one historical report association; it is not a current danger zone. Missing lighting, pedestrian activity, opening hours and entrance connections remain unknown. Condition preferences appear only when enough comparable information exists. Optional departure check-ins use sustained, accurate GPS and the existing registered alert timer. See **[docs/WALKING_CONDITIONS.md](docs/WALKING_CONDITIONS.md)** for sources, thresholds, operation and limitations.

Read **[docs/INCIDENT_DATA.md](docs/INCIDENT_DATA.md)** for source research, admission, review, accuracy evaluation and publication. A 10 m calculation grid and Pinecone similarity cannot establish accurate incident geography. Dated conditions need actual provider observations and expire automatically. Accuracy is unmeasured until an independent reference sample exists.

## Demonstrate the product

1. Open Plan your journey, then select **Try a practice journey**. This explicitly loads the fixed Esplanade → Victoria Memorial scenario.
2. Compare the three walks and open **Route insights** to inspect 61 simulated evenings in October and November 2026. Use the gear to change the allowed detour.
3. Start the journey and use recenter/pan to see the simulated position.
4. “Next check-in” advances to an elevated segment. Press “I'm safe” to continue.
5. Advance to another check-in and background the app. After twenty seconds, open the SOS notification to see the simulated first contact unanswered and the second acknowledged.
6. Cancel future escalation, end the journey, then view Activity. Standalone SOS is also available on the home screen.

Switch back to Live in Settings when you finish practising. The recorded demo has no dependency on API availability or live incident credentials. For custom journeys, choose **From** and **To** and press **Find walking routes**: practice mode calculates real routes while simulating positions and alerts; live mode uses device GPS and configured delivery services. Basemap tiles are network dependent and are not bulk downloaded.

## Verification

```bash
cd api
npm test
```

Android checks: `:app:assembleDebug :app:testDebugUnitTest :app:lintDebug`. Device migration test: `:app:assembleDebugAndroidTest`, then run `DatabaseRecoveryTest` using Android Studio or ADB instrumentation. Tests use a separate temporary database and preserve the app's real contacts/history.

See **[docs/VALIDATION.md](docs/VALIDATION.md)** for the 94-test API suite, browser checks, emulator observations, screenshots and external setup still requiring verification. The source plan is [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md); current architecture is [SHE_SHIELD_MASTER.md](SHE_SHIELD_MASTER.md).

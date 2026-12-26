# Release gates

[Current release evidence and remaining blockers](RELEASE_STATUS.md)

See [the public release review and store draft](PUBLIC_RELEASE.md). All production gates below are open. Stop the release while any critical or safety gate remains unverified. Use synthetic data in isolated environments. Live-provider acceptance requires separate authorization.

## Identity and secrets

- [ ] Confirm historical Telegram token revocation with the owner. Review prior n8n imports and sensitive exports. Complete approved history remediation or record a reviewed residual-risk decision.
- [ ] Enable GitHub push protection and required CI. Run Gitleaks on history, current checkout and staged changes. Resolve alerts and verify repository access.
- [ ] Stage the opt-in personal code flow separately from the shared pilot. Verify lost-code handling, session loss during a walk, cross-device recovery, deletion and independent reauthentication. Decide on MFA and abuse limits.
- [ ] Verify server secret isolation, distinct recovery keys, signed artifact scan, restricted API keys and provider permissions.

## Privacy and safety

- [ ] Approve collection and retention including local history, older plaintext, standalone SOS, third parties, monitoring and backups. Exercise deletion and lost-device recovery.
- [ ] Review guardian code delivery and forwarded links with shared phones. Verify stale screen clearing, offline revocation, recipient removal, foreground GPS stop, timeline expiry and phone restart.
- [ ] Test emergency consent, cancellation, unreachable recipients, blocked calls, stale GPS, offline and duplicate events. Verify carrier eligibility, geographic coverage and opt-out. Require explicit confirmation before real calls. Acknowledgement does not prove safety.
- [ ] Verify and publish the implemented /privacy and /delete-account pages on a permanent domain and complete [Google Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) consistent with actual data flows. Review location disclosures and permissions under [Google Play sensitive access rules](https://support.google.com/googleplay/android-developer/answer/16558241?hl=en). Verify foreground service declarations, deletion route, support contact and app-access instructions.

## Build and operate

- [ ] Install exact locked dependencies. Complete advisory review, all API tests including hours and solar behavior, Gradle lint and release builds. Review signing, R8, permissions and [target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en).
- [ ] Test the signed, versioned AAB and Play-generated splits for [16 KB page support](https://developer.android.com/guide/practices/page-sizes), including native library and ZIP alignment, on matching emulators and real devices. The earlier APK failed an ELF check.
- [ ] Exercise installation, upgrade, Keystore, Room, real map rendering, routing, permission changes, small screens, supported languages, background restrictions and journey completion. Run the guardian browser smoke test on a phone viewport.
- [ ] Verify permanent HTTPS origin, gateway isolation, HSTS readiness, Caddy configuration, volume permissions, SQLite WAL, backup scheduling, off-host restore, failure paging, load limits and rollback. Document measured recovery targets.
- [ ] Obtain approval for production replacement. Roll out to a restricted pilot with monitoring before considering broader availability.

- [ ] Stage Web Push on the permanent HTTPS origin. Verify allowlisted services, browser permission denial, lock-screen privacy, tab closure, offline expiry, cancellation, opt-out and notification taps with consenting test devices.
- [ ] Keep automatic SIM SMS out of standard release. For the separate review build verify disclosure, policy declaration, Play approval, merged manifest, missing/default/dual SIM, runtime denial and revocation, duplicate prevention and carrier failure on isolated devices.

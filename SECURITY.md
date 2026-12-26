# WayMate security

**Release held on 23 December 2026.** See the [findings and evidence](SECURITY_REPORT.md) and [release gates](PRODUCTION_CHECKLIST.md). During an emergency, use a direct call if delivery is uncertain. A started journey, a queued job or an answered call does not establish that anyone received an alert.

## Report privately

Use a private GitHub vulnerability report if enabled, or an established private channel with the maintainer. Include affected versions, expected behavior, observed impact and a synthetic reproduction. Do not attach production logs, exports, phone numbers, credentials, exact positions or invitation URLs. Do not use real emergency numbers for testing. Follow [incident response](INCIDENT_RESPONSE.md) for suspected exposure.

## Trust boundaries

| Entry point | Required authority | Scope |
|---|---|---|
| Health and readiness | Public, HTTPS at the edge | Process, database and configuration signals only. Internal health probing also uses HTTP |
| Registration | Public signup enabled, explicit acceptance and rate limits | Issues a personal code for activation within 30 minutes |
| POST sessions | Personal access code or pilot enrollment secret | Personal codes restore the same identity. Pilot enrollment creates a new installation |
| Privacy and web deletion | Public GET. Deletion requires same-origin POST, personal code and explicit confirmation | Refuses active journeys and contacting alerts |
| Recovery | Personal code plus a live session to issue a backup. Backup plus pending replacement to confirm | Requires idle state. Rotates personal code and revokes prior sessions and invitations |
| Refresh | Single-use opaque refresh credential | Rotates both tokens within the original 30-day window |
| Logout-all and installation deletion | Active installation bearer. Deletion also requires the matching access code and explicit confirmation | Reject if a journey or contacting incident is active. Server data only |
| Evidence, search, plans, routes, journey history, GPS, contacts, battery, nearby places, watches, alerts and delivery checks | Active installation bearer | Server derives owner. Ownership guards apply to private objects. Search uses POST in production |
| Journey invitations and companion SMS | Active owner and current contact for live journeys | Individual invitation, owner can revoke all viewers |
| Public share shell and code exchange | Invite plus separate code for data access | GET has no location. A cloud code can be requested once for the bound number |
| Guardian data and acknowledgement | Verified viewer bearer and active invitation | Read selected fields and acknowledge the current watch. Cannot report safe, extend a deadline or edit a trip |
| Internal claim and result | Worker secret, eligible job and state | Legacy n8n only |
| Carrier callbacks | Provider signature and attempt checks | Plivo or optional Twilio delivery state only |

See [OpenAPI](api/openapi.yaml) for the main contracts. Other owned routes include battery demo creation, reading and cancellation, battery reports, companion SMS submission and status. Fastify has no administrative portal or WebSocket service. Browser visits use no authentication cookies. No user email or password is required. A personal access code is a long-lived bearer secret. Its loss or disclosure, cross-device local history and MFA remain open review items. See [public release review](PUBLIC_RELEASE.md).

## Contributing safely

Use Node 24 and a clean synthetic environment. Run the checks in [the deployment guide](DEPLOYMENT_GUIDE.md). Install Git hooks per clone with `git config --local core.hooksPath .githooks`. The staged scan reads index content. Install Gitleaks for the additional local check. CI requires it. Enable [repository push protection](https://docs.github.com/en/code-security/how-tos/secure-your-secrets/prevent-future-leaks/enable-push-protection) and require successful CI before merges. Hooks and patterns can miss credentials.

Avoid logging request objects, headers, errors from upstream providers, raw routes or outbox payloads. Use fixed monitoring events. Keep provider credentials and encryption keys outside the repository and client builds. Review lifecycle changes against [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
